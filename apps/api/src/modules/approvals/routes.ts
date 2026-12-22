import { Router } from "express";
import { z } from "zod";
import { ApprovalModel } from "@mcphub/db";
import { ApprovalStatusSchema, PaginationQuerySchema } from "@mcphub/shared";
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
import { serializeApproval } from "../../services/serializers.js";

const ListApprovalsQuerySchema = PaginationQuerySchema.extend({
  status: ApprovalStatusSchema.optional(),
});

const ResolveApprovalSchema = z.object({
  decision: z.enum(["approved", "denied"]),
  note: z.string().max(500).optional(),
});

export function createApprovalsRouter(deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ListApprovalsQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, status } = req.validatedQuery as z.infer<
        typeof ListApprovalsQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (status) filter.status = status;

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ApprovalModel.find(filter).sort({ requestedAt: -1 }).skip(skip).limit(limit).lean(),
        ApprovalModel.countDocuments(filter),
      ]);

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => serializeApproval(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.post(
    "/:approvalId/resolve",
    requireRole("reviewer", "admin"),
    validateBody(ResolveApprovalSchema),
    asyncHandler(async (req, res) => {
      const approvalId = assertObjectId(getParam(req, "approvalId"), "approvalId");
      const { decision, note } = req.validatedBody as z.infer<typeof ResolveApprovalSchema>;
      const now = new Date();

      // Atomic transition: only a pending, unexpired approval can be resolved
      const updated = await ApprovalModel.findOneAndUpdate(
        {
          _id: approvalId,
          status: "pending",
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: decision,
            resolvedBy: req.user!.id,
            resolvedAt: now,
            ...(note !== undefined ? { resolutionNote: note } : {}),
          },
        },
        { returnDocument: "after" },
      ).lean();

      if (!updated) {
        const existing = await ApprovalModel.findById(approvalId).lean();
        if (!existing) {
          throw new ApiError(404, "APPROVAL_NOT_FOUND", "Approval request not found");
        }
        if (existing.status === "pending" && new Date(existing.expiresAt) <= now) {
          await ApprovalModel.updateOne(
            { _id: approvalId, status: "pending" },
            { $set: { status: "expired", resolvedAt: now } },
          );
          throw new ApiError(409, "APPROVAL_EXPIRED", "Approval request has already expired");
        }
        throw new ApiError(
          409,
          "APPROVAL_ALREADY_RESOLVED",
          `Approval request is already ${existing.status}`,
        );
      }

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "approval.resolved",
        resourceType: "approval",
        resourceId: String(updated._id),
        traceId: updated.traceId,
        metadata: {
          decision,
          toolName: updated.toolName,
          note: note ?? null,
        },
      });

      // Publish to BOTH mcphub:events AND mcphub:approvals:<approvalId>
      await deps.events.publishApprovalResolved({
        approvalId: String(updated._id),
        traceId: updated.traceId,
        status: decision,
        resolvedBy: req.user!.email,
        note,
        resolvedAt: now.toISOString(),
      });

      res.status(200).json(serializeApproval(updated as unknown as Record<string, unknown>));
    }),
  );

  return router;
}
