import type { Capability, Decision, PolicyConditions, PolicyRule, RiskTier } from "@mcphub/shared";
import { PolicyRegexError, safeRegexTest } from "./regex.js";

export interface PolicyEvaluationInput {
  agentId?: string;
  agentName: string;
  agentTags?: string[];
  serverId?: string;
  serverSlug: string;
  toolName: string;
  capabilities: Capability[];
  /**
   * Optional union of all capabilities declared by the server version.
   * Used by explicit `block` rules with `capabilitiesAny` so server-level
   * restrictions (such as finance-agent network isolation) cannot be bypassed
   * by invoking a `read` tool on a server that holds `network` capability.
   */
  serverCapabilities?: Capability[];
  riskTier: RiskTier;
  arguments?: Record<string, unknown>;
}

export interface MatchedRuleSummary {
  ruleId: string;
  effect: Decision;
  priority: number;
}

export interface PolicyEvaluationResult {
  decision: Decision;
  ruleId: string;
  ruleName: string;
  reason: string;
  matchedRules: MatchedRuleSummary[];
  matchedAt: string;
}

const EFFECT_PRECEDENCE: Record<Decision, number> = {
  block: 3,
  needs_approval: 2,
  allow: 1,
};

/**
 * Resolves a dot-delimited path (e.g. "user.email" or "items.0.url") inside an object.
 * Returns undefined for missing segments or prototype-polluting keys.
 */
