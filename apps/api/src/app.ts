import express from "express";
import cors from "cors";
import helmet from "helmet";
import { isMongoConnected } from "@mcphub/db";
import type { AppDeps } from "./types/context.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { httpLoggingMiddleware } from "./middleware/logging.js";
import { createAuthMiddleware } from "./middleware/auth.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createAuthRouter } from "./modules/auth/routes.js";
import { createUsersRouter } from "./modules/users/routes.js";
import { createDashboardRouter } from "./modules/dashboard/routes.js";
import { createServersRouter } from "./modules/servers/routes.js";
import { createVersionsRouter } from "./modules/versions/routes.js";
import { createToolsRouter } from "./modules/tools/routes.js";
import { createScansRouter } from "./modules/scans/routes.js";
import { createFindingsRouter } from "./modules/findings/routes.js";
import { createPoliciesRouter } from "./modules/policies/routes.js";
import { createApprovalsRouter } from "./modules/approvals/routes.js";
import { createAlertsRouter } from "./modules/alerts/routes.js";
import { createAuditRouter } from "./modules/audit/routes.js";
import { createTracesRouter } from "./modules/traces/routes.js";
import { createAgentsRouter } from "./modules/agents/routes.js";
import { createAssistantRouter } from "./modules/assistant/routes.js";
import { createInternalLlmEventsRouter, createLlmRouter } from "./modules/llm/routes.js";

export function createApiApp(deps: AppDeps): express.Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) {
          cb(null, true);
          return;
        }
        if (deps.config.corsAllowlist.includes(origin)) {
          cb(null, true);
          return;
        }
        cb(null, false);
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: deps.config.maxRequestBodyBytes }));
  app.use(httpLoggingMiddleware(deps.logger, deps.metrics));

  // Unprefixed operational probes
  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "api",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/ready", async (_req, res) => {
    const result = deps.readinessChecks
      ? await deps.readinessChecks()
      : { mongo: isMongoConnected() ? "ok" : "down" };
    const allOk = Object.values(result).every((v) => v === "ok");
    res.status(allOk ? 200 : 503).json({
      status: allOk ? "ok" : "error",
      service: "api",
      checks: result,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.setHeader("Content-Type", deps.metrics.registry.contentType);
    res.end(await deps.metrics.registry.metrics());
  });

  // Public + authenticated /api/v1/auth routes
  const api = express.Router();
  api.use("/auth", createAuthRouter(deps));

  // Internal service-to-service callbacks (INTERNAL_SERVICE_TOKEN bearer auth)
  api.use("/internal/llm/events", createInternalLlmEventsRouter(deps));

  // Everything else under /api/v1/** requires Firebase ID token + general rate limit
  const authMiddleware = createAuthMiddleware(deps);
  const generalLimiter = createRateLimiter(deps.redis, {
    keyPrefix: "api_general",
    limit: deps.config.apiRateLimitPerMin,
    windowSeconds: 60,
    keyFn: (req) => req.user?.id ?? req.ip ?? "anon",
    failClosed: false,
  });

  api.use(authMiddleware);
  api.use(generalLimiter);

  api.use("/users", createUsersRouter(deps));
  api.use("/dashboard", createDashboardRouter(deps));
  api.use("/servers", createServersRouter(deps));
  api.use("/servers/:serverId/versions", createVersionsRouter(deps));
  api.use("/servers/:serverId/tools", createToolsRouter(deps));
  api.use("/scans", createScansRouter(deps));
  api.use("/findings", createFindingsRouter(deps));
  api.use("/policies", createPoliciesRouter(deps));
  api.use("/approvals", createApprovalsRouter(deps));
  api.use("/alerts", createAlertsRouter(deps));
  api.use("/audit", createAuditRouter(deps));
  api.use("/traces", createTracesRouter(deps));
  api.use("/agents", createAgentsRouter(deps));
  api.use("/assistant", createAssistantRouter(deps));
  api.use("/llm", createLlmRouter(deps));

  app.use("/api/v1", api);

  app.use(notFoundHandler);
  app.use(errorHandler(deps.logger));

  return app;
}
