import {
  APPROVAL_CHANNEL_PREFIX,
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type ApprovalStatus,
  type Capability,
  type RiskTier,
} from "@mcphub/shared";
import { publishHubEvent, type EventPublisher } from "../events.js";
import { redactSecrets } from "../redaction/index.js";

export interface CreateApprovalInput {
  traceId: string;
  agentId: string;
  serverId: string;
  versionId: string;
  toolName: string;
  toolHash: string;
  sanitizedArgs: Record<string, unknown>;
  ruleId: string;
  reason: string;
  riskTier: RiskTier;
  capabilities: Capability[];
  anomalyScore?: number;
  requestedAt: Date;
  expiresAt: Date;
}

export interface ApprovalRecord {
  id: string;
  status: ApprovalStatus;
  resolvedBy?: string;
  resolutionNote?: string;
  resolvedAt?: Date;
}

export interface ApprovalStore {
  createApproval(input: CreateApprovalInput): Promise<ApprovalRecord>;
  getApprovalStatus(approvalId: string): Promise<ApprovalRecord | null>;
  markApprovalExpired(approvalId: string, resolvedAt: Date): Promise<boolean>;
}

export interface ApprovalSubscriber {
  subscribe(channel: string, onMessage: (message: string) => void): Promise<() => Promise<void>>;
}

export interface ApprovalWaitRequest {
  traceId: string;
  agentId: string;
  agentName: string;
  serverId: string;
  serverSlug: string;
  versionId: string;
  toolName: string;
  toolHash: string;
  sanitizedArgs: Record<string, unknown>;
  ruleId: string;
  reason: string;
  riskTier: RiskTier;
  capabilities: Capability[];
  anomalyScore?: number;
  timeoutSeconds: number;
}

export interface ApprovalOutcome {
  approvalId: string;
  status: "approved" | "denied" | "expired";
  resolvedBy?: string;
  note?: string;
  resolvedAt: string;
}

interface ApprovalMessagePayload {
  status?: string;
  resolvedBy?: string;
  note?: string;
  resolutionNote?: string;
  resolvedAt?: string;
}

function parseApprovalMessage(raw: string): ApprovalMessagePayload | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    // Support both raw resolution object and HubEvent envelope.
    const inner =
      obj.payload && typeof obj.payload === "object"
        ? (obj.payload as Record<string, unknown>)
        : obj;
    return {
      status: typeof inner.status === "string" ? inner.status : undefined,
      resolvedBy: typeof inner.resolvedBy === "string" ? inner.resolvedBy : undefined,
      note: typeof inner.note === "string" ? inner.note : undefined,
      resolutionNote:
        typeof inner.resolutionNote === "string" ? inner.resolutionNote : undefined,
      resolvedAt: typeof inner.resolvedAt === "string" ? inner.resolvedAt : undefined,
    };
  } catch {
    return null;
  }
}

export async function requestAndAwaitApproval(
  req: ApprovalWaitRequest,
  store: ApprovalStore,
  publisher: EventPublisher,
  subscriber: ApprovalSubscriber,
): Promise<ApprovalOutcome> {
  const requestedAt = new Date();
  const timeoutMs = Math.max(100, req.timeoutSeconds * 1000);
  const expiresAt = new Date(requestedAt.getTime() + timeoutMs);
  const safeArgs = redactSecrets(req.sanitizedArgs).value;

  const created = await store.createApproval({
    traceId: req.traceId,
    agentId: req.agentId,
    serverId: req.serverId,
    versionId: req.versionId,
    toolName: req.toolName,
    toolHash: req.toolHash,
    sanitizedArgs: safeArgs,
    ruleId: req.ruleId,
    reason: redactSecrets(req.reason).value,
    riskTier: req.riskTier,
    capabilities: req.capabilities,
    anomalyScore: req.anomalyScore,
    requestedAt,
    expiresAt,
  });

  const channel = `${APPROVAL_CHANNEL_PREFIX}${created.id}`;

  let settled = false;
  const cleanupRef: { unsubscribe: (() => Promise<void>) | null } = { unsubscribe: null };
  let timer: ReturnType<typeof setTimeout> | null = null;

  const outcomePromise = new Promise<ApprovalOutcome>((resolve) => {
    const finish = (outcome: ApprovalOutcome) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(outcome);
    };

    const handleResolutionMessage = (rawMessage: string) => {
      const msg = parseApprovalMessage(rawMessage);
      if (!msg) return;
      if (msg.status === "approved" || msg.status === "denied" || msg.status === "expired") {
        finish({
          approvalId: created.id,
          status: msg.status,
          resolvedBy: msg.resolvedBy,
          note: msg.note ?? msg.resolutionNote,
          resolvedAt: msg.resolvedAt ?? new Date().toISOString(),
        });
      }
    };

    void (async () => {
      try {
        cleanupRef.unsubscribe = await subscriber.subscribe(channel, handleResolutionMessage);

        // Emit event after subscribing so fast reviewers/tests never miss the message.
        const requestedPayload: ApprovalRequestedPayload = {
          approvalId: created.id,
          traceId: req.traceId,
          agentId: req.agentId,
          agentName: req.agentName,
          serverId: req.serverId,
          serverSlug: req.serverSlug,
          toolName: req.toolName,
          riskTier: req.riskTier,
          capabilities: req.capabilities,
          ruleId: req.ruleId,
          reason: redactSecrets(req.reason).value,
          expiresAt: expiresAt.toISOString(),
          sanitizedArgs: safeArgs,
        };
        await publishHubEvent(publisher, "approval.requested", requestedPayload, req.traceId);

        // Guard against race where status was updated before subscription completed.
        const current = await store.getApprovalStatus(created.id);
        if (
          current &&
          (current.status === "approved" ||
            current.status === "denied" ||
            current.status === "expired")
        ) {
          finish({
            approvalId: created.id,
            status: current.status,
            resolvedBy: current.resolvedBy,
            note: current.resolutionNote,
            resolvedAt: (current.resolvedAt ?? new Date()).toISOString(),
          });
          return;
        }
      } catch {
        // Fail closed on Redis subscribe/publish failure: expire approval and deny.
        const resolvedAt = new Date();
        await store.markApprovalExpired(created.id, resolvedAt).catch(() => {});
        finish({
          approvalId: created.id,
          status: "expired",
          resolvedBy: "system:error",
          note: "Approval channel unavailable; failing closed.",
          resolvedAt: resolvedAt.toISOString(),
        });
        return;
      }

      timer = setTimeout(() => {
        void (async () => {
          const resolvedAt = new Date();
          const marked = await store.markApprovalExpired(created.id, resolvedAt).catch(() => false);
          if (marked) {
            const resolvedPayload: ApprovalResolvedPayload = {
              approvalId: created.id,
              traceId: req.traceId,
              status: "expired",
              resolvedBy: "system:timeout",
              note: "Approval request timed out; failing closed.",
              resolvedAt: resolvedAt.toISOString(),
            };
            await publishHubEvent(
              publisher,
              "approval.resolved",
              resolvedPayload,
              req.traceId,
            ).catch(() => {});
          }
          finish({
            approvalId: created.id,
            status: "expired",
            resolvedBy: "system:timeout",
            note: "Approval request timed out; failing closed.",
            resolvedAt: resolvedAt.toISOString(),
          });
        })();
      }, timeoutMs);
    })();
  });

  try {
    return await outcomePromise;
  } finally {
    if (timer) clearTimeout(timer);
    if (cleanupRef.unsubscribe) {
      await cleanupRef.unsubscribe().catch(() => {});
    }
  }
}
