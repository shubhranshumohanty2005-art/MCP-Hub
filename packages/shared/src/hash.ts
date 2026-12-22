import { createHash } from "node:crypto";

/**
 * Recursively sorts object keys for deterministic canonical JSON serialization.
 * Used identically by worker, proxy, and audit hash-chain verification.
 */
export function sortObjectKeysDeep(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sortObjectKeysDeep);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = sortObjectKeysDeep(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(sortObjectKeysDeep(value));
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export interface HashableToolDefinition {
  name: string;
  description?: string | null;
  inputSchema?: Record<string, unknown> | null;
  outputSchema?: Record<string, unknown> | null;
}

/**
 * Computes the canonical SHA-256 hash of a single MCP tool definition.
 * Any single-character change (including invisible Unicode or schema edits) alters the digest.
 */
export function hashToolDefinition(tool: HashableToolDefinition): string {
  const payload: Record<string, unknown> = {
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: sortObjectKeysDeep(tool.inputSchema ?? {}),
  };
  if (tool.outputSchema) {
    payload["outputSchema"] = sortObjectKeysDeep(tool.outputSchema);
  }
  return `sha256:${sha256Hex(canonicalizeJson(payload))}`;
}

/**
 * Computes the canonical bundle hash across all tools of a server version.
 */
export function hashToolBundle(tools: Array<{ name: string; toolHash: string }>): string {
  const sorted = [...tools]
    .map((t) => ({ name: t.name, toolHash: t.toolHash }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return `sha256:${sha256Hex(canonicalizeJson(sorted))}`;
}

/**
 * Computes a deterministic audit-log hash-chain entry digest.
 */
export interface AuditChainInput {
  sequence: number;
  timestamp: string;
  actorType: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  traceId?: string | null;
  metadata?: Record<string, unknown>;
  prevHash: string;
}

export function computeAuditEntryHash(entry: AuditChainInput): string {
  return `sha256:${sha256Hex(
    canonicalizeJson({
      sequence: entry.sequence,
      timestamp: entry.timestamp,
      actorType: entry.actorType,
      actorId: entry.actorId,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      traceId: entry.traceId ?? null,
      metadata: entry.metadata ?? {},
      prevHash: entry.prevHash,
    }),
  )}`;
}

/**
 * Computes a deterministic dedupe fingerprint for a normalized scanner finding.
 */
export function computeFindingFingerprint(parts: {
  scanner: string;
  ruleId: string;
  file?: string | null;
  line?: number | null;
  evidence?: string | null;
}): string {
  return `fp_${sha256Hex(
    canonicalizeJson({
      scanner: parts.scanner,
      ruleId: parts.ruleId,
      file: parts.file ?? "",
      line: parts.line ?? 0,
      evidenceHash: sha256Hex(parts.evidence ?? ""),
    }),
  ).slice(0, 32)}`;
}
