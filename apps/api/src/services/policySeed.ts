import { PolicyModel } from "@mcphub/db";
import type { PolicyRule } from "@mcphub/shared";

/**
 * The 6 built-in default policies from docs/SPEC.md §4.
 */
export const DEFAULT_POLICIES: readonly PolicyRule[] = [
  {
    ruleId: "pol-finance-no-network",
    name: "Finance Agent Network Isolation",
    description:
      "Explicit deny: no MCP server with network egress capability may be accessed by a finance agent.",
    enabled: true,
    priority: 10,
    effect: "block",
    conditions: {
      agentTags: ["finance"],
      agentNamePattern: "finance",
      capabilitiesAny: ["network"],
    },
    isSystem: true,
  },
  {
    ruleId: "pol-critical-block",
    name: "Critical Risk Hard Block",
    description: "Always block calls to servers assessed with critical risk tier.",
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
    description: "Require human reviewer approval before any destructive tool call executes.",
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
    description: "Require human reviewer approval before calling high-risk servers.",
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
    description: "Allow safe or low-risk read-only tool calls.",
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
    description: "Fail-closed default deny rule matching all remaining requests.",
    enabled: true,
    priority: 1000,
    effect: "block",
    conditions: {},
    isSystem: true,
  },
];

/**
 * Idempotently upserts the 6 built-in policy rules from SPEC.md §4.
 * Uses $setOnInsert so operator edits to enabled/priority are preserved across restarts.
 */
export async function seedDefaultPolicies(): Promise<number> {
  let upserted = 0;
  for (const policy of DEFAULT_POLICIES) {
    const result = await PolicyModel.updateOne(
      { ruleId: policy.ruleId },
      { $setOnInsert: policy },
      { upsert: true },
    );
    if (result.upsertedCount > 0) {
      upserted += 1;
    }
  }
  return upserted;
}
