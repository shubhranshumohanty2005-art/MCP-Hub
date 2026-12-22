import { describe, expect, it } from "vitest";
import type { PolicyRule } from "@mcphub/shared";
import {
  DEFAULT_POLICIES,
  describePolicyRule,
  evaluatePolicy,
  getNestedValue,
  MAX_REGEX_LENGTH,
  type PolicyEvaluationInput,
} from "../src/index.js";

function baseInput(overrides: Partial<PolicyEvaluationInput> = {}): PolicyEvaluationInput {
  return {
    agentId: "agent-1",
    agentName: "general-assistant",
    agentTags: ["dev"],
    serverId: "srv-1",
    serverSlug: "docs-server",
    toolName: "read_doc",
    capabilities: ["read"],
    riskTier: "safe",
    arguments: { path: "/docs/readme.md" },
    ...overrides,
  };
}

function makeRule(overrides: Partial<PolicyRule>): PolicyRule {
  return {
    ruleId: "rule-test",
    name: "Test Rule",
    description: "Test rule description",
    enabled: true,
    priority: 100,
    effect: "allow",
    conditions: {},
    isSystem: false,
    ...overrides,
  };
}

describe("DEFAULT_POLICIES", () => {
  it("contains all SPEC §4 built-in policies", () => {
    const ids = DEFAULT_POLICIES.map((p) => p.ruleId);
    expect(ids).toContain("pol-default-deny");
    expect(ids).toContain("pol-finance-no-network");
    expect(ids).toContain("pol-finance-name-no-network");
    expect(ids).toContain("pol-critical-block");
    expect(ids).toContain("pol-destructive-approval");
    expect(ids).toContain("pol-high-approval");
    expect(ids).toContain("pol-allow-safe-read");
  });

  it("allows safe read-only calls for non-finance agents", () => {
    const res = evaluatePolicy(DEFAULT_POLICIES, baseInput());
    expect(res.decision).toBe("allow");
    expect(res.ruleId).toBe("pol-allow-safe-read");
  });

  it("blocks finance agent (by tag) from calling network tool", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({
        agentName: "reporting-bot",
        agentTags: ["finance", "prod"],
        capabilities: ["network"],
        riskTier: "safe",
      }),
    );
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("pol-finance-no-network");
  });

  it("blocks finance agent (by name) from calling network tool even without tag", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({
        agentName: "Acme-Finance-Copilot",
        agentTags: [],
        capabilities: ["network"],
        riskTier: "low",
      }),
    );
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("pol-finance-name-no-network");
  });

  it("blocks finance agent from touching a read tool on a server with network capability", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({
        agentName: "treasury-bot",
        agentTags: ["finance"],
        capabilities: ["read"],
        serverCapabilities: ["read", "network"],
        riskTier: "safe",
      }),
    );
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("pol-finance-no-network");
  });

  it("allows finance agent to call read-only tool on a server without network capability", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({
        agentName: "finance-reader",
        agentTags: ["finance"],
        capabilities: ["read"],
        serverCapabilities: ["read"],
        riskTier: "safe",
      }),
    );
    expect(res.decision).toBe("allow");
    expect(res.ruleId).toBe("pol-allow-safe-read");
  });

  it("blocks critical risk servers regardless of read capability", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({ riskTier: "critical", capabilities: ["read"] }),
    );
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("pol-critical-block");
  });

  it("requires approval for destructive tools even at safe risk", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({ riskTier: "safe", capabilities: ["destructive"] }),
    );
    expect(res.decision).toBe("needs_approval");
    expect(res.ruleId).toBe("pol-destructive-approval");
  });

  it("requires approval for high-risk read tools", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({ riskTier: "high", capabilities: ["read"] }),
    );
    expect(res.decision).toBe("needs_approval");
    expect(res.ruleId).toBe("pol-high-approval");
  });

  it("falls back to pol-default-deny for unmatched write tools at medium risk", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({ riskTier: "medium", capabilities: ["write"] }),
    );
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("pol-default-deny");
  });

  it("does not flag a read tool for destructive approval just because server has other destructive tools", () => {
    const res = evaluatePolicy(
      DEFAULT_POLICIES,
      baseInput({
        capabilities: ["read"],
        serverCapabilities: ["read", "destructive"],
        riskTier: "safe",
      }),
    );
    expect(res.decision).toBe("allow");
    expect(res.ruleId).toBe("pol-allow-safe-read");
  });
});

