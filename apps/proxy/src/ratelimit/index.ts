export interface RateLimitRedis {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  pttl?(key: string): Promise<number>;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  resetInSeconds: number;
  error?: string;
}

const WINDOW_SECONDS = 60;

/**
 * Fixed-window Redis rate limiter shared by every proxy limit (agent, IP, key,
 * failed authentication). Fails closed on invalid limit configuration or any
 * Redis error.
 */
export async function checkRateLimit(
  redis: RateLimitRedis,
  scope: string,
  identity: string,
  limitPerMin: number,
  nowMs: number = Date.now(),
): Promise<RateLimitResult> {
  if (!Number.isFinite(limitPerMin) || limitPerMin <= 0) {
    return {
      allowed: false,
      count: 0,
      limit: limitPerMin,
      remaining: 0,
      resetInSeconds: WINDOW_SECONDS,
      error: "Invalid rate limit configuration; failing closed.",
    };
  }

  const windowBucket = Math.floor(nowMs / (WINDOW_SECONDS * 1000));
  const key = `mcphub:ratelimit:${scope}:${identity}:${windowBucket}`;
  const resetInSeconds = Math.max(
    1,
    WINDOW_SECONDS - Math.floor((nowMs % (WINDOW_SECONDS * 1000)) / 1000),
  );

  try {
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, WINDOW_SECONDS + 5);
    }
    const allowed = count <= limitPerMin;
    return {
      allowed,
      count,
      limit: limitPerMin,
      remaining: Math.max(0, limitPerMin - count),
      resetInSeconds,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Redis rate-limit failure";
    return {
      allowed: false,
      count: 0,
      limit: limitPerMin,
      remaining: 0,
      resetInSeconds,
      error: `Rate limit backend unavailable (${message}); failing closed.`,
    };
  }
}

/**
 * Per-agent fixed-window Redis rate limiter used by the MCP gateway.
 * Fails closed on invalid limit configuration or any Redis error.
 */
export async function checkAgentRateLimit(
  redis: RateLimitRedis,
  agentId: string,
  limitPerMin: number,
  nowMs: number = Date.now(),
): Promise<RateLimitResult> {
  return checkRateLimit(redis, "agent", agentId, limitPerMin, nowMs);
}
