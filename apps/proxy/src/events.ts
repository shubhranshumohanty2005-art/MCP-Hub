import { randomUUID } from "node:crypto";
import { REDIS_EVENTS_CHANNEL, type HubEvent, type HubEventType } from "@mcphub/shared";

export interface EventPublisher {
  publish(channel: string, message: string): Promise<number>;
}

export async function publishHubEvent<T extends HubEventType, P>(
  publisher: EventPublisher,
  type: T,
  payload: P,
  traceId?: string,
): Promise<HubEvent<T, P>> {
  const event: HubEvent<T, P> = {
    eventId: randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    source: "proxy",
    traceId,
    payload,
  };

  const serialized = JSON.stringify(event);
  await Promise.all([
    publisher.publish(REDIS_EVENTS_CHANNEL, serialized),
    publisher.publish(`${REDIS_EVENTS_CHANNEL}:${type}`, serialized),
  ]);
  return event;
}
