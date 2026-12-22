import { Router } from "express";
import { z } from "zod";
import {
  AgentModel,
  PolicyModel,
  ScanModel,
  ServerModel,
  ServerVersionModel,
  ToolModel,
} from "@mcphub/db";
import { evaluatePolicy } from "@mcphub/policy-engine";
import {
  CapabilitySchema,
  DecisionSchema,
  PaginationQuerySchema,
  RiskTierSchema,
  ServerStatusSchema,
  TransportTypeSchema,
  type Capability,
  type PolicyRule,
  type RiskTier,
} from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, getParam, validateBody, validateQuery } from "../../middleware/validate.js";
import { assertSafeExternalUrl } from "../../services/ssrf.js";
import { safeAppendAuditLog } from "../../services/audit.js";
import {
  serializeScan,
  serializeServer,
  serializeVersion,
} from "../../services/serializers.js";

const ListServersQuerySchema = PaginationQuerySchema.extend({
  q: z.string().max(500).optional(),
  mode: z.enum(["keyword", "semantic"]).default("keyword"),
  status: ServerStatusSchema.optional(),
  riskTier: RiskTierSchema.optional(),
  capability: CapabilitySchema.optional(),
});

const ServerImportSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, numbers, and hyphens only")
    .optional(),
  description: z.string().max(4000).default(""),
  sourceType: z.enum(["git", "manifest"]),
  sourceUrl: z.string().max(2048).optional(),
  version: z.string().trim().min(1).max(64).default("1.0.0"),
  transport: TransportTypeSchema,
  upstreamUrl: z.string().max(2048).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  manifest: z.record(z.string(), z.unknown()).optional(),
});

