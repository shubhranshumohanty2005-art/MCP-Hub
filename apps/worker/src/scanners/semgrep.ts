import type { FindingCategory, OwaspLlmCategory } from "@mcphub/shared";
import { normalizeFinding, normalizeSeverity, type StoredFindingDraft } from "../normalize.js";
import { execFileSafe } from "./exec-safe.js";
import type { ScannerExecutionResult } from "./types.js";

interface SemgrepJsonOutput {
  version?: string;
  results?: Array<{
    check_id?: string;
    path?: string;
    start?: { line?: number; col?: number };
    extra?: {
      message?: string;
      severity?: string;
      lines?: string;
      metadata?: {
        category?: string;
        owaspLlm?: string[];
      };
    };
  }>;
  errors?: Array<{
    code?: number;
    level?: string;
    type?: string;
    message?: string;
  }>;
}

const VALID_CATEGORIES = new Set<FindingCategory>([
  "sast",
  "dependency_vuln",
  "container_vuln",
  "secret",
  "capability",
  "poisoning",
  "typosquat",
  "shadowing",
  "sandbox_behavior",
  "drift",
  "injection",
]);

function mapSemgrepSeverity(raw?: string) {
  const upper = (raw ?? "").toUpperCase();
  if (upper === "ERROR") return "high" as const;
  if (upper === "WARNING") return "medium" as const;
  if (upper === "INFO") return "low" as const;
  return normalizeSeverity(raw);
}

export function parseSemgrepJson(rawJson: string): {
  version?: string;
  findings: StoredFindingDraft[];
  fatalErrors: string[];
} {
  const parsed = JSON.parse(rawJson) as SemgrepJsonOutput;
  const errors = Array.isArray(parsed.errors) ? parsed.errors : [];
  const fatalErrors = errors
    .filter(
      (e) => e.level === "error" && (e.type === "SemgrepError" || e.code === 5 || e.code === 7),
    )
    .map((e) => e.message ?? `Semgrep error code ${e.code ?? "unknown"}`);
  const results = Array.isArray(parsed.results) ? parsed.results : [];
  const findings: StoredFindingDraft[] = results.map((item) => {
    const metaCategory = item.extra?.metadata?.category as FindingCategory | undefined;
    const category: FindingCategory =
      metaCategory && VALID_CATEGORIES.has(metaCategory) ? metaCategory : "sast";
    const owaspLlm = (item.extra?.metadata?.owaspLlm ?? []).filter((c): c is OwaspLlmCategory =>
      /^LLM(0[1-9]|10):2025$/.test(c),
    );
    const ruleId = item.check_id ?? "semgrep-rule";
    const message = item.extra?.message ?? `Semgrep rule matched: ${ruleId}`;
    return normalizeFinding({
      scanner: "semgrep",
      ruleId,
      category,
      severity: mapSemgrepSeverity(item.extra?.severity),
      title: ruleId.split(".").slice(-1)[0] ?? ruleId,
      description: message,
      file: item.path,
      line: item.start?.line,
      column: item.start?.col,
      evidence: item.extra?.lines?.trim(),
      owaspLlm,
    });
  });
  return { version: parsed.version, findings, fatalErrors };
}

export async function runSemgrepScanner(options: {
  targetDir: string;
  rulesPath: string;
  timeoutMs?: number;
  binary?: string;
}): Promise<ScannerExecutionResult> {
  const start = Date.now();
  const binary = options.binary ?? "semgrep";
  const execRes = await execFileSafe(
    binary,
    [
      "scan",
      "--json",
      "--quiet",
      "--no-git-ignore",
      "--metrics=off",
      "--disable-version-check",
      "--config",
      options.rulesPath,
      options.targetDir,
    ],
    { timeoutMs: options.timeoutMs ?? 90_000 },
  );

  if (execRes.notFound) {
    return {
      scanner: "semgrep",
      status: "skipped",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: "binary not installed",
    };
  }
  if (execRes.timedOut) {
    return {
      scanner: "semgrep",
      status: "error",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: "semgrep timed out",
    };
  }
  if (!execRes.stdout.trim()) {
    return {
      scanner: "semgrep",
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
    const parsed = parseSemgrepJson(execRes.stdout);
    if (parsed.fatalErrors.length > 0 || (execRes.exitCode !== 0 && execRes.exitCode !== 1)) {
      return {
        scanner: "semgrep",
        status: "error",
        durationMs: Date.now() - start,
        findingCount: 0,
        findings: [],
        ...(parsed.version ? { version: parsed.version } : {}),
        error:
          parsed.fatalErrors.join("; ").slice(0, 400) ||
          execRes.stderr.slice(0, 400) ||
          `exit code ${execRes.exitCode}`,
      };
    }
    return {
      scanner: "semgrep",
      status: "ok",
      durationMs: Date.now() - start,
      findingCount: parsed.findings.length,
      findings: parsed.findings,
      ...(parsed.version ? { version: parsed.version } : {}),
    };
  } catch (err) {
    return {
      scanner: "semgrep",
      status: "error",
      durationMs: Date.now() - start,
      findingCount: 0,
      findings: [],
      error: `Failed to parse semgrep JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
