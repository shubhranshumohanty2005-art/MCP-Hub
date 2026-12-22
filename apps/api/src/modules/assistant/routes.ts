import { Router } from "express";
import { z } from "zod";
import { FindingModel, ServerModel } from "@mcphub/db";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, validateBody } from "../../middleware/validate.js";

const AssistantChatSchema = z.object({
  question: z.string().trim().min(3).max(2000),
  serverId: z.string().optional(),
  conversationId: z.string().max(128).optional(),
});

export function createAssistantRouter(deps: AppDeps): Router {
  const router = Router();

  router.post(
    "/chat",
    requireRole("developer", "reviewer", "admin"),
    validateBody(AssistantChatSchema),
    asyncHandler(async (req, res) => {
      const { question, serverId } = req.validatedBody as z.infer<typeof AssistantChatSchema>;

      let serverContext:
        | {
            name?: string;
            status?: string;
            riskScore?: number;
            riskTier?: string;
            capabilities?: string[];
          }
        | undefined;
      let findingsFilter: Record<string, unknown> = {};

      if (serverId) {
        assertObjectId(serverId, "serverId");
        const server = await ServerModel.findById(serverId).lean();
        if (!server) {
          throw new ApiError(404, "SERVER_NOT_FOUND", "Server not found");
        }
        serverContext = {
          name: server.name,
          status: server.status,
          riskScore: server.riskScore,
          riskTier: server.riskTier,
          capabilities: server.capabilities ?? [],
        };
        findingsFilter = { serverId };
      }

      const findingDocs = await FindingModel.find(findingsFilter)
        .sort({ riskPoints: -1, createdAt: -1 })
        .limit(50)
        .lean();

      const result = await deps.aiClient.chat({
        question,
        serverId,
        serverContext,
        findings: findingDocs.map((f) => ({
          id: String(f._id),
          title: f.title,
          severity: f.severity,
          category: f.category,
          description: f.description,
          owaspLlm: f.owaspLlm ?? [],
          cveIds: f.cveIds ?? [],
        })),
      });

      res.status(200).json(result);
    }),
  );

  return router;
}
