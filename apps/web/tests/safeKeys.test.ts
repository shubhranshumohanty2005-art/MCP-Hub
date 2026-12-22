import { describe, expect, it } from "vitest";
import { isSafeEventKey } from "../src/lib/safeKeys.js";

// Regression tests for CodeQL js/remote-property-injection (#51, #52): keys from
// remote WebSocket payloads must never index state objects unchecked.
describe("isSafeEventKey", () => {
  it("rejects prototype-polluting keys", () => {
    expect(isSafeEventKey("__proto__")).toBe(false);
    expect(isSafeEventKey("constructor")).toBe(false);
    expect(isSafeEventKey("prototype")).toBe(false);
  });

  it("rejects empty and non-string keys", () => {
    expect(isSafeEventKey("")).toBe(false);
    expect(isSafeEventKey(undefined)).toBe(false);
    expect(isSafeEventKey(42)).toBe(false);
    expect(isSafeEventKey({})).toBe(false);
  });

  it("accepts ordinary identifiers", () => {
    expect(isSafeEventKey("507f1f77bcf86cd799439011")).toBe(true);
    expect(isSafeEventKey("srv-docs")).toBe(true);
  });
});
