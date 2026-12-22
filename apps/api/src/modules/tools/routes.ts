import { Router } from "express";
import { z } from "zod";
import { ServerModel, ToolModel } from "@mcphub/db";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, getParam, validateQuery } from "../../middleware/validate.js";
import { serializeTool } from "../../services/serializers.js";

const ToolsQuerySchema = z.object({
  versionId: z.string().optional(),
});

export function createToolsRouter(_deps: AppDeps): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ToolsQuerySchema),
    asyncHandler(async (req, res) => {
      const serverId = assertObjectId(getParam(req, "serverId"), "serverId");
      const { versionId } = req.validatedQuery as z.infer<typeof ToolsQuerySchema>;

      let resolvedVersionId = versionId;
      if (resolvedVersionId) {
        assertObjectId(resolvedVersionId, "versionId");
      } else {
        const server = await ServerModel.findById(serverId).lean();
        if (!server) {
          throw new ApiError(404, "SERVER_NOT_FOUND", "Server not found");
        }
        const active = server.currentVersionId ?? server.approvedVersionId;
        resolvedVersionId = active ? String(active) : undefined;
      }

      if (!resolvedVersionId) {
        res.status(200).json({ items: [] });
        return;
      }

      const docs = await ToolModel.find({ serverId, versionId: resolvedVersionId })
        .sort({ name: 1 })
        .lean();

      res.status(200).json({
        items: docs.map((d) => serializeTool(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  return router;
}
