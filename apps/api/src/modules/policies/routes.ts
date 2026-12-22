import { Router } from "express";
import { z } from "zod";
import { PolicyModel } from "@mcphub/db";
import { evaluatePolicy } from "@mcphub/policy-engine";
import {
  CapabilitySchema,
  DecisionSchema,
  PolicyConditionsSchema,
  RiskTierSchema,
  type PolicyRule,
} from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, getParam, validateBody } from "../../middleware/validate.js";
import { safeAppendAuditLog } from "../../services/audit.js";
import { serializePolicy } from "../../services/serializers.js";

const PolicyInputSchema = z.object({
  ruleId: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]+$/, "ruleId must contain lowercase letters, numbers, and hyphens")
    .optional(),
  name: z.string().trim().min(2).max(100),
  description: z.string().max(1000),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(1).max(10000),
  effect: DecisionSchema,
  conditions: PolicyConditionsSchema,
});

const PolicyTestSchema = z.object({
  agentId: z.string().optional(),
  agentName: z.string().min(1),
  agentTags: z.array(z.string()).default([]),
  serverId: z.string().optional(),
  serverSlug: z.string().min(1),
  toolName: z.string().min(1),
  capabilities: z.array(CapabilitySchema),
  riskTier: RiskTierSchema,
  arguments: z.record(z.string(), z.unknown()).optional(),
});

export function toRuleId(name: string): string {
  // Linear-time normalization (no anchored quantifiers that can backtrack polynomially).
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter(Boolean)
    .join("-")
    .slice(0, 48);
  return `pol-${base || "rule"}-${Math.floor(Math.random() * 1e4)}`;
}

export function createPoliciesRouter(deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    asyncHandler(async (_req, res) => {
      const docs = await PolicyModel.find({}).sort({ priority: 1, ruleId: 1 }).lean();
      res.status(200).json({
        items: docs.map((d) => serializePolicy(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  // POST /api/v1/policies/test (MUST be before /:policyId)
  router.post(
    "/test",
    requireRole("developer", "reviewer", "admin"),
    validateBody(PolicyTestSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as z.infer<typeof PolicyTestSchema>;
      const docs = await PolicyModel.find({ enabled: true }).sort({ priority: 1 }).lean();
      const rules: PolicyRule[] = docs.map((p) => ({
        ruleId: p.ruleId,
        name: p.name,
        description: p.description,
        enabled: p.enabled,
        priority: p.priority,
        effect: p.effect as PolicyRule["effect"],
        conditions: (p.conditions ?? {}) as PolicyRule["conditions"],
        isSystem: p.isSystem,
      }));
      const decision = evaluatePolicy(rules, body);
      res.status(200).json(decision);
    }),
  );

  router.post(
    "/",
    requireRole("reviewer", "admin"),
    validateBody(PolicyInputSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as z.infer<typeof PolicyInputSchema>;
      const ruleId = body.ruleId ?? toRuleId(body.name);

      const existing = await PolicyModel.findOne({ ruleId }).lean();
      if (existing) {
        throw new ApiError(409, "POLICY_EXISTS", `Policy with ruleId "${ruleId}" already exists`);
      }

      const doc = await PolicyModel.create({
        ruleId,
        name: body.name,
        description: body.description,
        enabled: body.enabled,
        priority: body.priority,
        effect: body.effect,
        conditions: body.conditions,
        isSystem: false,
        createdBy: req.user!.id,
        updatedBy: req.user!.id,
      });

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "policy.created",
        resourceType: "policy",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: { ruleId: doc.ruleId, effect: doc.effect, priority: doc.priority },
      });

      res.status(201).json(serializePolicy(doc.toObject() as unknown as Record<string, unknown>));
    }),
  );

  router.patch(
    "/:policyId",
    requireRole("reviewer", "admin"),
    validateBody(PolicyInputSchema),
    asyncHandler(async (req, res) => {
      const policyId = assertObjectId(getParam(req, "policyId"), "policyId");
      const body = req.validatedBody as z.infer<typeof PolicyInputSchema>;

      const doc = await PolicyModel.findById(policyId);
      if (!doc) {
        throw new ApiError(404, "POLICY_NOT_FOUND", "Policy not found");
      }

      doc.name = body.name;
      doc.description = body.description;
      doc.enabled = body.enabled;
      doc.priority = body.priority;
      doc.effect = body.effect;
      doc.conditions = body.conditions;
      doc.updatedBy = req.user!.id as unknown as typeof doc.updatedBy;
      await doc.save();

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "policy.updated",
        resourceType: "policy",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: {
          ruleId: doc.ruleId,
          enabled: doc.enabled,
          effect: doc.effect,
          priority: doc.priority,
        },
      });

      res.status(200).json(serializePolicy(doc.toObject() as unknown as Record<string, unknown>));
    }),
  );

  router.delete(
    "/:policyId",
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const policyId = assertObjectId(getParam(req, "policyId"), "policyId");
      const doc = await PolicyModel.findById(policyId);
      if (!doc) {
        throw new ApiError(404, "POLICY_NOT_FOUND", "Policy not found");
      }
      if (doc.isSystem) {
        throw new ApiError(
          403,
          "SYSTEM_POLICY_PROTECTED",
          "Built-in system policies cannot be deleted",
        );
      }

      await PolicyModel.deleteOne({ _id: doc._id });

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "policy.deleted",
        resourceType: "policy",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: { ruleId: doc.ruleId },
      });

      res.status(204).send();
    }),
  );

  return router;
}
