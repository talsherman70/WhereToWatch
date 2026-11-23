/**
 * Unit tests for interaction event definitions and validation logic.
 *
 * Tests event type registry, payload schema validation per event type,
 * titleId requirement enforcement, and that raw query text cannot be
 * submitted via the search_performed event.
 *
 * Consent enforcement and DB-level isolation are tested via mock in
 * events-consent.test.ts; rate limiting is tested in rate-limiter.test.ts.
 */

import { describe, test, expect } from "vitest";
import {
  EVENT_TYPES,
  TITLE_SCOPED_EVENTS,
  eventPayloadSchemas,
  incomingEventSchema,
  type EventType,
} from "../events";

// ── Event type registry ──────────────────────────────────────────────────────

describe("EVENT_TYPES registry", () => {
  test("contains the expected 11 event types", () => {
    expect(EVENT_TYPES).toHaveLength(11);
  });

  test("includes all title-state event types", () => {
    const stateful: EventType[] = [
      "title_view",
      "title_watchlist_add",
      "title_watchlist_remove",
      "title_watched",
      "title_unwatched",
      "title_hidden",
      "title_unhidden",
      "title_rated",
      "title_rating_deleted",
    ];
    for (const e of stateful) {
      expect(EVENT_TYPES).toContain(e);
    }
  });

  test("includes search_performed and recommendation_click", () => {
    expect(EVENT_TYPES).toContain("search_performed");
    expect(EVENT_TYPES).toContain("recommendation_click");
  });
});

describe("TITLE_SCOPED_EVENTS", () => {
  test("search_performed is NOT title-scoped", () => {
    expect(TITLE_SCOPED_EVENTS.has("search_performed")).toBe(false);
  });

  test("title_view IS title-scoped", () => {
    expect(TITLE_SCOPED_EVENTS.has("title_view")).toBe(true);
  });

  test("recommendation_click IS title-scoped", () => {
    expect(TITLE_SCOPED_EVENTS.has("recommendation_click")).toBe(true);
  });
});

// ── Payload schemas ──────────────────────────────────────────────────────────

describe("eventPayloadSchemas — empty-payload events", () => {
  const emptyEvents: EventType[] = [
    "title_view",
    "title_watchlist_add",
    "title_watchlist_remove",
    "title_watched",
    "title_unwatched",
    "title_hidden",
    "title_unhidden",
    "title_rating_deleted",
  ];

  for (const eventType of emptyEvents) {
    test(`${eventType} accepts empty object`, () => {
      expect(eventPayloadSchemas[eventType].safeParse({}).success).toBe(true);
    });

    test(`${eventType} rejects extra fields (strict)`, () => {
      expect(eventPayloadSchemas[eventType].safeParse({ extra: "field" }).success).toBe(false);
    });
  }
});

describe("eventPayloadSchemas — title_rated", () => {
  test("accepts valid stars 1-5", () => {
    for (const stars of [1, 2, 3, 4, 5] as const) {
      expect(eventPayloadSchemas.title_rated.safeParse({ stars }).success).toBe(true);
    }
  });

  test("rejects stars 0", () => {
    expect(eventPayloadSchemas.title_rated.safeParse({ stars: 0 }).success).toBe(false);
  });

  test("rejects stars 6", () => {
    expect(eventPayloadSchemas.title_rated.safeParse({ stars: 6 }).success).toBe(false);
  });

  test("rejects missing stars", () => {
    expect(eventPayloadSchemas.title_rated.safeParse({}).success).toBe(false);
  });

  test("rejects extra fields (strict)", () => {
    expect(eventPayloadSchemas.title_rated.safeParse({ stars: 5, raw: "text" }).success).toBe(
      false,
    );
  });
});

