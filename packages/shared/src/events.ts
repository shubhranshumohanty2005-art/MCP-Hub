import type { Capability, RiskTier, ScanStatus, Severity } from "./enums.js";

export const REDIS_EVENTS_CHANNEL = "mcphub:events";
export const APPROVAL_CHANNEL_PREFIX = "mcphub:approvals:";

export type HubEventType =
  | "scan.progress"
  | "finding.created"
  | "drift.detected"
  | "approval.requested"
  | "approval.resolved"
  | "call.blocked"
  | "call.logged"
  | "llm.model_changed";

export interface HubEvent<T extends HubEventType = HubEventType, P = unknown> {
  eventId: string;
  type: T;
  timestamp: string;
  source: "worker" | "proxy" | "api";
  traceId?: string;
  payload: P;
}

export interface ScanProgressPayload {
  scanId: string;
  serverId: string;
  versionId: string;
  scanType: "static" | "sandbox" | "diff" | "full";
  status: ScanStatus;
  progress: number;
  stage: string;
  message?: string;
  riskScore?: number;
  riskTier?: RiskTier;
}

export interface FindingCreatedPayload {
  findingId: string;
  scanId?: string;
  serverId: string;
  versionId?: string;
  scanner: string;
  category: string;
  severity: Severity;
  title: string;
  owaspLlm: string[];
  riskPoints: number;
}

export interface DriftDetectedPayload {
  alertId: string;
  serverId: string;
  serverSlug: string;
  versionId: string;
  toolName: string;
  expectedHash: string;
  observedHash: string;
  actionTaken: "blocked_and_revoked";
  agentId?: string;
  traceId?: string;
}

export interface ApprovalRequestedPayload {
  approvalId: string;
  traceId: string;
  agentId: string;
  agentName: string;
  serverId: string;
  serverSlug: string;
  toolName: string;
  riskTier: RiskTier;
  capabilities: Capability[];
  ruleId: string;
  reason: string;
  expiresAt: string;
  sanitizedArgs: Record<string, unknown>;
}

export interface ApprovalResolvedPayload {
  approvalId: string;
  traceId: string;
  status: "approved" | "denied" | "expired";
  resolvedBy?: string;
  note?: string;
  resolvedAt: string;
}

export interface CallBlockedPayload {
  traceId: string;
  agentId: string;
  agentName: string;
  serverId?: string;
  serverSlug?: string;
  toolName: string;
  ruleId: string;
  ruleName: string;
  reason: string;
  riskTier: RiskTier;
  hashMatched: boolean;
  latencyMs: number;
}

export interface CallLoggedPayload {
  traceId: string;
  agentId: string;
  agentName: string;
  serverId?: string;
  serverSlug?: string;
  toolName: string;
  decision: "allow" | "block" | "needs_approval";
  status: "ok" | "blocked" | "error" | "timeout";
  ruleId: string;
  latencyMs: number;
  anomalyScore?: number;
  injectionDetected: boolean;
}

export interface LlmModelChangedPayload {
  eventId: string;
  task: "explain" | "assistant" | "system";
  eventType: string;
  oldModel?: string | null;
  newModel?: string | null;
  reason: string;
  alertId?: string;
}
