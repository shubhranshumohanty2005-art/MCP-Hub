import { randomUUID } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { authenticateAgentRequest, type AuthenticatedAgent } from "./auth/index.js";
import type { ProxyConfig } from "./config.js";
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

  // Agent authentication middleware for all /mcp endpoints (strictly fail-closed).
  app.use("/mcp", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!options.store || !options.gateway) {
      sendError(res, 503, "PROXY_NOT_INITIALIZED", "Proxy gateway is not initialized; failing closed.");
      return;
    }

    const auth = await authenticateAgentRequest(
      req.headers,
      options.store,
      options.config.agentKeyPepper,
    );
    if (!auth.ok) {
      sendError(res, auth.httpStatus, auth.code, auth.message);
      return;
    }
    req.agent = auth.agent;
    next();
  });

  app.post("/mcp", async (req: AuthenticatedRequest, res: Response) => {
    const agent = req.agent;
    const gateway = options.gateway;
    if (!agent || !gateway) {
      sendError(res, 503, "PROXY_NOT_INITIALIZED", "Proxy gateway is not initialized; failing closed.");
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
    sendError(res, 405, "METHOD_NOT_ALLOWED", "Stateless MCP proxy does not hold persistent sessions.");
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