const UpdateServerSchema = z.object({
  description: z.string().max(4000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  transport: TransportTypeSchema.optional(),
  upstreamUrl: z.string().max(2048).optional(),
});

const ReviewServerSchema = z.object({
  versionId: z.string().min(1),
  action: z.enum(["approve", "reject", "revoke"]),
  reason: z.string().trim().min(3).max(1000),
});

const GraphQuerySchema = z.object({
  agentId: z.string().optional(),
  serverId: z.string().optional(),
  decision: DecisionSchema.optional(),
});

export function toSlug(name: string): string {
  // Linear-time normalization (no anchored quantifiers that can backtrack polynomially).
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter(Boolean)
    .join("-")
    .slice(0, 64);
  return base || `server-${Date.now()}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractEnvKeys(manifest?: Record<string, unknown>): string[] {
  if (!manifest) return [];
  const raw = manifest.envKeys ?? manifest.env;
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === "string" && /^[A-Z0-9_]+$/i.test(v));
  }
  if (raw && typeof raw === "object") {
    return Object.keys(raw).filter((k) => /^[A-Z0-9_]+$/i.test(k));
  }
  return [];
}

export function createServersRouter(deps: AppDeps): Router {
  const router = Router();

  // GET /api/v1/servers
  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ListServersQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, q, mode, status, riskTier, capability } = req.validatedQuery as z.infer<
        typeof ListServersQuerySchema
      >;

      const filter: Record<string, unknown> = {};
      if (status) {
        filter.status = status;
      } else {
        filter.status = { $ne: "archived" };
      }
      if (riskTier) filter.riskTier = riskTier;
      if (capability) filter.capabilities = capability;

      let searchModeUsed: "keyword" | "semantic" = "keyword";
      const scoreMap = new Map<string, number>();

      if (mode === "semantic" && q && q.trim().length > 0) {
        try {
          const aiResult = await deps.aiClient.search(q.trim(), Math.min(50, limit * 2));
          if (aiResult.results.length > 0) {
            const ids = aiResult.results
              .map((r) => r.id)
              .filter((id) => /^[0-9a-fA-F]{24}$/.test(id));
            if (ids.length > 0) {
              searchModeUsed = "semantic";
              for (const r of aiResult.results) {
                scoreMap.set(r.id, r.score);
              }
              filter._id = { $in: ids };
            }
          } else {
            searchModeUsed = "semantic";
            res.status(200).json({
              page,
              limit,
              total: 0,
              totalPages: 1,
              searchModeUsed,
              items: [],
            });
            return;
          }
        } catch (err) {
          // Graceful fallback to keyword search when AI service is unavailable
          deps.logger.warn("semantic_search_fallback_to_keyword", { error: err });
          searchModeUsed = "keyword";
        }
      }

      if (searchModeUsed === "keyword" && q && q.trim().length > 0) {
        const rx = new RegExp(escapeRegex(q.trim()), "i");
        filter.$or = [{ name: rx }, { slug: rx }, { description: rx }, { tags: rx }];
      }

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ServerModel.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
        ServerModel.countDocuments(filter),
      ]);

      let items = docs.map((d) => {
        const id = String(d._id);
        return serializeServer(
          d as unknown as Record<string, unknown>,
          scoreMap.get(id) ?? null,
        );
      });

      if (searchModeUsed === "semantic") {
        items = items.sort(
          (a, b) => (b.similarityScore ?? 0) - (a.similarityScore ?? 0),
        );
      }

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        searchModeUsed,
        items,
      });
    }),
  );

  // GET /api/v1/servers/graph (MUST be defined before /:serverId)
  router.get(
    "/graph",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(GraphQuerySchema),
    asyncHandler(async (req, res) => {
      const { agentId, serverId, decision } = req.validatedQuery as z.infer<
        typeof GraphQuerySchema
      >;

      if (agentId) assertObjectId(agentId, "agentId");
      if (serverId) assertObjectId(serverId, "serverId");

      const agentFilter: Record<string, unknown> = { enabled: true };
      if (agentId) agentFilter._id = agentId;

      const serverFilter: Record<string, unknown> = {
        status: { $in: ["approved", "pending_review", "quarantined", "drift_detected"] },
      };
      if (serverId) serverFilter._id = serverId;

      const [agents, servers, policyDocs] = await Promise.all([
        AgentModel.find(agentFilter).select({ apiKeys: 0 }).lean(),
        ServerModel.find(serverFilter).lean(),
        PolicyModel.find({ enabled: true }).sort({ priority: 1 }).lean(),
      ]);

      const versionIds = servers
        .map((s) => s.approvedVersionId ?? s.currentVersionId)
        .filter((v): v is NonNullable<typeof v> => Boolean(v));

      const tools = versionIds.length
        ? await ToolModel.find({ versionId: { $in: versionIds } }).lean()
        : [];

      const rules: PolicyRule[] = policyDocs.map((p) => ({
        ruleId: p.ruleId,
        name: p.name,
        description: p.description,
        enabled: p.enabled,
        priority: p.priority,
        effect: p.effect as PolicyRule["effect"],
        conditions: (p.conditions ?? {}) as PolicyRule["conditions"],
        isSystem: p.isSystem,
      }));

      const nodes: Array<{
        id: string;
        type: "agent" | "server" | "tool";
        label: string;
        data: Record<string, unknown>;
      }> = [];
      const edges: Array<{
        id: string;
        source: string;
        target: string;
        decision: string;
        ruleId: string;
        reason: string;
      }> = [];

      const addedServerIds = new Set<string>();
      const addedToolIds = new Set<string>();
      const addedAgentIds = new Set<string>();

      const toolsByVersion = new Map<string, typeof tools>();
      for (const tool of tools) {
        const vid = String(tool.versionId);
        const list = toolsByVersion.get(vid) ?? [];
        list.push(tool);
        toolsByVersion.set(vid, list);
      }

      for (const agent of agents) {
        const aId = String(agent._id);
        for (const server of servers) {
          const sId = String(server._id);
          const serverCaps = (server.capabilities ?? []) as Capability[];
          const evalResult = evaluatePolicy(rules, {
            agentId: aId,
            agentName: agent.name,
            agentTags: agent.tags ?? [],
            serverId: sId,
            serverSlug: server.slug,
            toolName: "*",
            capabilities: serverCaps,
            riskTier: (server.riskTier ?? "safe") as RiskTier,
          });

          if (decision && evalResult.decision !== decision) {
            continue;
          }

          if (!addedAgentIds.has(aId)) {
            addedAgentIds.add(aId);
            nodes.push({
              id: `agent:${aId}`,
              type: "agent",
              label: agent.name,
              data: { agentId: aId, tags: agent.tags ?? [] },
            });
          }

          if (!addedServerIds.has(sId)) {
            addedServerIds.add(sId);
            nodes.push({
              id: `server:${sId}`,
              type: "server",
              label: server.name,
              data: {
                serverId: sId,
                slug: server.slug,
                status: server.status,
                riskTier: server.riskTier,
                riskScore: server.riskScore,
                capabilities: serverCaps,
              },
            });
          }

          edges.push({
            id: `edge:agent:${aId}->server:${sId}`,
            source: `agent:${aId}`,
            target: `server:${sId}`,
            decision: evalResult.decision,
            ruleId: evalResult.ruleId,
            reason: evalResult.reason,
          });

          const activeVersionId = server.approvedVersionId ?? server.currentVersionId;
          const serverTools = activeVersionId
            ? toolsByVersion.get(String(activeVersionId)) ?? []
            : [];
          for (const tool of serverTools) {
            const tId = String(tool._id);
            const toolCaps = (tool.capabilities ?? []) as Capability[];
            const toolEval = evaluatePolicy(rules, {
              agentId: aId,
              agentName: agent.name,
              agentTags: agent.tags ?? [],
              serverId: sId,
              serverSlug: server.slug,
              toolName: tool.name,
              capabilities: toolCaps.length > 0 ? toolCaps : serverCaps,
              riskTier: (server.riskTier ?? "safe") as RiskTier,
            });
            if (!addedToolIds.has(tId)) {
              addedToolIds.add(tId);
              nodes.push({
                id: `tool:${tId}`,
                type: "tool",
                label: tool.name,
                data: {
                  toolId: tId,
                  serverId: sId,
                  capabilities: toolCaps,
                  hasHiddenChars: tool.hasHiddenChars,
                },
              });
              edges.push({
                id: `edge:server:${sId}->tool:${tId}`,
                source: `server:${sId}`,
                target: `tool:${tId}`,
                decision: toolEval.decision,
                ruleId: toolEval.ruleId,
                reason: toolEval.reason,
              });
            }
          }
        }
      }

      res.status(200).json({ nodes, edges });
    }),
  );

  // POST /api/v1/servers (SSRF-safe import, no code execution)
  router.post(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateBody(ServerImportSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as z.infer<typeof ServerImportSchema>;

      let validatedSourceUrl: string | undefined;
      if (body.sourceType === "git") {
        if (!body.sourceUrl) {
          throw new ApiError(400, "SOURCE_URL_REQUIRED", "sourceUrl is required for git imports");
        }
        const safeUrl = await assertSafeExternalUrl(body.sourceUrl, deps.dnsResolver);
        validatedSourceUrl = safeUrl.toString();
      } else if (!body.manifest) {
        throw new ApiError(400, "MANIFEST_REQUIRED", "manifest object is required for manifest imports");
      }

      let validatedUpstreamUrl: string | undefined;
      if (body.upstreamUrl) {
        const safeUpstream = await assertSafeExternalUrl(body.upstreamUrl, deps.dnsResolver);
        validatedUpstreamUrl = safeUpstream.toString();
      } else if (body.transport === "streamable_http") {
        throw new ApiError(
          400,
          "UPSTREAM_URL_REQUIRED",
          "upstreamUrl is required for streamable_http servers",
        );
      }

      const slug = body.slug ?? toSlug(body.name);
      const existing = await ServerModel.findOne({ slug }).lean();
      if (existing) {
        throw new ApiError(409, "SERVER_SLUG_EXISTS", `Server with slug "${slug}" already exists`);
      }

      const envKeys = extractEnvKeys(body.manifest);
      const command =
        body.manifest && typeof body.manifest.command === "string"
          ? body.manifest.command
          : undefined;
      const args =
        body.manifest && Array.isArray(body.manifest.args)
          ? body.manifest.args.filter((a): a is string => typeof a === "string")
          : [];

      const serverDoc = await ServerModel.create({
        slug,
        name: body.name,
        description: body.description || `Imported MCP server ${body.name}`,
        sourceType: body.sourceType,
        sourceUrl: validatedSourceUrl,
        transport: body.transport,
        upstreamUrl: validatedUpstreamUrl,
        ownerId: req.user!.id,
        status: "pending_scan",
        riskScore: 0,
        riskTier: "safe",
        capabilities: [],
        tags: body.tags,
      });

      const versionDoc = await ServerVersionModel.create({
        serverId: serverDoc._id,
        version: body.version,
        manifest: body.manifest ?? {},
        command,
        args,
        envKeys,
        status: "pending_scan",
        createdBy: req.user!.id,
      });

      serverDoc.currentVersionId = versionDoc._id;
      await serverDoc.save();

      const scanTempId = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const idempotencyKey = `static-${String(versionDoc._id)}-${scanTempId}`;

      const scanDoc = await ScanModel.create({
        serverId: serverDoc._id,
        versionId: versionDoc._id,
        scanType: "full",
        status: "queued",
        idempotencyKey,
        progress: 0,
        stage: "queued",
        triggeredBy: req.user!.id,
      });

      try {
        const jobId = await deps.queues.enqueueStaticScan({
          scanId: String(scanDoc._id),
          serverId: String(serverDoc._id),
          versionId: String(versionDoc._id),
          idempotencyKey,
          sourceType: body.sourceType,
          sourceRef: validatedSourceUrl ?? `manifest:${String(versionDoc._id)}`,
          chainSandbox: true,
          chainDiff: false,
          triggeredBy: req.user!.id,
        });
        scanDoc.jobId = jobId;
        await scanDoc.save();
      } catch (err) {
        scanDoc.status = "failed";
        scanDoc.error = err instanceof Error ? err.message : "Failed to enqueue scan job";
        await scanDoc.save();
        deps.logger.error("server_import_queue_failed", {
          serverId: String(serverDoc._id),
          error: err,
        });
      }

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "server.imported",
        resourceType: "server",
        resourceId: String(serverDoc._id),
        traceId: req.requestId,
        metadata: {
          slug: serverDoc.slug,
          sourceType: body.sourceType,
          transport: body.transport,
          version: body.version,
          scanStatus: scanDoc.status,
        },
      });

      res.status(201).json({
        server: serializeServer(serverDoc.toObject() as unknown as Record<string, unknown>),
        version: serializeVersion(versionDoc.toObject() as unknown as Record<string, unknown>),
        scan: serializeScan(scanDoc.toObject() as unknown as Record<string, unknown>),
      });
    }),
  );

  // GET /api/v1/servers/:serverId
  router.get(
    "/:serverId",
    requireRole("developer", "reviewer", "admin"),
    asyncHandler(async (req, res) => {
      const serverId = assertObjectId(getParam(req, "serverId"), "serverId");
      const doc = await ServerModel.findById(serverId).lean();
      if (!doc) {
        throw new ApiError(404, "SERVER_NOT_FOUND", "Server not found");
      }
      res.status(200).json(serializeServer(doc as unknown as Record<string, unknown>));
    }),
  );

  // PATCH /api/v1/servers/:serverId
  router.patch(
    "/:serverId",
    requireRole("reviewer", "admin"),
    validateBody(UpdateServerSchema),
    asyncHandler(async (req, res) => {
      const serverId = assertObjectId(getParam(req, "serverId"), "serverId");
      const body = req.validatedBody as z.infer<typeof UpdateServerSchema>;

      if (body.upstreamUrl) {
        await assertSafeExternalUrl(body.upstreamUrl, deps.dnsResolver);
      }

      const doc = await ServerModel.findById(serverId);
      if (!doc) {
        throw new ApiError(404, "SERVER_NOT_FOUND", "Server not found");
      }
      if (body.description !== undefined) doc.description = body.description;
      if (body.tags !== undefined) doc.tags = body.tags;
      if (body.transport !== undefined) doc.transport = body.transport;
      if (body.upstreamUrl !== undefined) doc.upstreamUrl = body.upstreamUrl;
      await doc.save();

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "server.updated",
        resourceType: "server",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: { updatedFields: Object.keys(body) },
      });

      res.status(200).json(serializeServer(doc.toObject() as unknown as Record<string, unknown>));
    }),
  );

  // DELETE /api/v1/servers/:serverId (archive, admin only)
  router.delete(
    "/:serverId",
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const serverId = assertObjectId(getParam(req, "serverId"), "serverId");
      const doc = await ServerModel.findById(serverId);
      if (!doc) {
        throw new ApiError(404, "SERVER_NOT_FOUND", "Server not found");
      }
      doc.status = "archived";
      doc.approvedVersionId = undefined;
      doc.approvedBundleHash = undefined;
      await doc.save();

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "server.archived",
        resourceType: "server",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: { slug: doc.slug },
      });

      res.status(204).send();
    }),
  );

  // POST /api/v1/servers/:serverId/review (reviewer+)
  router.post(
    "/:serverId/review",
    requireRole("reviewer", "admin"),
    validateBody(ReviewServerSchema),
    asyncHandler(async (req, res) => {
      const serverId = assertObjectId(getParam(req, "serverId"), "serverId");
      const body = req.validatedBody as z.infer<typeof ReviewServerSchema>;
      const versionId = assertObjectId(body.versionId, "versionId");

      const [server, version] = await Promise.all([
        ServerModel.findById(serverId),
        ServerVersionModel.findOne({ _id: versionId, serverId }),
      ]);
      if (!server) {
        throw new ApiError(404, "SERVER_NOT_FOUND", "Server not found");
      }
      if (!version) {
        throw new ApiError(404, "VERSION_NOT_FOUND", "Server version not found");
      }

      const now = new Date();
      if (body.action === "approve") {
        server.status = "approved";
        server.approvedVersionId = version._id;
        server.approvedBundleHash = version.bundleHash ?? undefined;
        server.approvedBy = req.user!.id as unknown as typeof server.approvedBy;
        server.approvedAt = now;
        server.revokedReason = undefined;
        version.status = "approved";
        version.approvedBy = req.user!.id as unknown as typeof version.approvedBy;
        version.approvedAt = now;
        version.reviewNote = body.reason;
      } else if (body.action === "reject") {
        server.status = "rejected";
        server.revokedReason = body.reason;
        if (String(server.approvedVersionId ?? "") === versionId) {
          server.approvedVersionId = undefined;
          server.approvedBundleHash = undefined;
        }
        version.status = "rejected";
        version.reviewNote = body.reason;
      } else {
        server.status = "revoked";
        server.approvedVersionId = undefined;
        server.approvedBundleHash = undefined;
        server.revokedReason = body.reason;
        version.status = "revoked";
        version.reviewNote = body.reason;
      }

      await Promise.all([server.save(), version.save()]);

      const actionMap = {
        approve: "server.approved",
        reject: "server.rejected",
        revoke: "server.revoked",
      } as const;

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: actionMap[body.action],
        resourceType: "server",
        resourceId: String(server._id),
        traceId: req.requestId,
        metadata: {
          versionId: String(version._id),
          version: version.version,
          reason: body.reason,
        },
      });

      res.status(200).json({
        server: serializeServer(server.toObject() as unknown as Record<string, unknown>),
        version: serializeVersion(version.toObject() as unknown as Record<string, unknown>),
      });
    }),
  );

  return router;
}
