import { normalizeFinding, normalizeSeverity, type StoredFindingDraft } from "../normalize.js";
import { execFileSafe } from "./exec-safe.js";
import type { ScannerExecutionResult } from "./types.js";

interface OsvJsonOutput {
  results?: Array<{
    source?: { path?: string; type?: string };
    packages?: Array<{
      package?: { name?: string; version?: string; ecosystem?: string };
      vulnerabilities?: Array<{
        id?: string;
        aliases?: string[];
        summary?: string;
        details?: string;
        database_specific?: { severity?: string };
        severity?: Array<{ type?: string; score?: string }>;
      }>;
    }>;
  }>;
}

function mapOsvSeverity(vuln: {
  database_specific?: { severity?: string };
  severity?: Array<{ type?: string; score?: string }>;
}) {
  if (vuln.database_specific?.severity) {
    return normalizeSeverity(vuln.database_specific.severity);
  }
  const cvss = vuln.severity?.[0]?.score;
  if (cvss && /^[0-9.]+$/.test(cvss)) {
    const score = Number(cvss);
    if (score >= 9.0) return "critical" as const;
    if (score >= 7.0) return "high" as const;
    if (score >= 4.0) return "medium" as const;
    if (score > 0) return "low" as const;
  }
  return "medium" as const;
}

export function parseOsvJson(rawJson: string): StoredFindingDraft[] {
  const parsed = JSON.parse(rawJson) as OsvJsonOutput;
  const results = Array.isArray(parsed.results) ? parsed.results : [];
  const findings: StoredFindingDraft[] = [];

  for (const res of results) {
    const file = res.source?.path;
    for (const pkgEntry of res.packages ?? []) {
      const name = pkgEntry.package?.name ?? "unknown";
      const version = pkgEntry.package?.version ?? "unknown";
      for (const vuln of pkgEntry.vulnerabilities ?? []) {
        const id = vuln.id ?? "OSV-UNKNOWN";
        const cveIds = [id, ...(vuln.aliases ?? [])].filter((c) => /^CVE-\d{4}-\d+$/i.test(c));
        const allIds = cveIds.length > 0 ? cveIds : [id];
        findings.push(
          normalizeFinding({
            scanner: "osv",
            ruleId: id,
            category: "dependency_vuln",
            severity: mapOsvSeverity(vuln),
            title: `${id} in ${name}@${version}`,
            description:
              vuln.summary || vuln.details || `OSV advisory ${id} affects ${name}@${version}.`,
            file,
            evidence: `${name}@${version}`,
            cveIds: allIds,
            owaspLlm: ["LLM03:2025"],
          }),
        );
      }
    }
  }
  return findings;
}

export async function runOsvScanner(options: {
  targetDir: string;
  timeoutMs?: number;
  binary?: string;
}): Promise<ScannerExecutionResult> {
  const start = Date.now();
  const binary = options.binary ?? "osv-scanner";
  // osv-scanner v2.8+: `scan source --allow-no-lockfiles` exits 0 (clean / no lockfiles), 1 (vulns found).
  // Retain exit code 128 handling as a defensive fallback for older versions/no-source responses.
  const execRes = await execFileSafe(
    binary,
    ["scan", "source", "--format", "json", "--allow-no-lockfiles", "-r", options.targetDir],
    { timeoutMs: options.timeoutMs ?? 90_000 },
  );

  if (execRes.notFound) {
    return {
      scanner: "osv",
      status: "skipped",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: "binary not installed",
    };
  }
  if (execRes.timedOut) {
    return {
      scanner: "osv",
      status: "error",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: "osv-scanner timed out",
    };
  }
  if (execRes.exitCode === 128) {
    return {
      scanner: "osv",
      status: "ok",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
    };
  }
  if (!execRes.stdout.trim()) {
    return {
      scanner: "osv",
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
    const findings = parseOsvJson(execRes.stdout);
    return {
      scanner: "osv",
      status: "ok",
      durationMs: Date.now() - start,
      findingCount: findings.length,
      findings,
    };
  } catch (err) {
    return {
      scanner: "osv",
      status: "error",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: `Failed to parse osv-scanner JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
