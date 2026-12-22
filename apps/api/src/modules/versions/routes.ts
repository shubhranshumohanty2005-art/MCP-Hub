import { Router } from "express";
import { z } from "zod";
import { ServerVersionModel, ToolModel } from "@mcphub/db";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, getParam, validateQuery } from "../../middleware/validate.js";
import { serializeTool, serializeVersion } from "../../services/serializers.js";

const DiffQuerySchema = z.object({
  baseVersionId: z.string().optional(),
});

export function createVersionsRouter(_deps: AppDeps): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    asyncHandler(async (req, res) => {
      const serverId = assertObjectId(getParam(req, "serverId"), "serverId");
      const docs = await ServerVersionModel.find({ serverId }).sort({ createdAt: -1 }).lean();
      res.status(200).json({
        items: docs.map((d) => serializeVersion(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.get(
    "/:versionId/diff",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(DiffQuerySchema),
    asyncHandler(async (req, res) => {
      const serverId = assertObjectId(getParam(req, "serverId"), "serverId");
      const versionId = assertObjectId(getParam(req, "versionId"), "versionId");
      const { baseVersionId } = req.validatedQuery as z.infer<typeof DiffQuerySchema>;

      const targetVersion = await ServerVersionModel.findOne({ _id: versionId, serverId }).lean();
      if (!targetVersion) {
        throw new ApiError(404, "VERSION_NOT_FOUND", "Target version not found");
      }

      const resolvedBaseId =
        baseVersionId ??
        (targetVersion.diffFromVersionId ? String(targetVersion.diffFromVersionId) : null);

      if (resolvedBaseId) {
        assertObjectId(resolvedBaseId, "baseVersionId");
      }

      const [targetTools, baseTools] = await Promise.all([
        ToolModel.find({ versionId }).lean(),
        resolvedBaseId ? ToolModel.find({ versionId: resolvedBaseId }).lean() : Promise.resolve([]),
      ]);

      const baseMap = new Map(baseTools.map((t) => [t.name, t]));
      const targetMap = new Map(targetTools.map((t) => [t.name, t]));

      const addedTools = targetTools
        .filter((t) => !baseMap.has(t.name))
        .map((t) => serializeTool(t as unknown as Record<string, unknown>));

      const removedTools = baseTools
        .filter((t) => !targetMap.has(t.name))
        .map((t) => serializeTool(t as unknown as Record<string, unknown>));

      const modifiedTools: Array<{
        name: string;
        oldHash: string;
        newHash: string;
        oldDescription: string;
        newDescription: string;
        changedFields: string[];
      }> = [];

      let capabilitiesChanged = false;
      for (const t of targetTools) {
        const prev = baseMap.get(t.name);
        if (!prev) continue;
        if (prev.toolHash !== t.toolHash) {
          const changedFields: string[] = [];
          if (prev.description !== t.description) changedFields.push("description");
          if (JSON.stringify(prev.inputSchema) !== JSON.stringify(t.inputSchema)) {
            changedFields.push("inputSchema");
          }
          if (JSON.stringify(prev.outputSchema) !== JSON.stringify(t.outputSchema)) {
            changedFields.push("outputSchema");
          }
          const prevCaps = [...(prev.capabilities ?? [])].sort().join(",");
          const nextCaps = [...(t.capabilities ?? [])].sort().join(",");
          if (prevCaps !== nextCaps) {
            changedFields.push("capabilities");
            capabilitiesChanged = true;
          }
          modifiedTools.push({
            name: t.name,
            oldHash: prev.toolHash,
            newHash: t.toolHash,
            oldDescription: prev.description ?? "",
            newDescription: t.description ?? "",
            changedFields,
          });
        }
      }

      if (addedTools.length > 0 || removedTools.length > 0) {
        capabilitiesChanged = true;
      }

      const diffSummary = targetVersion.diffSummary as { approvalRevoked?: boolean } | undefined;
      res.status(200).json({
        serverId,
        baseVersionId: resolvedBaseId,
        targetVersionId: versionId,
        addedTools,
        removedTools,
        modifiedTools,
        capabilitiesChanged,
        approvalRevoked: Boolean(diffSummary?.approvalRevoked),
      });
    }),
  );

  return router;
}
