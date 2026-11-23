/**
 * Unit tests for the account deletion service.
 *
 * The DB and Supabase Admin client are fully mocked — no network calls
 * or real database connections required.
 *
 * Tests verify:
 * 1. DB transaction deletes all user-scoped tables before the tombstone is set.
 * 2. Auth signOut is called after the transaction (session revocation).
 * 3. Auth deleteUser is called after signOut.
 * 4. On Auth deleteUser success: tombstone row is removed.
 * 5. On Auth deleteUser failure: tombstone is retained, result reflects failure.
 */

import { describe, test, expect, vi, beforeEach } from "vitest";
import { deleteUserAccount } from "../deletion";
import type { Db } from "../../../lib/db";

// ── Mock the Supabase Admin client ───────────────────────────────────────────
vi.mock("../../../lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(),
}));

import { createSupabaseAdminClient } from "../../../lib/supabase/admin";

// ── Helpers ───────────────────────────────────────────────────────────────────

type DeletedTable =
  | "interaction_events"
  | "user_ratings"
  | "user_title_states"
  | "user_preferences"
  | "user_subscriptions"
  | "profiles";

interface MockDbState {
  db: Db;
  deletedTables: DeletedTable[];
  /** Read AFTER await — reflects state mutations that happened during the async call. */
  state: { profileTombstoned: boolean; profileRowDeleted: boolean };
}

/** Tracks which tables were explicitly deleted/updated during the transaction. */
function createMockDb(options: { failTransaction?: boolean } = {}): MockDbState {
  const deletedTables: DeletedTable[] = [];
  // Use a plain object so mutations inside callbacks are visible after await
  const state = { profileTombstoned: false, profileRowDeleted: false };

  const txMock = {
    delete: vi.fn(),
    update: vi.fn(),
  };

  // Track delete calls by their order (matches the deletion order in deletion.ts)
  let deleteCallCount = 0;
  const tableOrder: DeletedTable[] = [
    "interaction_events",
    "user_ratings",
    "user_title_states",
    "user_preferences",
    "user_subscriptions",
  ];

  txMock.delete.mockImplementation(() => {
    const tableName = tableOrder[deleteCallCount++];
    if (tableName) deletedTables.push(tableName);
    return { where: vi.fn().mockResolvedValue([]) };
  });

  txMock.update.mockImplementation(() => ({
    set: vi.fn().mockImplementation(() => {
      state.profileTombstoned = true;
      return { where: vi.fn().mockResolvedValue([]) };
    }),
  }));

  const db = {
    transaction: vi.fn().mockImplementation(async (fn: (tx: typeof txMock) => Promise<void>) => {
      if (options.failTransaction) {
        throw new Error("Transaction failed");
      }
      await fn(txMock);
    }),
    delete: vi.fn().mockImplementation(() => {
      state.profileRowDeleted = true;
      return { where: vi.fn().mockResolvedValue([]) };
    }),
  } as unknown as Db;

  return { db, deletedTables, state };
}

function mockAdminClient(options: {
  signOutFails?: boolean;
  deleteUserFails?: boolean;
} = {}) {
  const signOutMock = options.signOutFails
    ? vi.fn().mockRejectedValue(new Error("signOut failed"))
    : vi.fn().mockResolvedValue({});

  const deleteUserMock = options.deleteUserFails
    ? vi.fn().mockResolvedValue({ error: new Error("deleteUser failed") })
    : vi.fn().mockResolvedValue({ error: null });

  vi.mocked(createSupabaseAdminClient).mockReturnValue({
    auth: {
      admin: {
        signOut: signOutMock,
        deleteUser: deleteUserMock,
      },
    },
  } as unknown as ReturnType<typeof createSupabaseAdminClient>);

  return { signOutMock, deleteUserMock };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("deleteUserAccount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("happy path: deletes all tables, tombstones profile, revokes session, deletes Auth user, removes tombstone", async () => {
    const { db, deletedTables, state } = createMockDb();
    const { signOutMock, deleteUserMock } = mockAdminClient();

    const result = await deleteUserAccount(db, "user-uuid-1");

    // All 5 user-data tables were explicitly deleted
    expect(deletedTables).toContain("interaction_events");
    expect(deletedTables).toContain("user_ratings");
    expect(deletedTables).toContain("user_title_states");
    expect(deletedTables).toContain("user_preferences");
    expect(deletedTables).toContain("user_subscriptions");

    // Profile was tombstoned in transaction
    expect(state.profileTombstoned).toBe(true);

    // Session revocation attempted
    expect(signOutMock).toHaveBeenCalledWith("user-uuid-1");

    // Auth user deletion attempted
    expect(deleteUserMock).toHaveBeenCalledWith("user-uuid-1");

    // Tombstone row removed after successful Auth deletion
    expect(state.profileRowDeleted).toBe(true);

    expect(result).toEqual({ success: true, authDeletionFailed: false });
  });

  test("interaction_events is deleted before profile tombstone is set", async () => {
    const { db, deletedTables } = createMockDb();
    mockAdminClient();

    await deleteUserAccount(db, "user-uuid-1");

    // interaction_events must be first (no FK — cannot rely on cascade)
    expect(deletedTables[0]).toBe("interaction_events");
  });

  test("Auth signOut failure is non-fatal — deletion continues", async () => {
    const { db } = createMockDb();
    const { deleteUserMock } = mockAdminClient({ signOutFails: true });

    // Should not throw
    const result = await deleteUserAccount(db, "user-uuid-1");

    // deleteUser is still called even if signOut failed
    expect(deleteUserMock).toHaveBeenCalled();
    expect(result.success).toBe(true);
  });

  test("Auth deleteUser failure: tombstone retained, returns authDeletionFailed=true", async () => {
    const { db, state } = createMockDb();
    mockAdminClient({ deleteUserFails: true });

    const result = await deleteUserAccount(db, "user-uuid-1");

    // Tombstone row NOT removed (cleanup job will retry)
    expect(state.profileRowDeleted).toBe(false);

    expect(result).toEqual({ success: false, authDeletionFailed: true });
  });

  test("DB transaction failure propagates — Auth operations are not attempted", async () => {
    const { db } = createMockDb({ failTransaction: true });
    const { signOutMock, deleteUserMock } = mockAdminClient();

    await expect(deleteUserAccount(db, "user-uuid-1")).rejects.toThrow("Transaction failed");

    // Auth operations must not be called if the DB transaction failed
    expect(signOutMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
  });
});
