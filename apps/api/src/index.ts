import express from "express";
import cors from "cors";
import helmet from "helmet";
import client from "prom-client";
import { connectMongo, isMongoConnected } from "@mcphub/db";
import { Redis } from "ioredis";

export function createApp(checks?: () => Promise<Record<string, string>>): express.Express {
  const app = express();
  app.use(helmet());
  const origins = (process.env.CORS_ALLOWLIST ?? "http://localhost:5173").split(",").map((s) => s.trim());
  app.use(cors({ origin: origins, credentials: true }));
  app.use(express.json({ limit: Number(process.env.MAX_REQUEST_BODY_BYTES ?? 1048576) }));

  client.collectDefaultMetrics({ prefix: "mcphub_api_" });

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "api",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/ready", async (_req, res) => {
    const result = checks ? await checks() : { mongo: isMongoConnected() ? "ok" : "down" };
    const allOk = Object.values(result).every((v) => v === "ok");
    res.status(allOk ? 200 : 503).json({
      status: allOk ? "ok" : "error",
      service: "api",
      checks: result,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.setHeader("Content-Type", client.register.contentType);
    res.end(await client.register.metrics());
  });

  return app;
}

if (process.argv[1] && process.argv[1].endsWith("index.js")) {
  const port = Number(process.env.API_PORT ?? 4000);
  const mongoUri = process.env.MONGO_URI;
  const redisUrl = process.env.REDIS_URL;
  let redis: Redis | null = null;

  if (mongoUri) {
    connectMongo(mongoUri).catch((err) => console.error("[api] mongo connect error:", err.message));
  }
  if (redisUrl) {
    redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
    redis.connect().catch((err) => console.error("[api] redis connect error:", err.message));
  }

  const app = createApp(async () => {
    let redisOk = "skipped";
    if (redis) {
      try {
        redisOk = (await redis.ping()) === "PONG" ? "ok" : "down";
      } catch {
        redisOk = "down";
      }
    }
    return {
      mongo: mongoUri ? (isMongoConnected() ? "ok" : "down") : "skipped",
      redis: redisOk,
    };
  });

  app.listen(port, "0.0.0.0", () => {
    console.log(`[api] listening on :${port}`);
  });
}
