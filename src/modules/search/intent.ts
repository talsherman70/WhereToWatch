/**
 * LLM-based structured intent extraction for search queries (M4).
 *
 * Uses gpt-4o-mini to extract structured constraints (year range, media type,
 * similar-title) from natural-language queries. Results are cached in DB (7 days).
 *
 * Scope is intentionally narrow: genres, moods, and themes are handled implicitly
 * by the embedding — the LLM is only called for constraints that cannot be inferred
 * from vector similarity alone.
 *
 * SPEC FR-022: Unsupported constraints are silently ignored or disclosed.
 * SPEC FR-025: LLM failure falls back to lexical search; no fabrication.
 *
 * Estimated cost: gpt-4o-mini ~$0.15/1M input tokens — ESTIMATE, verify pricing.
 */

import { createHash } from "crypto";
import { z } from "zod";
import { and, eq, gt, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { searchIntentCache } from "../../lib/db/schema";

// ── Schema ─────────────────────────────────────────────────────────────────

/**
 * Validated intent extracted from a natural-language query.
 *
 * Intentionally narrow: genres/moods/themes are handled by the embedding.
 * Unknown/unsupported fields in LLM output are stripped by Zod (safe default).
 */
export const SearchIntentSchema = z.object({
  type: z.enum(["MOVIE", "SERIES"]).nullish(),
  yearMin: z.number().int().min(1900).max(2030).nullish(),
  yearMax: z.number().int().min(1900).max(2030).nullish(),
  /**
   * Title the user wants something similar to.
   * Used as additional search context, not as an availability claim.
   */
  similarTo: z.string().max(100).nullish(),
});

export type SearchIntent = z.infer<typeof SearchIntentSchema>;

// ── Structural constraint detection ────────────────────────────────────────

const YEAR_PATTERN = /\b(19|20)\d{2}\b/;
const TYPE_WORDS =
  /\b(movie|movies|film|films|series|show|shows|season|anime|documentary|documentaries)\b/i;
const SIMILAR_PATTERN = /\b(like|similar\s+to|just\s+like)\b/i;

/**
 * Returns true when the query contains structural constraints that the LLM
 * can extract (year, type, similar-to). Pure embedding handles everything else.
 */
export function hasStructuredConstraints(query: string): boolean {
  return (
    YEAR_PATTERN.test(query) ||
    TYPE_WORDS.test(query) ||
    SIMILAR_PATTERN.test(query)
  );
}

// ── LLM rate guard ─────────────────────────────────────────────────────────

let llmCallsThisHour = 0;
let llmHourWindowStart = Date.now();

function checkLlmRateGuard(): void {
  const now = Date.now();
  if (now - llmHourWindowStart > 3_600_000) {
    // Reset hourly window
    llmCallsThisHour = 0;
    llmHourWindowStart = now;
  }
  const max = parseInt(process.env.LLM_MAX_CALLS_PER_HOUR ?? "100", 10);
  if (llmCallsThisHour >= max) {
    throw new Error(
      `LLM rate limit reached: ${llmCallsThisHour}/${max} calls this hour (LLM_MAX_CALLS_PER_HOUR). ` +
        `Will reset in ~${Math.ceil((3_600_000 - (now - llmHourWindowStart)) / 60_000)} minutes.`,
    );
  }
  llmCallsThisHour++;
}

// ── Cache helpers ───────────────────────────────────────────────────────────

function hashQuery(query: string): string {
  return createHash("sha256")
    .update(query.trim().toLowerCase(), "utf8")
    .digest("hex");
}

async function getCachedIntent(
  db: Db,
  queryHash: string,
): Promise<SearchIntent | null> {
  const rows = await db
    .select({ intentJson: searchIntentCache.intentJson })
    .from(searchIntentCache)
    .where(
      and(
        eq(searchIntentCache.queryHash, queryHash),
        gt(searchIntentCache.expiresAt, sql`now()`),
      ),
    )
    .limit(1);

  if (rows.length === 0 || !rows[0]) return null;

  const parsed = SearchIntentSchema.safeParse(rows[0].intentJson);
  return parsed.success ? parsed.data : null;
}

async function cacheIntent(
  db: Db,
  queryHash: string,
  intent: SearchIntent,
): Promise<void> {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
  await db
    .insert(searchIntentCache)
    .values({
      queryHash,
      intentJson: intent as Record<string, unknown>,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: searchIntentCache.queryHash,
      set: {
        intentJson: intent as Record<string, unknown>,
        expiresAt,
      },
    });
}

// ── LLM call ───────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You extract structured search constraints from streaming content queries.
Return a JSON object with ONLY these optional fields:
- "type": "MOVIE" or "SERIES" (only if the user clearly specifies)
- "yearMin": integer year (e.g. 1990) if user mentions a start year or decade
- "yearMax": integer year (e.g. 1999) if user mentions an end year or decade
- "similarTo": title string (max 100 chars) if user says "like X" or "similar to X"

Rules:
- Return {} if no constraints apply.
- Do NOT include genres, moods, themes, actors, directors, or availability.
- Do NOT include provider names (Netflix, HBO, etc.) — these are not intent.
- Do NOT fabricate or invent constraints.
- For decade references: "90s" → yearMin: 1990, yearMax: 1999.
- Respond ONLY with valid JSON, no explanation.`;

/**
 * Extracts structured constraints from a natural-language query using gpt-4o-mini.
 *
 * Returns null if:
 * - LLM call fails or times out
 * - Output is invalid JSON or fails schema validation
 * - OPENAI_TERMS_ACCEPTED is not set
 *
 * ESTIMATE: latency ~300-800ms uncached — not benchmarked
 */
async function callLlmForIntent(query: string): Promise<SearchIntent | null> {
  if (process.env.OPENAI_TERMS_ACCEPTED !== "true") return null;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  checkLlmRateGuard();

  const { default: OpenAI } = await import("openai");
  const client = new OpenAI({ apiKey });

  try {
    const response = await Promise.race([
      client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: query },
        ],
        response_format: { type: "json_object" },
        max_tokens: 150,
        temperature: 0,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("LLM intent timeout")), 5000),
      ),
    ]);

    const raw = response.choices[0]?.message?.content;
    if (!raw) return null;

    const json: unknown = JSON.parse(raw);
    const parsed = SearchIntentSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch (err) {
    // LLM failure is non-fatal — caller falls back to pure semantic/lexical
    console.warn("[search/intent] LLM call failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Returns structured intent for a query (cache-first, LLM on miss).
 *
 * Returns null if:
 * - Query has no structural constraints (caller should skip this call)
 * - LLM unavailable (FR-025 fallback applies upstream)
 * - OpenAI key not configured
 */
export async function extractSearchIntent(
  db: Db,
  query: string,
): Promise<SearchIntent | null> {
  const hash = hashQuery(query);

  const cached = await getCachedIntent(db, hash);
  if (cached !== null) return cached;

  const intent = await callLlmForIntent(query);
  if (intent === null) return null;

  // Cache in background — don't await to keep latency down
  cacheIntent(db, hash, intent).catch((err) =>
    console.warn("[search/intent] cache write failed:", err),
  );

  return intent;
}
