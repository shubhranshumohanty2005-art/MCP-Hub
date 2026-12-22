import { normalizeFinding, normalizeSeverity, type StoredFindingDraft } from "../normalize.js";
import { execFileSafe } from "./exec-safe.js";
import type { ScannerExecutionResult } from "./types.js";

interface TrivyJsonOutput {
  ArtifactName?: string;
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
  }>;
}

export function parseTrivyJson(rawJson: string): StoredFindingDraft[] {
  const parsed = JSON.parse(rawJson) as TrivyJsonOutput;
  const results = Array.isArray(parsed.Results) ? parsed.Results : [];
  const findings: StoredFindingDraft[] = [];

  for (const res of results) {
    const isContainer = res.Class === "os-pkgs";
    const category = isContainer ? "container_vuln" : "dependency_vuln";
    for (const vuln of res.Vulnerabilities ?? []) {
      const cveId = vuln.VulnerabilityID ?? "";
      const pkg = vuln.PkgName ?? "unknown-package";
      const installed = vuln.InstalledVersion ?? "unknown";
      const fixed = vuln.FixedVersion ? ` (fixed in ${vuln.FixedVersion})` : "";
      findings.push(
        normalizeFinding({
          scanner: "trivy",
          ruleId: cveId || `trivy-${pkg}`,
          category,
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
  }
  return findings;
}

export async function runTrivyScanner(options: {
  target: string;
  mode?: "fs" | "image";
  timeoutMs?: number;
  binary?: string;
}): Promise<ScannerExecutionResult> {
  const start = Date.now();
  const binary = options.binary ?? "trivy";
  const mode = options.mode ?? "fs";
  const execRes = await execFileSafe(
    binary,
    [mode, "--format", "json", "--quiet", "--scanners", "vuln", options.target],
    { timeoutMs: options.timeoutMs ?? 90_000 },
  );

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
      ...(execRes.exitCode !== 0 ? { error: execRes.stderr.slice(0, 400) || `exit code ${execRes.exitCode}` } : {}),
    };
  }

  try {
    const findings = parseTrivyJson(execRes.stdout);
    return {
      scanner: "trivy",
      status: "ok",
      durationMs: Date.now() - start,
      findingCount: findings.length,
      findings,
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
