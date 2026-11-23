/**
 * Unit tests for retryOrphanedDeletions() in cleanup.ts.
 *
 * Verifies that orphaned tombstones (profile rows where deleted_at IS NOT NULL
 * and the Auth user deletion previously failed) are correctly retried.
 *
 * Both the DB and Supabase Admin client are fully mocked.
 */

import { describe, test, expect, vi, beforeEach } from "vitest";
import { retryOrphanedDeletions } from "../cleanup";
import type { Db } from "../../../lib/db";

vi.mock("../../../lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(),
}));

import { createSupabaseAdminClient } from "../../../lib/supabase/admin";

// ── Helpers ───────────────────────────────────────────────────────────────────

function mockDb(orphans: { userId: string; deletedAt: Date | null }[]): Db {
  return {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(orphans),
      }),
    }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue([]),
    }),
  } as unknown as Db;
}

function mockAdmin(options: { deleteUserFails?: boolean } = {}) {
  const deleteUserMock = options.deleteUserFails
    ? vi.fn().mockResolvedValue({ error: new Error("Auth API failed") })
    : vi.fn().mockResolvedValue({ error: null });

  vi.mocked(createSupabaseAdminClient).mockReturnValue({
    auth: {
      admin: { deleteUser: deleteUserMock },
    },
  } as unknown as ReturnType<typeof createSupabaseAdminClient>);

  return { deleteUserMock };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("retryOrphanedDeletions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("returns empty array when no orphaned tombstones exist", async () => {
    const db = mockDb([]);
    mockAdmin();

    const result = await retryOrphanedDeletions(db);

    expect(result).toEqual([]);
  });

  test("calls deleteUser for each orphaned tombstone", async () => {
    const orphans = [
      { userId: "user-1", deletedAt: new Date(Date.now() - 7_200_000) },
      { userId: "user-2", deletedAt: new Date(Date.now() - 3_600_000) },
    ];
    const db = mockDb(orphans);
    const { deleteUserMock } = mockAdmin();

    await retryOrphanedDeletions(db);

    expect(deleteUserMock).toHaveBeenCalledTimes(2);
    expect(deleteUserMock).toHaveBeenCalledWith("user-1");
    expect(deleteUserMock).toHaveBeenCalledWith("user-2");
  });

  test("on Auth deleteUser success: authDeleted=true, tombstoneRemoved=true, no error", async () => {
    const orphans = [{ userId: "user-1", deletedAt: new Date(Date.now() - 7_200_000) }];
    const db = mockDb(orphans);
    mockAdmin();

    const results = await retryOrphanedDeletions(db);

    expect(results).toHaveLength(1);
    const r = results[0]!;
    expect(r.authDeleted).toBe(true);
    expect(r.tombstoneRemoved).toBe(true);
    expect(r.error).toBeUndefined();
  });

  test("on Auth deleteUser failure: authDeleted=false, tombstoneRemoved=false, error set", async () => {
    const orphans = [{ userId: "user-1", deletedAt: new Date(Date.now() - 7_200_000) }];
    const db = mockDb(orphans);
    mockAdmin({ deleteUserFails: true });

    const results = await retryOrphanedDeletions(db);

    const r = results[0]!;
    expect(r.authDeleted).toBe(false);
    expect(r.tombstoneRemoved).toBe(false);
    expect(r.error).toContain("Auth API failed");
  });

  test("tombstone row is deleted from DB on success", async () => {
    const orphans = [{ userId: "user-1", deletedAt: new Date(Date.now() - 7_200_000) }];
    const db = mockDb(orphans);
    mockAdmin();

    await retryOrphanedDeletions(db);

    expect(db.delete).toHaveBeenCalled();
  });

  test("Auth user already deleted (404 / 'user not found'): tombstone is still removed", async () => {
    // This handles the case where the Auth user was already deleted (e.g., by an
    // admin or a previous partial retry), but the tombstone row was not cleaned up.
    const orphans = [{ userId: "user-1", deletedAt: new Date(Date.now() - 7_200_000) }];
    const db = mockDb(orphans);

    const notFoundError = Object.assign(new Error("User not found"), { status: 404 });
    vi.mocked(createSupabaseAdminClient).mockReturnValue({
      auth: {
        admin: {
          deleteUser: vi.fn().mockResolvedValue({ error: notFoundError }),
        },
      },
    } as unknown as ReturnType<typeof createSupabaseAdminClient>);

    const results = await retryOrphanedDeletions(db);

    // Tombstone should be removed even though the user was already gone
    expect(results[0]!.authDeleted).toBe(true);
    expect(results[0]!.tombstoneRemoved).toBe(true);
    expect(results[0]!.error).toBeUndefined();
    expect(db.delete).toHaveBeenCalled();
  });

  test("tombstone row is NOT deleted on Auth failure", async () => {
    const orphans = [{ userId: "user-1", deletedAt: new Date(Date.now() - 7_200_000) }];
    const db = mockDb(orphans);
    mockAdmin({ deleteUserFails: true });

    await retryOrphanedDeletions(db);

    expect(db.delete).not.toHaveBeenCalled();
  });

  test("partial failure: processes all orphans, records per-entry results", async () => {
    const orphans = [
      { userId: "user-ok", deletedAt: new Date(Date.now() - 7_200_000) },
      { userId: "user-fail", deletedAt: new Date(Date.now() - 3_600_000) },
    ];
    const db = mockDb(orphans);

    // deleteUser succeeds for user-ok, fails for user-fail
    let callCount = 0;
    vi.mocked(createSupabaseAdminClient).mockReturnValue({
      auth: {
        admin: {
          deleteUser: vi.fn().mockImplementation(() => {
            return callCount++ === 0
              ? Promise.resolve({ error: null })
              : Promise.resolve({ error: new Error("failed") });
          }),
        },
      },
    } as unknown as ReturnType<typeof createSupabaseAdminClient>);

    const results = await retryOrphanedDeletions(db);

    expect(results).toHaveLength(2);
    expect(results[0]!.tombstoneRemoved).toBe(true);
    expect(results[1]!.tombstoneRemoved).toBe(false);
  });

  test("result includes userId and retriedAt for each entry", async () => {
    const orphans = [{ userId: "user-1", deletedAt: new Date(Date.now() - 7_200_000) }];
    const db = mockDb(orphans);
    mockAdmin();

    const before = Date.now();
    const results = await retryOrphanedDeletions(db);
    const after = Date.now();

    const r = results[0]!;
    expect(r.userId).toBe("user-1");
    expect(r.retriedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(r.retriedAt.getTime()).toBeLessThanOrEqual(after);
  });
});
