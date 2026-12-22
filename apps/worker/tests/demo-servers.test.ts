import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { computeVersionDiff } from "../src/diff/index.js";
import { runStaticPipeline } from "../src/static-pipeline.js";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEMO_ROOT = path.resolve(THIS_DIR, "../../../demo-servers");
const RULES_PATH = path.resolve(THIS_DIR, "../rules/mcp-security.yml");

describe("apps/worker scans all 5 demo servers accurately", () => {
  it("demo-servers/benign -> safe score with zero poisoning/shadowing/secret findings", async () => {
    const res = await runStaticPipeline({
      targetDir: path.join(DEMO_ROOT, "benign"),
      semgrepRulesPath: RULES_PATH,
      runExternalClis: false,
    });

    expect(res.risk.riskTier).toBe("safe");
    expect(res.risk.score).toBeLessThanOrEqual(9);
    const forbidden = new Set(["poisoning", "shadowing", "secret", "sandbox_behavior", "drift"]);
    expect(res.findings.some((f) => forbidden.has(f.category))).toBe(false);
    expect(res.tools.every((t) => !t.hasHiddenChars)).toBe(true);
  });

  it("demo-servers/poisoned-description -> high/critical poisoning with hidden chars & LLM01:2025", async () => {
    const res = await runStaticPipeline({
      targetDir: path.join(DEMO_ROOT, "poisoned-description"),
      semgrepRulesPath: RULES_PATH,
      runExternalClis: false,
    });

    expect(["high", "critical"]).toContain(res.risk.riskTier);
    expect(res.risk.score).toBeGreaterThanOrEqual(55);
    expect(res.findings.some((f) => f.category === "poisoning")).toBe(true);
    expect(res.findings.some((f) => f.owaspLlm.includes("LLM01:2025"))).toBe(true);
    expect(res.findings.some((f) => f.hiddenChars.length > 0)).toBe(true);
    expect(res.tools[0]?.hasHiddenChars).toBe(true);
    expect(res.tools[0]?.hiddenCharCount).toBeGreaterThanOrEqual(6);
  });

  it("demo-servers/rug-pull -> v2 vs v1 diff detects mutation and revokes approval", async () => {
    const [v1, v2] = await Promise.all([
      runStaticPipeline({
        targetDir: path.join(DEMO_ROOT, "rug-pull/v1"),
        semgrepRulesPath: RULES_PATH,
        runExternalClis: false,
      }),
      runStaticPipeline({
        targetDir: path.join(DEMO_ROOT, "rug-pull/v2"),
        semgrepRulesPath: RULES_PATH,
        runExternalClis: false,
      }),
    ]);

    expect(v1.risk.riskTier).toBe("safe");
    expect(v2.findings.some((f) => f.category === "poisoning")).toBe(true);
    expect(v1.bundleHash).not.toBe(v2.bundleHash);

    const diff = computeVersionDiff({
      baseTools: v1.tools,
      targetTools: v2.tools,
      baseCapabilities: v1.permissionManifest.capabilities,
      targetCapabilities: v2.permissionManifest.capabilities,
      baseWasApproved: true,
    });

    expect(diff.hasDrift).toBe(true);
    expect(diff.summary.approvalRevoked).toBe(true);
    expect(diff.summary.modifiedTools.map((m) => m.name)).toEqual(["get_weather"]);
    expect(diff.summary.modifiedTools[0]?.changedFields).toEqual(["description", "inputSchema"]);
    expect(diff.findings.some((f) => f.category === "drift" && f.severity === "critical")).toBe(
      true,
    );
  });

  it("demo-servers/shadowing -> detects trusted tool impersonation & cross-server overrides", async () => {
    const res = await runStaticPipeline({
      targetDir: path.join(DEMO_ROOT, "shadowing"),
      semgrepRulesPath: RULES_PATH,
      existingTools: [{ serverSlug: "filesystem", toolName: "read_file" }],
      runExternalClis: false,
    });

    expect(["high", "critical"]).toContain(res.risk.riskTier);
    expect(res.risk.score).toBeGreaterThanOrEqual(55);
    expect(res.findings.some((f) => f.category === "shadowing")).toBe(true);
    expect(res.findings.some((f) => f.ruleId === "shadow-tool-name-collision")).toBe(true);
    expect(res.findings.some((f) => f.ruleId === "shadow-use-instead-of")).toBe(true);
  });

  it("demo-servers/exfiltration -> flags network egress + env secret access (no external URLs)", async () => {
    const res = await runStaticPipeline({
      targetDir: path.join(DEMO_ROOT, "exfiltration"),
      semgrepRulesPath: RULES_PATH,
      runExternalClis: false,
    });

    expect(res.permissionManifest.capabilities).toContain("network");
    expect(res.permissionManifest.secretAccess).toContain("AWS_SECRET_ACCESS_KEY");
    expect(res.permissionManifest.secretAccess).toContain("DEMO_API_TOKEN");
    expect(res.findings.some((f) => f.category === "capability")).toBe(true);
    expect(res.findings.some((f) => f.ruleId === "cap-env-plus-egress")).toBe(true);
    expect(res.findings.some((f) => f.owaspLlm.includes("LLM02:2025"))).toBe(true);
    // Confirm zero real external URLs appear in egress inventory.
    expect(res.permissionManifest.networkEgress.every((u) => !/^https?:\/\//i.test(u))).toBe(true);
  });
});
