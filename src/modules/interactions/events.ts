/**
 * Interaction event definitions, payload schemas, and recording logic.
 *
 * Recording rules:
 * - Requires authenticated userId; guest events are blocked until an explicit
 *   guest-consent mechanism exists (Checkpoint C requirement 3).
 * - Checks profiles.tracking_consent before every insert; if false the call is
 *   a no-op (ratings and state writes are unaffected — they use separate tables).
 * - title_view events are deduplicated per (userId, titleId) with a 1-hour
 *   in-process cooldown to prevent noisy re-visits.
 * - search_performed payloads store only { queryLength, searchMode, resultCount }.
 *   Raw query text is never written to this table (NFR-002).
 * - All writes include the authenticated userId from the session; it is never
 *   accepted from the request body.
 */

import { z } from "zod";
import { eq } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { interactionEvents, profiles } from "../../lib/db/schema";

// ── Event type registry ──────────────────────────────────────────────────────

export const EVENT_TYPES = [
  "title_view",
  "title_watchlist_add",
  "title_watchlist_remove",
  "title_watched",
  "title_unwatched",
  "title_hidden",
  "title_unhidden",
  "title_rated",
  "title_rating_deleted",
  "search_performed",
  "recommendation_click",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/** Set of event types that require a titleId. */
export const TITLE_SCOPED_EVENTS = new Set<EventType>([
  "title_view",
  "title_watchlist_add",
  "title_watchlist_remove",
  "title_watched",
  "title_unwatched",
  "title_hidden",
  "title_unhidden",
  "title_rated",
  "title_rating_deleted",
  "recommendation_click",
]);

// ── Payload schemas ──────────────────────────────────────────────────────────

const emptyPayload = z.object({}).strict();

export const eventPayloadSchemas: Record<EventType, z.ZodTypeAny> = {
  title_view: emptyPayload,
  title_watchlist_add: emptyPayload,
  title_watchlist_remove: emptyPayload,
  title_watched: emptyPayload,
  title_unwatched: emptyPayload,
  title_hidden: emptyPayload,
  title_unhidden: emptyPayload,
  title_rating_deleted: emptyPayload,
  title_rated: z
    .object({
      stars: z.union([
        z.literal(1),
        z.literal(2),
        z.literal(3),
        z.literal(4),
        z.literal(5),
      ]),
    })
    .strict(),
  search_performed: z
    .object({
      // Raw query is intentionally excluded — only metadata stored (NFR-002)
      queryLength: z.number().int().min(1).max(500),
      searchMode: z.enum(["LEXICAL", "HYBRID"]),
      resultCount: z.number().int().min(0),
    })
    .strict(),
  recommendation_click: z
    .object({
      section: z.string().max(64),
      rank: z.number().int().min(1).max(100),
    })
    .strict(),
};

// ── Top-level event input schema (used by POST /api/events) ──────────────────

export const incomingEventSchema = z
  .object({
    eventType: z.enum(EVENT_TYPES as unknown as [string, ...string[]]),
    titleId: z.string().uuid().optional(),
    payload: z.record(z.unknown()).optional(),
  })
  .superRefine((data, ctx) => {
    // titleId required for title-scoped events
    if (TITLE_SCOPED_EVENTS.has(data.eventType as EventType) && !data.titleId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `titleId is required for event type "${data.eventType}"`,
        path: ["titleId"],
      });
    }
    // Validate payload against per-event schema
    const payloadSchema = eventPayloadSchemas[data.eventType as EventType];
    const payloadResult = payloadSchema.safeParse(data.payload ?? {});
    if (!payloadResult.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Invalid payload for "${data.eventType}": ${payloadResult.error.message}`,
        path: ["payload"],
      });
    }
  });

// ── Title-view deduplication ─────────────────────────────────────────────────
// In-process cooldown — resets on server restart (acceptable for analytics).
// Prevents duplicate events when a user refreshes the same title page.

const viewDedupeCache = new Map<string, number>();
const VIEW_DEDUP_WINDOW_MS = 60 * 60 * 1_000; // 1 hour

function shouldRecordView(userId: string, titleId: string): boolean {
  const key = `${userId}:${titleId}`;
  const last = viewDedupeCache.get(key);
  const now = Date.now();
  if (last !== undefined && now - last < VIEW_DEDUP_WINDOW_MS) return false;
  viewDedupeCache.set(key, now);
  return true;
}

// ── Consent check ────────────────────────────────────────────────────────────

async function getConsent(db: Db, userId: string): Promise<boolean> {
  const rows = await db
    .select({ trackingConsent: profiles.trackingConsent })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);
  return rows[0]?.trackingConsent ?? false;
}

// ── recordEvent ──────────────────────────────────────────────────────────────

export interface RecordEventOptions {
  titleId?: string;
  payload?: Record<string, unknown>;
  sessionId?: string;
}

/**
 * Records an interaction event for an authenticated user.
 *
 * - Silently returns if tracking consent is false.
 * - Silently returns for duplicate title_view within the dedup window.
 * - Never throws — all errors are logged and swallowed so callers can
 *   fire-and-forget without affecting their primary response path.
 */
export async function recordEvent(
  db: Db,
  userId: string,
  eventType: EventType,
  options: RecordEventOptions = {},
): Promise<void> {
  try {
    // Consent gate — no event written without explicit opt-in
    const consented = await getConsent(db, userId);
    if (!consented) return;

    const { titleId, payload, sessionId } = options;

    // Dedup title_view events
    if (eventType === "title_view" && titleId) {
      if (!shouldRecordView(userId, titleId)) return;
    }

    await db.insert(interactionEvents).values({
      userId,
      sessionId: sessionId ?? null,
      titleId: titleId ?? null,
      eventType,
      payload: payload ?? null,
    });
  } catch (err) {
    // Fire-and-forget: log but do not propagate
    console.error(`[recordEvent] ${eventType} for user ${userId.slice(0, 8)}…:`, err);
  }
}
