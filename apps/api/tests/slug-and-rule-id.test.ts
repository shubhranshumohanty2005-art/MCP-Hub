import { describe, expect, it } from "vitest";
import { toRuleId } from "../src/modules/policies/routes.js";
import { toSlug } from "../src/modules/servers/routes.js";

// Regression tests for CodeQL js/polynomial-redos (#47, #48): the previous
// /^-+|-+$/ stripping backtracks quadratically on dash-heavy input.
describe("slug and rule-id normalization", () => {
  it("normalizes adversarial dash-heavy input in linear time", () => {
    const evil = `${"-".repeat(30_000)}x${"-".repeat(30_000)}`;
    const started = Date.now();
    const slug = toSlug(evil);
    const ruleId = toRuleId(evil);
    const elapsed = Date.now() - started;

    expect(slug.startsWith("-")).toBe(false);
    expect(slug.endsWith("-")).toBe(false);
    expect(slug.length).toBeLessThanOrEqual(64);
    expect(ruleId).toMatch(/^pol-[a-z0-9-]+-\d+$/);
    expect(elapsed).toBeLessThan(1000);
  });

  it("keeps normal names readable", () => {
    expect(toSlug("My Cool Server!")).toBe("my-cool-server");
    expect(toRuleId("Finance No Network")).toMatch(/^pol-finance-no-network-\d+$/);
  });

  it("falls back for names with no alphanumerics", () => {
    expect(toSlug("---")).toMatch(/^server-\d+$/);
    expect(toRuleId("---")).toMatch(/^pol-rule-\d+$/);
  });
});
