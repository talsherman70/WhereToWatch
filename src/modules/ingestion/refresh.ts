/**
 * Incremental refresh worker.
 *
 * Uses the MOTN /changes endpoint to sync only titles that changed since the
 * last run. Far more efficient than full re-enumeration (~120–600 req/month).
 *
 * Per-provider, per-change-type calls (MOTN /changes supports one type per request):
 *   new      → ADDED   : re-fetch observations; upsert if title already in DB
 *   removed  → REMOVED : mark existing observations UNAVAILABLE
 *   expiring → EXPIRING: re-fetch observations to refresh validUntil
 *
 * Note on new titles from ADDED changes: if the title doesn't exist in our DB
 * yet, it is skipped here — it will be picked up by the next full re-ingest.
 * This keeps the refresh bounded without requiring full title metadata fetches.
 *
 * SPEC FR-041 (incremental refresh, run asynchronously, not on HTTP requests).
 */

import type { Db } from "../../lib/db";
import { MovieOfTheNightAdapter } from "../availability/motn-adapter";
import { V1_PROVIDER_SLUGS } from "../../config/providers";
import type { V1ProviderSlug } from "../../config/providers";
import {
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
import { BudgetTracker } from "./worker";

// ── Constants ─────────────────────────────────────────────────────────────────

const RATE_LIMIT_DELAY_MS = 500;

type ChangeTypeFilter = "new" | "removed" | "expiring";
const CHANGE_TYPES: ChangeTypeFilter[] = ["new", "removed", "expiring"];

// ── Result types ──────────────────────────────────────────────────────────────

export interface ProviderRefreshResult {
  slug: string;
  jobId: string;
  status: "completed" | "skipped" | "budget_exhausted" | "failed";
  changesProcessed: number;
  titlesUpdated: number;
  titlesMarkedUnavailable: number;
  titlesSkipped: number;
}

export interface IncrementalRefreshResult {
  results: ProviderRefreshResult[];
  totalRequests: number;
  budgetExhausted: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function todayKey(): string {
  const now = new Date();
  return now.toISOString().slice(0, 10);
}

// ── Core refresh logic ────────────────────────────────────────────────────────

async function processChangeType(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  jobId: string,
  slug: V1ProviderSlug,
  changeType: ChangeTypeFilter,
  since: number,
  providerIdMap: Map<string, string>,
  budget: BudgetTracker,
  log: (msg: string) => void,
): Promise<{
  changesProcessed: number;
  titlesUpdated: number;
  titlesMarkedUnavailable: number;
  titlesSkipped: number;
  budgetExhausted: boolean;
}> {
  let pageCursor: string | null = null;
  let changesProcessed = 0;
  let titlesUpdated = 0;
  let titlesMarkedUnavailable = 0;
  let titlesSkipped = 0;

  while (true) {
    if (!budget.canRequest()) {
      await updateJobCursor(db, jobId, JSON.stringify({ changeType, pageCursor }));
      return {
        changesProcessed,
        titlesUpdated,
        titlesMarkedUnavailable,
        titlesSkipped,
        budgetExhausted: true,
      };
    }

    budget.recordRequest();
    log(
      `    ${slug}/changes/${changeType} cursor=${pageCursor?.slice(0, 24) ?? "start"} ` +
        `[req ${budget.used}/${budget.used + budget.remaining}]`,
    );

    await sleep(RATE_LIMIT_DELAY_MS);

    const page = await adapter.fetchChanges(slug, since, pageCursor, changeType);

    for (const change of page.items) {
      changesProcessed++;
      const motnId = change.externalIds.motnId;
      if (!motnId) {
        titlesSkipped++;
        continue;
      }

      if (change.changeType === "REMOVED") {
        // Mark existing observations as UNAVAILABLE
        const titleId = await getTitleIdByExternalId(db, "motn", motnId);
        if (!titleId) {
          titlesSkipped++;
          continue;
        }
        const providerId = providerIdMap.get(change.providerSlug);
        if (!providerId) {
          titlesSkipped++;
          continue;
        }
        await markProviderObservationsUnavailable(db, titleId, providerId, "IL");
        titlesMarkedUnavailable++;
      } else {
        // ADDED or EXPIRING: re-fetch availability for this title
        const titleId = await getTitleIdByExternalId(db, "motn", motnId);
        if (!titleId) {
          // Title not in our DB yet — skip; will be caught on next full re-ingest
          titlesSkipped++;
          continue;
        }

        if (!budget.canRequest()) {
          await updateJobCursor(db, jobId, JSON.stringify({ changeType, pageCursor }));
          return {
            changesProcessed,
            titlesUpdated,
            titlesMarkedUnavailable,
            titlesSkipped,
            budgetExhausted: true,
          };
        }

        budget.recordRequest();
        await sleep(RATE_LIMIT_DELAY_MS);

        try {
          const observations = await adapter.fetchTitleAvailability(motnId, "motn");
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
    budgetExhausted: false,
  };
}

async function runProviderRefresh(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  slug: V1ProviderSlug,
  providerIdMap: Map<string, string>,
  budget: BudgetTracker,
  since: number,
  log: (msg: string) => void,
): Promise<ProviderRefreshResult> {
  const idempotencyKey = `refresh_v1_${slug}_${todayKey()}`;

  const job = await createJob(db, {
    jobType: "incremental_refresh",
    source: "movie_of_the_night",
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
    };
  }

  log(`${slug}: starting refresh job ${job.id} (since: ${new Date(since * 1000).toISOString()})`);
  await startJob(db, job.id);

  let totalChanges = 0;
  let totalUpdated = 0;
  let totalUnavailable = 0;
  let totalSkipped = 0;

  try {
    for (const changeType of CHANGE_TYPES) {
      log(`  ${slug}: processing ${changeType} changes`);
      const result = await processChangeType(
        db,
        adapter,
        job.id,
        slug,
        changeType,
        since,
        providerIdMap,
        budget,
        log,
      );
      totalChanges += result.changesProcessed;
      totalUpdated += result.titlesUpdated;
      totalUnavailable += result.titlesMarkedUnavailable;
      totalSkipped += result.titlesSkipped;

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
        };
      }
    }

    await completeJob(db, job.id, {
      discoveredCount: totalChanges,
      ingestedCount: totalUpdated,
      skippedCount: totalSkipped,
    });
    log(`${slug}: refresh complete ✓`);
    return {
      slug,
      jobId: job.id,
      status: "completed",
      changesProcessed: totalChanges,
      titlesUpdated: totalUpdated,
      titlesMarkedUnavailable: totalUnavailable,
      titlesSkipped: totalSkipped,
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
    };
  }
}

/**
 * Run incremental refresh for all V1 providers.
 *
 * @param since - Unix timestamp (seconds) to fetch changes from.
 *   Defaults to 25 hours ago to cover any drift in the previous run.
 */
export async function runIncrementalRefresh(
  db: Db,
  adapter: MovieOfTheNightAdapter,
  providerIdMap: Map<string, string>,
  budget: BudgetTracker,
  since?: number,
  log: (msg: string) => void = console.log,
): Promise<IncrementalRefreshResult> {
  const sinceTs = since ?? Math.floor(Date.now() / 1000) - 25 * 3600;
  const results: ProviderRefreshResult[] = [];
  let budgetExhausted = false;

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
      });
      continue;
    }

    const result = await runProviderRefresh(
      db,
      adapter,
      slug,
      providerIdMap,
      budget,
      sinceTs,
      log,
    );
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
