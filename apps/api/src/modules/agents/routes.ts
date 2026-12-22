import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { AgentModel } from "@mcphub/db";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, getParam, validateBody } from "../../middleware/validate.js";
import { safeAppendAuditLog } from "../../services/audit.js";
import { serializeAgent } from "../../services/serializers.js";

const CreateAgentSchema = z.object({
  name: z.string().trim().min(2).max(64),
  description: z.string().max(500).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  rateLimitPerMin: z.number().int().min(1).max(6000).default(60),
});

const CreateKeySchema = z.object({
  label: z.string().trim().min(1).max(64),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export function hashAgentApiKey(pepper: string, rawKey: string): string {
  return createHmac("sha256", pepper).update(rawKey, "utf8").digest("hex");
}

export function generateAgentApiKey(): { keyPrefix: string; rawKey: string } {
  const prefix = randomBytes(4).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  const rawKey = `mcphub_ak_${prefix}_${secret}`;
  return { keyPrefix: `mcphub_ak_${prefix}`, rawKey };
}

export function createAgentsRouter(deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    asyncHandler(async (_req, res) => {
      const docs = await AgentModel.find({})
        .select({ "apiKeys.keyHash": 0 })
        .sort({ createdAt: -1 })
        .lean();
      res.status(200).json({
        items: docs.map((d) => serializeAgent(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.post(
    "/",
    requireRole("admin"),
    validateBody(CreateAgentSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as z.infer<typeof CreateAgentSchema>;

      const existing = await AgentModel.findOne({ name: body.name }).lean();
      if (existing) {
        throw new ApiError(409, "AGENT_EXISTS", `Agent "${body.name}" already exists`);
      }

      const doc = await AgentModel.create({
        name: body.name,
        description: body.description,
        tags: body.tags,
        ownerId: req.user!.id,
        rateLimitPerMin: body.rateLimitPerMin,
        enabled: true,
        apiKeys: [],
      });

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "agent.created",
        resourceType: "agent",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: { name: doc.name, tags: doc.tags },
      });

      res.status(201).json(serializeAgent(doc.toObject() as unknown as Record<string, unknown>));
    }),
  );

  router.post(
    "/:agentId/keys",
    requireRole("admin"),
    validateBody(CreateKeySchema),
    asyncHandler(async (req, res) => {
      if (!deps.config.agentKeyPepper) {
        throw new ApiError(
          503,
          "AGENT_KEY_PEPPER_MISSING",
          "Agent API key signing secret (AGENT_KEY_PEPPER) is not configured",
        );
      }

      const agentId = assertObjectId(getParam(req, "agentId"), "agentId");
      const { label, expiresInDays } = req.validatedBody as z.infer<typeof CreateKeySchema>;

      const agent = await AgentModel.findById(agentId);
      if (!agent) {
        throw new ApiError(404, "AGENT_NOT_FOUND", "Agent not found");
      }

      const keyId = randomUUID();
      const { keyPrefix, rawKey } = generateAgentApiKey();
      const keyHash = hashAgentApiKey(deps.config.agentKeyPepper, rawKey);
      const createdAt = new Date();
      const expiresAt = expiresInDays
        ? new Date(createdAt.getTime() + expiresInDays * 86_400_000)
        : undefined;

      agent.apiKeys.push({
        keyId,
        label,
        keyPrefix,
        keyHash,
        revoked: false,
        createdAt,
        expiresAt,
      });
      await agent.save();

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "agent.key_created",
        resourceType: "agent",
        resourceId: String(agent._id),
        traceId: req.requestId,
        metadata: { keyId, keyPrefix, label },
      });

      // rawKey returned ONCE and NEVER persisted in plaintext
      res.status(201).json({
        keyId,
        keyPrefix,
        rawKey,
        label,
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt?.toISOString() ?? null,
      });
    }),
  );

  router.post(
    "/:agentId/keys/:keyId/revoke",
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const agentId = assertObjectId(getParam(req, "agentId"), "agentId");
      const keyId = getParam(req, "keyId");

      const agent = await AgentModel.findById(agentId);
      if (!agent) {
        throw new ApiError(404, "AGENT_NOT_FOUND", "Agent not found");
      }

      const entry = agent.apiKeys.find((k) => k.keyId === keyId);
      if (!entry) {
        throw new ApiError(404, "API_KEY_NOT_FOUND", "API key not found for this agent");
      }

      entry.revoked = true;
      entry.revokedAt = new Date();
      await agent.save();

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "agent.key_revoked",
        resourceType: "agent",
        resourceId: String(agent._id),
        traceId: req.requestId,
        metadata: { keyId, keyPrefix: entry.keyPrefix },
      });

      res.status(200).json(serializeAgent(agent.toObject() as unknown as Record<string, unknown>));
    }),
  );

  return router;
}
