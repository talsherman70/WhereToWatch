/**
 * ai module
 *
 * Owns LLM query interpretation, embedding generation, and cost/rate controls.
 * All AI output is treated as untrusted intent metadata — never as a title or
 * availability authority (SPEC §6.3).
 *
 * Business rules:
 * - LLM output validated against strict JSON schema before use (FR-022, SPEC §6.3)
 * - Embeddings generated in batches for new/changed titles; skipped when content unchanged (FR-042)
 * - AI failure must degrade gracefully to lexical search — never break the app (FR-025)
 * - LLM and embedding API calls never happen inside interactive HTTP request handlers (NFR-006)
 * - Cost controls and caching required; no unbounded metered calls (NFR-007)
 */
