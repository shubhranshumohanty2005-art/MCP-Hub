import type { Capability, Decision, PolicyRule, RiskTier } from "@mcphub/shared";

export interface PolicyEvaluationInput {
  agentId?: string;
  agentName: string;
  agentTags?: string[];
  serverId?: string;
  serverSlug: string;
  toolName: string;
  capabilities: Capability[];
  riskTier: RiskTier;
  arguments?: Record<string, unknown>;
}

export interface PolicyEvaluationResult {
  decision: Decision;
  ruleId: string;
  ruleName: string;
  reason: string;
  matchedRules: Array<{ ruleId: string; effect: Decision; priority: number }>;
}

// Placeholder default-deny baseline; Stage 1 proxy stream replaces with full deterministic rule evaluator.
export function evaluatePolicy(
  _rules: PolicyRule[],
  _input: PolicyEvaluationInput,
): PolicyEvaluationResult {
  return {
    decision: "block",
    ruleId: "implicit-default-deny",
    ruleName: "Implicit Default Deny",
    reason: "Policy engine not yet configured; failing closed.",
    matchedRules: [],
  };
}
