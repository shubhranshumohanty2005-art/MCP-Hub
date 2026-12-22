import { Queue } from "bullmq";
import { Redis } from "ioredis";
import {
  QUEUE_NAMES,
  type DiffScanJob,
  type SandboxScanJob,
  type StaticScanJob,
} from "@mcphub/shared";
import type { Logger } from "../config/logger.js";
import { ApiError } from "../middleware/errorHandler.js";

export interface ScanQueueProducer {
  readonly configured: boolean;
  enqueueStaticScan(job: StaticScanJob): Promise<string>;
  enqueueSandboxScan(job: SandboxScanJob): Promise<string>;
  enqueueDiffScan(job: DiffScanJob): Promise<string>;
  close(): Promise<void>;
}

const DEFAULT_REMOVE_OPTIONS = {
  removeOnComplete: { age: 86400, count: 500 },
  removeOnFail: { age: 604800, count: 1000 },
};

export function createBullMqProducer(
  redisUrl: string | undefined,
  logger: Logger,
): ScanQueueProducer {
  if (!redisUrl) {
    logger.warn("REDIS_URL not configured; scan queue producer unavailable");
    return {
      configured: false,
      async enqueueStaticScan() {
        throw new ApiError(
          503,
          "QUEUE_UNAVAILABLE",
          "Scan queue backend (Redis) is not configured",
        );
      },
      async enqueueSandboxScan() {
        throw new ApiError(
          503,
          "QUEUE_UNAVAILABLE",
          "Scan queue backend (Redis) is not configured",
        );
      },
      async enqueueDiffScan() {
        throw new ApiError(
          503,
          "QUEUE_UNAVAILABLE",
          "Scan queue backend (Redis) is not configured",
        );
      },
      async close() {
        return;
      },
    };
  }

  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: false,
  });
  connection.on("error", (err) => {
    logger.error("bullmq_redis_error", { error: err });
  });

  const staticQueue = new Queue<StaticScanJob>(QUEUE_NAMES.STATIC, { connection });
  const sandboxQueue = new Queue<SandboxScanJob>(QUEUE_NAMES.SANDBOX, { connection });
  const diffQueue = new Queue<DiffScanJob>(QUEUE_NAMES.DIFF, { connection });

  return {
    configured: true,
    async enqueueStaticScan(job) {
      const added = await staticQueue.add(QUEUE_NAMES.STATIC, job, {
        jobId: job.idempotencyKey,
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        ...DEFAULT_REMOVE_OPTIONS,
      });
      return String(added.id ?? job.idempotencyKey);
    },
    async enqueueSandboxScan(job) {
      const added = await sandboxQueue.add(QUEUE_NAMES.SANDBOX, job, {
        jobId: job.idempotencyKey,
        attempts: 2,
        backoff: { type: "exponential", delay: 10000 },
        ...DEFAULT_REMOVE_OPTIONS,
      });
      return String(added.id ?? job.idempotencyKey);
    },
    async enqueueDiffScan(job) {
      const added = await diffQueue.add(QUEUE_NAMES.DIFF, job, {
        jobId: job.idempotencyKey,
        attempts: 3,
        backoff: { type: "exponential", delay: 3000 },
        ...DEFAULT_REMOVE_OPTIONS,
      });
      return String(added.id ?? job.idempotencyKey);
    },
    async close() {
      await Promise.allSettled([
        staticQueue.close(),
        sandboxQueue.close(),
        diffQueue.close(),
        connection.quit(),
      ]);
    },
  };
}
