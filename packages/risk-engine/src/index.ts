import {
  riskScoreToTier,
  type FindingCategory,
  type OwaspLlmCategory,
  type RiskBreakdownItem,
  type RiskTier,
  type Severity,
} from "@mcphub/shared";

export interface RiskFindingInput {
  id: string;
  title: string;
  category: FindingCategory;
  severity: Severity;
  owaspLlm?: OwaspLlmCategory[];
}

export interface CategoryPolicy {
  /** Multiplier applied to severity base points before rounding. */
  multiplier: number;
  /** Maximum cumulative points this category may contribute to the score. */
  cap: number;
}

export interface CategoryScoreSummary {
  category: FindingCategory;
  findingCount: number;
  uncappedPoints: number;
  awardedPoints: number;
  cap: number;
  capped: boolean;
}

export interface RiskScoreResult {
  /** Final deterministic risk score clamped to 0..100. */
  score: number;
  /** Sum of awarded points across all findings (after category caps, before 0..100 clamp). */
  rawSum: number;
  /** Sum before category caps and before 0..100 clamp. */
  uncappedSum: number;
  /** Canonical risk tier derived from `score`. */
  riskTier: RiskTier;
  /** Per-finding traceable point allocation. Sum of `points` equals `rawSum`. */
  breakdown: RiskBreakdownItem[];
  /** Per-category totals and cap status. */
  categorySummaries: CategoryScoreSummary[];
  /** True when one or more category caps or the global 100 cap clamped points. */
  capped: boolean;
}

export const MAX_RISK_SCORE = 100;

/**
 * Base points awarded per severity level before category multipliers/caps.
 * Matches docs/SPEC.md §6.
 */
export const SEVERITY_BASE_POINTS: Readonly<Record<Severity, number>> = Object.freeze({
  info: 0,
  low: 4,
  medium: 12,
  high: 25,
  critical: 45,
});

const SEVERITY_RANK: Readonly<Record<Severity, number>> = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
});

/**
 * Deterministic category multipliers and caps.
 *
 * - High-signal supply-chain / runtime threats (poisoning, secret, drift,
 *   sandbox_behavior, injection, shadowing) carry full 1.0x weight so a single
 *   critical finding always contributes 45 points and two critical findings reach 90.
 * - Noisier static categories (dependency_vuln, container_vuln, sast) are capped
 *   so many minor findings cannot crowd out or mimic critical behavioral compromise.
 * - Informational capability tags alone cannot push a server into high/critical.
 */
export const CATEGORY_POLICIES: Readonly<Record<FindingCategory, CategoryPolicy>> = Object.freeze({
  poisoning: { multiplier: 1.0, cap: 100 },
  secret: { multiplier: 1.0, cap: 100 },
  drift: { multiplier: 1.0, cap: 100 },
  sandbox_behavior: { multiplier: 1.0, cap: 100 },
  injection: { multiplier: 1.0, cap: 100 },
  shadowing: { multiplier: 1.0, cap: 90 },
  typosquat: { multiplier: 1.0, cap: 75 },
  sast: { multiplier: 1.0, cap: 80 },
  dependency_vuln: { multiplier: 0.9, cap: 60 },
  container_vuln: { multiplier: 0.85, cap: 55 },
  capability: { multiplier: 0.75, cap: 30 },
});

/**
 * Computes an explainable, strictly deterministic 0..100 risk score where every
 * awarded point traces directly to a finding ID, category, severity, points,
 * and OWASP LLM Top 10 (2025) category.
 *
 * Findings are sorted by severity descending, then findingId ascending before
 * applying category caps so critical findings always receive full credit ahead
 * of lower-severity noise in the same category, and ordering of input never
 * alters the output.
 */
export function computeRiskScore(findings: readonly RiskFindingInput[]): RiskScoreResult {
  const ordered = [...findings].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.category !== b.category) return a.category < b.category ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  });

  const categoryUsed = new Map<FindingCategory, number>();
  const categoryUncapped = new Map<FindingCategory, number>();
  const categoryCounts = new Map<FindingCategory, number>();

  let uncappedSum = 0;
  let rawSum = 0;
  let anyCategoryCapped = false;

  const breakdown: RiskBreakdownItem[] = ordered.map((finding) => {
    const policy = CATEGORY_POLICIES[finding.category];
    const base = SEVERITY_BASE_POINTS[finding.severity];
    const weighted = base === 0 ? 0 : Math.round(base * policy.multiplier);

    const used = categoryUsed.get(finding.category) ?? 0;
    const headroom = Math.max(0, policy.cap - used);
    const awarded = Math.min(weighted, headroom);

    if (awarded < weighted) {
      anyCategoryCapped = true;
    }

    categoryUsed.set(finding.category, used + awarded);
    categoryUncapped.set(
      finding.category,
      (categoryUncapped.get(finding.category) ?? 0) + weighted,
    );
    categoryCounts.set(finding.category, (categoryCounts.get(finding.category) ?? 0) + 1);

    uncappedSum += weighted;
    rawSum += awarded;

    const item: RiskBreakdownItem = {
      findingId: finding.id,
      title: finding.title,
      category: finding.category,
      severity: finding.severity,
      points: awarded,
      ...(finding.owaspLlm?.[0] ? { owaspLlm: finding.owaspLlm[0] } : {}),
    };
    return item;
  });

  const categorySummaries: CategoryScoreSummary[] = Array.from(categoryCounts.keys())
    .sort()
    .map((category) => {
      const policy = CATEGORY_POLICIES[category];
      const awardedPoints = categoryUsed.get(category) ?? 0;
      const uncappedPoints = categoryUncapped.get(category) ?? 0;
      return {
        category,
        findingCount: categoryCounts.get(category) ?? 0,
        uncappedPoints,
        awardedPoints,
        cap: policy.cap,
        capped: awardedPoints < uncappedPoints,
      };
    });

  const score = Math.min(MAX_RISK_SCORE, Math.max(0, rawSum));
  return {
    score,
    rawSum,
    uncappedSum,
    riskTier: riskScoreToTier(score),
    breakdown,
    categorySummaries,
    capped: anyCategoryCapped || rawSum > MAX_RISK_SCORE,
  };
}