describe("eventPayloadSchemas — search_performed", () => {
  test("accepts valid metadata payload", () => {
    const result = eventPayloadSchemas.search_performed.safeParse({
      queryLength: 12,
      searchMode: "HYBRID",
      resultCount: 5,
    });
    expect(result.success).toBe(true);
  });

  test("accepts LEXICAL searchMode", () => {
    expect(
      eventPayloadSchemas.search_performed.safeParse({
        queryLength: 5,
        searchMode: "LEXICAL",
        resultCount: 0,
      }).success,
    ).toBe(true);
  });

  test("rejects if queryText or rawQuery field is present (privacy rule)", () => {
    // The schema is strict — any extra field is rejected
    expect(
      eventPayloadSchemas.search_performed.safeParse({
        queryLength: 10,
        searchMode: "LEXICAL",
        resultCount: 2,
        queryText: "dark thriller", // must be rejected
      }).success,
    ).toBe(false);
  });

  test("rejects invalid searchMode", () => {
    expect(
      eventPayloadSchemas.search_performed.safeParse({
        queryLength: 5,
        searchMode: "SEMANTIC",
        resultCount: 0,
      }).success,
    ).toBe(false);
  });

  test("rejects queryLength of 0", () => {
    expect(
      eventPayloadSchemas.search_performed.safeParse({
        queryLength: 0,
        searchMode: "LEXICAL",
        resultCount: 0,
      }).success,
    ).toBe(false);
  });

  test("rejects queryLength > 500", () => {
    expect(
      eventPayloadSchemas.search_performed.safeParse({
        queryLength: 501,
        searchMode: "LEXICAL",
        resultCount: 0,
      }).success,
    ).toBe(false);
  });
});

describe("eventPayloadSchemas — recommendation_click", () => {
  test("accepts valid section and rank", () => {
    expect(
      eventPayloadSchemas.recommendation_click.safeParse({
        section: "because_you_liked",
        rank: 3,
      }).success,
    ).toBe(true);
  });

  test("rejects rank of 0", () => {
    expect(
      eventPayloadSchemas.recommendation_click.safeParse({
        section: "trending",
        rank: 0,
      }).success,
    ).toBe(false);
  });

  test("rejects rank > 100", () => {
    expect(
      eventPayloadSchemas.recommendation_click.safeParse({
        section: "trending",
        rank: 101,
      }).success,
    ).toBe(false);
  });

  test("rejects section longer than 64 chars", () => {
    expect(
      eventPayloadSchemas.recommendation_click.safeParse({
        section: "x".repeat(65),
        rank: 1,
      }).success,
    ).toBe(false);
  });
});

// ── incomingEventSchema (top-level route validation) ─────────────────────────

describe("incomingEventSchema", () => {
  test("accepts valid title_view with titleId", () => {
    const result = incomingEventSchema.safeParse({
      eventType: "title_view",
      titleId: "00000000-0000-0000-0000-000000000001",
      payload: {},
    });
    expect(result.success).toBe(true);
  });

  test("rejects title_view without titleId", () => {
    const result = incomingEventSchema.safeParse({
      eventType: "title_view",
      payload: {},
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.flatten())).toContain("titleId");
  });

  test("accepts search_performed without titleId", () => {
    const result = incomingEventSchema.safeParse({
      eventType: "search_performed",
      payload: { queryLength: 8, searchMode: "LEXICAL", resultCount: 10 },
    });
    expect(result.success).toBe(true);
  });

  test("rejects unknown event type", () => {
    const result = incomingEventSchema.safeParse({
      eventType: "pageview_legacy",
      payload: {},
    });
    expect(result.success).toBe(false);
  });

  test("rejects title_rated with invalid stars in payload", () => {
    const result = incomingEventSchema.safeParse({
      eventType: "title_rated",
      titleId: "00000000-0000-0000-0000-000000000001",
      payload: { stars: 7 },
    });
    expect(result.success).toBe(false);
  });

  test("rejects titleId that is not a valid UUID", () => {
    const result = incomingEventSchema.safeParse({
      eventType: "title_view",
      titleId: "not-a-uuid",
      payload: {},
    });
    expect(result.success).toBe(false);
  });

  test("accepts missing payload (defaults to empty)", () => {
    const result = incomingEventSchema.safeParse({
      eventType: "title_watchlist_add",
      titleId: "00000000-0000-0000-0000-000000000001",
    });
    expect(result.success).toBe(true);
  });
});
