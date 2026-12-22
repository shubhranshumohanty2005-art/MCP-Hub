import {
  NormalizedFindingSchema,
  computeFindingFingerprint,
  type FindingCategory,
  type HiddenChar,
  type NormalizedFinding,
  type OwaspLlmCategory,
  type Severity,
} from "@mcphub/shared";

export interface StoredFindingDraft extends NormalizedFinding {
  fingerprint: string;
}

const MAX_EVIDENCE_LENGTH = 4000;

const SECRET_REDACTION_PATTERNS: ReadonlyArray<{ regex: RegExp; replacement: string }> = [
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  { regex: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: "[REDACTED_AWS_ACCESS_KEY]" },
  { regex: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, replacement: "[REDACTED_GITHUB_TOKEN]" },
  { regex: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_API_KEY]" },
  { regex: /\bnvapi-[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_NVIDIA_KEY]" },
  { regex: /\bgsk_[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_GROQ_KEY]" },
  { regex: /\bAIza[0-9A-Za-z_-]{35}\b/g, replacement: "[REDACTED_GOOGLE_KEY]" },
  { regex: /\bmcphub_ak_[A-Za-z0-9_-]{12,}\b/g, replacement: "[REDACTED_MCPHUB_AGENT_KEY]" },
  { regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi, replacement: "Bearer [REDACTED_TOKEN]" },
  {
    regex:
      /((?:api[_-]?key|secret|token|password|passwd|private[_-]?key)\s*[:=]\s*["']?)([^\s"',;}{]{8,})(["']?)/gi,
    replacement: "$1[REDACTED_SECRET]$3",
  },
  // Mask synthetic canary suffixes while keeping prefix visible for investigation.
  { regex: /(CANARY_MCPHUB_[A-Z0-9_]+_)[a-f0-9]{8,}/g, replacement: "$1[CANARY_MASKED]" },
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const { regex, replacement } of SECRET_REDACTION_PATTERNS) {
    out = out.replace(regex, replacement);
  }
  return out;
}

export function defaultOwaspForCategory(category: FindingCategory): OwaspLlmCategory[] {
  switch (category) {
    case "poisoning":
    case "injection":
    case "shadowing":
      return ["LLM01:2025", "LLM04:2025"];
    case "secret":
      return ["LLM02:2025"];
    case "dependency_vuln":
    case "container_vuln":
    case "typosquat":
    case "drift":
      return ["LLM03:2025"];
    case "capability":
      return ["LLM06:2025"];
    case "sandbox_behavior":
      return ["LLM02:2025", "LLM06:2025"];
    case "sast":
    default:
      return ["LLM05:2025"];
  }
}

export function normalizeSeverity(raw: string | undefined): Severity {
  const value = (raw ?? "").toLowerCase().trim();
  if (value === "critical" || value === "fatal") return "critical";
  if (value === "high" || value === "error" || value === "err") return "high";
  if (value === "medium" || value === "moderate" || value === "warning" || value === "warn")
    return "medium";
  if (value === "low" || value === "minor") return "low";
  return "info";
}

export interface RawFindingInput {
  scanner: string;
  ruleId: string;
  category: FindingCategory;
  severity: Severity;
  title: string;
  description: string;
  file?: string;
  line?: number;
  column?: number;
  evidence?: string;
  hiddenChars?: HiddenChar[];
  owaspLlm?: OwaspLlmCategory[];
  cveIds?: string[];
  toolName?: string;
}

export function normalizeFinding(input: RawFindingInput): StoredFindingDraft {
  const shouldRedact =
    input.category === "secret" || input.category === "sandbox_behavior" || Boolean(input.evidence);
  const rawEvidence = input.evidence ?? undefined;
  const evidence = rawEvidence
    ? (shouldRedact ? redactSecrets(rawEvidence) : rawEvidence).slice(0, MAX_EVIDENCE_LENGTH)
    : undefined;

  const owaspLlm =
    input.owaspLlm && input.owaspLlm.length > 0
      ? Array.from(new Set(input.owaspLlm))
      : defaultOwaspForCategory(input.category);

  const cveIds = Array.from(new Set((input.cveIds ?? []).map((c) => c.trim()).filter(Boolean)));
  const hiddenChars = input.hiddenChars ?? [];
  const line =
    typeof input.line === "number" && Number.isFinite(input.line) && input.line > 0
      ? Math.trunc(input.line)
      : undefined;
  const column =
    typeof input.column === "number" && Number.isFinite(input.column) && input.column > 0
      ? Math.trunc(input.column)
      : undefined;

  const normalized = NormalizedFindingSchema.parse({
    scanner: input.scanner,
    ruleId: input.ruleId,
    category: input.category,
    severity: input.severity,
    title: input.title.slice(0, 300),
    description: redactSecrets(input.description).slice(0, 2000),
    ...(input.file ? { file: input.file } : {}),
    ...(line ? { line } : {}),
    ...(column ? { column } : {}),
    ...(evidence ? { evidence } : {}),
    hiddenChars,
    owaspLlm,
    cveIds,
    ...(input.toolName ? { toolName: input.toolName } : {}),
  });

  const fingerprint = computeFindingFingerprint({
    scanner: normalized.scanner,
    ruleId: normalized.ruleId,
    file: normalized.file ?? null,
    line: normalized.line ?? null,
    evidence: normalized.evidence ?? null,
  });

  return { ...normalized, fingerprint };
}

export function dedupeFindings(findings: StoredFindingDraft[]): StoredFindingDraft[] {
  const map = new Map<string, StoredFindingDraft>();
  for (const finding of findings) {
    if (!map.has(finding.fingerprint)) {
      map.set(finding.fingerprint, finding);
    }
  }
  return Array.from(map.values());
}
