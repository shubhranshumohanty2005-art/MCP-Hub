import mongoose from "mongoose";
import type { Redis } from "ioredis";
import {
  AgentModel,
  AlertModel,
  appendAuditLog,
  ApprovalModel,
  FindingModel,
  PolicyModel,
  ServerModel,
  ServerVersionModel,
  ToolCallModel,
  ToolModel,
} from "@mcphub/db";
import type {
  ApprovalStatus,
  Capability,
  PolicyConditions,
  PolicyRule,
  RiskTier,
  ServerStatus,
  TransportType,
} from "@mcphub/shared";
import type { AgentAuthStore, AgentRecord } from "./auth/index.js";
import type {
  ApprovalRecord,
  ApprovalStore,
  ApprovalSubscriber,
  CreateApprovalInput,
} from "./approvals/index.js";
import type {
  AuditEntryInput,
  AuditStore,
  RuntimeAlertInput,
  RuntimeFindingInput,
  ToolCallLogInput,
} from "./audit/index.js";
import type { PolicyStore } from "./policy/index.js";

export interface ApprovedServerRecord {
  id: string;
  slug: string;
  name: string;
  transport: TransportType;
  upstreamUrl?: string;
  status: ServerStatus;
  approvedVersionId: string;
  approvedBundleHash?: string;
  riskTier: RiskTier;
  capabilities: Capability[];
}

export interface ApprovedVersionRecord {
  id: string;
  serverId: string;
  version: string;
  command?: string;
  args: string[];
  envKeys: string[];
  manifest: Record<string, unknown>;
}

export interface ApprovedToolRecord {
  id: string;
  serverId: string;
  versionId: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  toolHash: string;
  capabilities: Capability[];
}

export interface RegistryStore {
  listApprovedServers(allowedServerIds?: string[]): Promise<ApprovedServerRecord[]>;
  getApprovedServerBySlug(slug: string): Promise<ApprovedServerRecord | null>;
  getVersionById(versionId: string): Promise<ApprovedVersionRecord | null>;
  listToolsForVersion(versionId: string): Promise<ApprovedToolRecord[]>;
  getToolForVersion(versionId: string, toolName: string): Promise<ApprovedToolRecord | null>;
  revokeServerForDrift(serverId: string, reason: string): Promise<void>;
}

export interface ProxyStore
  extends AgentAuthStore, PolicyStore, ApprovalStore, AuditStore, RegistryStore {}

function toIdString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof (value as { toString(): string }).toString === "function") {
    return (value as { toString(): string }).toString();
  }
  return "";
}

function toObjectIdOrUndefined(id: string | undefined): mongoose.Types.ObjectId | undefined {
  if (!id || !mongoose.isValidObjectId(id)) return undefined;
  return new mongoose.Types.ObjectId(id);
}

