import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import {
  REDIS_EVENTS_CHANNEL,
  type DriftDetectedPayload,
  type FindingCreatedPayload,
  type HubEvent,
  type HubEventType,
  type ScanProgressPayload,
} from "@mcphub/shared";

export interface EventPublisher {
  publish<T extends HubEventType, P>(type: T, payload: P, traceId?: string): Promise<void>;
  scanProgress(payload: ScanProgressPayload): Promise<void>;
  findingCreated(payload: FindingCreatedPayload): Promise<void>;
  driftDetected(payload: DriftDetectedPayload): Promise<void>;
}

export function createRedisEventPublisher(redis: Redis | null): EventPublisher {
  const publish = async <T extends HubEventType, P>(
    type: T,
    payload: P,
    traceId?: string,
  ): Promise<void> => {
    if (!redis) return;
    const envelope: HubEvent<T, P> = {
      eventId: randomUUID(),
      type,
      timestamp: new Date().toISOString(),
      source: "worker",
      ...(traceId ? { traceId } : {}),
      payload,
    };
    const raw = JSON.stringify(envelope);
    try {
      await Promise.all([
        redis.publish(REDIS_EVENTS_CHANNEL, raw),
        redis.publish(`${REDIS_EVENTS_CHANNEL}:${type}`, raw),
      ]);
    } catch (err) {
      console.warn(
        `[worker] failed to publish event ${type}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  return {
    publish,
    scanProgress: (payload) => publish("scan.progress", payload),
    findingCreated: (payload) => publish("finding.created", payload),
    driftDetected: (payload) => publish("drift.detected", payload, payload.traceId),
  };
}
