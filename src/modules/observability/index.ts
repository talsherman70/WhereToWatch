/**
 * observability module
 *
 * Owns structured logging, job metrics, API latency/error tracking,
 * ingestion/embedding counters, and cost monitoring.
 *
 * Business rules:
 * - No sensitive payloads (tokens, user queries, PII) in default logs (NFR-008)
 * - Structured logs with context (job ID, provider, country, request ID) (NFR-008)
 * - Alert on free-tier quota thresholds before overage (NFR-007)
 * - Job metrics: discovered, ingested, skipped, failed counts per provider (FR-043)
 */
