/**
 * Query routing for unified search (M4).
 *
 * Determines whether a query should use LEXICAL-only or HYBRID (lexical + semantic)
 * search based on query signals — not purely on word count.
 *
 * Rules (in priority order):
 * 1. No OPENAI_API_KEY → always LEXICAL (graceful degradation, FR-025)
 * 2. Query contains semantic signal words/patterns → HYBRID
 * 3. Query has ≥5 words (long queries are almost always descriptive) → HYBRID
 * 4. Otherwise → LEXICAL (likely a title or short genre filter)
 *
 * Short descriptive queries ("dark thriller") route HYBRID via signal detection.
 * Long exact titles ("The Shawshank Redemption") route LEXICAL (no signals, <5 words).
 * Both are still processed by RRF + exact-title boost in hybrid.ts.
 */

export type QueryRoute = "LEXICAL" | "HYBRID";

// ── Semantic signal detection ───────────────────────────────────────────────

/**
 * Mood and descriptive adjectives that strongly indicate a semantic query.
 * Deliberately conservative — false negatives (lexical fallback) are acceptable.
 */
const MOOD_AND_THEME_WORDS = new Set([
  // Tone/mood
  "dark",
  "funny",
  "scary",
  "creepy",
  "intense",
  "light",
  "heavy",
  "emotional",
  "heartwarming",
  "tearjerker",
  "uplifting",
  "depressing",
  "disturbing",
  "violent",
  "mysterious",
  "bizarre",
  "twisted",
  "quirky",
  "charming",
  "romantic",
  "nostalgic",
  "suspenseful",
  "thrilling",
  "chilling",
  "haunting",
  "gripping",
  // Themes/topics
  "psychological",
  "philosophical",
  "political",
  "historical",
  "supernatural",
  "dystopian",
  "futuristic",
  "survival",
  "revenge",
  "redemption",
  "heist",
  "conspiracy",
  "coming-of-age",
  "underdog",
  "family",
  // Search intent patterns (not titles)
  "feel-good",
  "slow-burn",
  "binge",
  "binge-worthy",
  "must-watch",
  "classic",
  "underrated",
  // Genre descriptors (not genre-only words like "comedy")
  "sci-fi",
  "science-fiction",
  "psychological-thriller",
  // Format/genre words that signal descriptive intent
  "documentary",
  "documentaries",
  "animation",
  "animated",
]);

const SIMILAR_TO_PATTERN = /\b(like|similar\s+to|just\s+like|reminds?\s+me\s+of)\b/i;
const ABOUT_TOPIC_PATTERN = /\b(about|involving|featuring|set\s+in|based\s+on)\b/i;

// Non-ASCII characters (Hebrew, Arabic, CJK, Cyrillic, etc.) — always HYBRID
// because ILIKE only matches Latin characters reliably; embedding handles all scripts.
const HAS_NON_ASCII = /[^\x00-\x7F]/;

/**
 * Returns true if the query contains signals suggesting a descriptive/semantic intent
 * rather than a direct title lookup.
 *
 * Used by detectQueryRoute and exported for unit testing.
 */
export function hasSemanticSignals(query: string): boolean {
  const lower = query.toLowerCase();
  const words = lower.split(/\s+/);

  // Any mood/theme signal word present?
  if (words.some((w) => MOOD_AND_THEME_WORDS.has(w))) return true;

  // "like X" / "similar to X" / "about X" patterns
  if (SIMILAR_TO_PATTERN.test(lower)) return true;
  if (ABOUT_TOPIC_PATTERN.test(lower)) return true;

  return false;
}

/**
 * Determines the search route for a query.
 *
 * LEXICAL: fast path, ILIKE on title fields, no API calls.
 * HYBRID:  lexical + pgvector ANN + RRF fusion + optional LLM intent extraction.
 *
 * Always returns LEXICAL if OPENAI_API_KEY is not configured.
 */
export function detectQueryRoute(query: string): QueryRoute {
  const trimmed = query.trim();
  if (!trimmed) return "LEXICAL";

  // No API key → lexical only (FR-025 graceful degradation)
  if (!process.env.OPENAI_API_KEY) return "LEXICAL";

  // Non-ASCII query (Hebrew, Arabic, CJK, etc.) → embedding handles non-Latin scripts
  if (HAS_NON_ASCII.test(trimmed)) return "HYBRID";

  // Signal words indicate descriptive query → semantic useful
  if (hasSemanticSignals(trimmed)) return "HYBRID";

  // Long queries are almost always descriptive (≥5 words)
  const wordCount = trimmed.split(/\s+/).length;
  if (wordCount >= 5) return "HYBRID";

  // Short query with no signals → likely a title or simple genre → lexical faster
  return "LEXICAL";
}
