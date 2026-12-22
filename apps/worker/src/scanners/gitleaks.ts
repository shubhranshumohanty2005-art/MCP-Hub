import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { normalizeFinding, redactSecrets, type StoredFindingDraft } from "../normalize.js";
import { execFileSafe } from "./exec-safe.js";
import type { ScannerExecutionResult } from "./types.js";

interface GitleaksLeak {
  RuleID?: string;
  Description?: string;
  File?: string;
  StartLine?: number;
  StartColumn?: number;
  Match?: string;
  Secret?: string;
}

export function parseGitleaksJson(rawJson: string): StoredFindingDraft[] {
  const trimmed = rawJson.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as unknown;
  const leaks = Array.isArray(parsed) ? (parsed as GitleaksLeak[]) : [];

  return leaks.map((leak) => {
    const ruleId = leak.RuleID ?? "gitleaks-secret";
    const matchText = leak.Match ?? leak.Secret ?? "";
    const redactedEvidence = redactSecrets(
      leak.Secret ? matchText.replaceAll(leak.Secret, "[REDACTED_SECRET]") : matchText,
    );
    return normalizeFinding({
      scanner: "gitleaks",
      ruleId,
      category: "secret",
      severity: "critical",
      title: `Hardcoded secret detected (${ruleId})`,
      description:
        leak.Description ?? `Gitleaks rule ${ruleId} matched a potential hardcoded credential.`,
      file: leak.File,
      line: leak.StartLine,
      column: leak.StartColumn,
      evidence: redactedEvidence || "[REDACTED_SECRET]",
      owaspLlm: ["LLM02:2025"],
    });
  });
}

export async function runGitleaksScanner(options: {
  targetDir: string;
  timeoutMs?: number;
  binary?: string;
}): Promise<ScannerExecutionResult> {
  const start = Date.now();
  const binary = options.binary ?? "gitleaks";
  const tmpDir = mkdtempSync(path.join(tmpdir(), "mcphub-gitleaks-"));
  const reportPath = path.join(tmpDir, "report.json");

  try {
    // gitleaks v8.24+ uses `dir` (not deprecated `detect --no-git`).
    // Write to a temp file because `/dev/stdout` fails with ENXIO when stdout is a pipe.
    // Exit code 0 = clean (writes `[]`), 1 = leaks found OR fatal error (distinguished by reportPath existence).
    const execRes = await execFileSafe(
      binary,
      [
        "dir",
        options.targetDir,
        "--report-format",
        "json",
        "--report-path",
        reportPath,
        "--no-banner",
        "--redact",
        "--log-level",
        "error",
      ],
      { timeoutMs: options.timeoutMs ?? 60_000 },
    );

    if (execRes.notFound) {
      return {
        scanner: "gitleaks",
        status: "skipped",
        durationMs: Date.now() - start,
        findingCount: 0,
        findings: [],
        error: "binary not installed",
      };
    }
    if (execRes.timedOut) {
      return {
        scanner: "gitleaks",
        status: "error",
        durationMs: Date.now() - start,
        findingCount: 0,
        findings: [],
        error: "gitleaks timed out",
      };
    }
    if (execRes.exitCode !== 0 && execRes.exitCode !== 1) {
      return {
        scanner: "gitleaks",
        status: "error",
        durationMs: Date.now() - start,
        findingCount: 0,
        findings: [],
        error: execRes.stderr.slice(0, 400) || `exit code ${execRes.exitCode}`,
      };
    }
    if (!existsSync(reportPath)) {
      return {
        scanner: "gitleaks",
        status: "error",
        durationMs: Date.now() - start,
        findingCount: 0,
        findings: [],
        error:
          execRes.stderr.slice(0, 400) ||
          `gitleaks exited ${execRes.exitCode} without writing report`,
      };
    }

    try {
      const rawReport = readFileSync(reportPath, "utf8");
      const findings = parseGitleaksJson(rawReport);
      return {
        scanner: "gitleaks",
        status: "ok",
        durationMs: Date.now() - start,
        findingCount: findings.length,
        findings,
      };
    } catch (err) {
      return {
        scanner: "gitleaks",
        status: "error",
        durationMs: Date.now() - start,
        findingCount: 0,
        findings: [],
        error: `Failed to parse gitleaks JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
