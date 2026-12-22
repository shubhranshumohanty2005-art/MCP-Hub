import { randomUUID } from "node:crypto";
import type { HubEvent, PolicyRule } from "@mcphub/shared";
import { DEFAULT_POLICIES } from "@mcphub/policy-engine";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { AgentRecord } from "../src/auth/index.js";
import type {
  ApprovalRecord,
  ApprovalSubscriber,
  CreateApprovalInput,
} from "../src/approvals/index.js";
import type {
  AuditEntryInput,
  RuntimeAlertInput,
  RuntimeFindingInput,
  ToolCallLogInput,
} from "../src/audit/index.js";
import type { EventPublisher } from "../src/events.js";
import type { UpstreamClientFactory, UpstreamMcpClient } from "../src/mcp/upstream.js";
import type { RateLimitRedis } from "../src/ratelimit/index.js";
import type {
  ApprovedServerRecord,
  ApprovedToolRecord,
  ApprovedVersionRecord,
  ProxyStore,
} from "../src/store.js";

export interface PublishedMessage {
  channel: string;
  message: string;
  parsed?: HubEvent;
}

export class FakeRedis implements RateLimitRedis, EventPublisher, ApprovalSubscriber {
  public readonly counters = new Map<string, number>();
  public readonly published: PublishedMessage[] = [];
  private readonly subscribers = new Map<string, Set<(message: string) => void>>();
  public failIncr = false;
  public failPublish = false;
  public failSubscribe = false;

  public async incr(key: string): Promise<number> {
    if (this.failIncr) throw new Error("Simulated Redis INCR outage");
    const next = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, next);
    return next;
  }

  public async expire(_key: string, _seconds: number): Promise<number> {
    return 1;
  }

  public async publish(channel: string, message: string): Promise<number> {
    if (this.failPublish) throw new Error("Simulated Redis PUBLISH outage");
    let parsed: HubEvent | undefined;
    try {
      parsed = JSON.parse(message) as HubEvent;
    } catch {
      parsed = undefined;
    }
    this.published.push({ channel, message, parsed });

    const handlers = this.subscribers.get(channel);
    if (!handlers) return 0;
    for (const h of [...handlers]) {
      h(message);
    }
    return handlers.size;
  }

  public async subscribe(
    channel: string,
    onMessage: (message: string) => void,
  ): Promise<() => Promise<void>> {
    if (this.failSubscribe) throw new Error("Simulated Redis SUBSCRIBE outage");
    let set = this.subscribers.get(channel);
    if (!set) {
      set = new Set();
      this.subscribers.set(channel, set);
    }
    set.add(onMessage);
    return async () => {
      set?.delete(onMessage);
    };
  }

  public getEventsByType(type: string): HubEvent[] {
    return this.published
      .filter((p) => p.channel === "mcphub:events" && p.parsed?.type === type)
      .map((p) => p.parsed!);
  }
}

export class FakeProxyStore implements ProxyStore {
  public agents: AgentRecord[] = [];
  public policies: PolicyRule[] = structuredClone(DEFAULT_POLICIES);
  public servers: ApprovedServerRecord[] = [];
  public versions: ApprovedVersionRecord[] = [];
  public tools: ApprovedToolRecord[] = [];
  public approvals = new Map<string, ApprovalRecord & CreateApprovalInput>();
  public audits: AuditEntryInput[] = [];
  public toolCalls: ToolCallLogInput[] = [];
  public findings: Array<RuntimeFindingInput & { id: string }> = [];
  public alerts: Array<RuntimeAlertInput & { id: string }> = [];
  public lastUsedUpdates: Array<{ agentId: string; keyId: string; usedAt: Date }> = [];

  public failAuth = false;
  public failPolicies = false;
  public failRegistry = false;

  public async findAgentByKeyHash(keyHash: string): Promise<AgentRecord | null> {
    if (this.failAuth) throw new Error("Simulated MongoDB auth failure");
    return this.agents.find((a) => a.apiKeys.some((k) => k.keyHash === keyHash)) ?? null;
  }

  public async touchApiKeyLastUsed(agentId: string, keyId: string, usedAt: Date): Promise<void> {
    this.lastUsedUpdates.push({ agentId, keyId, usedAt });
  }

