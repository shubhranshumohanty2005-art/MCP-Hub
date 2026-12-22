import { Redis } from "ioredis";

export interface RedisClientLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode?: "EX", duration?: number): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  publish(channel: string, message: string): Promise<number>;
  ping(): Promise<string>;
  compareAndDelete(key: string, expectedValue: string): Promise<boolean>;
}

const COMPARE_AND_DELETE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export function wrapIoRedis(client: Redis): RedisClientLike {
  return {
    get: (key) => client.get(key),
    set: (key, value, mode, duration) =>
      mode && duration !== undefined
        ? client.set(key, value, mode, duration)
        : client.set(key, value),
    del: (...keys) => (keys.length === 0 ? Promise.resolve(0) : client.del(...keys)),
    incr: (key) => client.incr(key),
    expire: (key, seconds) => client.expire(key, seconds),
    ttl: (key) => client.ttl(key),
    publish: (channel, message) => client.publish(channel, message),
    ping: () => client.ping(),
    async compareAndDelete(key: string, expectedValue: string): Promise<boolean> {
      const result = await client.eval(COMPARE_AND_DELETE_LUA, 1, key, expectedValue);
      return Number(result) === 1;
    },
  };
}
