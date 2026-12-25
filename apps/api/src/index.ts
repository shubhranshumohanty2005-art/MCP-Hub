import { createServer } from "node:http";
import { Redis } from "ioredis";
import { connectMongo, disconnectMongo, isMongoConnected } from "@mcphub/db";
import { loadConfig } from "./config/env.js";
import { createFirebaseAuthProvider } from "./config/firebase.js";
import { createLogger } from "./config/logger.js";
import { createMetrics } from "./config/metrics.js";
import { createApiApp } from "./app.js";
import { createAiServiceClient } from "./services/aiClient.js";
import { createEventPublisher } from "./services/events.js";
import { syncLlmEventsFromAi } from "./services/llmEvents.js";
import { createNodemailerMailer } from "./services/mailer.js";
import { seedDefaultPolicies } from "./services/policySeed.js";
import { createBullMqProducer } from "./services/queues.js";
import { wrapIoRedis } from "./services/redis.js";
import { attachWebSocketServer } from "./ws/index.js";

export { createApiApp } from "./app.js";
export { seedDefaultPolicies, DEFAULT_POLICIES } from "./services/policySeed.js";

/**
 * Backward-compatible helper retained for skeleton smoke tests.
 */
export function createApp(checks?: () => Promise<Record<string, string>>) {
  const config = loadConfig({ ...process.env, NODE_ENV: process.env.NODE_ENV ?? "test" });
  const logger = createLogger("error");
  const metrics = createMetrics(false);
  return createApiApp({
    config,
    logger,
    metrics,
    auth: createFirebaseAuthProvider(config, logger),
    redis: null,
    mailer: createNodemailerMailer(config, logger),
    queues: createBullMqProducer(undefined, logger),
    aiClient: createAiServiceClient(config, logger),
    events: createEventPublisher(null, logger),
    readinessChecks: checks,
  });
}

async function start(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel, "api");
  const metrics = createMetrics(true);

  if (config.mongoUri) {
    try {
      await connectMongo(config.mongoUri);
      logger.info("Connected to MongoDB");
      const seeded = await seedDefaultPolicies();
      if (seeded > 0) {
        logger.info("Seeded default policies", { inserted: seeded });
      }
    } catch (err) {
      logger.error("MongoDB connection error", { error: err });
    }
  } else {
    logger.warn("MONGO_URI not configured");
  }

  let rawRedis: Redis | null = null;
  let redis = null;
  if (config.redisUrl) {
    rawRedis = new Redis(config.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
    });
    rawRedis.on("error", (err) => logger.error("redis_error", { error: err }));
    try {
      await rawRedis.connect();
      logger.info("Connected to Redis");
    } catch (err) {
      logger.error("Redis connection error", { error: err });
    }
    redis = wrapIoRedis(rawRedis);
  } else {
    logger.warn("REDIS_URL not configured");
  }

  const auth = createFirebaseAuthProvider(config, logger);
  const mailer = createNodemailerMailer(config, logger);
  const queues = createBullMqProducer(config.redisUrl, logger);
  const aiClient = createAiServiceClient(config, logger);
  const events = createEventPublisher(redis, logger);

  const appDeps = {
    config,
    logger,
    metrics,
    auth,
    redis,
    mailer,
    queues,
    aiClient,
    events,
    readinessChecks: async () => {
      let redisStatus = "skipped";
      if (redis) {
        try {
          redisStatus = (await redis.ping()) === "PONG" ? "ok" : "down";
        } catch {
          redisStatus = "down";
        }
      }
      return {
        mongo: config.mongoUri ? (isMongoConnected() ? "ok" : "down") : "skipped",
        redis: redisStatus,
      };
    },
  };

  const app = createApiApp(appDeps);

  const httpServer = createServer(app);
  const wsHandle = attachWebSocketServer(
    httpServer,
    { config, logger, metrics, auth },
    config.redisUrl,
  );

  let llmSyncInitialTimer: ReturnType<typeof setTimeout> | null = null;
  let llmSyncIntervalTimer: ReturnType<typeof setInterval> | null = null;

  httpServer.listen(config.port, "0.0.0.0", () => {
    logger.info("API server listening", { port: config.port, env: config.nodeEnv });
    llmSyncInitialTimer = setTimeout(() => {
      void syncLlmEventsFromAi(appDeps);
    }, 5_000);
    llmSyncInitialTimer.unref?.();
    llmSyncIntervalTimer = setInterval(() => {
      void syncLlmEventsFromAi(appDeps);
    }, 60_000);
    llmSyncIntervalTimer.unref?.();
  });

  const shutdown = async (signal: string) => {
    logger.info("Shutting down API server", { signal });
    if (llmSyncInitialTimer) clearTimeout(llmSyncInitialTimer);
    if (llmSyncIntervalTimer) clearInterval(llmSyncIntervalTimer);
    await wsHandle.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await queues.close();
    if (rawRedis) await rawRedis.quit().catch(() => {});
    if (isMongoConnected()) await disconnectMongo().catch(() => {});
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

if (process.argv[1] && process.argv[1].endsWith("index.js")) {
  start().catch((err) => {
    console.error("[api] fatal startup error:", err);
    process.exit(1);
  });
}