export function getNestedValue(obj: unknown, path: string): unknown {
  if (!path || obj === null || obj === undefined) return undefined;
  const segments = path.split(".").filter(Boolean);
  let current: unknown = obj;
  for (const segment of segments) {
    if (segment === "__proto__" || segment === "constructor" || segment === "prototype") {
      return undefined;
    }
    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
      continue;
    }
    if (typeof current === "object" && current !== null) {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
      current = (current as Record<string, unknown>)[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

function valueToComparableString(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function matchConditions(
  rule: PolicyRule,
  conditions: PolicyConditions,
  input: PolicyEvaluationInput,
): boolean {
  // Agent ID allowlist (empty or undefined = match any)
  if (conditions.agentIds && conditions.agentIds.length > 0) {
    if (!input.agentId || !conditions.agentIds.includes(input.agentId)) {
      return false;
    }
  }

  // Agent tags (any overlap, case-insensitive)
  if (conditions.agentTags && conditions.agentTags.length > 0) {
    const inputTags = new Set((input.agentTags ?? []).map((t) => t.toLowerCase()));
    const hasTag = conditions.agentTags.some((t) => inputTags.has(t.toLowerCase()));
    if (!hasTag) return false;
  }

  // Agent name regex
  if (conditions.agentNamePattern !== undefined && conditions.agentNamePattern !== "") {
    if (!safeRegexTest(conditions.agentNamePattern, input.agentName)) {
      return false;
    }
  }

  // Server ID allowlist
  if (conditions.serverIds && conditions.serverIds.length > 0) {
    if (!input.serverId || !conditions.serverIds.includes(input.serverId)) {
      return false;
    }
  }

  // Server slug allowlist (case-insensitive)
  if (conditions.serverSlugs && conditions.serverSlugs.length > 0) {
    const slugLower = input.serverSlug.toLowerCase();
    const matched = conditions.serverSlugs.some((s) => s.toLowerCase() === slugLower);
    if (!matched) return false;
  }

  // Tool name regex
  if (conditions.toolNamePattern !== undefined && conditions.toolNamePattern !== "") {
    if (!safeRegexTest(conditions.toolNamePattern, input.toolName)) {
      return false;
    }
  }

  // Capabilities: block rules with capabilitiesAny also check serverCapabilities when provided
  // so server-level isolation rules cannot be bypassed by calling a sibling tool.
  const toolCaps = new Set<Capability>(input.capabilities);
  const blockCaps =
    rule.effect === "block" && input.serverCapabilities && input.serverCapabilities.length > 0
      ? new Set<Capability>([...input.capabilities, ...input.serverCapabilities])
      : toolCaps;

  if (conditions.capabilitiesAny && conditions.capabilitiesAny.length > 0) {
    const targetCaps = rule.effect === "block" ? blockCaps : toolCaps;
    const anyMatch = conditions.capabilitiesAny.some((cap) => targetCaps.has(cap));
    if (!anyMatch) return false;
  }

  if (conditions.capabilitiesAll && conditions.capabilitiesAll.length > 0) {
    const allMatch = conditions.capabilitiesAll.every((cap) => toolCaps.has(cap));
    if (!allMatch) return false;
  }

  // capabilitiesMax: if specified (including empty array []), tool capabilities must be a subset.
  if (conditions.capabilitiesMax !== undefined) {
    const maxSet = new Set<Capability>(conditions.capabilitiesMax);
    for (const cap of toolCaps) {
      if (!maxSet.has(cap)) return false;
    }
  }

  // Risk tiers
  if (conditions.riskTiers && conditions.riskTiers.length > 0) {
    if (!conditions.riskTiers.includes(input.riskTier)) {
      return false;
    }
  }

  // Argument patterns (all patterns must satisfy their regex / negation check)
  if (conditions.argumentPatterns && conditions.argumentPatterns.length > 0) {
    const args = input.arguments ?? {};
    for (const pattern of conditions.argumentPatterns) {
      const target =
        pattern.path && pattern.path.length > 0
          ? valueToComparableString(getNestedValue(args, pattern.path))
          : valueToComparableString(args);
      const matched = safeRegexTest(pattern.regex, target);
      const ok = pattern.negate ? !matched : matched;
      if (!ok) return false;
    }
  }

  return true;
}

/**
 * Pure, deterministic policy evaluator.
 *
 * Precedence guarantees:
 * 1. Only `enabled: true` rules are evaluated.
 * 2. Explicit `block` ALWAYS wins over `needs_approval` and `allow`, regardless of priority.
 * 3. `needs_approval` ALWAYS wins over `allow`, regardless of priority.
 * 4. Among matching rules with the same winning effect, lowest `priority` (then `ruleId`) wins.
 * 5. Zero matching rules defaults to `block` with `ruleId: "implicit-default-deny"`.
 * 6. Any invalid/unsafe regex or unexpected runtime error fails closed (`block`).
 */
export function evaluatePolicy(
  rules: PolicyRule[],
  input: PolicyEvaluationInput,
): PolicyEvaluationResult {
  const matchedAt = new Date().toISOString();

  try {
    const enabledSorted = rules
      .filter((r) => r.enabled)
      .sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0;
      });

    const matched: PolicyRule[] = [];
    const fallbackMatches: PolicyRule[] = [];

    for (const rule of enabledSorted) {
      try {
        if (matchConditions(rule, rule.conditions ?? {}, input)) {
          // Treat the built-in catch-all `pol-default-deny` as a true fallback rule
          // so explicit `allow` / `needs_approval` rules work alongside it while
          // preserving "explicit block always wins" for every other block rule
          // (including emergency catch-all kill switches with other ruleIds).
          if (
            rule.ruleId === "pol-default-deny" &&
            Object.keys(rule.conditions ?? {}).length === 0
          ) {
            fallbackMatches.push(rule);
          } else {
            matched.push(rule);
          }
        }
      } catch (err: unknown) {
        if (err instanceof PolicyRegexError) {
          return {
            decision: "block",
            ruleId: rule.ruleId,
            ruleName: rule.name,
            reason: `Invalid or unsafe regex in policy rule "${rule.ruleId}": ${err.message}; failing closed.`,
            matchedRules: [{ ruleId: rule.ruleId, effect: "block", priority: rule.priority }],
            matchedAt,
          };
        }
        throw err;
      }
    }

    if (matched.length === 0) {
      const fallback = fallbackMatches[0];
      if (fallback) {
        return {
          decision: fallback.effect,
          ruleId: fallback.ruleId,
          ruleName: fallback.name,
          reason:
            fallback.description ||
            "Default deny rule matched; no explicit rule permitted this call.",
          matchedRules: [
            { ruleId: fallback.ruleId, effect: fallback.effect, priority: fallback.priority },
          ],
          matchedAt,
        };
      }
      return {
        decision: "block",
        ruleId: "implicit-default-deny",
        ruleName: "Implicit Default Deny",
        reason: "No enabled policy rule matched this tool call; defaulting to deny.",
        matchedRules: [],
        matchedAt,
      };
    }

    let winner = matched[0]!;
    for (let i = 1; i < matched.length; i++) {
      const candidate = matched[i]!;
      const candRank = EFFECT_PRECEDENCE[candidate.effect];
      const winRank = EFFECT_PRECEDENCE[winner.effect];
      if (candRank > winRank) {
        winner = candidate;
      }
    }

    const matchedRules: MatchedRuleSummary[] = matched.map((r) => ({
      ruleId: r.ruleId,
      effect: r.effect,
      priority: r.priority,
    }));

    return {
      decision: winner.effect,
      ruleId: winner.ruleId,
      ruleName: winner.name,
      reason: winner.description || `Matched policy rule ${winner.ruleId} (${winner.effect}).`,
      matchedRules,
      matchedAt,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown policy evaluation error";
    return {
      decision: "block",
      ruleId: "policy-eval-error",
      ruleName: "Policy Evaluation Error",
      reason: `Policy evaluation failed (${message}); failing closed.`,
      matchedRules: [],
      matchedAt,
    };
  }
}
