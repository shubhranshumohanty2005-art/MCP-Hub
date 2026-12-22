import type {
  ActorType,
  AlertType,
  Capability,
  Decision,
  FindingCategory,
  HiddenChar,
  OwaspLlmCategory,
  RiskTier,
  Severity,
} from "@mcphub/shared";
import { redactSecrets } from "../redaction/index.js";

export interface AuditEntryInput {
  actorType: ActorType;
  actorId: string;
  actorLabel?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  traceId?: string;
  metadata?: Record<string, unknown>;
}

export interface ToolCallLogInput {
  traceId: string;
  agentId: string;
  agentName: string;
  serverId?: string;
  serverSlug?: string;
  versionId?: string;
  toolName: string;
  expectedHash?: string;
  observedHash?: string;
  hashMatched: boolean;
  decision: Decision;
  ruleId: string;
  ruleName: string;
  reason: string;
  capabilities: Capability[];
  riskTier: RiskTier;
  anomalyScore?: number;
  anomalyDegraded: boolean;
  injectionDetected: boolean;
  secretsRedacted: boolean;
  approvalId?: string;
  sanitizedArgs: Record<string, unknown>;
  resultSummary?: string;
  latencyMs: number;
  status: "ok" | "blocked" | "error" | "timeout";
}

export interface RuntimeFindingInput {
  serverId: string;
  versionId?: string;
  toolName?: string;
  fingerprint: string;
  scanner: "proxy-drift" | "proxy-injection";
  ruleId: string;
  category: FindingCategory;
  severity: Severity;
  title: string;
  description: string;
  evidence?: string;
  hiddenChars?: HiddenChar[];
  owaspLlm?: OwaspLlmCategory[];
  riskPoints?: number;
}

export interface RuntimeAlertInput {
  type: AlertType;
  severity: Severity;
  title: string;
  message: string;
  serverId?: string;
  versionId?: string;
  agentId?: string;
  traceId?: string;
  findingId?: string;
}

export interface AuditStore {
  appendAudit(entry: AuditEntryInput): Promise<void>;
  createToolCall(entry: ToolCallLogInput): Promise<void>;
  createFinding(entry: RuntimeFindingInput): Promise<string>;
  createAlert(entry: RuntimeAlertInput): Promise<string>;
}

/**
 * Redacts all sensitive fields before persisting audit, tool call, finding, or alert records.
 */
export class ProxyAuditor {
  private readonly store: AuditStore;

  constructor(store: AuditStore) {
    this.store = store;
  }

  public async appendAudit(entry: AuditEntryInput): Promise<void> {
    const safeMetadata = entry.metadata ? redactSecrets(entry.metadata).value : {};
    await this.store.appendAudit({
      ...entry,
      metadata: safeMetadata,
    });
  }

  public async recordToolCall(entry: ToolCallLogInput): Promise<void> {
    const safeArgs = redactSecrets(entry.sanitizedArgs);
    const safeReason = redactSecrets(entry.reason).value;
    const safeSummary = entry.resultSummary
      ? redactSecrets(entry.resultSummary).value.slice(0, 1000)
      : undefined;

    await this.store.createToolCall({
      ...entry,
      reason: safeReason,
      sanitizedArgs: safeArgs.value,
      resultSummary: safeSummary,
      secretsRedacted: entry.secretsRedacted || safeArgs.redacted,
    });
  }

  public async recordFinding(entry: RuntimeFindingInput): Promise<string> {
    const safeEvidence = entry.evidence
      ? redactSecrets(entry.evidence).value.slice(0, 4000)
      : undefined;
    return this.store.createFinding({
      ...entry,
      description: redactSecrets(entry.description).value,
      evidence: safeEvidence,
    });
  }

  public async recordAlert(entry: RuntimeAlertInput): Promise<string> {
    return this.store.createAlert({
      ...entry,
      message: redactSecrets(entry.message).value,
    });
  }
}
