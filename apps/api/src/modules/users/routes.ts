import { Router } from "express";
import { z } from "zod";
import { UserModel } from "@mcphub/db";
import { PaginationQuerySchema, RoleSchema } from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { assertObjectId, getParam, validateBody, validateQuery } from "../../middleware/validate.js";
import { safeAppendAuditLog } from "../../services/audit.js";
import { serializeUser } from "../../services/serializers.js";

const ListUsersQuerySchema = PaginationQuerySchema.extend({
  role: RoleSchema.optional(),
  search: z.string().max(200).optional(),
});

const UpdateRoleSchema = z.object({
  role: RoleSchema,
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function createUsersRouter(deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("admin"),
    validateQuery(ListUsersQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, role, search } = req.validatedQuery as z.infer<
        typeof ListUsersQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (role) filter.role = role;
      if (search && search.trim().length > 0) {
        const rx = new RegExp(escapeRegex(search.trim()), "i");
        filter.$or = [{ email: rx }, { displayName: rx }];
      }

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        UserModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        UserModel.countDocuments(filter),
      ]);

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => serializeUser(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.patch(
    "/:userId/role",
    requireRole("admin"),
    validateBody(UpdateRoleSchema),
    asyncHandler(async (req, res) => {
      const userId = assertObjectId(getParam(req, "userId"), "userId");
      const { role } = req.validatedBody as z.infer<typeof UpdateRoleSchema>;

      const user = await UserModel.findById(userId);
      if (!user) {
        throw new ApiError(404, "USER_NOT_FOUND", "User not found");
      }

      const previousRole = user.role;
      user.role = role;
      await user.save();

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "user.role_changed",
        resourceType: "user",
        resourceId: String(user._id),
        traceId: req.requestId,
        metadata: { targetEmail: user.email, previousRole, newRole: role },
      });

      res.status(200).json(serializeUser(user.toObject() as unknown as Record<string, unknown>));
    }),
  );

  return router;
}
