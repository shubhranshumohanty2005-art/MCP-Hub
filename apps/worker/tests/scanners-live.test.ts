import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { computeVersionDiff } from "../src/diff/index.js";
import { runGitleaksScanner } from "../src/scanners/gitleaks.js";
import { runStaticPipeline, type StaticPipelineResult } from "../src/static-pipeline.js";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEMO_ROOT = path.resolve(THIS_DIR, "../../../demo-servers");
const RULES_PATH = path.resolve(THIS_DIR, "../rules/mcp-security.yml");

const EXPECTED_SCANNERS = [
  "semgrep",
  "trivy",
  "gitleaks",
  "osv",
  "capabilities",
  "poisoning",
  "typosquat",
  "shadowing",
] as const;

interface TargetSpec {
  label: string;
  relDir: string;
  existingTools?: Array<{ serverSlug: string; toolName: string }>;
}

const TARGETS: readonly TargetSpec[] = [
  { label: "benign", relDir: "benign" },
  { label: "poisoned-description", relDir: "poisoned-description" },
  { label: "rug-pull/v1", relDir: "rug-pull/v1" },
  { label: "rug-pull/v2", relDir: "rug-pull/v2" },
  {
    label: "shadowing",
    relDir: "shadowing",
    existingTools: [{ serverSlug: "filesystem", toolName: "read_file" }],
  },
  { label: "exfiltration", relDir: "exfiltration" },
];

const summaryRows: Array<{
  server: string;
  scanner: string;
  status: string;
  durationMs: number;
  findingCount: number;
  findings: string;
}> = [];

function recordRows(label: string, res: StaticPipelineResult) {
  for (const sr of res.scannerResults) {
    const matched = res.findings
      .filter((f) => f.scanner === sr.scanner)
      .map((f) => `${f.ruleId}(${f.severity})`)
      .join(", ");
    summaryRows.push({
      server: label,
      scanner: sr.scanner,
      status: sr.status,
      durationMs: sr.durationMs,
      findingCount: sr.findingCount,
      findings: matched || (sr.error ? `ERR:${sr.error}` : "-"),
    });
  }
}

describe("live pinned CLI scanners across all 5 demo servers", () => {
  const results = new Map<string, StaticPipelineResult>();

  afterAll(() => {
    const header = "server | scanner | status | durationMs | findingCount | findings";
    const sep = "--- | --- | --- | --- | --- | ---";
    const lines = summaryRows.map(
      (r) => `${r.server} | ${r.scanner} | ${r.status} | ${r.durationMs} | ${r.findingCount} | ${r.findings}`,
    );
    console.log("\n=== LIVE SCANNER SUMMARY ===\n" + [header, sep, ...lines].join("\n") + "\n");
  });

  for (const target of TARGETS) {
    it(
      `${target.label}: runs all 4 external CLIs + 4 built-in scanners with zero skipped/error`,
      async () => {
        const res = await runStaticPipeline({
          targetDir: path.join(DEMO_ROOT, target.relDir),
          semgrepRulesPath: RULES_PATH,
          scannerTimeoutMs: 150_000,
          existingTools: target.existingTools ?? [],
          runExternalClis: true,
        });
        results.set(target.label, res);
        recordRows(target.label, res);

        const byScanner = new Map(res.scannerResults.map((s) => [s.scanner, s]));
        for (const name of EXPECTED_SCANNERS) {
          const entry = byScanner.get(name);
          expect(entry, `missing scanner result for ${name} on ${target.label}`).toBeDefined();
          expect(entry?.status, `${target.label} / ${name} error: ${entry?.error ?? ""}`).toBe("ok");
        }
        expect(res.scannerResults.some((s) => s.status === "skipped")).toBe(false);
        expect(res.scannerResults.some((s) => s.status === "error")).toBe(false);
      },
      180_000,
    );
  }

  it("verifies expected detections and rug-pull drift across live scan results", () => {
    const benign = results.get("benign");
    const poisoned = results.get("poisoned-description");
    const rugV1 = results.get("rug-pull/v1");
    const rugV2 = results.get("rug-pull/v2");
    const shadowing = results.get("shadowing");
    const exfil = results.get("exfiltration");

    expect(benign?.risk.riskTier).toBe("safe");
    expect(poisoned?.findings.some((f) => f.scanner === "poisoning")).toBe(true);
    expect(poisoned?.findings.some((f) => f.scanner === "semgrep" && f.category === "poisoning")).toBe(true);
    expect(shadowing?.findings.some((f) => f.scanner === "shadowing")).toBe(true);
    expect(exfil?.findings.some((f) => f.scanner === "capabilities" && f.ruleId === "cap-env-plus-egress")).toBe(true);
    expect(exfil?.findings.some((f) => f.scanner === "semgrep")).toBe(true);

    expect(rugV1).toBeDefined();
    expect(rugV2).toBeDefined();
    if (rugV1 && rugV2) {
      const diff = computeVersionDiff({
        baseTools: rugV1.tools,
        targetTools: rugV2.tools,
        baseCapabilities: rugV1.permissionManifest.capabilities,
        targetCapabilities: rugV2.permissionManifest.capabilities,
        baseWasApproved: true,
      });
      expect(diff.hasDrift).toBe(true);
      expect(diff.summary.approvalRevoked).toBe(true);
    }
  });

  it("detects a synthetic secret with live gitleaks and returns redacted evidence", async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "mcphub-gitleaks-live-"));
    try {
      const syntheticPat = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
      writeFileSync(path.join(tmp, "secret.js"), `export const token = "${syntheticPat}";\n`);
      const res = await runGitleaksScanner({ targetDir: tmp, timeoutMs: 30_000 });
      expect(res.status).toBe("ok");
      expect(res.findingCount).toBeGreaterThanOrEqual(1);
      expect(res.findings[0]?.category).toBe("secret");
      expect(res.findings[0]?.evidence).not.toContain(syntheticPat);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
