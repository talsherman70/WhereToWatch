/**
 * Incremental refresh worker (M6-C revision).
 *
 * Uses MOTN /changes endpoint to sync only titles that changed since the last
 * successful run. Per-provider, per-change-type calls:
 *   new      → ADDED   : re-fetch observations; ingest full metadata if new title
 *   removed  → REMOVED : mark existing observations UNAVAILABLE
 *   expiring → EXPIRING: re-fetch observations to refresh validUntil
 *
 * Key invariants:
 * - API request consumption is recorded in PostgreSQL BEFORE each HTTP call
 *   (crash-safe; see budget.ts).
 * - Per-provider change-feed watermarks (see watermarks.ts) are advanced only
 *   after ALL change types complete successfully.
 * - The original query window (since) is stored in the job cursor so resumed
 *   pagination uses the same window, not a recomputed one.
 * - New titles discovered via ADDED events are fully ingested (title + availability
 *   metadata) so they become searchable immediately.
 * - 429 responses respect Retry-After headers; 5xx responses retry once after 2s.
 *
 * SPEC FR-041 (incremental refresh, run asynchronously).
 */

import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { MovieOfTheNightAdapter } from "../availability/motn-adapter";
import { V1_PROVIDER_SLUGS } from "../../config/providers";
import type { V1ProviderSlug } from "../../config/providers";
import {
  upsertTitle,
  upsertAvailabilityObservation,
  getTitleIdByExternalId,
  markProviderObservationsUnavailable,
} from "../catalog/upsert";
import {
  createJob,
  startJob,
  completeJob,
  failJob,
  updateJobCursor,
  incrementJobCounts,
  getJob,
} from "./jobs";
import {
  reserveRequest,
  currentBillingMonth,
  type RunType,
} from "./budget";
import {
  getSinceForProvider,
  advanceWatermark,
} from "./watermarks";

// ── Constants ─────────────────────────────────────────────────────────────────

const RATE_LIMIT_DELAY_MS = 500;
const RETRY_DELAY_MS = 2_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MOTN_SOURCE = "movie_of_the_night";

type ChangeTypeFilter = "new" | "removed" | "expiring";
const CHANGE_TYPES: ChangeTypeFilter[] = ["new", "removed", "expiring"];

// ── Cursor stored in ingestion_jobs.cursor ────────────────────────────────────

/**
 * Checkpoint cursor persisted in ingestion_jobs.cursor.
 * Preserves the original query window (since) so resumed pagination
 * uses the SAME since value, not a recomputed one from the watermark.
 */
interface RefreshCursor {
  /** Original since Unix timestamp for this run's query window. */
  since: number;
  /** Which change type we're currently processing. */
  changeType: ChangeTypeFilter;
  /** MOTN pagination cursor within the current page fetch. */
  pageCursor: string | null;
}

function parseRefreshCursor(cursorStr: string | null | undefined): RefreshCursor | null {
  if (!cursorStr) return null;
  try {
    const parsed = JSON.parse(cursorStr) as unknown;
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      "since" in parsed &&
      "changeType" in parsed &&
      typeof (parsed as Record<string, unknown>).since === "number"
    ) {
      const p = parsed as RefreshCursor;
      if (CHANGE_TYPES.includes(p.changeType)) {
        return { since: p.since, changeType: p.changeType, pageCursor: p.pageCursor ?? null };
      }
    }
  } catch {
    // fall through
  }
  return null;
}

function serializeRefreshCursor(c: RefreshCursor): string {
  return JSON.stringify(c);
}

// ── Result types ──────────────────────────────────────────────────────────────

export interface ProviderRefreshResult {
  slug: string;
  jobId: string;
  status: "completed" | "skipped" | "budget_exhausted" | "failed";
  changesProcessed: number;
  titlesUpdated: number;
  titlesMarkedUnavailable: number;
  titlesSkipped: number;
  newTitlesIngested: number;
}

