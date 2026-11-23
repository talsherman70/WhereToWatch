/**
 * Unit tests for browse cursor encode/decode and eligibility filtering logic.
 * No DB required — these test pure functions only.
 */

import { describe, expect, it } from "vitest";
import { encodeCursor, decodeCursor } from "../browse";

describe("encodeCursor / decodeCursor", () => {
  it("roundtrips a cursor with positive popularity", () => {
    const original = { popularity: 42.5, id: "00000000-0000-0000-0000-000000000001" };
    const encoded = encodeCursor(original);
    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(0);
    const decoded = decodeCursor(encoded);
    expect(decoded).toEqual(original);
  });

  it("roundtrips a cursor with zero popularity", () => {
    const original = { popularity: 0, id: "aaaabbbb-cccc-dddd-eeee-ffffaaaabbbb" };
    const decoded = decodeCursor(encodeCursor(original));
    expect(decoded).toEqual(original);
  });

  it("roundtrips a cursor with large popularity", () => {
    const original = { popularity: 9999.99, id: "11112222-3333-4444-5555-666677778888" };
    const decoded = decodeCursor(encodeCursor(original));
    expect(decoded).toEqual(original);
  });

  it("returns null for an empty string", () => {
    expect(decodeCursor("")).toBeNull();
  });

  it("returns null for an invalid base64url string", () => {
    expect(decodeCursor("not-valid-base64url!!!")).toBeNull();
  });

  it("returns null for valid base64url that is not a cursor object", () => {
    const encoded = Buffer.from(JSON.stringify({ foo: "bar" })).toString("base64url");
    expect(decodeCursor(encoded)).toBeNull();
  });

  it("returns null when popularity is missing", () => {
    const encoded = Buffer.from(JSON.stringify({ id: "abc" })).toString("base64url");
    expect(decodeCursor(encoded)).toBeNull();
  });

  it("returns null when id is missing", () => {
    const encoded = Buffer.from(JSON.stringify({ popularity: 1 })).toString("base64url");
    expect(decodeCursor(encoded)).toBeNull();
  });

  it("returns null when popularity is a string", () => {
    const encoded = Buffer.from(
      JSON.stringify({ popularity: "high", id: "abc" }),
    ).toString("base64url");
    expect(decodeCursor(encoded)).toBeNull();
  });

  it("returns null when id is a number", () => {
    const encoded = Buffer.from(JSON.stringify({ popularity: 1, id: 42 })).toString("base64url");
    expect(decodeCursor(encoded)).toBeNull();
  });

  it("encoded cursor does not contain + or / (is base64url safe)", () => {
    // Run many cursors to verify URL-safe encoding
    for (let i = 0; i < 20; i++) {
      const encoded = encodeCursor({ popularity: i * 3.14, id: `uuid-${i}` });
      expect(encoded).not.toContain("+");
      expect(encoded).not.toContain("/");
    }
  });
});
