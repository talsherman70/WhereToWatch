/**
 * jobs module
 *
 * Owns background job orchestration: ingestion scheduling, embedding batch jobs,
 * availability refresh, and job status reporting for operators.
 *
 * Business rules:
 * - All jobs must be bounded, idempotent, and resumable from checkpoint (FR-040)
 * - Exponential backoff with jitter; dead-letter logging for failed items (FR-040)
 * - Jobs must run outside interactive HTTP request handlers (NFR-006)
 * - Operators can inspect job status, counts, coverage, and errors (FR-043)
 * - Free-tier quota must be respected; stop nonessential work if quota exhausted (NFR-007)
 */
