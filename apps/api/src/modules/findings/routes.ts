import { Router } from "express";
import { z } from "zod";
import { FindingModel } from "@mcphub/db";
import {
  FindingCategorySchema,
  OwaspLlmCategorySchema,
  PaginationQuerySchema,
  SeveritySchema,
} from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, getParam, validateQuery } from "../../middleware/validate.js";
import { serializeFinding } from "../../services/serializers.js";

const ListFindingsQuerySchema = PaginationQuerySchema.extend({
  serverId: z.string().optional(),
  versionId: z.string().optional(),
  scanId: z.string().optional(),
  severity: SeveritySchema.optional(),
  category: FindingCategorySchema.optional(),
  owaspLlm: OwaspLlmCategorySchema.optional(),
});

export function createFindingsRouter(deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ListFindingsQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, serverId, versionId, scanId, severity, category, owaspLlm } =
        req.validatedQuery as z.infer<typeof ListFindingsQuerySchema>;

      const filter: Record<string, unknown> = {};
      if (serverId) {
        assertObjectId(serverId, "serverId");
        filter.serverId = serverId;
      }
      if (versionId) {
        assertObjectId(versionId, "versionId");
        filter.versionId = versionId;
      }
      if (scanId) {
        assertObjectId(scanId, "scanId");
        filter.scanId = scanId;
      }
      if (severity) filter.severity = severity;
      if (category) filter.category = category;
      if (owaspLlm) filter.owaspLlm = owaspLlm;

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        FindingModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        FindingModel.countDocuments(filter),
      ]);

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => serializeFinding(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.post(
    "/:findingId/explain",
    requireRole("developer", "reviewer", "admin"),
    asyncHandler(async (req, res) => {
      const findingId = assertObjectId(getParam(req, "findingId"), "findingId");
      const finding = await FindingModel.findById(findingId).lean();
      if (!finding) {
        throw new ApiError(404, "FINDING_NOT_FOUND", "Finding not found");
      }

      const explanation = await deps.aiClient.explainFinding({
        findingId: String(finding._id),
        title: finding.title,
        category: finding.category,
        severity: finding.severity,
        description: finding.description,
        evidence: finding.evidence ?? undefined,
        owaspLlm: finding.owaspLlm ?? [],
        cveIds: finding.cveIds ?? [],
      });

      res.status(200).json(explanation);
    }),
  );

  return router;
}
