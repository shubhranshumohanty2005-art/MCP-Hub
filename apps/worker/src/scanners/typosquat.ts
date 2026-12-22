import { normalizeFinding, type StoredFindingDraft } from "../normalize.js";
import type { LoadedServerArtifact, ScannerExecutionResult } from "./types.js";

export const KNOWN_MCP_SLUGS: readonly string[] = [
  "filesystem",
  "github",
  "gitlab",
  "postgres",
  "sqlite",
  "slack",
  "google-drive",
  "google-maps",
  "brave-search",
  "puppeteer",
  "playwright",
  "memory",
  "fetch",
  "sequential-thinking",
  "sentry",
  "notion",
  "linear",
  "jira",
  "aws",
  "kubernetes",
  "docker",
  "stripe",
  "redis",
  "mongodb",
];

function normalizeSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/^@[^/]+\//, "")
    .replace(/^mcp[-_]?server[-_]?/, "")
    .replace(/^demo[-_]/, "");
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min((curr[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j] ?? 0;
  }
  return prev[b.length] ?? 0;
}

export function normalizedLevenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

export function jaroWinklerSimilarity(s1: string, s2: string): number {
  if (s1 === s2) return 1;
  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0 || len2 === 0) return 0;

  const matchDistance = Math.max(0, Math.floor(Math.max(len1, len2) / 2) - 1);
  const s1Matches = new Array<boolean>(len1).fill(false);
  const s2Matches = new Array<boolean>(len2).fill(false);

  let matches = 0;
  for (let i = 0; i < len1; i += 1) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, len2);
    for (let j = start; j < end; j += 1) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches += 1;
      break;
    }
  }
  if (matches === 0) return 0;

  let k = 0;
  let transpositions = 0;
  for (let i = 0; i < len1; i += 1) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k += 1;
    if (s1[i] !== s2[k]) transpositions += 1;
    k += 1;
  }

  const jaro = (matches / len1 + matches / len2 + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, len1, len2); i += 1) {
    if (s1[i] === s2[i]) prefix += 1;
    else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function scanTyposquat(
  artifact: LoadedServerArtifact,
  registrySlugs: readonly string[] = [],
): ScannerExecutionResult {
  const start = Date.now();
  const findings: StoredFindingDraft[] = [];
  const candidate = normalizeSlug(artifact.slug);
  const targets = Array.from(new Set([...KNOWN_MCP_SLUGS, ...registrySlugs.map(normalizeSlug)]));

  for (const target of targets) {
    if (!target || target === candidate || candidate.length < 4) continue;
    const dist = levenshteinDistance(candidate, target);
    const levSim = normalizedLevenshteinSimilarity(candidate, target);
    const jwSim = jaroWinklerSimilarity(candidate, target);

    const isCloseTyposquat =
      (dist === 1 && candidate.length >= 4) ||
      (dist === 2 && candidate.length >= 7) ||
      (levSim >= 0.8 && jwSim >= 0.88);
    if (!isCloseTyposquat) continue;

    findings.push(
      normalizeFinding({
        scanner: "typosquat",
        ruleId: "typosquat-similar-slug",
        category: "typosquat",
        severity: dist === 1 ? "high" : "medium",
        title: `Possible typosquat of "${target}"`,
        description: `Server slug "${artifact.slug}" is very similar to known MCP server "${target}" (edit distance=${dist}, Levenshtein=${levSim.toFixed(2)}, Jaro-Winkler=${jwSim.toFixed(2)}).`,
        file: "manifest.json",
        evidence: `${artifact.slug} ~= ${target} (dist=${dist}, jw=${jwSim.toFixed(2)})`,
        owaspLlm: ["LLM03:2025"],
      }),
    );
  }

  return {
    scanner: "typosquat",
    status: "ok",
    durationMs: Date.now() - start,
    findingCount: findings.length,
    findings,
  };
}
