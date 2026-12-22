import express from "express";
import { Redis } from "ioredis";
import { connectMongo, isMongoConnected } from "@mcphub/db";
import { createProxyAppWithDeps } from "./app.js";
import { loadProxyConfig } from "./config.js";
import { ProxyGateway } from "./mcp/gateway.js";
import { createDefaultUpstreamClientFactory } from "./mcp/upstream.js";
import { DockerSandboxRunner } from "@mcphub/sandbox-runner";
import { createProxyMetrics } from "./metrics/index.js";
import { PolicyProvider } from "./policy/index.js";
import { createMongoProxyStore, createRedisApprovalSubscriber } from "./store.js";

/**
 * Backwards-compatible factory used by Stage 0 health smoke tests.
 */
export function createProxyApp(checks?: () => Promise<Record<string, string>>): express.Express {
  const config = loadProxyConfig();
  return createProxyAppWithDeps({
    config,
    checks:
      checks ??
      (async () => ({
        mongo: isMongoConnected() ? "ok" : "down",
      })),
  });
}

if (process.argv[1] && process.argv[1].endsWith("index.js")) {
  const config = loadProxyConfig();
  const metrics = createProxyMetrics(true);

  if (config.mongoUri) {
    connectMongo(config.mongoUri).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[proxy] mongo connect error:", msg);
    });
  }

  let redis: Redis | null = null;
  if (config.redisUrl) {
    redis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
    redis.connect().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[proxy] redis connect error:", msg);
    });
  }

  const store = createMongoProxyStore();
  const policyProvider = new PolicyProvider(store, config.policyCacheTtlMs);
  const sandboxRunner = new DockerSandboxRunner();
  const upstreamFactory = createDefaultUpstreamClientFactory(config, sandboxRunner);

  const gateway = redis
    ? new ProxyGateway({
        config,
        store,
        redis,
        approvalSubscriber: createRedisApprovalSubscriber(redis),
        upstreamFactory,
        metrics,
        policyProvider,
      })
    : undefined;

  const app = createProxyAppWithDeps({
    config,
    store,
    gateway,
    metrics,
    rateLimitRedis: redis ?? undefined,
    checks: async () => {
      let redisOk = "down";
      if (redis) {
        try {
          redisOk = (await redis.ping()) === "PONG" ? "ok" : "down";
        } catch {
          redisOk = "down";
        }
      } else {
        redisOk = "skipped";
      }
      return {
        mongo: config.mongoUri ? (isMongoConnected() ? "ok" : "down") : "skipped",
        redis: redisOk,
      };
    },
  });

  app.listen(config.port, "0.0.0.0", () => {
    console.log(`[proxy] listening on :${config.port}`);
  });
}

export * from "./app.js";
export * from "./config.js";
export * from "./events.js";
export * from "./store.js";
export * from "./anomaly/index.js";
export * from "./approvals/index.js";
export * from "./audit/index.js";
export * from "./auth/index.js";
export * from "./injection/index.js";
export * from "./mcp/gateway.js";
export * from "./mcp/sandbox-transport.js";
export * from "./mcp/upstream.js";
export * from "./metrics/index.js";
export * from "./policy/index.js";
export * from "./ratelimit/index.js";
export * from "./redaction/index.js";
