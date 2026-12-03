/**
 * Embedding generation for title semantic search (M4).
 *
 * Model: OpenAI text-embedding-3-small, 512 dimensions.
 * Estimated cost: $0.02/1M tokens — ESTIMATE, verify at https://openai.com/api/pricing
 *
 * Guards:
 * - OPENAI_TERMS_ACCEPTED=true must be set before any paid API call.
 * - EMBEDDING_MAX_TOKENS_PER_DAY limits total tokens per process lifetime.
 */

import { createHash } from "crypto";

export const EMBEDDING_MODEL = "text-embedding-3-small" as const;
export const EMBEDDING_DIMENSIONS = 512;
// Stored in title_embeddings.model_id — change triggers re-embedding of all titles
export const MODEL_ID = "text-embedding-3-small-512" as const;

// ESTIMATE — not benchmarked; verify at https://openai.com/api/pricing
const ESTIMATED_COST_PER_1M_TOKENS = 0.02;

// ── Token usage tracking (per-process; resets on restart) ──────────────────
let processTokensUsed = 0;

function getTokenBudget(): number {
  const raw = process.env.EMBEDDING_MAX_TOKENS_PER_DAY;
  if (!raw) return Infinity;
  const n = parseInt(raw, 10);
  return isNaN(n) || n <= 0 ? Infinity : n;
}

function requireTermsAccepted(): void {
  if (process.env.OPENAI_TERMS_ACCEPTED !== "true") {
    throw new Error(
      [
        "OpenAI API calls will incur costs.",
        `Estimated pricing (verify at https://openai.com/api/pricing — ESTIMATE, not guaranteed):`,
        `  text-embedding-3-small (512 dims): ~$${ESTIMATED_COST_PER_1M_TOKENS}/1M tokens`,
        `  gpt-4o-mini: ~$0.15/1M input tokens`,
        `Set OPENAI_TERMS_ACCEPTED=true in .env.local after reviewing current pricing terms.`,
      ].join("\n"),
    );
  }
}

async function getOpenAIClient() {
  requireTermsAccepted();
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is not set.");
  }
  // Lazy import — avoids loading the OpenAI SDK during module initialisation
  // so non-search routes incur zero cold-start cost from this package.
  const { default: OpenAI } = await import("openai");
  return new OpenAI({ apiKey });
}

// ── Document builder ────────────────────────────────────────────────────────

export interface TitleEmbeddingInput {
  canonicalTitle: string;
  originalTitle: string | null;
  type: "MOVIE" | "SERIES";
  releaseYear: number | null;
  firstAirYear: number | null;
  synopsis: string | null;
  genres: string[]; // display names, not slugs
}

/**
 * Builds the text document that will be embedded for a title.
 *
 * All fields that affect semantic meaning are included.
 * Changing this format requires re-embedding all titles (content hash will mismatch).
 */
export function buildEmbeddingDocument(title: TitleEmbeddingInput): string {
  const year = title.type === "MOVIE" ? title.releaseYear : title.firstAirYear;
  const yearStr = year != null ? ` (${year})` : "";
  const typeStr = title.type === "MOVIE" ? "Movie" : "Series";
  const genreStr =
    title.genres.length > 0 ? `Genres: ${title.genres.join(", ")}.` : "";
  const synopsis = title.synopsis?.trim() ?? "";
  // Truncate synopsis to 500 chars to control token cost while preserving meaning
  const synopsisTruncated =
    synopsis.length > 500 ? synopsis.slice(0, 497) + "..." : synopsis;

  return [
    `${title.canonicalTitle}${yearStr}`,
    `Type: ${typeStr}.`,
    genreStr,
    synopsisTruncated,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Computes a stable content hash for a title's embedding document.
 *
 * Fields included (all that affect the embedding text):
 *   canonical_title, original_title, type, release_year/first_air_year,
 *   synopsis, sorted genre names.
 *
 * Fields excluded (do not affect semantic content):
 *   poster_url, rating, popularity, provider data.
 */
export function computeContentHash(title: TitleEmbeddingInput): string {
  const sortedGenres = [...title.genres].sort().join(",");
  const year =
    title.type === "MOVIE"
      ? String(title.releaseYear ?? "")
      : String(title.firstAirYear ?? "");

  const content = [
    title.canonicalTitle,
    title.originalTitle ?? "",
    title.type,
    year,
    title.synopsis ?? "",
    sortedGenres,
  ].join("|");

  return createHash("sha256").update(content, "utf8").digest("hex");
}

// ── OpenAI API calls ────────────────────────────────────────────────────────

/**
 * Generates embeddings for a batch of text documents.
 *
 * @param texts - Array of documents to embed (max 2048 per call)
 * @returns Array of number[] vectors, same order as input
 * @throws if OPENAI_TERMS_ACCEPTED !== "true" or token budget exceeded
 *
 * ESTIMATE: latency ~150-400ms per batch call — not benchmarked
 */
export async function generateEmbeddingBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  requireTermsAccepted();

  // Rough token estimate (avg 4 chars/token)
  const estimatedTokens = texts.reduce((sum, t) => sum + Math.ceil(t.length / 4), 0);
  if (processTokensUsed + estimatedTokens > getTokenBudget()) {
    throw new Error(
      `Embedding token budget exceeded. Used: ${processTokensUsed}, ` +
        `requested: ~${estimatedTokens}, limit: ${getTokenBudget()} ` +
        `(EMBEDDING_MAX_TOKENS_PER_DAY). Restart the process to reset the counter.`,
    );
  }

  const client = await getOpenAIClient();
  const response = await client.embeddings.create({
    model: EMBEDDING_MODEL,
    input: texts,
    dimensions: EMBEDDING_DIMENSIONS,
  });

  const actualTokens = response.usage.total_tokens;
  processTokensUsed += actualTokens;

  // Sort by index in case API returns out-of-order (OpenAI guarantees order, but be safe)
  const sorted = response.data.sort((a, b) => a.index - b.index);
  return sorted.map((d) => d.embedding);
}

/**
 * Generates a single embedding for a search query at request time.
 *
 * ESTIMATE: latency ~150-300ms — not benchmarked
 */
export async function generateQueryEmbedding(query: string): Promise<number[]> {
  const results = await generateEmbeddingBatch([query]);
  if (!results[0]) throw new Error("No embedding returned for query");
  return results[0];
}

/** Returns token usage stats for the current process */
export function getEmbeddingUsageStats(): {
  tokensUsed: number;
  estimatedCostUsd: number;
  budget: number;
} {
  const budget = getTokenBudget();
  return {
    tokensUsed: processTokensUsed,
    // ESTIMATE — verify current pricing at https://openai.com/api/pricing
    estimatedCostUsd: (processTokensUsed / 1_000_000) * ESTIMATED_COST_PER_1M_TOKENS,
    budget,
  };
}