describe("precedence and defaults", () => {
  it("returns implicit-default-deny when rules list is empty", () => {
    const res = evaluatePolicy([], baseInput());
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("implicit-default-deny");
    expect(res.matchedRules).toEqual([]);
  });

  it("ignores disabled rules", () => {
    const rules = [
      makeRule({ ruleId: "allow-disabled", enabled: false, priority: 1, effect: "allow" }),
    ];
    const res = evaluatePolicy(rules, baseInput());
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("implicit-default-deny");
  });

  it("explicit block ALWAYS wins over higher-priority allow and needs_approval", () => {
    const rules = [
      makeRule({ ruleId: "r-allow", priority: 1, effect: "allow" }),
      makeRule({ ruleId: "r-approve", priority: 2, effect: "needs_approval" }),
      makeRule({ ruleId: "r-block", priority: 9999, effect: "block" }),
    ];
    const res = evaluatePolicy(rules, baseInput());
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("r-block");
    expect(res.matchedRules).toHaveLength(3);
  });

  it("needs_approval ALWAYS wins over higher-priority allow", () => {
    const rules = [
      makeRule({ ruleId: "r-allow", priority: 1, effect: "allow" }),
      makeRule({ ruleId: "r-approve", priority: 500, effect: "needs_approval" }),
    ];
    const res = evaluatePolicy(rules, baseInput());
    expect(res.decision).toBe("needs_approval");
    expect(res.ruleId).toBe("r-approve");
  });

  it("breaks ties among same effect by priority then ruleId", () => {
    const rules = [
      makeRule({ ruleId: "b-block", priority: 10, effect: "block" }),
      makeRule({ ruleId: "a-block", priority: 10, effect: "block" }),
      makeRule({ ruleId: "c-block", priority: 5, effect: "block" }),
    ];
    expect(evaluatePolicy(rules, baseInput()).ruleId).toBe("c-block");
    expect(evaluatePolicy(rules.slice(0, 2), baseInput()).ruleId).toBe("a-block");
  });
});

describe("condition matching", () => {
  it("matches agentIds", () => {
    const rules = [makeRule({ conditions: { agentIds: ["agent-1", "agent-2"] } })];
    expect(evaluatePolicy(rules, baseInput({ agentId: "agent-1" })).decision).toBe("allow");
    expect(evaluatePolicy(rules, baseInput({ agentId: "agent-9" })).decision).toBe("block");
  });

  it("matches agentTags case-insensitively", () => {
    const rules = [makeRule({ conditions: { agentTags: ["Prod"] } })];
    expect(evaluatePolicy(rules, baseInput({ agentTags: ["prod", "web"] })).decision).toBe("allow");
    expect(evaluatePolicy(rules, baseInput({ agentTags: ["dev"] })).decision).toBe("block");
  });

  it("matches agentNamePattern with optional (?i) inline flag", () => {
    const rules = [makeRule({ conditions: { agentNamePattern: "(?i)^ops-.*" } })];
    expect(evaluatePolicy(rules, baseInput({ agentName: "OPS-runner" })).decision).toBe("allow");
    expect(evaluatePolicy(rules, baseInput({ agentName: "dev-runner" })).decision).toBe("block");
  });

  it("matches serverIds and serverSlugs", () => {
    const rules = [
      makeRule({ conditions: { serverIds: ["srv-1"], serverSlugs: ["Docs-Server"] } }),
    ];
    expect(evaluatePolicy(rules, baseInput()).decision).toBe("allow");
    expect(evaluatePolicy(rules, baseInput({ serverId: "srv-2" })).decision).toBe("block");
    expect(evaluatePolicy(rules, baseInput({ serverSlug: "other" })).decision).toBe("block");
  });

  it("matches toolNamePattern", () => {
    const rules = [makeRule({ conditions: { toolNamePattern: "^read_" } })];
    expect(evaluatePolicy(rules, baseInput({ toolName: "read_file" })).decision).toBe("allow");
    expect(evaluatePolicy(rules, baseInput({ toolName: "delete_file" })).decision).toBe("block");
  });

  it("matches capabilitiesAll and capabilitiesMax including empty capabilitiesMax", () => {
    const allRule = [makeRule({ conditions: { capabilitiesAll: ["read", "write"] } })];
    expect(
      evaluatePolicy(allRule, baseInput({ capabilities: ["read", "write", "network"] })).decision,
    ).toBe("allow");
    expect(evaluatePolicy(allRule, baseInput({ capabilities: ["read"] })).decision).toBe("block");

    const emptyMaxRule = [makeRule({ conditions: { capabilitiesMax: [] } })];
    expect(evaluatePolicy(emptyMaxRule, baseInput({ capabilities: [] })).decision).toBe("allow");
    expect(evaluatePolicy(emptyMaxRule, baseInput({ capabilities: ["read"] })).decision).toBe(
      "block",
    );
  });

  it("matches argumentPatterns with path, nested array index, and negate", () => {
    const rules = [
      makeRule({
        ruleId: "block-internal-ssrf",
        effect: "block",
        conditions: {
          argumentPatterns: [
            { path: "target.url", regex: "^https?://(127\\.0\\.0\\.1|169\\.254\\.)" },
          ],
        },
      }),
      makeRule({
        ruleId: "allow-non-secret",
        effect: "allow",
        conditions: {
          argumentPatterns: [{ path: "items.0.path", regex: "\\.env$", negate: true }],
        },
      }),
    ];

    expect(
      evaluatePolicy(
        rules,
        baseInput({ arguments: { target: { url: "http://169.254.169.254/latest" } } }),
      ).ruleId,
    ).toBe("block-internal-ssrf");

    expect(
      evaluatePolicy(rules, baseInput({ arguments: { items: [{ path: "/app/index.ts" }] } }))
        .decision,
    ).toBe("allow");

    expect(
      evaluatePolicy(rules, baseInput({ arguments: { items: [{ path: "/app/.env" }] } })).decision,
    ).toBe("block");

    // Prototype pollution segments return undefined
    expect(getNestedValue({ a: 1 }, "__proto__.polluted")).toBeUndefined();
    expect(getNestedValue({ a: 1 }, "constructor.prototype")).toBeUndefined();
  });

  it("matches serialized arguments when path is omitted", () => {
    const rules = [
      makeRule({
        ruleId: "block-drop-table",
        effect: "block",
        conditions: { argumentPatterns: [{ regex: "(?i)drop\\s+table" }] },
      }),
    ];
    const res = evaluatePolicy(rules, baseInput({ arguments: { query: "DROP TABLE users" } }));
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("block-drop-table");
  });
});

