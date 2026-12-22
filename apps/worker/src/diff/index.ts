import {
  canonicalizeJson,
  hashToolDefinition,
  type Capability,
  type HashableToolDefinition,
} from "@mcphub/shared";
import { normalizeFinding, type StoredFindingDraft } from "../normalize.js";

export interface DiffToolInput extends HashableToolDefinition {
  toolHash?: string;
}

export interface DiffModifiedTool {
  name: string;
  oldHash: string;
  newHash: string;
  changedFields: string[];
}

export interface VersionDiffSummary {
  addedTools: string[];
  removedTools: string[];
  modifiedTools: DiffModifiedTool[];
  capabilitiesChanged: boolean;
  approvalRevoked: boolean;
}

export interface VersionDiffResult {
  summary: VersionDiffSummary;
  hasDrift: boolean;
  findings: StoredFindingDraft[];
}

function detectChangedFields(base: DiffToolInput, target: DiffToolInput): string[] {
  const fields: string[] = [];
  if ((base.description ?? "") !== (target.description ?? "")) {
    fields.push("description");
  }
  if (canonicalizeJson(base.inputSchema ?? {}) !== canonicalizeJson(target.inputSchema ?? {})) {
    fields.push("inputSchema");
  }
  if (
    canonicalizeJson(base.outputSchema ?? null) !== canonicalizeJson(target.outputSchema ?? null)
  ) {
    fields.push("outputSchema");
  }
  return fields;
}

/**
 * Compares target version tools & capabilities against a base version using
 * canonical SHA-256 `toolHash` from `@mcphub/shared`.
 * Any added, removed, modified tool or capability delta sets `hasDrift: true`
 * and marks `approvalRevoked: true` when `baseWasApproved` is true.
 */
export function computeVersionDiff(params: {
  baseTools: readonly DiffToolInput[];
  targetTools: readonly DiffToolInput[];
  baseCapabilities?: readonly Capability[];
  targetCapabilities?: readonly Capability[];
  baseWasApproved: boolean;
}): VersionDiffResult {
  const baseMap = new Map<string, { tool: DiffToolInput; hash: string }>();
  for (const tool of params.baseTools) {
    baseMap.set(tool.name, {
      tool,
      hash: tool.toolHash ?? hashToolDefinition(tool),
    });
  }

  const targetMap = new Map<string, { tool: DiffToolInput; hash: string }>();
  for (const tool of params.targetTools) {
    targetMap.set(tool.name, {
      tool,
      hash: tool.toolHash ?? hashToolDefinition(tool),
    });
  }

  const addedTools: string[] = [];
  const removedTools: string[] = [];
  const modifiedTools: DiffModifiedTool[] = [];
  const findings: StoredFindingDraft[] = [];

  for (const [name, targetEntry] of targetMap.entries()) {
    const baseEntry = baseMap.get(name);
    if (!baseEntry) {
      addedTools.push(name);
      findings.push(
        normalizeFinding({
          scanner: "diff",
          ruleId: "diff-tool-added",
          category: "drift",
          severity: "high",
          title: `New tool added: "${name}"`,
          description: `Tool "${name}" was added relative to the base version (${targetEntry.hash}).`,
          toolName: name,
          evidence: `added ${name} (${targetEntry.hash})`,
          owaspLlm: ["LLM03:2025", "LLM06:2025"],
        }),
      );
      continue;
    }

    if (baseEntry.hash !== targetEntry.hash) {
      const changedFields = detectChangedFields(baseEntry.tool, targetEntry.tool);
      modifiedTools.push({
        name,
        oldHash: baseEntry.hash,
        newHash: targetEntry.hash,
        changedFields,
      });
      findings.push(
        normalizeFinding({
          scanner: "diff",
          ruleId: "diff-tool-hash-mutated",
          category: "drift",
          severity: "critical",
          title: `Tool definition mutated (rug-pull drift): "${name}"`,
          description: `Canonical toolHash changed for "${name}". Changed fields: ${changedFields.join(", ") || "canonical payload"}. Prior approval must be revoked.`,
          toolName: name,
          evidence: `${baseEntry.hash} -> ${targetEntry.hash} [${changedFields.join(",")}]`,
          owaspLlm: ["LLM03:2025", "LLM01:2025"],
        }),
      );
    }
  }

  for (const [name, baseEntry] of baseMap.entries()) {
    if (!targetMap.has(name)) {
      removedTools.push(name);
      findings.push(
        normalizeFinding({
          scanner: "diff",
          ruleId: "diff-tool-removed",
          category: "drift",
          severity: "medium",
          title: `Tool removed: "${name}"`,
          description: `Tool "${name}" (${baseEntry.hash}) was removed compared to the base version.`,
          toolName: name,
          evidence: `removed ${name} (${baseEntry.hash})`,
          owaspLlm: ["LLM03:2025"],
        }),
      );
    }
  }

  const baseCaps = Array.from(new Set(params.baseCapabilities ?? [])).sort();
  const targetCaps = Array.from(new Set(params.targetCapabilities ?? [])).sort();
  const capabilitiesChanged = canonicalizeJson(baseCaps) !== canonicalizeJson(targetCaps);
  if (capabilitiesChanged) {
    findings.push(
      normalizeFinding({
        scanner: "diff",
        ruleId: "diff-capabilities-changed",
        category: "drift",
        severity: "high",
        title: "Server capability manifest changed",
        description: `Capabilities changed from [${baseCaps.join(", ")}] to [${targetCaps.join(", ")}].`,
        evidence: `[${baseCaps.join(",")}] -> [${targetCaps.join(",")}]`,
        owaspLlm: ["LLM03:2025", "LLM06:2025"],
      }),
    );
  }

  addedTools.sort();
  removedTools.sort();
  modifiedTools.sort((a, b) => a.name.localeCompare(b.name));

  const hasDrift =
    addedTools.length > 0 ||
    removedTools.length > 0 ||
    modifiedTools.length > 0 ||
    capabilitiesChanged;

  return {
    summary: {
      addedTools,
      removedTools,
      modifiedTools,
      capabilitiesChanged,
      approvalRevoked: hasDrift && params.baseWasApproved,
    },
    hasDrift,
    findings,
  };
}
