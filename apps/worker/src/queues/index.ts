import {
  QUEUE_NAMES,
  type DiffScanJob,
  type SandboxScanJob,
  type StaticScanJob,
} from "@mcphub/shared";
import { Queue, Worker } from "bullmq";
import { DockerSandboxRunner } from "@mcphub/sandbox-runner";
import { Redis } from "ioredis";
import { WorkerAiClient } from "../ai-client.js";
import type { WorkerConfig } from "../config.js";
import { createRedisEventPublisher } from "../events.js";
import { processDiffScanJob } from "./diff-processor.js";
import { processSandboxScanJob } from "./sandbox-processor.js";
import { processStaticScanJob } from "./static-processor.js";

export interface RunningWorkers {
  close(): Promise<void>;
}

export function startScanWorkers(config: WorkerConfig, publisherRedis: Redis): RunningWorkers {
  if (!config.redisUrl) {
    throw new Error("REDIS_URL is required to start BullMQ scan workers");
  }

  const connection = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
  });

  const events = createRedisEventPublisher(publisherRedis);
  const aiClient = new WorkerAiClient({
    baseUrl: config.aiServiceUrl,
    token: config.internalServiceToken,
    timeoutMs: config.aiTimeoutMs,
  });
  const runner = new DockerSandboxRunner({
    networkName: config.sandboxNetworkName,
    defaultSinkholeUrl: config.sinkholeUrl,
    sinkholeControlUrl: config.sinkholeControlUrl,
  });

  const defaultJobOptions = {
    removeOnComplete: { age: 86400, count: 500 },
    removeOnFail: { age: 604800, count: 1000 },
  };

  const sandboxQueue = new Queue<SandboxScanJob>(QUEUE_NAMES.SANDBOX, {
    connection,
    defaultJobOptions: {
      ...defaultJobOptions,
      attempts: 2,
      backoff: { type: "exponential", delay: 10_000 },
    },
  });

  const diffQueue = new Queue<DiffScanJob>(QUEUE_NAMES.DIFF, {
    connection,
    defaultJobOptions: {
      ...defaultJobOptions,
      attempts: 3,
      backoff: { type: "exponential", delay: 3_000 },
    },
  });

  const staticWorker = new Worker<StaticScanJob>(
    QUEUE_NAMES.STATIC,
    async (job) => {
      await processStaticScanJob(job.data, { config, events, aiClient, sandboxQueue, diffQueue });
    },
    { connection, concurrency: 2 },
  );

  const sandboxWorker = new Worker<SandboxScanJob>(
    QUEUE_NAMES.SANDBOX,
    async (job) => {
      await processSandboxScanJob(job.data, { config, events, runner });
    },
    { connection, concurrency: 1 },
  );

  const diffWorker = new Worker<DiffScanJob>(
    QUEUE_NAMES.DIFF,
    async (job) => {
      await processDiffScanJob(job.data, { events });
    },
    { connection, concurrency: 4 },
  );

  for (const w of [staticWorker, sandboxWorker, diffWorker]) {
    w.on("failed", (job, err) => {
      console.error(`[worker] job ${job?.id ?? "unknown"} on ${w.name} failed:`, err.message);
    });
  }

  return {
    async close() {
      await Promise.all([staticWorker.close(), sandboxWorker.close(), diffWorker.close()]);
      await Promise.all([sandboxQueue.close(), diffQueue.close()]);
      await connection.quit();
    },
  };
}
