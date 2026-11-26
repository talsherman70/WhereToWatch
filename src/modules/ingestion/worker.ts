/**
 * Catalog ingestion worker.
 *
 * Performs bounded, idempotent, resumable bulk catalog ingestion from
 * MovieOfTheNightAdapter for all V1 providers in Israel.
 *
 * Key invariants:
 * - BudgetTracker enforces a hard request ceiling (default 700).
 * - Each provider run is an independent job scoped to the current calendar month.
 * - Cursors are checkpointed after each page; resume is safe after any failure.
 * - Subscription filter is applied by motn-mapper (defense layer 1) and
 *   checked here (defense layer 2: skip candidates with zero subscription observations).
 * - Rate limiting: 500 ms between API calls (~2 req/s — conservative for undocumented limits).
 *
 * SPEC FR-040 (bounded, idempotent, resumable).
 */

import type { Db } from "../../lib/db";
import { MovieOfTheNightAdapter } from "../availability/motn-adapter";
import { V1_PROVIDER_SLUGS } from "../../config/providers";
import type { V1ProviderSlug } from "../../config/providers";
import type { EnrichedCandidate } from "../availability/motn-mapper";
import { upsertTitle, upsertAvailabilityObservation } from "../catalog/upsert";
import {
  createJob,
  startJob,
  completeJob,
  failJob,
  updateJobCursor,
  incrementJobCounts,
  getJob,
} from "./jobs";

// ── Constants ─────────────────────────────────────────────────────────────────

export const DEFAULT_REQUEST_BUDGET = 700;
/** Conservative delay between API calls (2 req/s). MOTN rate limits are undocumented. */
const RATE_LIMIT_DELAY_MS = 500;
/** Number of titles within one page processed concurrently. Each title is independent. */
const TITLE_CONCURRENCY = 5;

// ── Budget tracking ───────────────────────────────────────────────────────────

export class BudgetExhaustedError extends Error {
  constructor(
    public readonly used: number,
    public readonly limit: number,
  ) {
    super(
      `API budget exhausted: ${used}/${limit} requests used. ` +
        `Checkpoint saved — re-run the script to continue from last page.`,
    );
    this.name = "BudgetExhaustedError";
  }
}

export class BudgetTracker {
  private _used: number;

  /**
   * Optional async function that atomically reserves one request from a
   * persistent (DB-backed) budget. When set, tryRecord() delegates to this
   * function instead of the in-memory counter.
   */
  asyncConsume?: () => Promise<boolean>;

  constructor(
    initialUsed: number,
    private readonly limit: number,
  ) {
    this._used = initialUsed;
  }

  get used(): number {
    return this._used;
  }

  get remaining(): number {
    return Math.max(0, this.limit - this._used);
  }

  /** Returns true when at least one more request can be made. */
  canRequest(): boolean {
    return this._used < this.limit;
  }

  /** Record one request against the budget. Caller must check canRequest() first. */
  recordRequest(): void {
    this._used++;
  }

  /**
   * Atomically record one request against the budget.
   *
   * If asyncConsume is set, delegates to it (DB-backed, MVCC-safe).
   * Otherwise falls back to the in-memory counter (canRequest + recordRequest).
   *
   * Returns true if the request was reserved; false if the budget is exhausted.
   */
  async tryRecord(): Promise<boolean> {
    if (this.asyncConsume !== undefined) {
      return this.asyncConsume();
    }
    if (this.canRequest()) {
      this.recordRequest();
      return true;
    }
    return false;
  }
}

// ── Cursor ────────────────────────────────────────────────────────────────────

/**
 * Checkpoint cursor stored in ingestion_jobs.cursor.
 * Encoded as JSON; designed for safe partial-read on restart.
 */
export interface IngestCursor {
  phase: "MOVIE" | "SERIES";
  pageCursor: string | null;
}

export function parseIngestCursor(cursorStr: string | null | undefined): IngestCursor {
  if (!cursorStr) return { phase: "MOVIE", pageCursor: null };
  try {
    const parsed = JSON.parse(cursorStr) as unknown;
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      "phase" in parsed &&
      ((parsed as { phase: unknown }).phase === "MOVIE" ||
        (parsed as { phase: unknown }).phase === "SERIES")
    ) {
      const p = parsed as { phase: "MOVIE" | "SERIES"; pageCursor?: unknown };
      return {
        phase: p.phase,
        pageCursor: typeof p.pageCursor === "string" ? p.pageCursor : null,
      };
    }
  } catch {
    // Fall through to default on malformed JSON
  }
  return { phase: "MOVIE", pageCursor: null };
}

export function serializeIngestCursor(cursor: IngestCursor): string {
  return JSON.stringify(cursor);
}

// ── Result types ──────────────────────────────────────────────────────────────

