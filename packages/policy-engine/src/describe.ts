import type { PolicyRule } from "@mcphub/shared";

const EFFECT_PHRASES: Record<PolicyRule["effect"], string> = {
  allow: "ALLOW",
  block: "BLOCK",
  needs_approval: "REQUIRE HUMAN APPROVAL for",
};

/**
 * Produces a concise, plain-language explanation of a PolicyRule for UI display and audit notes.
 */
export function describePolicyRule(rule: PolicyRule): string {
  const status = rule.enabled ? "" : "[DISABLED] ";
  const action = EFFECT_PHRASES[rule.effect];
  const c = rule.conditions ?? {};
  const clauses: string[] = [];

  if (c.agentIds && c.agentIds.length > 0) {
    clauses.push(`agent ID in [${c.agentIds.join(", ")}]`);
  }
  if (c.agentTags && c.agentTags.length > 0) {
    clauses.push(`agent tagged with any of [${c.agentTags.join(", ")}]`);
  }
  if (c.agentNamePattern) {
    clauses.push(`agent name matches /${c.agentNamePattern}/`);
  }
  if (c.serverIds && c.serverIds.length > 0) {
    clauses.push(`server ID in [${c.serverIds.join(", ")}]`);
  }
  if (c.serverSlugs && c.serverSlugs.length > 0) {
    clauses.push(`server slug in [${c.serverSlugs.join(", ")}]`);
  }
  if (c.toolNamePattern) {
    clauses.push(`tool name matches /${c.toolNamePattern}/`);
  }
  if (c.capabilitiesAny && c.capabilitiesAny.length > 0) {
    clauses.push(`capabilities include any of [${c.capabilitiesAny.join(", ")}]`);
  }
  if (c.capabilitiesAll && c.capabilitiesAll.length > 0) {
    clauses.push(`capabilities include all of [${c.capabilitiesAll.join(", ")}]`);
  }
  if (c.capabilitiesMax !== undefined) {
    if (c.capabilitiesMax.length === 0) {
      clauses.push("tool declares no capabilities");
    } else {
      clauses.push(`capabilities are a subset of [${c.capabilitiesMax.join(", ")}]`);
    }
  }
  if (c.riskTiers && c.riskTiers.length > 0) {
    clauses.push(`risk tier is in [${c.riskTiers.join(", ")}]`);
  }
  if (c.argumentPatterns && c.argumentPatterns.length > 0) {
    const argParts = c.argumentPatterns.map((p) => {
      const target = p.path ? `argument "${p.path}"` : "serialized arguments";
      return `${target} ${p.negate ? "does not match" : "matches"} /${p.regex}/`;
    });
    clauses.push(argParts.join(" AND "));
  }

  const when = clauses.length > 0 ? `when ${clauses.join(" AND ")}` : "for ALL tool calls";
  return `${status}${rule.name} (priority ${rule.priority}): ${action} tool calls ${when}.`;
}
