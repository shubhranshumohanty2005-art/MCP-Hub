import { createHash, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import {
  LlmInternalEventsBatchSchema,
  LlmPinRequestSchema,
  LlmRollbackRequestSchema,
  LlmSettingsUpdateRequestSchema,
  LlmTestRequestSchema,
  type LlmInternalEventsBatch,
  type LlmPinRequest,
  type LlmRegistryState,
  type LlmRollbackRequest,
  type LlmSettingsUpdateRequest,
  type LlmSwitchEvent,
  type LlmTestRequest,
} from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { ApiError, asyncHandler } from "../../middleware/errorHandler.js";
import { requireRole } from "../../middleware/rbac.js";
import { validateBody } from "../../middleware/validate.js";
import { ingestLlmEvents } from "../../services/llmEvents.js";

function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const hashA = createHash("sha256").update(provided, "utf8").digest();
  const hashB = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

function createInternalTokenMiddleware(deps: AppDeps) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.headers.origin) {
      next(
        new ApiError(
          403,
          "BROWSER_ORIGIN_FORBIDDEN",
          "Internal service endpoint does not accept browser Origin requests",
        ),
      );
      return;
    }

    const expected = deps.config.internalServiceToken;
    if (!expected) {
      next(
        new ApiError(
          503,
          "INTERNAL_AUTH_NOT_CONFIGURED",
          "Internal service authentication token is not configured",
        ),
      );
      return;
    }

    const header = req.headers.authorization;
    if (!header || !/^Bearer\s+\S+$/i.test(header)) {
      next(new ApiError(401, "UNAUTHORIZED", "Missing or invalid internal service token"));
      return;
    }

    const provided = header.replace(/^Bearer\s+/i, "").trim();
    if (!provided || !timingSafeTokenEqual(provided, expected)) {
      next(new ApiError(401, "UNAUTHORIZED", "Invalid internal service token"));
      return;
    }

    next();
  };
}

export function createLlmRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireRole("admin"));

  const decorateState = (state: LlmRegistryState): LlmRegistryState => ({
    ...state,
    emailConfigured: deps.mailer.configured,
    adminEmailConfigured: Boolean(deps.config.adminEmail),
  });

  const bestEffortSync = async (history: LlmSwitchEvent[] | undefined): Promise<void> => {
    if (!history || history.length === 0) return;
    try {
      await ingestLlmEvents(deps, history);
    } catch (err) {
      deps.logger.warn("llm_history_sync_failed", { error: err });
    }
  };

  router.get(
    "/status",
    requireRole("admin"),
    asyncHandler(async (_req, res) => {
      const state = await deps.aiClient.getLlmRegistry();
      await bestEffortSync(state.history);
      res.status(200).json(decorateState(state));
    }),
  );

  router.post(
    "/test",
    requireRole("admin"),
    validateBody(LlmTestRequestSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as LlmTestRequest;
      const result = await deps.aiClient.testLlmModels({
        ...body,
        actorLabel: req.user!.email,
      });
      await bestEffortSync(result.registry.history);
      res.status(200).json({
        ...result,
        registry: decorateState(result.registry),
      });
    }),
  );

  router.post(
    "/pin",
    requireRole("admin"),
    validateBody(LlmPinRequestSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as LlmPinRequest;
      const state = await deps.aiClient.pinLlmModel({
        ...body,
        actorLabel: req.user!.email,
      });
      await bestEffortSync(state.history);
      res.status(200).json(decorateState(state));
    }),
  );

  router.post(
    "/rollback",
    requireRole("admin"),
    validateBody(LlmRollbackRequestSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as LlmRollbackRequest;
      const state = await deps.aiClient.rollbackLlmModel({
        ...body,
        actorLabel: req.user!.email,
      });
      await bestEffortSync(state.history);
      res.status(200).json(decorateState(state));
    }),
  );

  router.patch(
    "/settings",
    requireRole("admin"),
    validateBody(LlmSettingsUpdateRequestSchema),
    asyncHandler(async (req, res) => {
      const body = req.validatedBody as LlmSettingsUpdateRequest;
      const state = await deps.aiClient.updateLlmSettings({
        ...body,
        actorLabel: req.user!.email,
      });
      await bestEffortSync(state.history);
      res.status(200).json(decorateState(state));
    }),
  );

  return router;
}

export function createInternalLlmEventsRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(createInternalTokenMiddleware(deps));

  router.post(
    "/",
    validateBody(LlmInternalEventsBatchSchema),
    asyncHandler(async (req, res) => {
      const { events } = req.validatedBody as LlmInternalEventsBatch;
      const result = await ingestLlmEvents(deps, events);
      res.status(200).json(result);
    }),
  );

  return router;
}
