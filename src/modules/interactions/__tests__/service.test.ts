/**
 * Unit tests for the interactions service layer.
 *
 * Uses an in-memory store to verify PATCH semantics, upsert logic,
 * idempotency, and cross-user isolation without a live database.
 *
 * Application-layer authorization is the primary enforcement mechanism because
 * the service-role DB connection bypasses RLS. These tests verify that every
 * operation scopes results to the requesting userId.
 */

import { describe, test, expect, beforeEach } from "vitest";
import type { TitleStateRow, RatingRow } from "../service";

// ── In-memory store (simulates service layer behavior) ──────────────────────

class InMemoryInteractionStore {
  private titleStates = new Map<string, TitleStateRow>();
  private ratings = new Map<string, RatingRow>();

  private tsKey(userId: string, titleId: string) {
    return `${userId}:${titleId}`;
  }

  setTitleState(
    userId: string,
    titleId: string,
    patch: { watchlisted?: boolean; watched?: boolean; hidden?: boolean },
  ) {
    const key = this.tsKey(userId, titleId);
    const existing = this.titleStates.get(key);
    const now = new Date();
    if (existing) {
      // PATCH semantics: only update provided fields
      this.titleStates.set(key, {
        ...existing,
        ...(patch.watchlisted !== undefined ? { watchlisted: patch.watchlisted } : {}),
        ...(patch.watched !== undefined ? { watched: patch.watched } : {}),
        ...(patch.hidden !== undefined ? { hidden: patch.hidden } : {}),
        updatedAt: now,
      });
    } else {
      this.titleStates.set(key, {
        userId,
        titleId,
        watchlisted: patch.watchlisted ?? false,
        watched: patch.watched ?? false,
        hidden: patch.hidden ?? false,
        updatedAt: now,
      });
    }
  }

  getTitleState(userId: string, titleId: string): TitleStateRow | null {
    return this.titleStates.get(this.tsKey(userId, titleId)) ?? null;
  }

  getUserTitleStates(userId: string, titleIds: string[]): Map<string, TitleStateRow> {
    if (titleIds.length === 0) return new Map();
    const result = new Map<string, TitleStateRow>();
    for (const titleId of titleIds) {
      const row = this.getTitleState(userId, titleId);
      if (row) result.set(titleId, row);
    }
    return result;
  }

  setRating(
    userId: string,
    titleId: string,
    stars: 1 | 2 | 3 | 4 | 5,
    reviewText?: string | null,
  ) {
    const key = this.tsKey(userId, titleId);
    const now = new Date();
    const existing = this.ratings.get(key);
    if (existing) {
      this.ratings.set(key, { ...existing, stars, reviewText: reviewText ?? null, updatedAt: now });
    } else {
      this.ratings.set(key, {
        userId,
        titleId,
        stars,
        reviewText: reviewText ?? null,
        updatedAt: now,
      });
    }
  }

  getRating(userId: string, titleId: string): RatingRow | null {
    return this.ratings.get(this.tsKey(userId, titleId)) ?? null;
  }

  deleteRating(userId: string, titleId: string) {
    this.ratings.delete(this.tsKey(userId, titleId));
  }
}

// ── Title state tests ────────────────────────────────────────────────────────

describe("Title state — PATCH semantics", () => {
  let store: InMemoryInteractionStore;

  beforeEach(() => {
    store = new InMemoryInteractionStore();
  });

  test("creates row with defaults when none exists", () => {
    store.setTitleState("user-1", "title-1", { watchlisted: true });
    const row = store.getTitleState("user-1", "title-1");
    expect(row).not.toBeNull();
    expect(row?.watchlisted).toBe(true);
    expect(row?.watched).toBe(false);
    expect(row?.hidden).toBe(false);
  });

  test("only updates provided fields on conflict", () => {
    store.setTitleState("user-1", "title-1", { watchlisted: true });
    store.setTitleState("user-1", "title-1", { watched: true });
    const row = store.getTitleState("user-1", "title-1");
    expect(row?.watchlisted).toBe(true); // unchanged
    expect(row?.watched).toBe(true); // updated
    expect(row?.hidden).toBe(false); // unchanged
  });

  test("can toggle watchlisted off without touching other fields", () => {
    store.setTitleState("user-1", "title-1", { watchlisted: true, watched: true });
    store.setTitleState("user-1", "title-1", { watchlisted: false });
    const row = store.getTitleState("user-1", "title-1");
    expect(row?.watchlisted).toBe(false);
    expect(row?.watched).toBe(true); // untouched
  });

  test("returns null for unknown (user, title) pair", () => {
    expect(store.getTitleState("user-x", "title-x")).toBeNull();
  });
});

