/**
 * search module
 *
 * Owns unified search: lexical/fuzzy title matching, structured filter parsing,
 * hybrid lexical+semantic retrieval, and mandatory eligibility filtering before response.
 *
 * Business rules:
 * - Simple queries route through lexical search without LLM (FR-021)
 * - LLM interpretation is bounded, cached, and optional (FR-021, FR-022)
 * - Eligibility filter (country + subscription + SUBSCRIPTION offer) is mandatory
 *   and applied server-side after candidate retrieval — never delegated to LLM (FR-023)
 * - No eligible results → honest empty state; no out-of-scope titles returned (FR-024)
 * - AI failure → lexical fallback; app continues to function (FR-025)
 */
