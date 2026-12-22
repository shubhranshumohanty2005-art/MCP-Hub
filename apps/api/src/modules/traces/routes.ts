import { Router } from "express";
import { z } from "zod";
import { ToolCallModel } from "@mcphub/db";
import { DecisionSchema, PaginationQuerySchema } from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, validateQuery } from "../../middleware/validate.js";
import { serializeTrace } from "../../services/serializers.js";

const ListTracesQuerySchema = PaginationQuerySchema.extend({
  agentId: z.string().optional(),
  serverId: z.string().optional(),
  decision: DecisionSchema.optional(),
  traceId: z.string().max(128).optional(),
});

export function createTracesRouter(_deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ListTracesQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, agentId, serverId, decision, traceId } = req.validatedQuery as z.infer<
        typeof ListTracesQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (agentId) {
        assertObjectId(agentId, "agentId");
        filter.agentId = agentId;
      }
      if (serverId) {
        assertObjectId(serverId, "serverId");
        filter.serverId = serverId;
      }
      if (decision) filter.decision = decision;
      if (traceId) filter.traceId = traceId;

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ToolCallModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        ToolCallModel.countDocuments(filter),
      ]);

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => serializeTrace(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  return router;
}