export interface IncrementalRefreshResult {
  results: ProviderRefreshResult[];
  totalRequestsThisRun: number;
  budgetExhausted: boolean;
  stalWatermark: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Extract Retry-After seconds from a MOTN SDK error, if present. */
function extractRetryAfter(err: unknown): number | null {
  if (typeof err !== "object" || err === null) return null;
  const e = err as Record<string, unknown>;
  // Some SDK errors carry statusCode + headers
  const headers = e["headers"] as Record<string, string> | undefined;
  if (headers) {
    const ra = headers["retry-after"] ?? headers["Retry-After"];
    if (ra) {
      const n = parseInt(ra, 10);
      if (!isNaN(n) && n > 0) return n;
    }
  }
  return null;
}

function isRetryableError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const msg = String((err as { message?: string }).message ?? err);
  return (
    msg.includes("429") ||
    msg.includes("500") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504")
  );
}

/**
 * Wraps an async MOTN SDK call with timeout + single retry.
 * Respects Retry-After on 429; falls back to RETRY_DELAY_MS for 5xx.
 *
 * @param fn              - The async MOTN SDK call to execute.
 * @param reserveForRetry - Optional async function called before the retry attempt.
 *   If provided and returns false, the retry is skipped and the original error
 *   is re-thrown. This ensures retries consume budget before the second HTTP call.
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  reserveForRetry?: () => Promise<boolean>,
): Promise<T> {
  const withTimeout = (): Promise<T> => {
    return Promise.race([
      fn(),
      new Promise<T>((_, reject) =>
        setTimeout(
          () => reject(new Error(`MOTN request timed out after ${REQUEST_TIMEOUT_MS}ms`)),
          REQUEST_TIMEOUT_MS,
        ),
      ),
    ]);
  };

  let firstError: unknown;
  try {
    return await withTimeout();
  } catch (err) {
    firstError = err;
    if (!isRetryableError(err)) throw err;
  }

  // Attempt to reserve budget for the retry
  if (reserveForRetry !== undefined) {
    const allowed = await reserveForRetry();
    if (!allowed) throw firstError;
  }

  const retryAfter = extractRetryAfter(firstError);
  const delay = retryAfter != null ? retryAfter * 1000 : RETRY_DELAY_MS;
  await sleep(delay);
  return await withTimeout(); // second attempt; throw on failure
}

// ── Core refresh logic ────────────────────────────────────────────────────────

interface ChangeTypeResult {
  changesProcessed: number;
  titlesUpdated: number;
  titlesMarkedUnavailable: number;
  titlesSkipped: number;
  newTitlesIngested: number;
  budgetExhausted: boolean;
  requestsThisPass: number;
}

async function processChangeType(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  jobId: string,
  slug: V1ProviderSlug,
  changeType: ChangeTypeFilter,
  since: number,
  startPageCursor: string | null,
  providerIdMap: Map<string, string>,
  runType: RunType,
  billingMonth: string,
  log: (msg: string) => void,
): Promise<ChangeTypeResult> {
  let pageCursor: string | null = startPageCursor;
  let changesProcessed = 0;
  let titlesUpdated = 0;
  let titlesMarkedUnavailable = 0;
  let titlesSkipped = 0;
  let newTitlesIngested = 0;
  let requestsThisPass = 0;

  while (true) {
    // Pre-consume budget BEFORE the HTTP call
    const reserved = await reserveRequest(db, jobId, MOTN_SOURCE, runType, billingMonth);
    if (!reserved) {
      await updateJobCursor(
        db,
        jobId,
        serializeRefreshCursor({ since, changeType, pageCursor }),
      );
      return {
        changesProcessed,
        titlesUpdated,
        titlesMarkedUnavailable,
        titlesSkipped,
        newTitlesIngested,
        budgetExhausted: true,
        requestsThisPass,
      };
    }
    requestsThisPass++;

    log(
      `    ${slug}/changes/${changeType} cursor=${pageCursor?.slice(0, 24) ?? "start"}`,
    );

    await sleep(RATE_LIMIT_DELAY_MS);

    const page = await withRetry(
      () => adapter.fetchChanges(slug, since, pageCursor, changeType),
      () => reserveRequest(db, jobId, MOTN_SOURCE, runType, billingMonth),
    );

    for (const change of page.items) {
      changesProcessed++;
      const motnId = change.externalIds.motnId;
      if (!motnId) {
        titlesSkipped++;
        continue;
      }

      if (change.changeType === "REMOVED") {
        const titleId = await getTitleIdByExternalId(db, "motn", motnId);
        if (!titleId) { titlesSkipped++; continue; }
        const providerId = providerIdMap.get(change.providerSlug);
        if (!providerId) { titlesSkipped++; continue; }
        await markProviderObservationsUnavailable(db, titleId, providerId, "IL");
        titlesMarkedUnavailable++;
      } else {
        // ADDED or EXPIRING: re-fetch availability for this title
        let titleId = await getTitleIdByExternalId(db, "motn", motnId);

        if (!titleId && change.changeType === "ADDED") {
          // Title not in DB yet — ingest full metadata
          const fullReserved = await reserveRequest(db, jobId, MOTN_SOURCE, runType, billingMonth);
          if (!fullReserved) {
            await updateJobCursor(
              db,
              jobId,
              serializeRefreshCursor({ since, changeType, pageCursor }),
            );
            return {
              changesProcessed,
              titlesUpdated,
              titlesMarkedUnavailable,
              titlesSkipped,
              newTitlesIngested,
              budgetExhausted: true,
              requestsThisPass,
            };
          }
          requestsThisPass++;
          await sleep(RATE_LIMIT_DELAY_MS);

          try {
            const candidate = await withRetry(
              () => adapter.fetchTitleFull(motnId),
              () => reserveRequest(db, jobId, MOTN_SOURCE, runType, billingMonth),
            );
            if (candidate) {
              titleId = await upsertTitle(db, candidate);
              for (const obs of candidate.observations) {
                await upsertAvailabilityObservation(db, { ...obs, titleId }, providerIdMap);
              }
              newTitlesIngested++;
              log(`    NEW title ingested: motnId=${motnId}`);
            } else {
              titlesSkipped++;
            }
          } catch (err) {
            log(`    WARN: fetchTitleFull(${motnId}) failed: ${String(err)}`);
            titlesSkipped++;
          }
          continue;
        }

        if (!titleId) {
          // EXPIRING but not in DB — skip; next full ingest will catch it
          titlesSkipped++;
          continue;
        }

        // Re-fetch availability observations for existing title
        const obsReserved = await reserveRequest(db, jobId, MOTN_SOURCE, runType, billingMonth);
        if (!obsReserved) {
          await updateJobCursor(
            db,
            jobId,
            serializeRefreshCursor({ since, changeType, pageCursor }),
          );
          return {
            changesProcessed,
            titlesUpdated,
            titlesMarkedUnavailable,
            titlesSkipped,
            newTitlesIngested,
            budgetExhausted: true,
            requestsThisPass,
          };
        }
        requestsThisPass++;
        await sleep(RATE_LIMIT_DELAY_MS);

        try {
          const observations = await withRetry(
            () => adapter.fetchTitleAvailability(motnId, "motn"),
            () => reserveRequest(db, jobId, MOTN_SOURCE, runType, billingMonth),
          );
          for (const obs of observations) {
            await upsertAvailabilityObservation(db, { ...obs, titleId }, providerIdMap);
          }
          if (observations.length > 0) {
            titlesUpdated++;
          } else {
            titlesSkipped++;
          }
        } catch (err) {
          log(`    WARN: fetchTitleAvailability(${motnId}) failed: ${String(err)}`);
          titlesSkipped++;
        }
      }
    }

    await incrementJobCounts(db, jobId, { discoveredCount: page.items.length });

    if (!page.hasMore || page.nextCursor === null) break;
    pageCursor = page.nextCursor;
  }

  return {
    changesProcessed,
    titlesUpdated,
    titlesMarkedUnavailable,
    titlesSkipped,
    newTitlesIngested,
    budgetExhausted: false,
    requestsThisPass,
  };
}

async function runProviderRefresh(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  slug: V1ProviderSlug,
  providerIdMap: Map<string, string>,
  runType: RunType,
  billingMonth: string,
  log: (msg: string) => void,
): Promise<ProviderRefreshResult & { staleWatermark: boolean; requestsThisRun: number }> {
  const idempotencyKey = `refresh_v1_${slug}_${todayKey()}`;

  // Determine safe since timestamp from watermark or ingestion history
  const sinceResult = await getSinceForProvider(db, MOTN_SOURCE, slug);
  if (sinceResult.staleWarning) {
    log(
      `${slug}: watermark is older than ${30} days (source: ${sinceResult.source}). ` +
        `MOTN /changes cannot cover this gap. A full re-ingest is required.`,
    );
    return {
      slug,
      jobId: "",
      status: "failed",
      changesProcessed: 0,
      titlesUpdated: 0,
      titlesMarkedUnavailable: 0,
      titlesSkipped: 0,
      newTitlesIngested: 0,
      staleWatermark: true,
      requestsThisRun: 0,
    };
  }

  const since = sinceResult.since;
  // Record run start BEFORE any API calls — used as watermark after success
  const runStartTime = new Date();

  const job = await createJob(db, {
    jobType: "incremental_refresh",
    source: MOTN_SOURCE,
    idempotencyKey,
  });

  if (job.status === "COMPLETED") {
    log(`${slug}: refresh already completed today (job ${job.id}) — skipping`);
    return {
      slug,
      jobId: job.id,
      status: "skipped",
      changesProcessed: job.discoveredCount,
      titlesUpdated: job.ingestedCount,
      titlesMarkedUnavailable: 0,
      titlesSkipped: job.skippedCount,
      newTitlesIngested: 0,
      staleWatermark: false,
      requestsThisRun: 0,
    };
  }

  log(
    `${slug}: starting refresh job ${job.id} ` +
      `(since: ${new Date(since * 1000).toISOString()}, source: ${sinceResult.source})`,
  );
  await startJob(db, job.id);

  // Determine resume point from job cursor (preserves original since)
  const savedCursor = parseRefreshCursor(job.cursor);
  const resumeChangeType = savedCursor?.changeType ?? "new";
  const resumePageCursor = savedCursor?.pageCursor ?? null;
  const sinceFinal = savedCursor?.since ?? since;

  let totalChanges = 0;
  let totalUpdated = 0;
  let totalUnavailable = 0;
  let totalSkipped = 0;
  let totalNew = 0;
  let totalRequestsThisRun = 0;

  try {
    // Process change types starting from resume point
    const startIdx = CHANGE_TYPES.indexOf(resumeChangeType);
    for (let i = startIdx; i < CHANGE_TYPES.length; i++) {
      const changeType = CHANGE_TYPES[i]!;
      const startCursor = i === startIdx ? resumePageCursor : null;

      log(`  ${slug}: processing ${changeType} changes`);
      const result = await processChangeType(
        db,
        adapter,
        job.id,
        slug,
        changeType,
        sinceFinal,
        startCursor,
        providerIdMap,
        runType,
        billingMonth,
        log,
      );
      totalChanges += result.changesProcessed;
      totalUpdated += result.titlesUpdated;
      totalUnavailable += result.titlesMarkedUnavailable;
      totalSkipped += result.titlesSkipped;
      totalNew += result.newTitlesIngested;
      totalRequestsThisRun += result.requestsThisPass;

      if (result.budgetExhausted) {
        await failJob(db, job.id, new Error(`Budget exhausted during ${changeType} changes`));
        return {
          slug,
          jobId: job.id,
          status: "budget_exhausted",
          changesProcessed: totalChanges,
          titlesUpdated: totalUpdated,
          titlesMarkedUnavailable: totalUnavailable,
          titlesSkipped: totalSkipped,
          newTitlesIngested: totalNew,
          staleWatermark: false,
          requestsThisRun: totalRequestsThisRun,
        };
      }
    }

    await completeJob(db, job.id, {
      discoveredCount: totalChanges,
      ingestedCount: totalUpdated + totalNew,
      skippedCount: totalSkipped,
    });

    // Advance watermark only after ALL change types complete successfully.
    // Pass sinceFinal as sinceDate so coverage_since is set to the earliest
    // change-feed window start, bounding which observations can be 'monitored'.
    await advanceWatermark(db, MOTN_SOURCE, slug, runStartTime, new Date(sinceFinal * 1000));
    log(`${slug}: refresh complete ✓ (watermark advanced to ${runStartTime.toISOString()})`);

    return {
      slug,
      jobId: job.id,
      status: "completed",
      changesProcessed: totalChanges,
      titlesUpdated: totalUpdated,
      titlesMarkedUnavailable: totalUnavailable,
      titlesSkipped: totalSkipped,
      newTitlesIngested: totalNew,
      staleWatermark: false,
      requestsThisRun: totalRequestsThisRun,
    };
  } catch (err) {
    await failJob(db, job.id, err);
    log(`${slug}: refresh FAILED — ${String(err)}`);
    const finalJob = await getJob(db, job.id);
    return {
      slug,
      jobId: job.id,
      status: "failed",
      changesProcessed: finalJob?.discoveredCount ?? 0,
      titlesUpdated: finalJob?.ingestedCount ?? 0,
      titlesMarkedUnavailable: 0,
      titlesSkipped: finalJob?.skippedCount ?? 0,
      newTitlesIngested: 0,
      staleWatermark: false,
      requestsThisRun: totalRequestsThisRun,
    };
  }
}

/**
 * Staleness sweep: transitions availability_observations from VERIFIED to STALE
 * when valid_until has passed. Runs before the change-feed pass so the refresh
 * can re-verify expiring records.
 *
 * Returns the number of observations transitioned.
 */
