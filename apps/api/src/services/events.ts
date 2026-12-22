import { randomUUID } from "node:crypto";
import {
  APPROVAL_CHANNEL_PREFIX,
  REDIS_EVENTS_CHANNEL,
  type ApprovalResolvedPayload,
  type HubEvent,
  type HubEventType,
} from "@mcphub/shared";
import type { Logger } from "../config/logger.js";
import type { RedisClientLike } from "./redis.js";

export interface EventPublisher {
  publish<T extends HubEventType, P>(type: T, payload: P, traceId?: string): Promise<void>;
  publishApprovalResolved(payload: ApprovalResolvedPayload): Promise<void>;
}

export function createEventPublisher(
  redis: RedisClientLike | null,
  logger: Logger,
): EventPublisher {
  const publishEnvelope = async <T extends HubEventType, P>(
    type: T,
    payload: P,
    traceId?: string,
    extraChannels: string[] = [],
  ): Promise<void> => {
    if (!redis) {
      logger.warn("event_publish_skipped_no_redis", { type });
      return;
    }

    const event: HubEvent<T, P> = {
      eventId: randomUUID(),
      type,
      timestamp: new Date().toISOString(),
      source: "api",
      ...(traceId ? { traceId } : {}),
      payload,
    };
    const encoded = JSON.stringify(event);
    const channels = [REDIS_EVENTS_CHANNEL, `${REDIS_EVENTS_CHANNEL}:${type}`, ...extraChannels];

    await Promise.all(
      channels.map((ch) =>
        redis.publish(ch, encoded).catch((err) => {
          logger.error("event_publish_failed", { channel: ch, type, error: err });
        }),
      ),
    );
  };

  return {
    publish: (type, payload, traceId) => publishEnvelope(type, payload, traceId),
    publishApprovalResolved: (payload) =>
      publishEnvelope("approval.resolved", payload, payload.traceId, [
        `${APPROVAL_CHANNEL_PREFIX}${payload.approvalId}`,
      ]),
  };
}
