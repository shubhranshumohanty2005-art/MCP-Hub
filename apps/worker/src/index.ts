import express from "express";
import client from "prom-client";
import { connectMongo, isMongoConnected } from "@mcphub/db";
import { Redis } from "ioredis";

export function startWorkerHealthServer(port = Number(process.env.WORKER_HEALTH_PORT ?? 4200)) {
  const app = express();
  client.collectDefaultMetrics({ prefix: "mcphub_worker_" });

  const mongoUri = process.env.MONGO_URI;
  const redisUrl = process.env.REDIS_URL;
  let redis: Redis | null = null;

  if (mongoUri) {
    connectMongo(mongoUri).catch((err) => console.error("[worker] mongo connect error:", err.message));
  }
  if (redisUrl) {
    redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
    redis.connect().catch((err) => console.error("[worker] redis connect error:", err.message));
  }

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "worker", version: "0.1.0", timestamp: new Date().toISOString() });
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
      mongo: mongoUri ? (isMongoConnected() ? "ok" : "down") : "skipped",
      redis: redisOk,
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
    res.setHeader("Content-Type", client.register.contentType);
    res.end(await client.register.metrics());
  });

  return app.listen(port, "0.0.0.0", () => {
    console.log(`[worker] health server listening on :${port}`);
  });
}

if (process.argv[1] && process.argv[1].endsWith("index.js")) {
  startWorkerHealthServer();
}
