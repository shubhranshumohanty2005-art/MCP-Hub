import { describe, expect, it } from "vitest";
import { upsertScanProgress } from "../src/lib/scanProgress.js";

// Regression tests for CodeQL js/remote-property-injection (#51, #52): remote
// payload keys are stored as Map keys, never as object properties.
describe("upsertScanProgress", () => {
  it("stores remote ids as plain Map keys without touching Object.prototype", () => {
    const next = upsertScanProgress(new Map<string, { x: number }>(), "__proto__", { x: 1 });

    expect(next.get("__proto__")).toEqual({ x: 1 });
    expect(({} as Record<string, unknown>)["x"]).toBeUndefined();
    expect(Object.hasOwn(Object.prototype, "x")).toBe(false);
  });

  it("does not mutate the previous map", () => {
    const prev = new Map([["a", 1]]);
    const next = upsertScanProgress(prev, "b", 2);

    expect(prev.has("b")).toBe(false);
    expect(next.get("b")).toBe(2);
  });
});
