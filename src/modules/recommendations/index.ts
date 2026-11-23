/**
 * recommendations module
 *
 * Owns the hybrid recommender: content similarity, explicit genre preferences,
 * observed interactions, quality/popularity weighting, and cold-start fallback.
 *
 * Business rules:
 * - All recommended titles must pass the availability eligibility filter (FR-012, FR-030)
 * - Watched and hidden titles excluded from recommendation feeds (FR-032)
 * - Cold start: eligible trending + explicit genre preferences (FR-030)
 * - Recommendation rationale must be grounded in actual features — not invented (FR-036)
 * - Provider link click is NOT a watched event (FR-033)
 * - Ranking weights are configurable and not finalized (FR-031)
 */