  public async listEnabledPolicies(): Promise<PolicyRule[]> {
    if (this.failPolicies) throw new Error("Simulated MongoDB policy failure");
    return this.policies.filter((p) => p.enabled);
  }

  public async listApprovedServers(allowedServerIds?: string[]): Promise<ApprovedServerRecord[]> {
    if (this.failRegistry) throw new Error("Simulated MongoDB registry failure");
    return this.servers.filter((s) => {
      if (s.status !== "approved" || !s.approvedVersionId) return false;
      if (allowedServerIds && allowedServerIds.length > 0 && !allowedServerIds.includes(s.id)) {
        return false;
      }
      return true;
    });
  }

  public async getApprovedServerBySlug(slug: string): Promise<ApprovedServerRecord | null> {
    if (this.failRegistry) throw new Error("Simulated MongoDB registry failure");
    return (
      this.servers.find(
        (s) =>
          s.slug.toLowerCase() === slug.toLowerCase() &&
          s.status === "approved" &&
          Boolean(s.approvedVersionId),
      ) ?? null
    );
  }

  public async getVersionById(versionId: string): Promise<ApprovedVersionRecord | null> {
    return this.versions.find((v) => v.id === versionId) ?? null;
  }

  public async listToolsForVersion(versionId: string): Promise<ApprovedToolRecord[]> {
    return this.tools.filter((t) => t.versionId === versionId);
  }

  public async getToolForVersion(
    versionId: string,
    toolName: string,
  ): Promise<ApprovedToolRecord | null> {
    return this.tools.find((t) => t.versionId === versionId && t.name === toolName) ?? null;
  }

  public async revokeServerForDrift(serverId: string, _reason: string): Promise<void> {
    const srv = this.servers.find((s) => s.id === serverId);
    if (srv) {
      srv.status = "drift_detected";
      srv.approvedVersionId = "";
      srv.approvedBundleHash = undefined;
    }
  }

  public async createApproval(input: CreateApprovalInput): Promise<ApprovalRecord> {
    const id = `appr-${randomUUID().slice(0, 8)}`;
    const record: ApprovalRecord & CreateApprovalInput = {
      ...input,
      id,
      status: "pending",
    };
    this.approvals.set(id, record);
    return { id, status: "pending" };
  }

  public async getApprovalStatus(approvalId: string): Promise<ApprovalRecord | null> {
    const rec = this.approvals.get(approvalId);
    if (!rec) return null;
    return {
      id: rec.id,
      status: rec.status,
      resolvedBy: rec.resolvedBy,
      resolutionNote: rec.resolutionNote,
      resolvedAt: rec.resolvedAt,
    };
  }

  public async markApprovalExpired(approvalId: string, resolvedAt: Date): Promise<boolean> {
    const rec = this.approvals.get(approvalId);
    if (!rec || rec.status !== "pending") return false;
    rec.status = "expired";
    rec.resolvedAt = resolvedAt;
    return true;
  }

  public async appendAudit(entry: AuditEntryInput): Promise<void> {
    this.audits.push(entry);
  }

  public async createToolCall(entry: ToolCallLogInput): Promise<void> {
    this.toolCalls.push(entry);
  }

  public async createFinding(entry: RuntimeFindingInput): Promise<string> {
    const id = `find-${randomUUID().slice(0, 8)}`;
    this.findings.push({ ...entry, id });
    return id;
  }

  public async createAlert(entry: RuntimeAlertInput): Promise<string> {
    const id = `alert-${randomUUID().slice(0, 8)}`;
    this.alerts.push({ ...entry, id });
    return id;
  }
}

export interface FakeServerBehavior {
  tools: Tool[];
  callHandler: (name: string, args: Record<string, unknown>) => Promise<CallToolResult>;
  failListTools?: boolean;
}

export function createFakeUpstreamFactory(
  behaviors: Record<string, FakeServerBehavior>,
): UpstreamClientFactory {
  return async (server): Promise<UpstreamMcpClient> => {
    const behavior = behaviors[server.slug];
    if (!behavior) {
      throw new Error(`No fake upstream configured for ${server.slug}`);
    }
    return {
      async listTools() {
        if (behavior.failListTools) throw new Error("Simulated upstream listTools failure");
        return behavior.tools;
      },
      async callTool(name, args) {
        return behavior.callHandler(name, args);
      },
      async close() {},
    };
  };
}
