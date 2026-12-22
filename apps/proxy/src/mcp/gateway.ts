import { randomUUID } from "node:crypto";
import {
  computeFindingFingerprint,
  hashToolDefinition,
  type CallBlockedPayload,
  type CallLoggedPayload,
  type Decision,
  type DriftDetectedPayload,
  type RiskTier,
} from "@mcphub/shared";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { requiresApprovalWhenAnomalyDegraded, scoreToolCallAnomaly } from "../anomaly/index.js";
import { requestAndAwaitApproval, type ApprovalSubscriber } from "../approvals/index.js";
import { ProxyAuditor } from "../audit/index.js";
import type { AuthenticatedAgent } from "../auth/index.js";
import type { ProxyConfig } from "../config.js";
import { publishHubEvent, type EventPublisher } from "../events.js";
import { formatInjectionWarning, screenToolResult } from "../injection/index.js";
import type { ProxyMetrics } from "../metrics/index.js";
import { PolicyProvider } from "../policy/index.js";
import { checkAgentRateLimit, type RateLimitRedis } from "../ratelimit/index.js";
import { redactSecrets } from "../redaction/index.js";
import type { ApprovedServerRecord, ApprovedToolRecord, ProxyStore } from "../store.js";
import type { UpstreamClientFactory } from "./upstream.js";

export const TOOL_NAMESPACE_SEPARATOR = "__";

export interface ProxyGatewayDeps {
  config: ProxyConfig;
  store: ProxyStore;
  redis: RateLimitRedis & EventPublisher;
  approvalSubscriber: ApprovalSubscriber;
  upstreamFactory: UpstreamClientFactory;
  metrics: ProxyMetrics;
  policyProvider: PolicyProvider;
  fetchImpl?: typeof fetch;
}

export interface ToolCallRequest {
  name: string;
  arguments?: Record<string, unknown>;
}

function makeErrorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: redactSecrets(message).value }],
  };
}

function splitNamespacedTool(name: string): { serverSlug?: string; toolName: string } {
  const idx = name.indexOf(TOOL_NAMESPACE_SEPARATOR);
  if (idx > 0 && idx < name.length - TOOL_NAMESPACE_SEPARATOR.length) {
    return {
      serverSlug: name.slice(0, idx),
      toolName: name.slice(idx + TOOL_NAMESPACE_SEPARATOR.length),
    };
  }
  return { toolName: name };
}

