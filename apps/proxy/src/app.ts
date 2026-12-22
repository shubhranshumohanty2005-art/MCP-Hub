import { randomUUID } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  AGENT_API_KEY_PREFIX,
  authenticateAgentRequest,
  extractRawApiKey,
  type AuthenticatedAgent,
} from "./auth/index.js";
import type { ProxyConfig } from "./config.js";
import { checkRateLimit, type RateLimitRedis } from "./ratelimit/index.js";
import { createProxyMetrics, type ProxyMetrics } from "./metrics/index.js";
import { redactSecrets } from "./redaction/index.js";
import type { ProxyGateway } from "./mcp/gateway.js";
import type { ProxyStore } from "./store.js";

export interface ProxyAppOptions {
  config: ProxyConfig;
  store?: ProxyStore;
  gateway?: ProxyGateway;
  metrics?: ProxyMetrics;
  checks?: () => Promise<Record<string, string>>;
  /** Redis-backed limiter for per-IP, per-key, and failed-auth HTTP limits. */
  rateLimitRedis?: RateLimitRedis;
}

interface AuthenticatedRequest extends Request {
  agent?: AuthenticatedAgent;
}

function sendError(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({
    error: {
      code,
      message: redactSecrets(message).value,
      requestId: randomUUID(),
    },
  });
}

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

/**
 * Extracts only the short searchable key prefix (`mcphub_ak_<prefix>_<secret>`)
 * so failed-authentication counters never contain the secret portion.
 */
function presentedKeyPrefix(req: Request): string {
  const raw = extractRawApiKey(req.headers);
  if (!raw || !raw.startsWith(AGENT_API_KEY_PREFIX)) return "unknown";
  const rest = raw.slice(AGENT_API_KEY_PREFIX.length);
  const idx = rest.indexOf("_");
  const prefix = idx > 0 ? rest.slice(0, idx) : "unknown";
  return /^[A-Za-z0-9]+$/.test(prefix) ? prefix : "unknown";
}

/**
 * Increments a fixed-window Redis counter and writes a 429 (or 503 on backend
 * failure, failing closed) response when the limit is exceeded.
 * Returns true when the request may continue.
 */
async function enforceRateLimit(
  res: Response,
  redis: RateLimitRedis,
  scope: string,
  identity: string,
  limitPerMin: number,
  label: string,
): Promise<boolean> {
  const rate = await checkRateLimit(redis, scope, identity, limitPerMin);
  if (rate.allowed) return true;
  if (rate.error) {
    sendError(res, 503, "RATE_LIMIT_BACKEND_ERROR", rate.error);
    return false;
  }
  res.setHeader("Retry-After", String(rate.resetInSeconds));
  sendError(
    res,
    429,
    "RATE_LIMITED",
    `Rate limit exceeded for ${label} (${rate.count}/${rate.limit} per minute). Retry in ${rate.resetInSeconds}s.`,
  );
  return false;
}

function createScopedMcpServer(gateway: ProxyGateway, agent: AuthenticatedAgent): Server {
  const server = new Server(
    { name: "mcphub-proxy", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await gateway.listTools(agent);
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    return gateway.callTool(agent, {
      name: request.params.name,
      arguments: (request.params.arguments ?? {}) as Record<string, unknown>,
    });
  });

  return server;
}

