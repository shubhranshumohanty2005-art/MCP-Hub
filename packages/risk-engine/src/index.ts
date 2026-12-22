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

export interface RiskScoreResult {
  score: number;
  rawSum: number;
  riskTier: RiskTier;
  breakdown: RiskBreakdownItem[];
}

const SEVERITY_BASE_POINTS: Record<Severity, number> = {
  info: 0,
  low: 4,
  medium: 12,
  high: 25,
  critical: 45,
};

export function computeRiskScore(findings: RiskFindingInput[]): RiskScoreResult {
  const breakdown: RiskBreakdownItem[] = findings.map((f) => ({
    findingId: f.id,
    title: f.title,
    category: f.category,
    severity: f.severity,
    points: SEVERITY_BASE_POINTS[f.severity],
    ...(f.owaspLlm?.[0] ? { owaspLlm: f.owaspLlm[0] } : {}),
  }));
  const rawSum = breakdown.reduce((acc, item) => acc + item.points, 0);
  const score = Math.min(100, rawSum);
  return { score, rawSum, riskTier: riskScoreToTier(score), breakdown };
}
