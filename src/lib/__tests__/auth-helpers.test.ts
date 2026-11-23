/**
 * Unit tests for getAuthUserId() in api-helpers.ts.
 *
 * The Supabase server client is mocked — no network calls or Next.js runtime required.
 */

import { describe, test, expect, vi, beforeEach } from "vitest";

// Mock BEFORE importing the module under test
vi.mock("../supabase/server", () => ({
  createSupabaseServerClient: vi.fn(),
}));

// Also mock next/headers which is imported transitively
vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({ getAll: () => [], set: () => {} }),
}));

import { getAuthUserId } from "../api-helpers";
import { createSupabaseServerClient } from "../supabase/server";

function mockAuthClient(userId: string | null, throwError = false) {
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

describe("getAuthUserId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("returns userId when user is authenticated", async () => {
    mockAuthClient("user-uuid-123");
    const result = await getAuthUserId();
    expect(result).toBe("user-uuid-123");
  });

  test("returns null when user is not authenticated (null user)", async () => {
    mockAuthClient(null);
    const result = await getAuthUserId();
    expect(result).toBeNull();
  });

  test("returns null when auth.getUser throws", async () => {
    mockAuthClient(null, true);
    const result = await getAuthUserId();
    expect(result).toBeNull();
  });

  test("returns null when createSupabaseServerClient itself throws", async () => {
    vi.mocked(createSupabaseServerClient).mockRejectedValue(new Error("Missing env var"));
    const result = await getAuthUserId();
    expect(result).toBeNull();
  });

  test("extracts only the id field from the user object", async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: {
            user: {
              id: "user-abc",
              email: "test@example.com",
              role: "authenticated",
            },
          },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);

    const result = await getAuthUserId();
    expect(result).toBe("user-abc");
  });
});
