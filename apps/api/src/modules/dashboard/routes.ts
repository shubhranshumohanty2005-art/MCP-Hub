import { Router } from "express";
import { z } from "zod";
import {
  AlertModel,
  ApprovalModel,
  FindingModel,
  ServerModel,
  ToolCallModel,
} from "@mcphub/db";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { validateQuery } from "../../middleware/validate.js";

const SummaryQuerySchema = z.object({
  windowHours: z.coerce.number().int().min(1).max(720).default(24),
});

export function createDashboardRouter(_deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/summary",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(SummaryQuerySchema),
    asyncHandler(async (req, res) => {
      const { windowHours } = req.validatedQuery as z.infer<typeof SummaryQuerySchema>;
      const since = new Date(Date.now() - windowHours * 3600 * 1000);

      const [
        riskTierAgg,
        totalServers,
        approvedServers,
        pendingApprovals,
        openDriftAlerts,
        blockedCallsTotal,
        callsSeriesAgg,
        owaspAgg,
      ] = await Promise.all([
        ServerModel.aggregate<{ _id: string; count: number }>([
          { $match: { status: { $ne: "archived" } } },
          { $group: { _id: "$riskTier", count: { $sum: 1 } } },
        ]),
        ServerModel.countDocuments({ status: { $ne: "archived" } }),
        ServerModel.countDocuments({ status: "approved" }),
        ApprovalModel.countDocuments({ status: "pending" }),
        AlertModel.countDocuments({ type: "drift", status: "open" }),
        ToolCallModel.countDocuments({ decision: "block", createdAt: { $gte: since } }),
        ToolCallModel.aggregate<{
          _id: { bucket: string };
          allowed: number;
          blocked: number;
          needsApproval: number;
        }>([
          { $match: { createdAt: { $gte: since } } },
          {
            $group: {
              _id: {
                bucket: {
                  $dateToString: { format: "%Y-%m-%dT%H:00:00Z", date: "$createdAt" },
                },
              },
              allowed: { $sum: { $cond: [{ $eq: ["$decision", "allow"] }, 1, 0] } },
              blocked: { $sum: { $cond: [{ $eq: ["$decision", "block"] }, 1, 0] } },
              needsApproval: {
                $sum: { $cond: [{ $eq: ["$decision", "needs_approval"] }, 1, 0] },
              },
            },
          },
          { $sort: { "_id.bucket": 1 } },
        ]),
        FindingModel.aggregate<{ _id: string; count: number }>([
          { $unwind: "$owaspLlm" },
          { $group: { _id: "$owaspLlm", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),
      ]);

      const serversByRiskTier: Record<string, number> = {
        safe: 0,
        low: 0,
        medium: 0,
        high: 0,
        critical: 0,
      };
      for (const row of riskTierAgg) {
        if (row._id) {
          serversByRiskTier[row._id] = row.count;
        }
      }

      res.status(200).json({
        serversByRiskTier,
        totalServers,
        approvedServers,
        pendingApprovals,
        openDriftAlerts,
        blockedCallsTotal,
        blockedCallsSeries: callsSeriesAgg.map((r) => ({
          bucket: r._id.bucket,
          allowed: r.allowed,
          blocked: r.blocked,
          needsApproval: r.needsApproval,
        })),
        owaspDistribution: owaspAgg.map((r) => ({
          category: r._id,
          count: r.count,
        })),
      });
    }),
  );

  return router;
}
