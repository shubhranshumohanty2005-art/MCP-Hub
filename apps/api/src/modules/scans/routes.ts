import { Router } from "express";
import { z } from "zod";
import { ScanModel, ServerModel, ServerVersionModel, ToolModel } from "@mcphub/db";
import { PaginationQuerySchema, ScanStatusSchema } from "@mcphub/shared";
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
import { serializeScan } from "../../services/serializers.js";

const ListScansQuerySchema = PaginationQuerySchema.extend({
  serverId: z.string().optional(),
  status: ScanStatusSchema.optional(),
});

const TriggerScanSchema = z.object({
  serverId: z.string().min(1),
  versionId: z.string().min(1),
  scanType: z.enum(["static", "sandbox", "diff", "full"]).default("full"),
});

export function createScansRouter(deps: AppDeps): Router {
  const router = Router();

  router.get(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateQuery(ListScansQuerySchema),
    asyncHandler(async (req, res) => {
      const { page, limit, serverId, status } = req.validatedQuery as z.infer<
        typeof ListScansQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (serverId) {
        assertObjectId(serverId, "serverId");
        filter.serverId = serverId;
      }
      if (status) filter.status = status;

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ScanModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        ScanModel.countDocuments(filter),
      ]);

      res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        items: docs.map((d) => serializeScan(d as unknown as Record<string, unknown>)),
      });
    }),
  );

  router.post(
    "/",
    requireRole("developer", "reviewer", "admin"),
    validateBody(TriggerScanSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as z.infer<typeof TriggerScanSchema>;
      const serverId = assertObjectId(body.serverId, "serverId");
      const versionId = assertObjectId(body.versionId, "versionId");

      const [server, version] = await Promise.all([
        ServerModel.findById(serverId).lean(),
        ServerVersionModel.findOne({ _id: versionId, serverId }).lean(),
      ]);
      if (!server) {
        throw new ApiError(404, "SERVER_NOT_FOUND", "Server not found");
      }
      if (!version) {
        throw new ApiError(404, "VERSION_NOT_FOUND", "Server version not found");
      }

      const nonce = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const idempotencyKey = `${body.scanType}-${versionId}-${nonce}`;

      const scanDoc = await ScanModel.create({
        serverId,
        versionId,
        scanType: body.scanType,
        status: "queued",
        idempotencyKey,
        progress: 0,
        stage: "queued",
        triggeredBy: req.user!.id,
      });

      try {
        let jobId: string;
        if (body.scanType === "sandbox") {
          const tools = await ToolModel.find({ versionId }).lean();
          jobId = await deps.queues.enqueueSandboxScan({
            scanId: String(scanDoc._id),
            serverId,
            versionId,
            idempotencyKey,
            imageRef: `mcphub/sandbox-${server.slug}`,
            command: version.command
              ? [version.command, ...(version.args ?? [])]
              : ["node", "index.js"],
            envKeys: version.envKeys ?? [],
            tools: tools.map((t) => ({
              name: t.name,
              inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
            })),
            triggeredBy: req.user!.id,
          });
        } else if (body.scanType === "diff") {
          const baseVersionId = version.diffFromVersionId
            ? String(version.diffFromVersionId)
            : server.approvedVersionId
              ? String(server.approvedVersionId)
              : null;
          if (!baseVersionId) {
            throw new ApiError(
              400,
              "BASE_VERSION_MISSING",
              "No previous version available to diff against",
            );
          }
          jobId = await deps.queues.enqueueDiffScan({
            scanId: String(scanDoc._id),
            serverId,
            baseVersionId,
            targetVersionId: versionId,
            idempotencyKey,
            triggeredBy: req.user!.id,
          });
        } else {
          jobId = await deps.queues.enqueueStaticScan({
            scanId: String(scanDoc._id),
            serverId,
            versionId,
            idempotencyKey,
            sourceType: server.sourceType,
            sourceRef: server.sourceUrl ?? `manifest:${versionId}`,
            gitCommit: version.gitCommit ?? undefined,
            chainSandbox: body.scanType === "full",
            chainDiff: Boolean(version.diffFromVersionId || server.approvedVersionId),
            baseVersionId: version.diffFromVersionId
              ? String(version.diffFromVersionId)
              : server.approvedVersionId
                ? String(server.approvedVersionId)
                : undefined,
            triggeredBy: req.user!.id,
          });
        }
        scanDoc.jobId = jobId;
        await scanDoc.save();
      } catch (err) {
        if (err instanceof ApiError) {
          scanDoc.status = "failed";
          scanDoc.error = err.message;
          await scanDoc.save();
          throw err;
        }
        scanDoc.status = "failed";
        scanDoc.error = err instanceof Error ? err.message : "Failed to enqueue scan job";
        await scanDoc.save();
        throw new ApiError(503, "QUEUE_UNAVAILABLE", "Failed to enqueue scan job");
      }

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: req.user!.id,
        actorLabel: req.user!.email,
        action: "scan.triggered",
        resourceType: "scan",
        resourceId: String(scanDoc._id),
        traceId: req.requestId,
        metadata: { serverId, versionId, scanType: body.scanType },
      });

      res.status(202).json(serializeScan(scanDoc.toObject() as unknown as Record<string, unknown>));
    }),
  );

  router.get(
    "/:scanId",
    requireRole("developer", "reviewer", "admin"),
    asyncHandler(async (req, res) => {
      const scanId = assertObjectId(getParam(req, "scanId"), "scanId");
      const doc = await ScanModel.findById(scanId).lean();
      if (!doc) {
        throw new ApiError(404, "SCAN_NOT_FOUND", "Scan not found");
      }
      res.status(200).json(serializeScan(doc as unknown as Record<string, unknown>));
    }),
  );

  return router;
}
