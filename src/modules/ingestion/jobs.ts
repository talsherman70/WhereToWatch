/**
 * Ingestion job management.
 *
 * Provides create/start/complete/fail/checkpoint operations on the
 * ingestion_jobs table. The actual import logic (bounded concurrency,
 * API calls) lives in the ingestion worker (Milestone 2B).
 *
 * All operations are idempotent where possible:
 * - createJob uses idempotency_key to prevent duplicate job rows.
 * - updateJobCursor is safe to retry after a checkpoint write failure.
 *
 * SPEC FR-040, FR-043.
 */

import { eq, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { ingestionJobs } from "../../lib/db/schema";

// ── Types ────────────────────────────────────────────────────────────────────

export interface JobCounts {
  discoveredCount?: number;
  ingestedCount?: number;
  skippedCount?: number;
  failedCount?: number;
}

export type JobRow = typeof ingestionJobs.$inferSelect;

// ── Job lifecycle ─────────────────────────────────────────────────────────────

/**
 * Create a new ingestion job. If a job with the same idempotency_key already
 * exists, return that existing row without creating a duplicate.
 */
export async function createJob(
  db: Db,
  params: {
    jobType: string;
    source: "movie_of_the_night" | "tmdb_watch_providers";
    idempotencyKey?: string;
  },
): Promise<JobRow> {
  if (params.idempotencyKey) {
    const existing = await db
      .select()
      .from(ingestionJobs)
      .where(eq(ingestionJobs.idempotencyKey, params.idempotencyKey))
      .limit(1);
    if (existing[0]) return existing[0];
  }

  const rows = await db
    .insert(ingestionJobs)
    .values({
      jobType: params.jobType,
      source: params.source,
      idempotencyKey: params.idempotencyKey ?? null,
      status: "PENDING",
    })
    .returning();

  return rows[0]!;
}

/**
 * Transition a job to RUNNING, increment attempt counter, and record start time.
 */
export async function startJob(db: Db, jobId: string): Promise<void> {
  await db
    .update(ingestionJobs)
    .set({
      status: "RUNNING",
      attempts: sql`${ingestionJobs.attempts} + 1`,
      startedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(ingestionJobs.id, jobId));
}

/**
 * Transition a job to COMPLETED with final counts.
 */
export async function completeJob(
  db: Db,
  jobId: string,
  counts: JobCounts = {},
): Promise<void> {
  await db
    .update(ingestionJobs)
    .set({
      status: "COMPLETED",
      completedAt: new Date(),
      updatedAt: new Date(),
      ...(counts.discoveredCount !== undefined && {
        discoveredCount: counts.discoveredCount,
      }),
      ...(counts.ingestedCount !== undefined && {
        ingestedCount: counts.ingestedCount,
      }),
      ...(counts.skippedCount !== undefined && {
        skippedCount: counts.skippedCount,
      }),
      ...(counts.failedCount !== undefined && {
        failedCount: counts.failedCount,
      }),
    })
    .where(eq(ingestionJobs.id, jobId));
}

/**
 * Transition a job to FAILED and record the error summary.
 */
export async function failJob(
  db: Db,
  jobId: string,
  error: unknown,
): Promise<void> {
  const errorSummary =
    error instanceof Error ? error.message : String(error);
  await db
    .update(ingestionJobs)
    .set({
      status: "FAILED",
      errorSummary,
      updatedAt: new Date(),
    })
    .where(eq(ingestionJobs.id, jobId));
}

/**
 * Persist the current pagination cursor/checkpoint.
 * Call after each successfully processed page to enable resume on restart.
 */
export async function updateJobCursor(
  db: Db,
  jobId: string,
  cursor: string | null,
): Promise<void> {
  await db
    .update(ingestionJobs)
    .set({ cursor, updatedAt: new Date() })
    .where(eq(ingestionJobs.id, jobId));
}

/**
 * Atomically increment job count fields using parameterized SQL expressions.
 * Safe for concurrent updates within the same job run.
 */
export async function incrementJobCounts(
  db: Db,
  jobId: string,
  delta: JobCounts,
): Promise<void> {
  const hasAny =
    delta.discoveredCount ||
    delta.ingestedCount ||
    delta.skippedCount ||
    delta.failedCount;
  if (!hasAny) return;

  await db
    .update(ingestionJobs)
    .set({
      updatedAt: new Date(),
      ...(delta.discoveredCount && {
        discoveredCount: sql`${ingestionJobs.discoveredCount} + ${delta.discoveredCount}`,
      }),
      ...(delta.ingestedCount && {
        ingestedCount: sql`${ingestionJobs.ingestedCount} + ${delta.ingestedCount}`,
      }),
      ...(delta.skippedCount && {
        skippedCount: sql`${ingestionJobs.skippedCount} + ${delta.skippedCount}`,
      }),
      ...(delta.failedCount && {
        failedCount: sql`${ingestionJobs.failedCount} + ${delta.failedCount}`,
      }),
    })
    .where(eq(ingestionJobs.id, jobId));
}

/**
 * Fetch a single job by ID.
 */
export async function getJob(db: Db, jobId: string): Promise<JobRow | null> {
  const rows = await db
    .select()
    .from(ingestionJobs)
    .where(eq(ingestionJobs.id, jobId))
    .limit(1);
  return rows[0] ?? null;
}