describe("invalid and unsafe regex fail-closed", () => {
  it("fails closed on invalid regex syntax", () => {
    const rules = [
      makeRule({
        ruleId: "bad-regex",
        effect: "allow",
        conditions: { toolNamePattern: "[unclosed" },
      }),
    ];
    const res = evaluatePolicy(rules, baseInput());
    expect(res.decision).toBe("block");
    expect(res.ruleId).toBe("bad-regex");
    expect(res.reason).toContain("failing closed");
  });

  it("fails closed on nested-quantifier ReDoS pattern", () => {
    const rules = [
      makeRule({
        ruleId: "redos-nested",
        effect: "allow",
        conditions: { argumentPatterns: [{ path: "q", regex: "(a+)+$" }] },
      }),
    ];
    const res = evaluatePolicy(rules, baseInput({ arguments: { q: "a".repeat(40) + "!" } }));
    expect(res.decision).toBe("block");
    expect(res.reason).toMatch(/ReDoS/i);
  });

  it("fails closed on repeated alternation ReDoS pattern", () => {
    const rules = [
      makeRule({
        ruleId: "redos-alt",
        effect: "allow",
        conditions: { toolNamePattern: "(a|aa)+$" },
      }),
    ];
    const res = evaluatePolicy(rules, baseInput());
    expect(res.decision).toBe("block");
    expect(res.reason).toMatch(/ReDoS/i);
  });

  it("fails closed on oversized regex pattern", () => {
    const rules = [
      makeRule({
        ruleId: "too-long",
        effect: "allow",
        conditions: { toolNamePattern: "a".repeat(MAX_REGEX_LENGTH + 1) },
      }),
    ];
    const res = evaluatePolicy(rules, baseInput());
    expect(res.decision).toBe("block");
    expect(res.reason).toMatch(/maximum length/i);
  });

  it("fails closed on backreference pattern", () => {
    const rules = [
      makeRule({
        ruleId: "backref",
        effect: "allow",
        conditions: { toolNamePattern: "(a)\\1" },
      }),
    ];
    const res = evaluatePolicy(rules, baseInput());
    expect(res.decision).toBe("block");
    expect(res.reason).toMatch(/backreference/i);
  });
});

describe("describePolicyRule", () => {
  it("explains rules in plain language", () => {
    const desc = describePolicyRule(DEFAULT_POLICIES[0]!);
    expect(desc).toContain("Finance Agent Network Isolation");
    expect(desc).toContain("priority 10");
    expect(desc).toContain("BLOCK");
    expect(desc).toContain("finance");
    expect(desc).toContain("network");

    const disabled = describePolicyRule(
      makeRule({
        enabled: false,
        effect: "needs_approval",
        name: "Disabled SQL Rule",
        priority: 50,
        conditions: {
          capabilitiesMax: [],
          argumentPatterns: [{ path: "sql", regex: "SELECT", negate: true }],
        },
      }),
    );
    expect(disabled.startsWith("[DISABLED]")).toBe(true);
    expect(disabled).toContain("REQUIRE HUMAN APPROVAL");
    expect(disabled).toContain("declares no capabilities");
    expect(disabled).toContain("does not match /SELECT/");
  });
});