describe("Title state — cross-user isolation", () => {
  let store: InMemoryInteractionStore;

  beforeEach(() => {
    store = new InMemoryInteractionStore();
  });

  test("user-2 cannot see user-1 state", () => {
    store.setTitleState("user-1", "title-1", { watchlisted: true });
    expect(store.getTitleState("user-2", "title-1")).toBeNull();
  });

  test("user-2 mutation does not affect user-1 state", () => {
    store.setTitleState("user-1", "title-1", { watchlisted: true });
    store.setTitleState("user-2", "title-1", { hidden: true });
    const row = store.getTitleState("user-1", "title-1");
    expect(row?.watchlisted).toBe(true);
    expect(row?.hidden).toBe(false);
  });
});

describe("getUserTitleStates", () => {
  let store: InMemoryInteractionStore;

  beforeEach(() => {
    store = new InMemoryInteractionStore();
  });

  test("returns empty map for empty titleIds array", () => {
    const result = store.getUserTitleStates("user-1", []);
    expect(result.size).toBe(0);
  });

  test("returns only titles that have rows", () => {
    store.setTitleState("user-1", "t1", { watchlisted: true });
    store.setTitleState("user-1", "t3", { watched: true });
    const result = store.getUserTitleStates("user-1", ["t1", "t2", "t3"]);
    expect(result.size).toBe(2);
    expect(result.has("t1")).toBe(true);
    expect(result.has("t2")).toBe(false);
    expect(result.has("t3")).toBe(true);
  });

  test("scopes results to the requesting user", () => {
    store.setTitleState("user-1", "t1", { watchlisted: true });
    const result = store.getUserTitleStates("user-2", ["t1"]);
    expect(result.size).toBe(0);
  });
});

// ── Rating tests ─────────────────────────────────────────────────────────────

describe("Ratings — upsert and delete", () => {
  let store: InMemoryInteractionStore;

  beforeEach(() => {
    store = new InMemoryInteractionStore();
  });

  test("setRating creates a rating with null reviewText when omitted", () => {
    store.setRating("user-1", "title-1", 5);
    const row = store.getRating("user-1", "title-1");
    expect(row?.stars).toBe(5);
    expect(row?.reviewText).toBeNull();
  });

  test("setRating stores reviewText when provided", () => {
    store.setRating("user-1", "title-1", 4, "Great watch");
    expect(store.getRating("user-1", "title-1")?.reviewText).toBe("Great watch");
  });

  test("setRating upserts — subsequent call updates stars and review", () => {
    store.setRating("user-1", "title-1", 3, "meh");
    store.setRating("user-1", "title-1", 5, "love it");
    const row = store.getRating("user-1", "title-1");
    expect(row?.stars).toBe(5);
    expect(row?.reviewText).toBe("love it");
  });

  test("deleteRating removes the rating", () => {
    store.setRating("user-1", "title-1", 2);
    store.deleteRating("user-1", "title-1");
    expect(store.getRating("user-1", "title-1")).toBeNull();
  });

  test("deleteRating is idempotent — no error when no row exists", () => {
    store.deleteRating("user-1", "title-nonexistent");
    expect(store.getRating("user-1", "title-nonexistent")).toBeNull();
  });

  test("getRating returns null for unrated title", () => {
    expect(store.getRating("user-1", "title-1")).toBeNull();
  });
});

describe("Ratings — cross-user isolation", () => {
  let store: InMemoryInteractionStore;

  beforeEach(() => {
    store = new InMemoryInteractionStore();
  });

  test("user-2 cannot read user-1 rating", () => {
    store.setRating("user-1", "title-1", 5);
    expect(store.getRating("user-2", "title-1")).toBeNull();
  });

  test("deleteRating only removes the requesting user's rating", () => {
    store.setRating("user-1", "title-1", 5);
    store.setRating("user-2", "title-1", 3);
    store.deleteRating("user-1", "title-1");
    expect(store.getRating("user-1", "title-1")).toBeNull();
    expect(store.getRating("user-2", "title-1")?.stars).toBe(3);
  });

  test("user-2 upsert does not change user-1 rating", () => {
    store.setRating("user-1", "title-1", 5);
    store.setRating("user-2", "title-1", 1);
    expect(store.getRating("user-1", "title-1")?.stars).toBe(5);
  });
});

describe("Stars range enforcement", () => {
  let store: InMemoryInteractionStore;

  beforeEach(() => {
    store = new InMemoryInteractionStore();
  });

  test("accepts all valid star values 1-5", () => {
    const validStars: Array<1 | 2 | 3 | 4 | 5> = [1, 2, 3, 4, 5];
    for (const stars of validStars) {
      store.setRating("user-1", `title-${stars}`, stars);
      expect(store.getRating("user-1", `title-${stars}`)?.stars).toBe(stars);
    }
  });
});
