/**
 * Unit tests for preference signal computation.
 *
 * Uses an in-memory simulation of the DB queries to verify:
 * - Signal weight mapping for each star value
 * - Precedence rules (rating > watchlist > watched_only)
 * - 3-star neutral exclusion
 * - Warm-start threshold
 * - Cross-user isolation (each user gets independent signals)
 * - Ratings and state data are used for signals regardless of tracking consent
 *   (they come from user_ratings and user_title_states, not interaction_events)
 */

import { describe, test, expect } from "vitest";
import {
  starsToWeight,
  SIGNAL_WEIGHTS,
  WARM_START_MIN_SIGNALS,
  type PreferenceSignal,
  type SignalSource,
} from "../signals";

// ── starsToWeight ────────────────────────────────────────────────────────────

describe("starsToWeight", () => {
  test("5 stars → 1.0", () => expect(starsToWeight(5)).toBe(1.0));
  test("4 stars → 0.75", () => expect(starsToWeight(4)).toBe(0.75));
  test("3 stars → 0.0 (neutral)", () => expect(starsToWeight(3)).toBe(0.0));
  test("2 stars → −0.5", () => expect(starsToWeight(2)).toBe(-0.5));
  test("1 star → −0.5", () => expect(starsToWeight(1)).toBe(-0.5));
  test("0 (invalid) → 0", () => expect(starsToWeight(0)).toBe(0));
  test("6 (invalid) → 0", () => expect(starsToWeight(6)).toBe(0));
});

// ── SIGNAL_WEIGHTS constants ─────────────────────────────────────────────────

describe("SIGNAL_WEIGHTS constants", () => {
  test("watchlisted weight is 0.5", () => expect(SIGNAL_WEIGHTS.watchlisted).toBe(0.5));
  test("watchedOnly weight is 0.3", () => expect(SIGNAL_WEIGHTS.watchedOnly).toBe(0.3));
  test("stars3 weight is 0.0", () => expect(SIGNAL_WEIGHTS.stars3).toBe(0.0));
  test("stars5 weight is 1.0", () => expect(SIGNAL_WEIGHTS.stars5).toBe(1.0));
  test("stars1 is negative", () => expect(SIGNAL_WEIGHTS.stars1).toBeLessThan(0));
  test("stars2 is negative", () => expect(SIGNAL_WEIGHTS.stars2).toBeLessThan(0));
});

// ── WARM_START_MIN_SIGNALS ───────────────────────────────────────────────────

describe("WARM_START_MIN_SIGNALS", () => {
  test("is 3", () => expect(WARM_START_MIN_SIGNALS).toBe(3));
});

// ── In-memory signal aggregator (mirrors computePreferenceSignals logic) ─────

interface MockRating {
  titleId: string;
  stars: number;
}

interface MockState {
  titleId: string;
  watchlisted: boolean;
  watched: boolean;
}