export interface ProviderIngestResult {
  slug: string;
  jobId: string;
  /**
   * completed         — all pages processed successfully
   * skipped           — job was already COMPLETED (idempotent re-run)
   * budget_exhausted  — hit the request limit; checkpoint saved for resume
   * failed            — unexpected error; job marked FAILED
   */
  status: "completed" | "skipped" | "budget_exhausted" | "failed";
  discovered: number;
  ingested: number;
  skipped: number;
  failed: number;
}

export interface CatalogIngestResult {
  results: ProviderIngestResult[];
  totalRequests: number;
  budgetExhausted: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Returns the current month as YYYY-MM for idempotency key scoping. */
function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

// ── Core ingest logic ─────────────────────────────────────────────────────────

interface ShowTypeResult {
  discovered: number;
  ingested: number;
  skipped: number;
  failed: number;
  budgetExhausted: boolean;
}

/**
 * Enumerate and upsert all titles of one show type for one provider.
 * Checkpoints the cursor after each page. Returns early with budgetExhausted=true
 * if the budget is reached; the checkpoint is saved before returning.
 */
async function ingestShowType(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  jobId: string,
  slug: V1ProviderSlug,
  showType: "MOVIE" | "SERIES",
  startCursor: string | null,
  providerIdMap: Map<string, string>,
  budget: BudgetTracker,
  log: (msg: string) => void,
): Promise<ShowTypeResult> {
  let pageCursor = startCursor;
  let discovered = 0;
  let ingested = 0;
  let skipped = 0;
  let failed = 0;

  while (true) {
    const allowed = await budget.tryRecord();
    if (!allowed) {
      await updateJobCursor(
        db,
        jobId,
        serializeIngestCursor({ phase: showType, pageCursor }),
      );
      return { discovered, ingested, skipped, failed, budgetExhausted: true };
    }

    log(
      `    ${slug}/${showType} cursor=${pageCursor?.slice(0, 24) ?? "start"} ` +
        `[req ${budget.used}/${budget.used + budget.remaining}]`,
    );

    // Rate-limit delay before each call
    await sleep(RATE_LIMIT_DELAY_MS);

    const page = await adapter.enumerateCatalog(slug, showType, pageCursor);

    discovered += page.items.length;
    await incrementJobCounts(db, jobId, { discoveredCount: page.items.length });

    // Process titles in concurrent batches (TITLE_CONCURRENCY at a time).
    // Each title's upsert is independent, so concurrent access is safe.
    // All DB upserts use ON CONFLICT DO UPDATE/NOTHING, making them idempotent.
    const candidates = page.items as EnrichedCandidate[];
    for (let i = 0; i < candidates.length; i += TITLE_CONCURRENCY) {
      const batch = candidates.slice(i, i + TITLE_CONCURRENCY);

      const outcomes = await Promise.allSettled(
        batch.map(async (candidate) => {
          // Defense-in-depth layer 2: skip titles with no subscription observations
          if (candidate.observations.length === 0) return "skipped" as const;

          const titleId = await upsertTitle(db, candidate);
          for (const obs of candidate.observations) {
            await upsertAvailabilityObservation(db, { ...obs, titleId }, providerIdMap);
          }
          return "ingested" as const;
        }),
      );

      let batchIngested = 0;
      let batchSkipped = 0;
      let batchFailed = 0;
      for (let oi = 0; oi < outcomes.length; oi++) {
        const outcome = outcomes[oi];
        const candidate = batch[oi];
        if (outcome?.status === "fulfilled") {
          if (outcome.value === "ingested") batchIngested++;
          else batchSkipped++;
        } else {
          batchFailed++;
          log(
            `    WARN: failed to upsert "${candidate?.title ?? "unknown"}": ${String(outcome?.reason)}`,
          );
        }
      }

      ingested += batchIngested;
      skipped += batchSkipped;
      failed += batchFailed;
      await incrementJobCounts(db, jobId, {
        ingestedCount: batchIngested,
        skippedCount: batchSkipped,
        failedCount: batchFailed,
      });
    }

    if (!page.hasMore || page.nextCursor === null) break;

    pageCursor = page.nextCursor;
    // Save checkpoint after each successful page
    await updateJobCursor(
      db,
      jobId,
      serializeIngestCursor({ phase: showType, pageCursor }),
    );
  }

  return { discovered, ingested, skipped, failed, budgetExhausted: false };
}

async function runProviderIngest(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  slug: V1ProviderSlug,
  providerIdMap: Map<string, string>,
  budget: BudgetTracker,
  log: (msg: string) => void,
): Promise<ProviderIngestResult> {
  const idempotencyKey = `initial_ingest_v1_${slug}_${currentMonthKey()}`;

  const job = await createJob(db, {
    jobType: "initial_catalog_ingest",
    source: "movie_of_the_night",
    idempotencyKey,
  });

  // Idempotent: skip providers already completed this month
  if (job.status === "COMPLETED") {
    log(`${slug}: already completed (job ${job.id}) — skipping`);
    return {
      slug,
      jobId: job.id,
      status: "skipped",
      discovered: job.discoveredCount,
      ingested: job.ingestedCount,
      skipped: job.skippedCount,
      failed: job.failedCount,
    };
  }

  log(`${slug}: starting job ${job.id} (prev status: ${job.status})`);
  await startJob(db, job.id);

  // Resume from saved cursor (supports restart after budget exhaustion or failure)
  const cursor = parseIngestCursor(job.cursor);

  try {
    // ── MOVIE phase ──────────────────────────────────────────────────────────
    if (cursor.phase === "MOVIE") {
      log(`  ${slug}: MOVIE phase (from: ${cursor.pageCursor ?? "start"})`);
      const result = await ingestShowType(
        db,
        adapter,
        job.id,
        slug,
        "MOVIE",
        cursor.pageCursor,
        providerIdMap,
        budget,
        log,
      );
      if (result.budgetExhausted) {
        await failJob(
          db,
          job.id,
          new Error("Budget exhausted in MOVIE phase; checkpoint saved for resume"),
        );
        const finalJob = await getJob(db, job.id);
        return {
          slug,
          jobId: job.id,
          status: "budget_exhausted",
          discovered: finalJob?.discoveredCount ?? 0,
          ingested: finalJob?.ingestedCount ?? 0,
          skipped: finalJob?.skippedCount ?? 0,
          failed: finalJob?.failedCount ?? 0,
        };
      }
      // Transition checkpoint: SERIES phase starts from the beginning
      await updateJobCursor(
        db,
        job.id,
        serializeIngestCursor({ phase: "SERIES", pageCursor: null }),
      );
    }

    // ── SERIES phase ─────────────────────────────────────────────────────────
    const seriesStartCursor = cursor.phase === "SERIES" ? cursor.pageCursor : null;
    log(`  ${slug}: SERIES phase (from: ${seriesStartCursor ?? "start"})`);
    const result = await ingestShowType(
      db,
      adapter,
      job.id,
      slug,
      "SERIES",
      seriesStartCursor,
      providerIdMap,
      budget,
      log,
    );
    if (result.budgetExhausted) {
      await failJob(
        db,
        job.id,
        new Error("Budget exhausted in SERIES phase; checkpoint saved for resume"),
      );
      const finalJob = await getJob(db, job.id);
      return {
        slug,
        jobId: job.id,
        status: "budget_exhausted",
        discovered: finalJob?.discoveredCount ?? 0,
        ingested: finalJob?.ingestedCount ?? 0,
        skipped: finalJob?.skippedCount ?? 0,
        failed: finalJob?.failedCount ?? 0,
      };
    }

    await completeJob(db, job.id);
    const finalJob = await getJob(db, job.id);
    log(`${slug}: completed ✓`);
    return {
      slug,
      jobId: job.id,
      status: "completed",
      discovered: finalJob?.discoveredCount ?? 0,
      ingested: finalJob?.ingestedCount ?? 0,
      skipped: finalJob?.skippedCount ?? 0,
      failed: finalJob?.failedCount ?? 0,
    };
  } catch (err) {
    await failJob(db, job.id, err);
    log(`${slug}: FAILED — ${String(err)}`);
    const finalJob = await getJob(db, job.id);
    return {
      slug,
      jobId: job.id,
      status: "failed",
      discovered: finalJob?.discoveredCount ?? 0,
      ingested: finalJob?.ingestedCount ?? 0,
      skipped: finalJob?.skippedCount ?? 0,
      failed: finalJob?.failedCount ?? 0,
    };
  }
}

/**
 * Run the initial catalog ingestion for all V1 providers.
 *
 * Processes providers sequentially (netflix → prime → apple → hbo).
 * Stops early if the budget is exhausted; remaining providers are skipped.
 * Re-running after a stop resumes from the last checkpoint.
 */
export async function runCatalogIngest(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  providerIdMap: Map<string, string>,
  budget: BudgetTracker,
  log: (msg: string) => void = console.log,
): Promise<CatalogIngestResult> {
  const results: ProviderIngestResult[] = [];
  let budgetExhausted = false;

  for (const slug of V1_PROVIDER_SLUGS) {
    if (budgetExhausted) {
      log(`Skipping ${slug}: budget exhausted`);
      results.push({
        slug,
        jobId: "",
        status: "budget_exhausted",
        discovered: 0,
        ingested: 0,
        skipped: 0,
        failed: 0,
      });
      continue;
    }

    const result = await runProviderIngest(db, adapter, slug, providerIdMap, budget, log);
    results.push(result);

    if (result.status === "budget_exhausted") {
      budgetExhausted = true;
    }
  }

  return {
    results,
    totalRequests: budget.used,
    budgetExhausted,
  };
}
