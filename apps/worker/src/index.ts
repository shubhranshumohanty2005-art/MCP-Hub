import { connectMongo, isMongoConnected } from "@mcphub/db";
import express from "express";
import { Redis } from "ioredis";
import { loadWorkerConfig } from "./config.js";
import { ensureDefaultMetrics, workerRegistry } from "./metrics.js";
import { startScanWorkers } from "./queues/index.js";

export function startWorkerHealthServer(port?: number) {
  const config = loadWorkerConfig();
  const listenPort = port ?? config.healthPort;
  const app = express();
  ensureDefaultMetrics();

  let redis: Redis | null = null;
  let runningWorkers: ReturnType<typeof startScanWorkers> | null = null;

  if (config.mongoUri) {
    connectMongo(config.mongoUri).catch((err) =>
      console.error("[worker] mongo connect error:", err.message),
    );
  }
  if (config.redisUrl) {
    redis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
    redis
      .connect()
      .then(() => {
        if (redis && config.mongoUri) {
          runningWorkers = startScanWorkers(config, redis);
          console.log("[worker] BullMQ workers started (scan.static, scan.sandbox, scan.diff)");
        }
      })
      .catch((err) => console.error("[worker] redis connect error:", err.message));
  }

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "worker",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/ready", async (_req, res) => {
    let redisOk = "skipped";
    if (redis) {
      try {
        redisOk = (await redis.ping()) === "PONG" ? "ok" : "down";
      } catch {
        redisOk = "down";
      }
    }
    const checks = {
      mongo: config.mongoUri ? (isMongoConnected() ? "ok" : "down") : "skipped",
      redis: redisOk,
      workers: runningWorkers ? "ok" : config.mongoUri && config.redisUrl ? "starting" : "skipped",
    };
    const allOk = Object.values(checks).every((v) => v === "ok");
    res.status(allOk ? 200 : 503).json({
      status: allOk ? "ok" : "error",
      service: "worker",
      checks,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.setHeader("Content-Type", workerRegistry.contentType);
    res.end(await workerRegistry.metrics());
  });

  const server = app.listen(listenPort, "0.0.0.0", () => {
    console.log(`[worker] health server listening on :${listenPort}`);
  });

  const shutdown = async () => {
    if (runningWorkers) {
      await runningWorkers.close().catch(() => undefined);
    }
    if (redis) {
      await redis.quit().catch(() => undefined);
    }
    server.close();
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  return server;
}

if (process.argv[1] && process.argv[1].endsWith("index.js")) {
  startWorkerHealthServer();
}
