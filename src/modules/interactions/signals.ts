/**
 * Preference signal computation for the recommendation engine (Checkpoint D).
 *
 * Signals are derived exclusively from user_ratings and user_title_states —
 * tables that are written regardless of tracking_consent. This means signal
 * quality is preserved even when a user has opted out of interaction event
 * tracking.
 *
 * Signal weights (approved M5 design):
 *   5★ → +1.00  (strong positive)
 *   4★ → +0.75  (positive)
 *   3★ →  0.00  (neutral — excluded from both vectors)
 *   2★ → −0.50  (negative)
 *   1★ → −0.50  (negative)
 *   watchlisted (no rating) → +0.50
 *   watched only (no rating, not watchlisted) → +0.30
 *
 * Precedence when a title has multiple signals:
 *   rating > watchlisted > watched-only
 *
 * Warm start threshold: at least WARM_START_MIN_SIGNALS titles must have a
 * non-zero weight (|weight| > 0) before we compute a personalized taste vector.
 * Below this threshold the recommendation engine falls back to cold-start.
 */

import { and, eq } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { userRatings, userTitleStates } from "../../lib/db/schema";

// ── Constants ────────────────────────────────────────────────────────────────

export const WARM_START_MIN_SIGNALS = 3;

export const SIGNAL_WEIGHTS = {
  stars5: 1.0,
  stars4: 0.75,
  stars3: 0.0,
  stars2: -0.5,
  stars1: -0.5,
  watchlisted: 0.5,
  watchedOnly: 0.3,
} as const;

/** Maps a 1-5 star integer to its signal weight. */
export function starsToWeight(stars: number): number {
  if (stars === 5) return SIGNAL_WEIGHTS.stars5;
  if (stars === 4) return SIGNAL_WEIGHTS.stars4;
  if (stars === 3) return SIGNAL_WEIGHTS.stars3;
  if (stars === 2) return SIGNAL_WEIGHTS.stars2;
  if (stars === 1) return SIGNAL_WEIGHTS.stars1;
  return 0;
}

// ── Types ────────────────────────────────────────────────────────────────────

export type SignalSource = "rating" | "watchlisted" | "watched_only";

export interface PreferenceSignal {
  titleId: string;
  weight: number;
  source: SignalSource;
}

export interface PreferenceSignals {
  /** Signals with weight > 0 (sorted by weight desc). */
  positive: PreferenceSignal[];
  /** Signals with weight < 0 (sorted by weight asc). */
  negative: PreferenceSignal[];
  /**
   * Whether enough non-zero signals exist to compute a personalized taste vector.
   * When false, the recommendation engine should fall back to cold-start.
   */
  isWarm: boolean;
  /** Total non-zero signals (positive + negative). */
  totalSignals: number;
}

// ── computePreferenceSignals ─────────────────────────────────────────────────

/**
 * Aggregates preference signals for a user from their ratings and title states.
 *
 * Returns deduplicated signals; for a title that is both rated AND watchlisted,
 * the rating takes precedence (more explicit signal).
 */
export async function computePreferenceSignals(
  db: Db,
  userId: string,
): Promise<PreferenceSignals> {
  // Parallel fetch ratings and title states
  const [ratingRows, stateRows] = await Promise.all([
    db
      .select({
        titleId: userRatings.titleId,
        stars: userRatings.stars,
      })
      .from(userRatings)
      .where(eq(userRatings.userId, userId)),
    db
      .select({
        titleId: userTitleStates.titleId,
        watchlisted: userTitleStates.watchlisted,
        watched: userTitleStates.watched,
      })
      .from(userTitleStates)
      .where(
        and(
          eq(userTitleStates.userId, userId),
          // Only fetch rows that actually represent a positive state
          // (hidden-only rows with no watchlist/watched are irrelevant for signals)
        ),
      ),
  ]);

  // Build signal map: titleId → PreferenceSignal
  // Rating takes precedence over watchlist/watched
  const signalMap = new Map<string, PreferenceSignal>();

  for (const r of ratingRows) {
    const weight = starsToWeight(r.stars);
    if (weight === 0) continue; // 3-star neutral — skip
    signalMap.set(r.titleId, { titleId: r.titleId, weight, source: "rating" });
  }

  // Apply watchlist/watched only where no rating signal exists
  for (const s of stateRows) {
    if (signalMap.has(s.titleId)) continue; // rating takes precedence

    if (s.watchlisted) {
      signalMap.set(s.titleId, {
        titleId: s.titleId,
        weight: SIGNAL_WEIGHTS.watchlisted,
        source: "watchlisted",
      });
    } else if (s.watched) {
      signalMap.set(s.titleId, {
        titleId: s.titleId,
        weight: SIGNAL_WEIGHTS.watchedOnly,
        source: "watched_only",
      });
    }
  }

  const all = Array.from(signalMap.values());
  const positive = all
    .filter((s) => s.weight > 0)
    .sort((a, b) => b.weight - a.weight);
  const negative = all
    .filter((s) => s.weight < 0)
    .sort((a, b) => a.weight - b.weight);

  const totalSignals = all.length;
  const isWarm = totalSignals >= WARM_START_MIN_SIGNALS;

  return { positive, negative, isWarm, totalSignals };
}