export function createProxyAppWithDeps(options: ProxyAppOptions): express.Express {
  const app = express();
  const metrics = options.metrics ?? createProxyMetrics(false);

  app.disable("x-powered-by");

  // Enforce strict JSON body size limit before parsing/handling MCP requests.
  app.use(express.json({ limit: options.config.maxRequestBodyBytes }));

  // Convert body-parser PayloadTooLarge errors to canonical JSON envelope.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const status = (err as { status?: number; type?: string })?.status;
    const type = (err as { type?: string })?.type;
    if (status === 413 || type === "entity.too.large") {
      sendError(
        res,
        413,
        "PAYLOAD_TOO_LARGE",
        `Request body exceeds maximum allowed size (${options.config.maxRequestBodyBytes} bytes).`,
      );
      return;
    }
    if (status === 400 || type === "entity.parse.failed") {
      sendError(res, 400, "INVALID_JSON", "Malformed JSON request body.");
      return;
    }
    next(err);
  });

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "proxy",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/ready", async (_req, res) => {
    const result = options.checks ? await options.checks() : { mongo: "skipped", redis: "skipped" };
    const allOk = Object.values(result).every((v) => v === "ok");
    res.status(allOk ? 200 : 503).json({
      status: allOk ? "ok" : "error",
      service: "proxy",
      checks: result,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.setHeader("Content-Type", metrics.registry.contentType);
    res.end(await metrics.registry.metrics());
  });

  // Redis-backed HTTP rate limits for /mcp: per-IP on every request (including
  // unauthenticated ones) before any authentication work is done.
  app.use("/mcp", async (req: Request, res: Response, next: NextFunction) => {
    const limiter = options.rateLimitRedis;
    if (!limiter) {
      next();
      return;
    }
    const ip = clientIp(req);
    const allowed = await enforceRateLimit(
      res,
      limiter,
      "ip",
      ip,
      options.config.ipRateLimitPerMin,
      `IP ${ip}`,
    );
    if (allowed) next();
  });

  // Agent authentication middleware for all /mcp endpoints (strictly fail-closed).
  app.use("/mcp", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!options.store || !options.gateway) {
      sendError(
        res,
        503,
        "PROXY_NOT_INITIALIZED",
        "Proxy gateway is not initialized; failing closed.",
      );
      return;
    }

    const limiter = options.rateLimitRedis;
    const ip = clientIp(req);

    const auth = await authenticateAgentRequest(
      req.headers,
      options.store,
      options.config.agentKeyPepper,
    );
    if (!auth.ok) {
      if (limiter) {
        const failureLimit = options.config.authFailureRateLimitPerMin;
        const prefix = presentedKeyPrefix(req);
        const ipAllowed = await enforceRateLimit(
          res,
          limiter,
          "authfail:ip",
          ip,
          failureLimit,
          `failed authentication from IP ${ip}`,
        );
        if (!ipAllowed) return;
        const keyAllowed = await enforceRateLimit(
          res,
          limiter,
          "authfail:key",
          prefix,
          failureLimit,
          `failed authentication for key prefix ${prefix}`,
        );
        if (!keyAllowed) return;
      }
      sendError(res, auth.httpStatus, auth.code, auth.message);
      return;
    }

    if (limiter) {
      const keyAllowed = await enforceRateLimit(
        res,
        limiter,
        "key",
        auth.agent.keyId,
        auth.agent.rateLimitPerMin,
        `API key ${auth.agent.keyPrefix}`,
      );
      if (!keyAllowed) return;
    }

    req.agent = auth.agent;
    next();
  });

  app.post("/mcp", async (req: AuthenticatedRequest, res: Response) => {
    const agent = req.agent;
    const gateway = options.gateway;
    if (!agent || !gateway) {
      sendError(
        res,
        503,
        "PROXY_NOT_INITIALIZED",
        "Proxy gateway is not initialized; failing closed.",
      );
      return;
    }

    const mcpServer = createScopedMcpServer(gateway, agent);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless per-request so agent identity never leaks across sessions
      enableJsonResponse: true,
    });

    res.on("close", () => {
      void transport.close().catch(() => {});
      void mcpServer.close().catch(() => {});
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "MCP transport error";
      if (!res.headersSent) {
        sendError(res, 500, "MCP_ERROR", redactSecrets(msg).value);
      }
    }
  });

  app.get("/mcp", (_req, res) => {
    sendError(res, 405, "METHOD_NOT_ALLOWED", "Stateless MCP proxy supports POST /mcp.");
  });

  app.delete("/mcp", (_req, res) => {
    sendError(
      res,
      405,
      "METHOD_NOT_ALLOWED",
      "Stateless MCP proxy does not hold persistent sessions.",
    );
  });

  // Final error handler: redact any leaked secrets from error messages.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const rawMsg = err instanceof Error ? err.message : "Internal server error";
    const safeMsg = redactSecrets(rawMsg).value;
    console.error("[proxy] unhandled error:", safeMsg);
    if (!res.headersSent) {
      sendError(res, 500, "INTERNAL_ERROR", safeMsg);
    }
  });

  return app;
}