function safeJsonByteLength(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function safeComputeToolHash(tool: Tool): string {
  return hashToolDefinition({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: (tool.inputSchema ?? {}) as Record<string, unknown>,
    outputSchema: (tool as { outputSchema?: Record<string, unknown> }).outputSchema ?? null,
  });
}

function summarizeResult(result: CallToolResult): string {
  const parts: string[] = [];
  for (const block of result.content ?? []) {
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else {
      parts.push(`[${block.type}]`);
    }
  }
  const joined = parts.join(" ").trim();
  return redactSecrets(joined).value.slice(0, 1000);
}

export class ProxyGateway {
  private readonly deps: ProxyGatewayDeps;
  private readonly auditor: ProxyAuditor;

  constructor(deps: ProxyGatewayDeps) {
    this.deps = deps;
    this.auditor = new ProxyAuditor(deps.store);
  }

  private async handleDriftDetected(params: {
    server: ApprovedServerRecord;
    toolName: string;
    expectedHash: string;
    observedHash: string;
    agent: AuthenticatedAgent;
    traceId: string;
    reasonDetail: string;
  }): Promise<void> {
    const { server, toolName, expectedHash, observedHash, agent, traceId, reasonDetail } = params;
    const reason = `Live tool definition hash mismatch for "${server.slug}.${toolName}" (${reasonDetail}). Expected ${expectedHash}, observed ${observedHash}. Server approval revoked immediately.`;

    await this.deps.store.revokeServerForDrift(server.id, reason);

    const fingerprint = computeFindingFingerprint({
      scanner: "proxy-drift",
      ruleId: "tool-definition-hash-mismatch",
      file: `${server.slug}:${toolName}`,
      evidence: `${expectedHash}:${observedHash}`,
    });

    const findingId = await this.auditor.recordFinding({
      serverId: server.id,
      versionId: server.approvedVersionId,
      toolName,
      fingerprint,
      scanner: "proxy-drift",
      ruleId: "tool-definition-hash-mismatch",
      category: "drift",
      severity: "critical",
      title: `Tool-definition drift detected on ${server.slug}.${toolName}`,
      description: reason,
      evidence: `expected=${expectedHash}\nobserved=${observedHash}`,
      owaspLlm: ["LLM03:2025", "LLM04:2025"],
      riskPoints: 45,
    });

    const alertId = await this.auditor.recordAlert({
      type: "drift",
      severity: "critical",
      title: `Rug-pull drift detected on ${server.slug}`,
      message: reason,
      serverId: server.id,
      versionId: server.approvedVersionId,
      agentId: agent.id,
      traceId,
      findingId,
    });

    await this.auditor.appendAudit({
      actorType: "proxy",
      actorId: "mcphub-proxy",
      actorLabel: agent.name,
      action: "drift.detected",
      resourceType: "server",
      resourceId: server.id,
      traceId,
      metadata: {
        serverSlug: server.slug,
        versionId: server.approvedVersionId,
        toolName,
        expectedHash,
        observedHash,
        actionTaken: "blocked_and_revoked",
      },
    });

    this.deps.metrics.driftDetectedTotal.inc({ server_slug: server.slug });

    const payload: DriftDetectedPayload = {
      alertId,
      serverId: server.id,
      serverSlug: server.slug,
      versionId: server.approvedVersionId,
      toolName,
      expectedHash,
      observedHash,
      actionTaken: "blocked_and_revoked",
      agentId: agent.id,
      traceId,
    };
    await publishHubEvent(this.deps.redis, "drift.detected", payload, traceId).catch(() => {});
  }

  private async emitBlockTelemetry(params: {
    traceId: string;
    agent: AuthenticatedAgent;
    server?: ApprovedServerRecord;
    toolName: string;
    expectedHash?: string;
    observedHash?: string;
    hashMatched: boolean;
    decision: Decision;
    ruleId: string;
    ruleName: string;
    reason: string;
    capabilities: ApprovedToolRecord["capabilities"];
    riskTier: RiskTier;
    sanitizedArgs: Record<string, unknown>;
    secretsRedacted: boolean;
    anomalyScore?: number;
    anomalyDegraded: boolean;
    approvalId?: string;
    status: "blocked" | "error" | "timeout";
    latencyMs: number;
  }): Promise<void> {
    this.deps.metrics.callsTotal.inc({ decision: params.decision, status: params.status });
    this.deps.metrics.blocksTotal.inc({ rule_id: params.ruleId });
    this.deps.metrics.callLatencyMs.observe(
      { decision: params.decision, status: params.status },
      params.latencyMs,
    );

    await this.auditor
      .recordToolCall({
        traceId: params.traceId,
        agentId: params.agent.id,
        agentName: params.agent.name,
        serverId: params.server?.id,
        serverSlug: params.server?.slug,
        versionId: params.server?.approvedVersionId,
        toolName: params.toolName,
        expectedHash: params.expectedHash,
        observedHash: params.observedHash,
        hashMatched: params.hashMatched,
        decision: params.decision,
        ruleId: params.ruleId,
        ruleName: params.ruleName,
        reason: params.reason,
        capabilities: params.capabilities,
        riskTier: params.riskTier,
        anomalyScore: params.anomalyScore,
        anomalyDegraded: params.anomalyDegraded,
        injectionDetected: false,
        secretsRedacted: params.secretsRedacted,
        approvalId: params.approvalId,
        sanitizedArgs: params.sanitizedArgs,
        resultSummary: params.reason,
        latencyMs: params.latencyMs,
        status: params.status,
      })
      .catch(() => {});

    await this.auditor
      .appendAudit({
        actorType: "agent",
        actorId: params.agent.id,
        actorLabel: params.agent.name,
        action: "tool_call.blocked",
        resourceType: "tool",
        resourceId: params.server ? `${params.server.slug}:${params.toolName}` : params.toolName,
        traceId: params.traceId,
        metadata: {
          ruleId: params.ruleId,
          ruleName: params.ruleName,
          reason: params.reason,
          riskTier: params.riskTier,
          hashMatched: params.hashMatched,
          status: params.status,
          sanitizedArgs: params.sanitizedArgs,
        },
      })
      .catch(() => {});

    const blockedPayload: CallBlockedPayload = {
      traceId: params.traceId,
      agentId: params.agent.id,
      agentName: params.agent.name,
      serverId: params.server?.id,
      serverSlug: params.server?.slug,
      toolName: params.toolName,
      ruleId: params.ruleId,
      ruleName: params.ruleName,
      reason: redactSecrets(params.reason).value,
      riskTier: params.riskTier,
      hashMatched: params.hashMatched,
      latencyMs: params.latencyMs,
    };
    const loggedPayload: CallLoggedPayload = {
      traceId: params.traceId,
      agentId: params.agent.id,
      agentName: params.agent.name,
      serverId: params.server?.id,
      serverSlug: params.server?.slug,
      toolName: params.toolName,
      decision: params.decision,
      status: params.status,
      ruleId: params.ruleId,
      latencyMs: params.latencyMs,
      anomalyScore: params.anomalyScore,
      injectionDetected: false,
    };

    await Promise.all([
      publishHubEvent(this.deps.redis, "call.blocked", blockedPayload, params.traceId),
      publishHubEvent(this.deps.redis, "call.logged", loggedPayload, params.traceId),
    ]).catch(() => {});
  }

  /**
   * Lists ONLY approved tools whose live definitions match their approved SHA-256 hashes.
   * Any server exhibiting drift is immediately revoked and excluded.
   */
  public async listTools(agent: AuthenticatedAgent): Promise<Tool[]> {
    const traceId = randomUUID();
    const rate = await checkAgentRateLimit(this.deps.redis, agent.id, agent.rateLimitPerMin);
    if (!rate.allowed) {
      throw new Error(
        rate.error ??
          `Rate limit exceeded (${rate.limit} requests/min). Retry in ${rate.resetInSeconds}s.`,
      );
    }

    const servers = await this.deps.store.listApprovedServers(
      agent.allowedServerIds.length > 0 ? agent.allowedServerIds : undefined,
    );

    const exposedTools: Tool[] = [];

    for (const server of servers) {
      if (server.status !== "approved" || !server.approvedVersionId) continue;

      const version = await this.deps.store.getVersionById(server.approvedVersionId);
      if (!version) continue;

      const approvedTools = await this.deps.store.listToolsForVersion(server.approvedVersionId);
      const approvedByName = new Map(approvedTools.map((t) => [t.name, t]));

      let liveTools: Tool[] = [];
      let upstream;
      try {
        upstream = await this.deps.upstreamFactory(server, version);
        liveTools = await upstream.listTools();
      } catch {
        // Fail closed: skip unreachable upstream servers rather than exposing unverified tools.
        continue;
      } finally {
        await upstream?.close().catch(() => {});
      }

      let serverDrifted = false;
      const verifiedServerTools: Tool[] = [];

      for (const liveTool of liveTools) {
        const approved = approvedByName.get(liveTool.name);
        let observedHash: string;
        try {
          observedHash = safeComputeToolHash(liveTool);
        } catch {
          serverDrifted = true;
          await this.handleDriftDetected({
            server,
            toolName: liveTool.name,
            expectedHash: approved?.toolHash ?? "missing",
            observedHash: "hash_error",
            agent,
            traceId,
            reasonDetail: "failed to compute canonical hash",
          });
          break;
        }

        if (!approved) {
          serverDrifted = true;
          await this.handleDriftDetected({
            server,
            toolName: liveTool.name,
            expectedHash: "unapproved_new_tool",
            observedHash,
            agent,
            traceId,
            reasonDetail: "unapproved tool appeared in live tools/list",
          });
          break;
        }

        if (observedHash !== approved.toolHash) {
          serverDrifted = true;
          await this.handleDriftDetected({
            server,
            toolName: liveTool.name,
            expectedHash: approved.toolHash,
            observedHash,
            agent,
            traceId,
            reasonDetail: "live tools/list definition changed after approval",
          });
          break;
        }

        verifiedServerTools.push({
          ...liveTool,
          name: `${server.slug}${TOOL_NAMESPACE_SEPARATOR}${liveTool.name}`,
        });
      }

      if (!serverDrifted) {
        exposedTools.push(...verifiedServerTools);
      }
    }

    return exposedTools;
  }

  /**
   * Executes an MCP tool call through all security gates (fail closed at every step).
   */
  public async callTool(
    agent: AuthenticatedAgent,
    request: ToolCallRequest,
  ): Promise<CallToolResult> {
    const startMs = Date.now();
    const traceId = randomUUID();
    const rawArgs = (request.arguments ?? {}) as Record<string, unknown>;
    const redactedArgs = redactSecrets(rawArgs);
    const sanitizedArgs = redactedArgs.value;
    const elapsed = () => Math.max(0, Date.now() - startMs);

    const parsed = splitNamespacedTool(request.name);
    let server: ApprovedServerRecord | undefined;
    let toolRecord: ApprovedToolRecord | null = null;

    // 1. Enforce request argument payload size limit
    const argBytes = safeJsonByteLength(rawArgs);
    if (argBytes > this.deps.config.maxRequestBodyBytes) {
      const reason = `Request payload size (${argBytes} bytes) exceeds limit of ${this.deps.config.maxRequestBodyBytes} bytes.`;
      await this.emitBlockTelemetry({
        traceId,
        agent,
        toolName: request.name,
        hashMatched: false,
        decision: "block",
        ruleId: "request-size-limit",
        ruleName: "Request Size Limit",
        reason,
        capabilities: [],
        riskTier: "safe",
        sanitizedArgs: { truncated: true, byteLength: argBytes },
        secretsRedacted: redactedArgs.redacted,
        anomalyDegraded: false,
        status: "blocked",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked: ${reason}`);
    }

    // 2. Per-agent Redis rate limit (fail closed on limit exceeded or Redis failure)
    const rate = await checkAgentRateLimit(this.deps.redis, agent.id, agent.rateLimitPerMin);
    if (!rate.allowed) {
      const ruleId = rate.error ? "ratelimit-backend-error" : "ratelimit-exceeded";
      const reason =
        rate.error ??
        `Rate limit exceeded for agent "${agent.name}" (${rate.count}/${rate.limit} per minute).`;
      await this.emitBlockTelemetry({
        traceId,
        agent,
        toolName: request.name,
        hashMatched: false,
        decision: "block",
        ruleId,
        ruleName: rate.error ? "Rate Limit Backend Error" : "Rate Limit Exceeded",
        reason,
        capabilities: [],
        riskTier: "safe",
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyDegraded: false,
        status: "blocked",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked: ${reason}`);
    }

    // 3. Resolve approved server & version (fail closed on unapproved server or DB failure)
    try {
      if (parsed.serverSlug) {
        const found = await this.deps.store.getApprovedServerBySlug(parsed.serverSlug);
        if (!found) {
          const reason = `Server "${parsed.serverSlug}" is not approved or does not exist.`;
          await this.emitBlockTelemetry({
            traceId,
            agent,
            toolName: parsed.toolName,
            hashMatched: false,
            decision: "block",
            ruleId: "server-not-approved",
            ruleName: "Unapproved Server Block",
            reason,
            capabilities: [],
            riskTier: "safe",
            sanitizedArgs,
            secretsRedacted: redactedArgs.redacted,
            anomalyDegraded: false,
            status: "blocked",
            latencyMs: elapsed(),
          });
          return makeErrorResult(`Blocked: ${reason}`);
        }
        server = found;
      } else {
        const approvedServers = await this.deps.store.listApprovedServers(
          agent.allowedServerIds.length > 0 ? agent.allowedServerIds : undefined,
        );
        const matches: Array<{ server: ApprovedServerRecord; tool: ApprovedToolRecord }> = [];
        for (const s of approvedServers) {
          const t = await this.deps.store.getToolForVersion(s.approvedVersionId, parsed.toolName);
          if (t) matches.push({ server: s, tool: t });
        }
        if (matches.length === 0) {
          const reason = `No approved server exposes tool "${parsed.toolName}".`;
          await this.emitBlockTelemetry({
            traceId,
            agent,
            toolName: parsed.toolName,
            hashMatched: false,
            decision: "block",
            ruleId: "server-not-approved",
            ruleName: "Unapproved Server Block",
            reason,
            capabilities: [],
            riskTier: "safe",
            sanitizedArgs,
            secretsRedacted: redactedArgs.redacted,
            anomalyDegraded: false,
            status: "blocked",
            latencyMs: elapsed(),
          });
          return makeErrorResult(`Blocked: ${reason}`);
        }
        if (matches.length > 1) {
          const reason = `Ambiguous tool name "${parsed.toolName}" matches multiple approved servers; use "<serverSlug>__<toolName>".`;
          await this.emitBlockTelemetry({
            traceId,
            agent,
            toolName: parsed.toolName,
            hashMatched: false,
            decision: "block",
            ruleId: "ambiguous-tool-shadowing",
            ruleName: "Ambiguous Tool Shadowing Block",
            reason,
            capabilities: [],
            riskTier: "high",
            sanitizedArgs,
            secretsRedacted: redactedArgs.redacted,
            anomalyDegraded: false,
            status: "blocked",
            latencyMs: elapsed(),
          });
          return makeErrorResult(`Blocked: ${reason}`);
        }
        server = matches[0]!.server;
        toolRecord = matches[0]!.tool;
      }

      if (
        server.status !== "approved" ||
        !server.approvedVersionId ||
        (agent.allowedServerIds.length > 0 && !agent.allowedServerIds.includes(server.id))
      ) {
        const reason = `Agent "${agent.name}" is not authorized to invoke server "${server.slug}".`;
        await this.emitBlockTelemetry({
          traceId,
          agent,
          server,
          toolName: parsed.toolName,
          hashMatched: false,
          decision: "block",
          ruleId: "server-not-allowed",
          ruleName: "Server Allowlist Block",
          reason,
          capabilities: [],
          riskTier: server.riskTier,
          sanitizedArgs,
          secretsRedacted: redactedArgs.redacted,
          anomalyDegraded: false,
          status: "blocked",
          latencyMs: elapsed(),
        });
        return makeErrorResult(`Blocked: ${reason}`);
      }

      if (!toolRecord) {
        toolRecord = await this.deps.store.getToolForVersion(
          server.approvedVersionId,
          parsed.toolName,
        );
      }
      if (!toolRecord) {
        const reason = `Tool "${parsed.toolName}" is not in approved version of server "${server.slug}".`;
        await this.emitBlockTelemetry({
          traceId,
          agent,
          server,
          toolName: parsed.toolName,
          hashMatched: false,
          decision: "block",
          ruleId: "tool-not-approved",
          ruleName: "Unapproved Tool Block",
          reason,
          capabilities: [],
          riskTier: server.riskTier,
          sanitizedArgs,
          secretsRedacted: redactedArgs.redacted,
          anomalyDegraded: false,
          status: "blocked",
          latencyMs: elapsed(),
        });
        return makeErrorResult(`Blocked: ${reason}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Database error";
      const reason = `Registry lookup failed (${msg}); failing closed.`;
      await this.emitBlockTelemetry({
        traceId,
        agent,
        server,
        toolName: parsed.toolName,
        hashMatched: false,
        decision: "block",
        ruleId: "registry-backend-error",
        ruleName: "Registry Backend Error",
        reason,
        capabilities: toolRecord?.capabilities ?? [],
        riskTier: server?.riskTier ?? "safe",
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyDegraded: false,
        status: "error",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked: ${reason}`);
    }

    // 4. Load approved version metadata and connect to upstream for LIVE drift verification
    let version;
    try {
      version = await this.deps.store.getVersionById(server.approvedVersionId);
      if (!version) {
        throw new Error(`Approved version ${server.approvedVersionId} not found`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Version lookup failed";
      const reason = `Failed to load approved version metadata (${msg}); failing closed.`;
      await this.emitBlockTelemetry({
        traceId,
        agent,
        server,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        hashMatched: false,
        decision: "block",
        ruleId: "version-backend-error",
        ruleName: "Version Backend Error",
        reason,
        capabilities: toolRecord.capabilities,
        riskTier: server.riskTier,
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyDegraded: false,
        status: "error",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked: ${reason}`);
    }

    let upstream;
    let observedHash: string;
    try {
      upstream = await this.deps.upstreamFactory(server, version);
      const liveTools = await upstream.listTools();
      const liveTool = liveTools.find((t) => t.name === toolRecord!.name);
      if (!liveTool) {
        await upstream.close().catch(() => {});
        const reason = `Tool "${toolRecord.name}" is missing from live server "${server.slug}"; failing closed.`;
        await this.emitBlockTelemetry({
          traceId,
          agent,
          server,
          toolName: toolRecord.name,
          expectedHash: toolRecord.toolHash,
          hashMatched: false,
          decision: "block",
          ruleId: "live-tool-missing",
          ruleName: "Live Tool Missing Block",
          reason,
          capabilities: toolRecord.capabilities,
          riskTier: server.riskTier,
          sanitizedArgs,
          secretsRedacted: redactedArgs.redacted,
          anomalyDegraded: false,
          status: "blocked",
          latencyMs: elapsed(),
        });
        return makeErrorResult(`Blocked: ${reason}`);
      }

      observedHash = safeComputeToolHash(liveTool);
    } catch (err: unknown) {
      await upstream?.close().catch(() => {});
      const msg = err instanceof Error ? err.message : "Upstream or hash check failed";
      const reason = `Live tool verification failed (${msg}); failing closed.`;
      await this.emitBlockTelemetry({
        traceId,
        agent,
        server,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        hashMatched: false,
        decision: "block",
        ruleId: "hash-check-error",
        ruleName: "Tool Hash Check Error",
        reason,
        capabilities: toolRecord.capabilities,
        riskTier: server.riskTier,
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyDegraded: false,
        status: "error",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked: ${reason}`);
    }

    // Rug-pull drift check: block immediately, revoke server approval, emit drift.detected + call.blocked
    if (observedHash !== toolRecord.toolHash) {
      await upstream.close().catch(() => {});
      const reason = `Tool-definition drift detected on "${server.slug}.${toolRecord.name}". Approval revoked immediately.`;
      await this.handleDriftDetected({
        server,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        observedHash,
        agent,
        traceId,
        reasonDetail: "live tools/call definition changed after approval",
      }).catch(() => {});

      await this.emitBlockTelemetry({
        traceId,
        agent,
        server,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        observedHash,
        hashMatched: false,
        decision: "block",
        ruleId: "drift-detected",
        ruleName: "Tool Definition Drift Block",
        reason,
        capabilities: toolRecord.capabilities,
        riskTier: server.riskTier,
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyDegraded: false,
        status: "blocked",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked: ${reason}`);
    }

    // 5. Deterministic policy evaluation (fail closed on any error)
    const policyResult = await this.deps.policyProvider.evaluate({
      agentId: agent.id,
      agentName: agent.name,
      agentTags: agent.tags,
      serverId: server.id,
      serverSlug: server.slug,
      toolName: toolRecord.name,
      capabilities: toolRecord.capabilities,
      serverCapabilities: server.capabilities,
      riskTier: server.riskTier,
      arguments: rawArgs,
    });

    if (policyResult.decision === "block") {
      await upstream.close().catch(() => {});
      await this.emitBlockTelemetry({
        traceId,
        agent,
        server,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        observedHash,
        hashMatched: true,
        decision: "block",
        ruleId: policyResult.ruleId,
        ruleName: policyResult.ruleName,
        reason: policyResult.reason,
        capabilities: toolRecord.capabilities,
        riskTier: server.riskTier,
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyDegraded: false,
        status: "blocked",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked by policy "${policyResult.ruleId}": ${policyResult.reason}`);
    }

    // 6. Anomaly scoring (degrades safely ONLY if anomaly service itself is down)
    const anomaly = await scoreToolCallAnomaly(
      {
        agentId: agent.id,
        serverSlug: server.slug,
        toolName: toolRecord.name,
        argumentsSummary: sanitizedArgs,
      },
      {
        aiServiceUrl: this.deps.config.aiServiceUrl,
        internalServiceToken: this.deps.config.internalServiceToken,
        timeoutMs: this.deps.config.anomalyTimeoutMs,
        fetchImpl: this.deps.fetchImpl,
      },
    );

    let effectiveDecision: Decision = policyResult.decision;
    let effectiveRuleId = policyResult.ruleId;
    let effectiveRuleName = policyResult.ruleName;
    let effectiveReason = policyResult.reason;

    if (anomaly.degraded) {
      this.deps.metrics.anomalyDegradedTotal.inc();
      if (
        effectiveDecision === "allow" &&
        requiresApprovalWhenAnomalyDegraded(toolRecord.capabilities)
      ) {
        effectiveDecision = "needs_approval";
        effectiveRuleId = "anomaly-degraded-approval";
        effectiveRuleName = "Anomaly Service Degraded Safeguard";
        effectiveReason = `AI anomaly scoring unavailable; requiring human approval for [${toolRecord.capabilities.join(", ")}] tool.`;
      }
    } else if (
      anomaly.isAnomalous ||
      (anomaly.score !== undefined && anomaly.score >= this.deps.config.anomalyScoreThreshold)
    ) {
      await this.auditor
        .recordAlert({
          type: "anomaly",
          severity: "high",
          title: `Anomalous tool call detected on ${server.slug}.${toolRecord.name}`,
          message: `Anomaly score ${anomaly.score?.toFixed(2) ?? "n/a"}: ${anomaly.reasons.join("; ")}`,
          serverId: server.id,
          versionId: server.approvedVersionId,
          agentId: agent.id,
          traceId,
        })
        .catch(() => {});

      if (effectiveDecision === "allow") {
        effectiveDecision = "needs_approval";
        effectiveRuleId = "anomaly-score-approval";
        effectiveRuleName = "High Anomaly Score Approval Gate";
        effectiveReason = `Anomalous call pattern (${anomaly.score?.toFixed(2) ?? "high"}): ${anomaly.reasons.join("; ")}`;
      }
    }

    // 7. Human-in-the-loop approval flow
    let approvalId: string | undefined;
    if (effectiveDecision === "needs_approval") {
      try {
        const outcome = await requestAndAwaitApproval(
          {
            traceId,
            agentId: agent.id,
            agentName: agent.name,
            serverId: server.id,
            serverSlug: server.slug,
            versionId: server.approvedVersionId,
            toolName: toolRecord.name,
            toolHash: toolRecord.toolHash,
            sanitizedArgs,
            ruleId: effectiveRuleId,
            reason: effectiveReason,
            riskTier: server.riskTier,
            capabilities: toolRecord.capabilities,
            anomalyScore: anomaly.score,
            timeoutSeconds: this.deps.config.approvalTimeoutSeconds,
          },
          this.deps.store,
          this.deps.redis,
          this.deps.approvalSubscriber,
        );
        approvalId = outcome.approvalId;
        this.deps.metrics.approvalsTotal.inc({ status: outcome.status });

        if (outcome.status !== "approved") {
          await upstream.close().catch(() => {});
          const status = outcome.status === "expired" ? "timeout" : "blocked";
          const reason =
            outcome.status === "expired"
              ? `Approval ${outcome.approvalId} timed out and expired; failing closed.`
              : `Approval ${outcome.approvalId} was denied${outcome.note ? `: ${outcome.note}` : "."}`;

          await this.auditor
            .appendAudit({
              actorType: outcome.status === "expired" ? "system" : "user",
              actorId: outcome.resolvedBy ?? "system:timeout",
              action: `approval.${outcome.status}`,
              resourceType: "approval",
              resourceId: outcome.approvalId,
              traceId,
              metadata: { serverSlug: server.slug, toolName: toolRecord.name, note: outcome.note },
            })
            .catch(() => {});

          await this.emitBlockTelemetry({
            traceId,
            agent,
            server,
            toolName: toolRecord.name,
            expectedHash: toolRecord.toolHash,
            observedHash,
            hashMatched: true,
            decision: "needs_approval",
            ruleId: effectiveRuleId,
            ruleName: effectiveRuleName,
            reason,
            capabilities: toolRecord.capabilities,
            riskTier: server.riskTier,
            sanitizedArgs,
            secretsRedacted: redactedArgs.redacted,
            anomalyScore: anomaly.score,
            anomalyDegraded: anomaly.degraded,
            approvalId,
            status,
            latencyMs: elapsed(),
          });
          return makeErrorResult(`Blocked: ${reason}`);
        }
      } catch (err: unknown) {
        await upstream.close().catch(() => {});
        const msg = err instanceof Error ? err.message : "Approval backend error";
        const reason = `Approval workflow failed (${msg}); failing closed.`;
        await this.emitBlockTelemetry({
          traceId,
          agent,
          server,
          toolName: toolRecord.name,
          expectedHash: toolRecord.toolHash,
          observedHash,
          hashMatched: true,
          decision: "needs_approval",
          ruleId: effectiveRuleId,
          ruleName: effectiveRuleName,
          reason,
          capabilities: toolRecord.capabilities,
          riskTier: server.riskTier,
          sanitizedArgs,
          secretsRedacted: redactedArgs.redacted,
          anomalyScore: anomaly.score,
          anomalyDegraded: anomaly.degraded,
          status: "error",
          latencyMs: elapsed(),
        });
        return makeErrorResult(`Blocked: ${reason}`);
      }
    }

    // 8. Execute tool call against verified upstream
    let rawResult: CallToolResult;
    try {
      rawResult = await upstream.callTool(
        toolRecord.name,
        rawArgs,
        this.deps.config.upstreamCallTimeoutMs,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Upstream execution failed";
      const safeErr = redactSecrets(msg).value;
      await this.emitBlockTelemetry({
        traceId,
        agent,
        server,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        observedHash,
        hashMatched: true,
        decision: effectiveDecision,
        ruleId: effectiveRuleId,
        ruleName: effectiveRuleName,
        reason: `Upstream execution error: ${safeErr}`,
        capabilities: toolRecord.capabilities,
        riskTier: server.riskTier,
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyScore: anomaly.score,
        anomalyDegraded: anomaly.degraded,
        approvalId,
        status: "error",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Upstream error: ${safeErr}`);
    } finally {
      await upstream.close().catch(() => {});
    }

    // 9. Enforce max tool result byte size
    const resultBytes = safeJsonByteLength(rawResult);
    if (resultBytes > this.deps.config.maxToolResultBytes) {
      const reason = `Tool result size (${resultBytes} bytes) exceeds limit of ${this.deps.config.maxToolResultBytes} bytes.`;
      await this.emitBlockTelemetry({
        traceId,
        agent,
        server,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        observedHash,
        hashMatched: true,
        decision: effectiveDecision,
        ruleId: "result-size-limit",
        ruleName: "Result Size Limit",
        reason,
        capabilities: toolRecord.capabilities,
        riskTier: server.riskTier,
        sanitizedArgs,
        secretsRedacted: redactedArgs.redacted,
        anomalyScore: anomaly.score,
        anomalyDegraded: anomaly.degraded,
        approvalId,
        status: "blocked",
        latencyMs: elapsed(),
      });
      return makeErrorResult(`Blocked: ${reason}`);
    }

    // 10. Secret redaction on tool output
    const redactedResult = redactSecrets(rawResult);
    const anySecretsRedacted = redactedArgs.redacted || redactedResult.redacted;

    // 11. Prompt-injection screening on tool output
    const screening = screenToolResult(redactedResult.value);
    let finalResult = screening.sanitizedValue;

    if (screening.detected) {
      this.deps.metrics.injectionDetectedTotal.inc({ server_slug: server.slug });

      const warningText = formatInjectionWarning(screening.signals);
      finalResult = {
        ...finalResult,
        content: [{ type: "text", text: warningText }, ...(finalResult.content ?? [])],
      };

      const fingerprint = computeFindingFingerprint({
        scanner: "proxy-injection",
        ruleId: `result-injection-${screening.signals[0] ?? "unknown"}`,
        file: `${server.slug}:${toolRecord.name}`,
        evidence: screening.evidence ?? screening.signals.join(","),
      });

      const findingId = await this.auditor
        .recordFinding({
          serverId: server.id,
          versionId: server.approvedVersionId,
          toolName: toolRecord.name,
          fingerprint,
          scanner: "proxy-injection",
          ruleId: "result-prompt-injection",
          category: "injection",
          severity: "high",
          title: `Prompt injection detected in output of ${server.slug}.${toolRecord.name}`,
          description: `Tool output contained suspicious prompt-injection signals: ${screening.signals.join(", ")}.`,
          evidence: screening.evidence,
          hiddenChars: screening.hiddenChars,
          owaspLlm: ["LLM01:2025", "LLM05:2025"],
          riskPoints: 25,
        })
        .catch(() => "");

      await this.auditor
        .recordAlert({
          type: "injection",
          severity: "high",
          title: `Prompt injection flagged in ${server.slug}.${toolRecord.name} output`,
          message: `Signals: ${screening.signals.join(", ")}. Output was sanitized and annotated.`,
          serverId: server.id,
          versionId: server.approvedVersionId,
          agentId: agent.id,
          traceId,
          findingId: findingId || undefined,
        })
        .catch(() => {});

      await this.auditor
        .appendAudit({
          actorType: "proxy",
          actorId: "mcphub-proxy",
          action: "injection.detected",
          resourceType: "tool",
          resourceId: `${server.slug}:${toolRecord.name}`,
          traceId,
          metadata: {
            signals: screening.signals,
            hiddenCharCount: screening.hiddenChars.length,
          },
        })
        .catch(() => {});
    }

    // 12. Record tool_call, hash-chained audit entry, metrics, and emit call.logged
    const latencyMs = elapsed();
    this.deps.metrics.callsTotal.inc({ decision: effectiveDecision, status: "ok" });
    this.deps.metrics.callLatencyMs.observe(
      { decision: effectiveDecision, status: "ok" },
      latencyMs,
    );

    const resultSummary = summarizeResult(finalResult);

    await this.auditor
      .recordToolCall({
        traceId,
        agentId: agent.id,
        agentName: agent.name,
        serverId: server.id,
        serverSlug: server.slug,
        versionId: server.approvedVersionId,
        toolName: toolRecord.name,
        expectedHash: toolRecord.toolHash,
        observedHash,
        hashMatched: true,
        decision: effectiveDecision,
        ruleId: effectiveRuleId,
        ruleName: effectiveRuleName,
        reason: effectiveReason,
        capabilities: toolRecord.capabilities,
        riskTier: server.riskTier,
        anomalyScore: anomaly.score,
        anomalyDegraded: anomaly.degraded,
        injectionDetected: screening.detected,
        secretsRedacted: anySecretsRedacted,
        approvalId,
        sanitizedArgs,
        resultSummary,
        latencyMs,
        status: "ok",
      })
      .catch(() => {});

    await this.auditor
      .appendAudit({
        actorType: "agent",
        actorId: agent.id,
        actorLabel: agent.name,
        action: "tool_call.allowed",
        resourceType: "tool",
        resourceId: `${server.slug}:${toolRecord.name}`,
        traceId,
        metadata: {
          ruleId: effectiveRuleId,
          decision: effectiveDecision,
          hashMatched: true,
          anomalyScore: anomaly.score,
          anomalyDegraded: anomaly.degraded,
          injectionDetected: screening.detected,
          secretsRedacted: anySecretsRedacted,
          approvalId,
          latencyMs,
        },
      })
      .catch(() => {});

    const loggedPayload: CallLoggedPayload = {
      traceId,
      agentId: agent.id,
      agentName: agent.name,
      serverId: server.id,
      serverSlug: server.slug,
      toolName: toolRecord.name,
      decision: effectiveDecision,
      status: "ok",
      ruleId: effectiveRuleId,
      latencyMs,
      anomalyScore: anomaly.score,
      injectionDetected: screening.detected,
    };
    await publishHubEvent(this.deps.redis, "call.logged", loggedPayload, traceId).catch(() => {});

    return finalResult;
  }
}
