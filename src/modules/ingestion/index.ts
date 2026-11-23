/**
 * ingestion module
 *
 * Owns bulk catalog import, incremental refresh scheduling, ingestion_jobs table
 * management, checkpointing, and idempotent upsert logic.
 *
 * Business rules:
 * - Bulk import must be bounded, idempotent, and resumable from checkpoint (FR-040)
 * - Refresh runs asynchronously; never on interactive HTTP requests (FR-041)
 * - Subscription filter applied by adapter AND by eligibility query (defense in depth)
 * - Season number derived from MOTN array position (index + 1) — documented invariant
 * - Image URL expiry (6–12 months) tracked and refreshed in background (DATA_SOURCE_FEASIBILITY §2.7)
 */

export {
  createJob,
  startJob,
  completeJob,
  failJob,
  updateJobCursor,
  incrementJobCounts,
  getJob,
} from "./jobs";
export type { JobCounts, JobRow } from "./jobs";

export {
  runCatalogIngest,
  BudgetTracker,
  BudgetExhaustedError,
  parseIngestCursor,
  serializeIngestCursor,
  DEFAULT_REQUEST_BUDGET,
} from "./worker";
export type {
  IngestCursor,
  ProviderIngestResult,
  CatalogIngestResult,
} from "./worker";

export { runIncrementalRefresh } from "./refresh";
export type { ProviderRefreshResult, IncrementalRefreshResult } from "./refresh";
