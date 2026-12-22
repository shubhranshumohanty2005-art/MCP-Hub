import { Router } from "express";
import { z } from "zod";
import { AuditLogModel, verifyAuditChain } from "@mcphub/db";
import { PaginationQuerySchema } from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { validateQuery } from "../../middleware/validate.js";
import { serializeAuditEntry } from "../../services/serializers.js";

const ListAuditQuerySchema = PaginationQuerySchema.extend({
  action: z.string().max(128).optional(),
  resourceType: z.string().max(64).optional(),
  traceId: z.string().max(128).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

const ExportAuditQuerySchema = z.object({
  format: z.enum(["json", "csv"]).default("json"),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

function buildDateFilter(from?: string, to?: string): Record<string, unknown> | undefined {
  if (!from && !to) return undefined;
  const range: Record<string, Date> = {};
  if (from) range.$gte = new Date(from);
  if (to) range.$lte = new Date(to);
  return range;
}

/**
 * Escapes CSV fields and guards against spreadsheet formula injection.
 */
function csvCell(value: unknown): string {
  let text =
    value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function createAuditRouter(_deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ListAuditQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, action, resourceType, traceId, from, to } =
        req.validatedQuery as z.infer<typeof ListAuditQuerySchema>;
      const filter: Record<string, unknown> = {};
      if (action) filter.action = action;
      if (resourceType) filter.resourceType = resourceType;
      if (traceId) filter.traceId = traceId;
      const dateRange = buildDateFilter(from, to);
      if (dateRange) filter.timestamp = dateRange;

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        AuditLogModel.find(filter).sort({ sequence: -1 }).skip(skip).limit(limit).lean(),
        AuditLogModel.countDocuments(filter),
      ]);

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => serializeAuditEntry(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.get(
    "/verify",
    requireRole("reviewer", "admin"),
    asyncHandler(async (_req, res) => {
      const report = await verifyAuditChain();
      res.status(200).json(report);
    }),
  );

  router.get(
    "/export",
    requireRole("reviewer", "admin"),
    validateQuery(ExportAuditQuerySchema),
    asyncHandler(async (req, res) => {
      const { format, from, to } = req.validatedQuery as z.infer<typeof ExportAuditQuerySchema>;
      const filter: Record<string, unknown> = {};
      const dateRange = buildDateFilter(from, to);
      if (dateRange) filter.timestamp = dateRange;

      const docs = await AuditLogModel.find(filter).sort({ sequence: 1 }).limit(10_000).lean();
      const entries = docs.map((d) => serializeAuditEntry(d as unknown as Record<string, unknown>));

      if (format === "csv") {
        const headers = [
          "sequence",
          "timestamp",
          "actorType",
          "actorId",
          "actorLabel",
          "action",
          "resourceType",
          "resourceId",
          "traceId",
          "metadata",
          "prevHash",
          "entryHash",
        ];
        const lines = [headers.join(",")];
        for (const e of entries) {
          lines.push(
            [
              csvCell(e.sequence),
              csvCell(e.timestamp),
              csvCell(e.actorType),
              csvCell(e.actorId),
              csvCell(e.actorLabel),
              csvCell(e.action),
              csvCell(e.resourceType),
              csvCell(e.resourceId),
              csvCell(e.traceId),
              csvCell(e.metadata),
              csvCell(e.prevHash),
              csvCell(e.entryHash),
            ].join(","),
          );
        }
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="mcphub-audit-log.csv"');
        res.status(200).send(lines.join("\n"));
        return;
      }

      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="mcphub-audit-log.json"');
      res
        .status(200)
        .send(JSON.stringify({ exportedAt: new Date().toISOString(), items: entries }, null, 2));
    }),
  );

  return router;
}
