import { existsSync } from "node:fs";
import path from "node:path";
import {
  normalizeFinding,
  normalizeSeverity,
  redactSecrets,
  type StoredFindingDraft,
} from "../normalize.js";
import { execFileSafe } from "./exec-safe.js";
import type { ScannerExecutionResult } from "./types.js";

interface TrivyJsonOutput {
  ArtifactName?: string;
  Trivy?: { Version?: string };
  Results?: Array<{
    Target?: string;
    Class?: string;
    Vulnerabilities?: Array<{
      VulnerabilityID?: string;
      PkgName?: string;
      InstalledVersion?: string;
      FixedVersion?: string;
      Title?: string;
      Description?: string;
      Severity?: string;
    }>;
    Misconfigurations?: Array<{
      ID?: string;
      AVDID?: string;
      Title?: string;
      Description?: string;
      Message?: string;
      Severity?: string;
      Resolution?: string;
      CauseMetadata?: { StartLine?: number };
    }>;
    Secrets?: Array<{
      RuleID?: string;
      Category?: string;
      Title?: string;
      Severity?: string;
      StartLine?: number;
      Match?: string;
    }>;
  }>;
}

export function parseTrivyJson(rawJson: string): StoredFindingDraft[] {
  const parsed = JSON.parse(rawJson) as TrivyJsonOutput;
  const results = Array.isArray(parsed.Results) ? parsed.Results : [];
  const findings: StoredFindingDraft[] = [];

  for (const res of results) {
    const isContainer = res.Class === "os-pkgs";
    const vulnCategory = isContainer ? "container_vuln" : "dependency_vuln";
    for (const vuln of res.Vulnerabilities ?? []) {
      const cveId = vuln.VulnerabilityID ?? "";
      const pkg = vuln.PkgName ?? "unknown-package";
      const installed = vuln.InstalledVersion ?? "unknown";
      const fixed = vuln.FixedVersion ? ` (fixed in ${vuln.FixedVersion})` : "";
      findings.push(
        normalizeFinding({
          scanner: "trivy",
          ruleId: cveId || `trivy-${pkg}`,
          category: vulnCategory,
          severity: normalizeSeverity(vuln.Severity),
          title: vuln.Title || `${cveId} in ${pkg}@${installed}`,
          description: vuln.Description || `Vulnerable package ${pkg}@${installed}${fixed}.`,
          file: res.Target,
          evidence: `${pkg}@${installed}${fixed}`,
          cveIds: cveId ? [cveId] : [],
          owaspLlm: ["LLM03:2025"],
        }),
      );
    }

    for (const misconfig of res.Misconfigurations ?? []) {
      const ruleId = misconfig.ID || misconfig.AVDID || "trivy-misconfig";
      findings.push(
        normalizeFinding({
          scanner: "trivy",
          ruleId,
          category: "sast",
          severity: normalizeSeverity(misconfig.Severity),
          title: misconfig.Title || `Misconfiguration: ${ruleId}`,
          description:
            misconfig.Description ||
            misconfig.Message ||
            `Trivy misconfiguration finding ${ruleId}.`,
          file: res.Target,
          line: misconfig.CauseMetadata?.StartLine,
          evidence: misconfig.Message || misconfig.Resolution || ruleId,
          owaspLlm: ["LLM05:2025", "LLM06:2025"],
        }),
      );
    }

    for (const secret of res.Secrets ?? []) {
      const ruleId = secret.RuleID || "trivy-secret";
      findings.push(
        normalizeFinding({
          scanner: "trivy",
          ruleId,
          category: "secret",
          severity: normalizeSeverity(secret.Severity || "critical"),
          title: secret.Title || `Hardcoded secret detected (${ruleId})`,
          description: `Trivy secret rule ${ruleId} matched in ${res.Target ?? "target"}.`,
          file: res.Target,
          line: secret.StartLine,
          evidence: redactSecrets(secret.Match || "[REDACTED_SECRET]"),
          owaspLlm: ["LLM02:2025"],
        }),
      );
    }
  }
  return findings;
}

export async function runTrivyScanner(options: {
  target: string;
  mode?: "fs" | "image";
  scanners?: string;
  cacheDir?: string;
  skipDbUpdate?: boolean;
  timeoutMs?: number;
  binary?: string;
}): Promise<ScannerExecutionResult> {
  const start = Date.now();
  const binary = options.binary ?? "trivy";
  const mode = options.mode ?? "fs";
  const scanners = options.scanners ?? (mode === "fs" ? "vuln,misconfig,secret" : "vuln,secret");
  const cacheDir = options.cacheDir ?? process.env.TRIVY_CACHE_DIR;
  const effectiveCacheDir =
    cacheDir || (process.env.HOME ? path.join(process.env.HOME, ".cache", "trivy") : undefined);
  const hasCachedDb = effectiveCacheDir
    ? existsSync(path.join(effectiveCacheDir, "db", "trivy.db"))
    : false;
  const wantSkipDb = options.skipDbUpdate ?? process.env.TRIVY_SKIP_DB_UPDATE === "true";

  const args = [mode, "--format", "json", "--quiet", "--no-progress", "--scanners", scanners];
  if (cacheDir) {
    args.push("--cache-dir", cacheDir);
  }
  if (wantSkipDb && hasCachedDb) {
    args.push("--skip-db-update");
  }
  args.push(options.target);

  const execRes = await execFileSafe(binary, args, { timeoutMs: options.timeoutMs ?? 150_000 });

  if (execRes.notFound) {
    return {
      scanner: "trivy",
      status: "skipped",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: "binary not installed",
    };
  }
  if (execRes.timedOut) {
    return {
      scanner: "trivy",
      status: "error",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: "trivy timed out",
    };
  }
  if (!execRes.stdout.trim()) {
    return {
      scanner: "trivy",
      status: execRes.exitCode === 0 ? "ok" : "error",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      ...(execRes.exitCode !== 0
        ? { error: execRes.stderr.slice(0, 400) || `exit code ${execRes.exitCode}` }
        : {}),
    };
  }

  try {
    const parsed = JSON.parse(execRes.stdout) as TrivyJsonOutput;
    const findings = parseTrivyJson(execRes.stdout);
    return {
      scanner: "trivy",
      status: "ok",
      durationMs: Date.now() - start,
      findingCount: findings.length,
      findings,
      ...(parsed.Trivy?.Version ? { version: parsed.Trivy.Version } : {}),
    };
  } catch (err) {
    return {
      scanner: "trivy",
      status: "error",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: `Failed to parse trivy JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
