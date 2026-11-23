/**
 * Taste vector computation for personalized recommendations (Checkpoint D).
 *
 * Computes a weighted average of title embeddings for a user's positive and
 * negative preference signals, then L2-normalizes the result. The resulting
 * vectors are used as ANN query vectors in the recommendation engine.
 *
 * SPEC FR-030, FR-031: personalization is content-based and grounded in
 * embeddings derived from titles the user explicitly rated or watchlisted.
 */

import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { MODEL_ID } from "../search/embeddings";
import {
  computePreferenceSignals,
  type SignalSource,
} from "../interactions/signals";

// ── Constants ──────────────────────────────────────────────────────────────

export const TASTE_VECTOR_MIN_SOURCES = 2;
export const EMBEDDING_DIMENSIONS = 512;

// ── Types ──────────────────────────────────────────────────────────────────

export interface TasteVectors {
  /** L2-normalized positive taste vector (or null if insufficient data). */
  positive: number[] | null;
  /** L2-normalized negative taste vector (or null if none). */
  negative: number[] | null;
  /** ID of the highest-weight positive-signaled title that had an embedding. */
  anchorTitleId: string | null;
  /** Display name of the anchor title. */
  anchorTitleName: string | null;
  /** Weight of the anchor signal (for explanation copy). */
  anchorWeight: number;
  /** Source of the anchor signal ("rating" | "watchlisted" | "watched_only"). */
  anchorSource: SignalSource | null;
  /** Number of positive-signal titles that contributed embeddings. */
  sourceCount: number;
  /** True when sourceCount >= TASTE_VECTOR_MIN_SOURCES. */
  isWarm: boolean;
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * L2-normalizes a vector. Returns null if the norm is too small (zero vector).
 */
export function l2Normalize(v: number[]): number[] | null {
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  if (norm < 1e-9) return null;
  return v.map((x) => x / norm);
}

/**
 * Computes a weighted average of vectors.
 * Uses Math.abs(weight) so negative signals contribute magnitude to repulsion vector.
 */
function weightedAverage(
  items: Array<{ weight: number; embedding: number[] }>,
): number[] | null {
  if (items.length === 0) return null;

  const firstItem = items[0];
  if (!firstItem) return null;

  const dim = firstItem.embedding.length;
  const acc = new Array<number>(dim).fill(0);
  let totalWeight = 0;

  for (const { weight, embedding } of items) {
    const w = Math.abs(weight);
    for (let i = 0; i < dim; i++) {
      const val = embedding[i];
      if (val !== undefined) {
        acc[i] = (acc[i] ?? 0) + w * val;
      }
    }
    totalWeight += w;
  }

  if (totalWeight < 1e-12) return null;
  return acc.map((v) => v / totalWeight);
}

// ── computeTasteVectors ─────────────────────────────────────────────────────

/**
 * Computes L2-normalized taste vectors for a user based on their ratings
 * and watchlist state.
 *
 * Returns null vectors if there are no positive signals or insufficient
 * embedding coverage.
 */
export async function computeTasteVectors(
  db: Db,
  userId: string,
): Promise<TasteVectors> {
  const empty: TasteVectors = {
    positive: null,
    negative: null,
    anchorTitleId: null,
    anchorTitleName: null,
    anchorWeight: 0,
    anchorSource: null,
    sourceCount: 0,
    isWarm: false,
  };

  const signals = await computePreferenceSignals(db, userId);

  if (signals.positive.length === 0) return empty;

  // Collect all title IDs we need embeddings for
  const allSignalTitleIds = [
    ...signals.positive.map((s) => s.titleId),
    ...signals.negative.map((s) => s.titleId),
  ];

  if (allSignalTitleIds.length === 0) return empty;

  const titleIdArray = `{${allSignalTitleIds.join(",")}}`;

  // Fetch embeddings for all signalled titles in one query
  const embeddingRows = await db.execute<{
    title_id: string;
    embedding: string;
    canonical_title: string;
  }>(sql`
    SELECT te.title_id, te.embedding::text, t.canonical_title
    FROM title_embeddings te
    JOIN titles t ON t.id = te.title_id
    WHERE te.model_id = ${MODEL_ID}
      AND te.embedding IS NOT NULL
      AND te.title_id = ANY(${titleIdArray}::uuid[])
  `);

  // Build a map of titleId → { embedding, canonicalTitle }
  const embeddingMap = new Map<
    string,
    { embedding: number[]; canonicalTitle: string }
  >();
  for (const row of embeddingRows as Array<{
    title_id: string;
    embedding: string;
    canonical_title: string;
  }>) {
    // Parse "[f1,f2,...]" format from postgres
    const embedding = row.embedding
      .slice(1, -1)
      .split(",")
      .map(Number);
    embeddingMap.set(row.title_id, {
      embedding,
      canonicalTitle: row.canonical_title,
    });
  }

  // ── Positive vector ──────────────────────────────────────────────────────
  const positiveItems: Array<{ weight: number; embedding: number[] }> = [];
  let anchorTitleId: string | null = null;
  let anchorTitleName: string | null = null;
  let anchorWeight = 0;
  let anchorSource: SignalSource | null = null;

  for (const signal of signals.positive) {
    const data = embeddingMap.get(signal.titleId);
    if (!data) continue;

    positiveItems.push({ weight: signal.weight, embedding: data.embedding });

    // Anchor = highest-weight positive signal with an embedding
    // signals.positive is sorted by weight desc, so the first match is the anchor
    if (anchorTitleId === null) {
      anchorTitleId = signal.titleId;
      anchorTitleName = data.canonicalTitle;
      anchorWeight = signal.weight;
      anchorSource = signal.source;
    }
  }

  const sourceCount = positiveItems.length;
  const isWarm = sourceCount >= TASTE_VECTOR_MIN_SOURCES;

  if (sourceCount === 0) return empty;

  const posAvg = weightedAverage(positiveItems);
  const positive = posAvg ? l2Normalize(posAvg) : null;

  if (!positive) return empty;

  // ── Negative vector ──────────────────────────────────────────────────────
  let negative: number[] | null = null;

  if (signals.negative.length > 0) {
    const negativeItems: Array<{ weight: number; embedding: number[] }> = [];
    for (const signal of signals.negative) {
      const data = embeddingMap.get(signal.titleId);
      if (!data) continue;
      negativeItems.push({ weight: signal.weight, embedding: data.embedding });
    }
    if (negativeItems.length > 0) {
      const negAvg = weightedAverage(negativeItems);
      negative = negAvg ? l2Normalize(negAvg) : null;
    }
  }

  return {
    positive,
    negative,
    anchorTitleId,
    anchorTitleName,
    anchorWeight,
    anchorSource,
    sourceCount,
    isWarm,
  };
}
