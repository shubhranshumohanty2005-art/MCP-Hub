import { Router } from "express";
import { z } from "zod";
import { AlertModel } from "@mcphub/db";
import { AlertStatusSchema, PaginationQuerySchema, SeveritySchema } from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import {
  assertObjectId,
  getParam,
  validateBody,
  validateQuery,
} from "../../middleware/validate.js";
import { safeAppendAuditLog } from "../../services/audit.js";
import { serializeAlert } from "../../services/serializers.js";

const ListAlertsQuerySchema = PaginationQuerySchema.extend({
  status: AlertStatusSchema.optional(),
  severity: SeveritySchema.optional(),
});

const UpdateAlertSchema = z.object({
  status: z.enum(["acknowledged", "resolved"]),
});

export function createAlertsRouter(deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ListAlertsQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, status, severity } = req.validatedQuery as z.infer<
        typeof ListAlertsQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (status) filter.status = status;
      if (severity) filter.severity = severity;

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        AlertModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        AlertModel.countDocuments(filter),
      ]);

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => serializeAlert(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.patch(
    "/:alertId",
    requireRole("reviewer", "admin"),
    validateBody(UpdateAlertSchema),
    asyncHandler(async (req, res) => {
      const alertId = assertObjectId(getParam(req, "alertId"), "alertId");
      const { status } = req.validatedBody as z.infer<typeof UpdateAlertSchema>;

      const doc = await AlertModel.findById(alertId);
      if (!doc) {
        throw new ApiError(404, "ALERT_NOT_FOUND", "Alert not found");
      }

      const now = new Date();
      doc.status = status;
      if (status === "acknowledged") {
        doc.acknowledgedBy = req.user!.id as unknown as typeof doc.acknowledgedBy;
        doc.acknowledgedAt = now;
      } else {
        doc.resolvedBy = req.user!.id as unknown as typeof doc.resolvedBy;
        doc.resolvedAt = now;
      }
      await doc.save();

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: `alert.${status}`,
        resourceType: "alert",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: { type: doc.type, severity: doc.severity, status },
      });

      res.status(200).json(serializeAlert(doc.toObject() as unknown as Record<string, unknown>));
    }),
  );

  return router;
}
