import type { PolicyRule } from "@mcphub/shared";

/**
 * Built-in default policies mirroring docs/SPEC.md §4.
 *
 * Note: Because policy conditions are ANDed within a single rule, finance-agent
 * network isolation is expressed as two complementary priority-10 rules covering
 * both `agent.tags` containing "finance" and `agent.name` matching "finance".
 */
export const DEFAULT_POLICIES: PolicyRule[] = [
  {
    ruleId: "pol-finance-no-network",
    name: "Finance Agent Network Isolation",
    description:
      "Explicit deny: no server with network egress may touch an agent tagged finance.",
    enabled: true,
    priority: 10,
    effect: "block",
    conditions: {
      agentTags: ["finance"],
      capabilitiesAny: ["network"],
    },
    isSystem: true,
  },
  {
    ruleId: "pol-finance-name-no-network",
    name: "Finance Agent Network Isolation (Name Match)",
    description:
      "Explicit deny: no server with network egress may touch an agent whose name matches finance.",
    enabled: true,
    priority: 11,
    effect: "block",
    conditions: {
      agentNamePattern: "(?i)finance",
      capabilitiesAny: ["network"],
    },
    isSystem: true,
  },
  {
    ruleId: "pol-critical-block",
    name: "Critical Risk Hard Block",
    description: "Blocks any tool call on a server version rated critical risk.",
    enabled: true,
    priority: 20,
    effect: "block",
    conditions: {
      riskTiers: ["critical"],
    },
    isSystem: true,
  },
  {
    ruleId: "pol-destructive-approval",
    name: "Destructive Calls Require Approval",
    description: "Requires human-in-the-loop approval for any tool with destructive capability.",
    enabled: true,
    priority: 30,
    effect: "needs_approval",
    conditions: {
      capabilitiesAny: ["destructive"],
    },
    isSystem: true,
  },
  {
    ruleId: "pol-high-approval",
    name: "High Risk Requires Approval",
    description: "Requires human-in-the-loop approval for any call targeting a high-risk server.",
    enabled: true,
    priority: 40,
    effect: "needs_approval",
    conditions: {
      riskTiers: ["high"],
    },
    isSystem: true,
  },
  {
    ruleId: "pol-allow-safe-read",
    name: "Allow Approved Low-Risk Reads",
    description: "Permits read-only tool calls on approved safe or low-risk servers.",
    enabled: true,
    priority: 500,
    effect: "allow",
    conditions: {
      riskTiers: ["safe", "low"],
      capabilitiesMax: ["read"],
    },
    isSystem: true,
  },
  {
    ruleId: "pol-default-deny",
    name: "Default Deny",
    description: "Fallback rule denying all tool calls not explicitly permitted.",
    enabled: true,
    priority: 1000,
    effect: "block",
    conditions: {},
    isSystem: true,
  },
];