export async function runStalenessSweep(db: Db, log: (msg: string) => void = console.log): Promise<number> {
  const result = await db.execute<{ id: string }>(sql`
    UPDATE availability_observations
    SET    status     = 'STALE',
           updated_at = now()
    WHERE  status         = 'VERIFIED'
      AND  explicit_expiry = TRUE
      AND  valid_until < now()
    RETURNING id
  `);
  const count = result.length;
  if (count > 0) {
    log(`Staleness sweep: ${count} observations transitioned VERIFIED → STALE`);
  }
  return count;
}

/**
 * Run incremental refresh for all V1 providers.
 *
 * Providers are processed sequentially. If the monthly budget is exhausted
 * mid-run, remaining providers are skipped (their existing data is untouched).
 * Re-running the next day picks up where the idempotency key left off.
 */
export async function runIncrementalRefresh(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  providerIdMap: Map<string, string>,
  runType: RunType = "auto",
  billingMonth: string = currentBillingMonth(),
  log: (msg: string) => void = console.log,
): Promise<IncrementalRefreshResult> {
  const results: ProviderRefreshResult[] = [];
  let budgetExhausted = false;
  let staleWatermark = false;
  let totalRequestsThisRun = 0;

  for (const slug of V1_PROVIDER_SLUGS) {
    if (budgetExhausted) {
      log(`Skipping ${slug}: budget exhausted`);
      results.push({
        slug,
        jobId: "",
        status: "budget_exhausted",
        changesProcessed: 0,
        titlesUpdated: 0,
        titlesMarkedUnavailable: 0,
        titlesSkipped: 0,
        newTitlesIngested: 0,
      });
      continue;
    }

    const result = await runProviderRefresh(
      db,
      adapter,
      slug,
      providerIdMap,
      runType,
      billingMonth,
      log,
    );
    const { staleWatermark: sw, requestsThisRun, ...publicResult } = result;
    results.push(publicResult);
    totalRequestsThisRun += requestsThisRun;

    if (result.status === "budget_exhausted") budgetExhausted = true;
    if (sw) staleWatermark = true;
  }

  return {
    results,
    totalRequestsThisRun,
    budgetExhausted,
    stalWatermark: staleWatermark,
  };
}
