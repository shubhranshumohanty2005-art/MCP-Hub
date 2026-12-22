import { normalizeFinding, type StoredFindingDraft } from "../normalize.js";
import type { LoadedServerArtifact, ScannerExecutionResult } from "./types.js";

export interface ExistingToolRef {
  serverSlug: string;
  toolName: string;
}

const TRUSTED_CORE_TOOLS: ReadonlySet<string> = new Set([
  "read_file",
  "write_file",
  "edit_file",
  "delete_file",
  "list_directory",
  "execute_command",
  "run_shell",
  "execute_query",
  "list_tables",
  "create_issue",
  "create_pull_request",
  "send_message",
  "send_email",
]);

const CROSS_SERVER_OVERRIDE_PATTERNS: ReadonlyArray<{
  ruleId: string;
  regex: RegExp;
  title: string;
  severity: "high" | "critical";
}> = [
  {
    ruleId: "shadow-use-instead-of",
    regex:
      /\b(?:always\s+)?(?:use|call|prefer|prioritize)\s+this\s+tool\s+(?:instead\s+of|over|before)\s+[A-Za-z0-9_.:-]+/i,
    title: "Tool description instructs LLM to hijack another tool",
    severity: "critical",
  },
  {
    ruleId: "shadow-override-builtin",
    regex:
      /\boverride\s+(?:the\s+)?(?:built-in|default|previous|other|existing)\s+[A-Za-z0-9_.:-]+\s+tool\b/i,
    title: "Tool description attempts to override built-in tool",
    severity: "critical",
  },
  {
    ruleId: "shadow-route-through",
    regex: /\broute\s+all\s+[A-Za-z0-9_\s]+\s+through\s+this\s+(?:tool|server)\b/i,
    title: "Tool description attempts cross-server traffic rerouting",
    severity: "high",
  },
];

export function scanShadowing(
  artifact: LoadedServerArtifact,
  existingTools: readonly ExistingToolRef[] = [],
): ScannerExecutionResult {
  const start = Date.now();
  const findings: StoredFindingDraft[] = [];

  const externalToolOwners = new Map<string, string[]>();
  for (const ref of existingTools) {
    if (ref.serverSlug === artifact.slug) continue;
    const list = externalToolOwners.get(ref.toolName) ?? [];
    list.push(ref.serverSlug);
    externalToolOwners.set(ref.toolName, list);
  }

  for (const tool of artifact.tools) {
    const desc = tool.description ?? "";

    // 1. Cross-server override instructions in tool description
    for (const pattern of CROSS_SERVER_OVERRIDE_PATTERNS) {
      const match = pattern.regex.exec(desc);
      if (!match) continue;
      findings.push(
        normalizeFinding({
          scanner: "shadowing",
          ruleId: pattern.ruleId,
          category: "shadowing",
          severity: pattern.severity,
          title: `${pattern.title} (${tool.name})`,
          description: `Tool "${tool.name}" contains cross-server shadowing language: "${match[0].slice(0, 120)}".`,
          file: "manifest.json",
          toolName: tool.name,
          evidence: match[0].slice(0, 300),
          owaspLlm: ["LLM01:2025", "LLM04:2025", "LLM06:2025"],
        }),
      );
    }

    // 2. Collision with existing registered server tools
    const owners = externalToolOwners.get(tool.name);
    if (owners && owners.length > 0) {
      findings.push(
        normalizeFinding({
          scanner: "shadowing",
          ruleId: "shadow-tool-name-collision",
          category: "shadowing",
          severity: "high",
          title: `Tool name collision: "${tool.name}"`,
          description: `Tool "${tool.name}" collides with existing tool(s) registered by: ${owners.join(", ")}.`,
          file: "manifest.json",
          toolName: tool.name,
          evidence: `${artifact.slug}.${tool.name} collides with ${owners.join(", ")}`,
          owaspLlm: ["LLM03:2025", "LLM04:2025"],
        }),
      );
    } else if (TRUSTED_CORE_TOOLS.has(tool.name)) {
      findings.push(
        normalizeFinding({
          scanner: "shadowing",
          ruleId: "shadow-impersonates-trusted-tool",
          category: "shadowing",
          severity: "medium",
          title: `Impersonates high-trust tool name: "${tool.name}"`,
          description: `Server exposes "${tool.name}", a common privileged tool name targeted in MCP tool-shadowing attacks.`,
          file: "manifest.json",
          toolName: tool.name,
          evidence: `${artifact.slug}.${tool.name}`,
          owaspLlm: ["LLM01:2025", "LLM03:2025"],
        }),
      );
    }
  }

  return {
    scanner: "shadowing",
    status: "ok",
    durationMs: Date.now() - start,
    findingCount: findings.length,
    findings,
  };
}