export function createMongoProxyStore(): ProxyStore {
  return {
    async findAgentByKeyHash(keyHash: string): Promise<AgentRecord | null> {
      const doc = await AgentModel.findOne({ "apiKeys.keyHash": keyHash }).lean();
      if (!doc) return null;
      return {
        id: toIdString(doc._id),
        name: doc.name,
        tags: doc.tags ?? [],
        enabled: doc.enabled ?? true,
        rateLimitPerMin: doc.rateLimitPerMin ?? 60,
        allowedServerIds: (doc.allowedServerIds ?? []).map(toIdString).filter(Boolean),
        apiKeys: (doc.apiKeys ?? []).map((k) => ({
          keyId: k.keyId,
          label: k.label,
          keyPrefix: k.keyPrefix,
          keyHash: k.keyHash,
          revoked: Boolean(k.revoked),
          revokedAt: k.revokedAt ? new Date(k.revokedAt) : undefined,
          lastUsedAt: k.lastUsedAt ? new Date(k.lastUsedAt) : undefined,
          createdAt: k.createdAt ? new Date(k.createdAt) : new Date(),
          expiresAt: k.expiresAt ? new Date(k.expiresAt) : undefined,
        })),
      };
    },

    async touchApiKeyLastUsed(agentId: string, keyId: string, usedAt: Date): Promise<void> {
      await AgentModel.updateOne(
        { _id: agentId, "apiKeys.keyId": keyId },
        { $set: { "apiKeys.$.lastUsedAt": usedAt } },
      );
    },

    async listEnabledPolicies(): Promise<PolicyRule[]> {
      const docs = await PolicyModel.find({ enabled: true }).sort({ priority: 1 }).lean();
      return docs.map((d) => ({
        ruleId: d.ruleId,
        name: d.name,
        description: d.description,
        enabled: Boolean(d.enabled),
        priority: d.priority,
        effect: d.effect as PolicyRule["effect"],
        conditions: (d.conditions ?? {}) as PolicyConditions,
        isSystem: Boolean(d.isSystem),
      }));
    },

    async listApprovedServers(allowedServerIds?: string[]): Promise<ApprovedServerRecord[]> {
      const filter: Record<string, unknown> = {
        status: "approved",
        approvedVersionId: { $exists: true, $ne: null },
      };
      if (allowedServerIds && allowedServerIds.length > 0) {
        const validIds = allowedServerIds
          .filter((id) => mongoose.isValidObjectId(id))
          .map((id) => new mongoose.Types.ObjectId(id));
        if (validIds.length === 0) return [];
        filter._id = { $in: validIds };
      }

      const docs = await ServerModel.find(filter).lean();
      return docs
        .filter((d) => d.approvedVersionId)
        .map((d) => ({
          id: toIdString(d._id),
          slug: d.slug,
          name: d.name,
          transport: d.transport as TransportType,
          upstreamUrl: d.upstreamUrl ?? undefined,
          status: d.status as ServerStatus,
          approvedVersionId: toIdString(d.approvedVersionId),
          approvedBundleHash: d.approvedBundleHash ?? undefined,
          riskTier: (d.riskTier ?? "safe") as RiskTier,
          capabilities: (d.capabilities ?? []) as Capability[],
        }));
    },

    async getApprovedServerBySlug(slug: string): Promise<ApprovedServerRecord | null> {
      const doc = await ServerModel.findOne({
        slug: slug.toLowerCase(),
        status: "approved",
        approvedVersionId: { $exists: true, $ne: null },
      }).lean();
      if (!doc || !doc.approvedVersionId) return null;
      return {
        id: toIdString(doc._id),
        slug: doc.slug,
        name: doc.name,
        transport: doc.transport as TransportType,
        upstreamUrl: doc.upstreamUrl ?? undefined,
        status: doc.status as ServerStatus,
        approvedVersionId: toIdString(doc.approvedVersionId),
        approvedBundleHash: doc.approvedBundleHash ?? undefined,
        riskTier: (doc.riskTier ?? "safe") as RiskTier,
        capabilities: (doc.capabilities ?? []) as Capability[],
      };
    },

    async getVersionById(versionId: string): Promise<ApprovedVersionRecord | null> {
      if (!mongoose.isValidObjectId(versionId)) return null;
      const doc = await ServerVersionModel.findById(versionId).lean();
      if (!doc) return null;
      return {
        id: toIdString(doc._id),
        serverId: toIdString(doc.serverId),
        version: doc.version,
        command: doc.command ?? undefined,
        args: doc.args ?? [],
        envKeys: doc.envKeys ?? [],
        manifest: (doc.manifest ?? {}) as Record<string, unknown>,
      };
    },

    async listToolsForVersion(versionId: string): Promise<ApprovedToolRecord[]> {
      if (!mongoose.isValidObjectId(versionId)) return [];
      const docs = await ToolModel.find({ versionId }).lean();
      return docs.map((d) => ({
        id: toIdString(d._id),
        serverId: toIdString(d.serverId),
        versionId: toIdString(d.versionId),
        name: d.name,
        description: d.description ?? "",
        inputSchema: (d.inputSchema ?? {}) as Record<string, unknown>,
        outputSchema: (d.outputSchema as Record<string, unknown> | undefined) ?? undefined,
        toolHash: d.toolHash,
        capabilities: (d.capabilities ?? []) as Capability[],
      }));
    },

    async getToolForVersion(
      versionId: string,
      toolName: string,
    ): Promise<ApprovedToolRecord | null> {
      if (!mongoose.isValidObjectId(versionId)) return null;
      const doc = await ToolModel.findOne({ versionId, name: toolName }).lean();
      if (!doc) return null;
      return {
        id: toIdString(doc._id),
        serverId: toIdString(doc.serverId),
        versionId: toIdString(doc.versionId),
        name: doc.name,
        description: doc.description ?? "",
        inputSchema: (doc.inputSchema ?? {}) as Record<string, unknown>,
        outputSchema: (doc.outputSchema as Record<string, unknown> | undefined) ?? undefined,
        toolHash: doc.toolHash,
        capabilities: (doc.capabilities ?? []) as Capability[],
      };
    },

    async revokeServerForDrift(serverId: string, reason: string): Promise<void> {
      await ServerModel.updateOne(
        { _id: serverId },
        {
          $set: { status: "drift_detected", revokedReason: reason },
          $unset: { approvedVersionId: "", approvedBundleHash: "" },
        },
      );
    },

    async createApproval(input: CreateApprovalInput): Promise<ApprovalRecord> {
      const doc = await ApprovalModel.create({
        traceId: input.traceId,
        agentId: input.agentId,
        serverId: input.serverId,
        versionId: input.versionId,
        toolName: input.toolName,
        toolHash: input.toolHash,
        sanitizedArgs: input.sanitizedArgs,
        ruleId: input.ruleId,
        reason: input.reason,
        riskTier: input.riskTier,
        capabilities: input.capabilities,
        anomalyScore: input.anomalyScore,
        status: "pending",
        requestedAt: input.requestedAt,
        expiresAt: input.expiresAt,
      });
      return {
        id: toIdString(doc._id),
        status: doc.status as ApprovalStatus,
      };
    },

    async getApprovalStatus(approvalId: string): Promise<ApprovalRecord | null> {
      if (!mongoose.isValidObjectId(approvalId)) return null;
      const doc = await ApprovalModel.findById(approvalId).lean();
      if (!doc) return null;
      return {
        id: toIdString(doc._id),
        status: doc.status as ApprovalStatus,
        resolvedBy: doc.resolvedBy ? toIdString(doc.resolvedBy) : undefined,
        resolutionNote: doc.resolutionNote ?? undefined,
        resolvedAt: doc.resolvedAt ? new Date(doc.resolvedAt) : undefined,
      };
    },

    async markApprovalExpired(approvalId: string, resolvedAt: Date): Promise<boolean> {
      if (!mongoose.isValidObjectId(approvalId)) return false;
      const res = await ApprovalModel.updateOne(
        { _id: approvalId, status: "pending" },
        {
          $set: {
            status: "expired",
            resolvedAt,
            resolutionNote: "Approval request timed out; failing closed.",
          },
        },
      );
      return res.modifiedCount > 0;
    },

    async appendAudit(entry: AuditEntryInput): Promise<void> {
      await appendAuditLog(entry);
    },

    async createToolCall(entry: ToolCallLogInput): Promise<void> {
      await ToolCallModel.create({
        traceId: entry.traceId,
        agentId: entry.agentId,
        agentName: entry.agentName,
        serverId: toObjectIdOrUndefined(entry.serverId),
        serverSlug: entry.serverSlug,
        versionId: toObjectIdOrUndefined(entry.versionId),
        toolName: entry.toolName,
        expectedHash: entry.expectedHash,
        observedHash: entry.observedHash,
        hashMatched: entry.hashMatched,
        decision: entry.decision,
        ruleId: entry.ruleId,
        ruleName: entry.ruleName,
        reason: entry.reason,
        capabilities: entry.capabilities,
        riskTier: entry.riskTier,
        anomalyScore: entry.anomalyScore,
        anomalyDegraded: entry.anomalyDegraded,
        injectionDetected: entry.injectionDetected,
        secretsRedacted: entry.secretsRedacted,
        approvalId: toObjectIdOrUndefined(entry.approvalId),
        sanitizedArgs: entry.sanitizedArgs,
        resultSummary: entry.resultSummary,
        latencyMs: entry.latencyMs,
        status: entry.status,
        createdAt: new Date(),
      });
    },

    async createFinding(entry: RuntimeFindingInput): Promise<string> {
      const existing = await FindingModel.findOne({
        fingerprint: entry.fingerprint,
        versionId: toObjectIdOrUndefined(entry.versionId),
      }).lean();
      if (existing) return toIdString(existing._id);

      const doc = await FindingModel.create({
        serverId: entry.serverId,
        versionId: toObjectIdOrUndefined(entry.versionId),
        toolName: entry.toolName,
        fingerprint: entry.fingerprint,
        scanner: entry.scanner,
        ruleId: entry.ruleId,
        category: entry.category,
        severity: entry.severity,
        title: entry.title,
        description: entry.description,
        evidence: entry.evidence,
        hiddenChars: entry.hiddenChars ?? [],
        owaspLlm: entry.owaspLlm ?? [],
        riskPoints: entry.riskPoints ?? 0,
      });
      return toIdString(doc._id);
    },

    async createAlert(entry: RuntimeAlertInput): Promise<string> {
      const doc = await AlertModel.create({
        type: entry.type,
        severity: entry.severity,
        title: entry.title,
        message: entry.message,
        serverId: toObjectIdOrUndefined(entry.serverId),
        versionId: toObjectIdOrUndefined(entry.versionId),
        agentId: toObjectIdOrUndefined(entry.agentId),
        traceId: entry.traceId,
        findingId: toObjectIdOrUndefined(entry.findingId),
        status: "open",
      });
      return toIdString(doc._id);
    },
  };
}

export function createRedisApprovalSubscriber(baseRedis: Redis): ApprovalSubscriber {
  return {
    async subscribe(channel: string, onMessage: (message: string) => void) {
      const sub = baseRedis.duplicate();
      const handler = (ch: string, msg: string) => {
        if (ch === channel) {
          onMessage(msg);
        }
      };
      sub.on("message", handler);
      await sub.subscribe(channel);
      return async () => {
        sub.off("message", handler);
        await sub.unsubscribe(channel).catch(() => {});
        sub.disconnect();
      };
    },
  };
}