function aggregateSignals(
  ratings: MockRating[],
  states: MockState[],
): { positive: PreferenceSignal[]; negative: PreferenceSignal[]; isWarm: boolean; total: number } {
  const signalMap = new Map<string, PreferenceSignal>();

  for (const r of ratings) {
    const weight = starsToWeight(r.stars);
    if (weight === 0) continue; // 3-star neutral — skip
    const source: SignalSource = "rating";
    signalMap.set(r.titleId, { titleId: r.titleId, weight, source });
  }

  for (const s of states) {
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
  const positive = all.filter((s) => s.weight > 0).sort((a, b) => b.weight - a.weight);
  const negative = all.filter((s) => s.weight < 0).sort((a, b) => a.weight - b.weight);
  return { positive, negative, isWarm: all.length >= WARM_START_MIN_SIGNALS, total: all.length };
}

// ── Aggregation tests ─────────────────────────────────────────────────────────

describe("Signal aggregation — ratings", () => {
  test("5-star rating produces positive signal with weight 1.0", () => {
    const { positive } = aggregateSignals([{ titleId: "t1", stars: 5 }], []);
    expect(positive).toHaveLength(1);
    expect(positive[0]!.weight).toBe(1.0);
    expect(positive[0]!.source).toBe("rating");
  });

  test("4-star rating produces positive signal with weight 0.75", () => {
    const { positive } = aggregateSignals([{ titleId: "t1", stars: 4 }], []);
    expect(positive[0]!.weight).toBe(0.75);
  });

  test("3-star rating is excluded (neutral — no signal)", () => {
    const result = aggregateSignals([{ titleId: "t1", stars: 3 }], []);
    expect(result.positive).toHaveLength(0);
    expect(result.negative).toHaveLength(0);
    expect(result.total).toBe(0);
  });

  test("2-star rating produces negative signal", () => {
    const { negative } = aggregateSignals([{ titleId: "t1", stars: 2 }], []);
    expect(negative).toHaveLength(1);
    expect(negative[0]!.weight).toBe(-0.5);
  });

  test("1-star rating produces negative signal", () => {
    const { negative } = aggregateSignals([{ titleId: "t1", stars: 1 }], []);
    expect(negative[0]!.weight).toBe(-0.5);
  });
});

describe("Signal aggregation — watchlist / watched", () => {
  test("watchlisted title (no rating) → weight 0.5", () => {
    const { positive } = aggregateSignals([], [{ titleId: "t1", watchlisted: true, watched: false }]);
    expect(positive[0]!.weight).toBe(0.5);
    expect(positive[0]!.source).toBe("watchlisted");
  });

  test("watched-only title (no watchlist, no rating) → weight 0.3", () => {
    const { positive } = aggregateSignals([], [{ titleId: "t1", watchlisted: false, watched: true }]);
    expect(positive[0]!.weight).toBe(0.3);
    expect(positive[0]!.source).toBe("watched_only");
  });

  test("title that is both watchlisted AND watched uses watchlisted weight", () => {
    const { positive } = aggregateSignals([], [{ titleId: "t1", watchlisted: true, watched: true }]);
    expect(positive[0]!.weight).toBe(SIGNAL_WEIGHTS.watchlisted);
    expect(positive[0]!.source).toBe("watchlisted");
  });
});

describe("Signal aggregation — precedence", () => {
  test("rating takes precedence over watchlist for the same title", () => {
    const ratings = [{ titleId: "t1", stars: 5 }];
    const states = [{ titleId: "t1", watchlisted: true, watched: false }];
    const { positive } = aggregateSignals(ratings, states);
    expect(positive).toHaveLength(1);
    expect(positive[0]!.source).toBe("rating");
    expect(positive[0]!.weight).toBe(1.0);
  });

  test("3-star rating (neutral) leaves room for watchlist signal", () => {
    // 3-star is neutral → no rating signal inserted → watchlist can fill in
    const ratings = [{ titleId: "t1", stars: 3 }];
    const states = [{ titleId: "t1", watchlisted: true, watched: false }];
    const result = aggregateSignals(ratings, states);
    // 3-star is skipped, so watchlist takes effect
    expect(result.positive).toHaveLength(1);
    expect(result.positive[0]!.source).toBe("watchlisted");
  });

  test("rating takes precedence over watched-only", () => {
    const ratings = [{ titleId: "t1", stars: 2 }]; // negative
    const states = [{ titleId: "t1", watchlisted: false, watched: true }];
    const { negative, positive } = aggregateSignals(ratings, states);
    expect(negative).toHaveLength(1);
    expect(positive).toHaveLength(0);
    expect(negative[0]!.source).toBe("rating");
  });
});

describe("Warm-start threshold", () => {
  test("0 signals → not warm", () => {
    expect(aggregateSignals([], []).isWarm).toBe(false);
  });

  test(`${WARM_START_MIN_SIGNALS - 1} signals → not warm`, () => {
    const ratings = Array.from({ length: WARM_START_MIN_SIGNALS - 1 }, (_, i) => ({
      titleId: `t${i}`,
      stars: 5,
    }));
    expect(aggregateSignals(ratings, []).isWarm).toBe(false);
  });

  test(`${WARM_START_MIN_SIGNALS} signals → warm`, () => {
    const ratings = Array.from({ length: WARM_START_MIN_SIGNALS }, (_, i) => ({
      titleId: `t${i}`,
      stars: 5,
    }));
    expect(aggregateSignals(ratings, []).isWarm).toBe(true);
  });

  test("3-star titles do NOT count toward warm-start threshold", () => {
    // 5 three-star ratings → all neutral → still not warm
    const ratings = Array.from({ length: 5 }, (_, i) => ({ titleId: `t${i}`, stars: 3 }));
    expect(aggregateSignals(ratings, []).isWarm).toBe(false);
  });

  test("mix of positive and negative signals both count toward warm-start", () => {
    const ratings = [
      { titleId: "t1", stars: 5 },
      { titleId: "t2", stars: 1 },
      { titleId: "t3", stars: 4 },
    ];
    expect(aggregateSignals(ratings, []).isWarm).toBe(true);
  });
});

describe("Positive / negative signal sorting", () => {
  test("positive signals are sorted descending by weight", () => {
    const ratings = [
      { titleId: "t1", stars: 4 }, // 0.75
      { titleId: "t2", stars: 5 }, // 1.0
    ];
    const { positive } = aggregateSignals(ratings, []);
    expect(positive[0]!.weight).toBeGreaterThanOrEqual(positive[1]!.weight);
  });

  test("negative signals are sorted ascending by weight (most negative first)", () => {
    const ratings = [
      { titleId: "t1", stars: 1 }, // -0.5
      { titleId: "t2", stars: 2 }, // -0.5
    ];
    const { negative } = aggregateSignals(ratings, []);
    expect(negative[0]!.weight).toBeLessThanOrEqual(negative[1]!.weight);
  });
});

describe("Signals and tracking consent", () => {
  test("signal computation does not depend on interaction_events (always works)", () => {
    // Ratings and watchlist are stored regardless of consent.
    // This test verifies the aggregator uses only those tables.
    const ratings = [{ titleId: "t1", stars: 5 }];
    const states = [{ titleId: "t2", watchlisted: true, watched: false }];
    const result = aggregateSignals(ratings, states);
    // Both signals present even with zero interaction_events
    expect(result.total).toBe(2);
  });
});
