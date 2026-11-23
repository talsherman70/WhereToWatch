/**
 * Unit tests for getActiveUserId() in api-helpers.ts.
 *
 * Verifies that tombstoned accounts are blocked even when a valid JWT
 * is still live (the core security property of the tombstone guard).
 *
 * Both the Supabase server client and DB are mocked — no network calls required.
 */

import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("../supabase/server", () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({ getAll: () => [], set: () => {} }),
}));

import { getActiveUserId } from "../api-helpers";
import { createSupabaseServerClient } from "../supabase/server";
import type { Db } from "../db";

// ── Helpers ───────────────────────────────────────────────────────────────────

function mockAuth(userId: string | null, throwError = false) {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: {
      getUser: throwError
        ? vi.fn().mockRejectedValue(new Error("Auth service unavailable"))
        : vi.fn().mockResolvedValue({
            data: { user: userId ? { id: userId } : null },
            error: null,
          }),
    },
  } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
}

/** Creates a mock Db that returns `profileRows` from the tombstone check query. */
function mockDb(profileRows: { deletedAt: Date | null }[]): Db {
  return {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(profileRows),
        }),
      }),
    }),
  } as unknown as Db;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("getActiveUserId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("returns userId for an authenticated user with an active profile (deleted_at = null)", async () => {
    mockAuth("user-123");
    const db = mockDb([{ deletedAt: null }]);

    const result = await getActiveUserId(db);

    expect(result).toBe("user-123");
  });

  test("returns null when the user is not authenticated", async () => {
    mockAuth(null);
    const db = mockDb([]);

    const result = await getActiveUserId(db);

    expect(result).toBeNull();
  });

  test("returns null for a tombstoned account (deleted_at is set)", async () => {
    mockAuth("user-123");
    const db = mockDb([{ deletedAt: new Date() }]);

    const result = await getActiveUserId(db);

    expect(result).toBeNull();
  });

  test("returns userId when no profile row exists (brand-new user, not tombstoned)", async () => {
    mockAuth("user-new");
    const db = mockDb([]); // empty = no profile yet

    const result = await getActiveUserId(db);

    expect(result).toBe("user-new");
  });

  test("returns null when auth.getUser throws", async () => {
    mockAuth(null, true);
    const db = mockDb([]);

    const result = await getActiveUserId(db);

    expect(result).toBeNull();
  });

  test("returns null when DB throws during tombstone check", async () => {
    mockAuth("user-123");
    const db = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockRejectedValue(new Error("DB unavailable")),
          }),
        }),
      }),
    } as unknown as Db;

    const result = await getActiveUserId(db);

    expect(result).toBeNull();
  });

  test("does not query the DB when auth returns no user", async () => {
    mockAuth(null);
    const db = mockDb([]);
    const selectSpy = vi.spyOn(db, "select");

    await getActiveUserId(db);

    expect(selectSpy).not.toHaveBeenCalled();
  });
});
