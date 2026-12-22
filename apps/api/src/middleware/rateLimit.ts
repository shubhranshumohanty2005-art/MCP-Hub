import type { NextFunction, Request, Response } from "express";
import type { RedisClientLike } from "../services/redis.js";
import { ApiError } from "./errorHandler.js";

export interface RateLimitOptions {
  keyPrefix: string;
  limit: number;
  windowSeconds: number;
  keyFn?: (req: Request) => string;
  failClosed?: boolean;
}

export function clientIp(req: Request): string {
  const forwarded = req.header("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket.remoteAddress || "unknown";
}

export function createRateLimiter(redis: RedisClientLike | null, opts: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!redis) {
      if (opts.failClosed) {
        next(new ApiError(503, "RATE_LIMIT_UNAVAILABLE", "Rate limiter backend unavailable"));
        return;
      }
      next();
      return;
    }

    try {
      const identifier = opts.keyFn ? opts.keyFn(req) : clientIp(req);
      const bucketKey = `mcphub:rl:${opts.keyPrefix}:${identifier}`;
      const count = await redis.incr(bucketKey);
      if (count === 1) {
        await redis.expire(bucketKey, opts.windowSeconds);
      }
      const ttl = await redis.ttl(bucketKey);
      const retryAfter = ttl > 0 ? ttl : opts.windowSeconds;

      res.setHeader("X-RateLimit-Limit", String(opts.limit));
      res.setHeader("X-RateLimit-Remaining", String(Math.max(0, opts.limit - count)));

      if (count > opts.limit) {
        res.setHeader("Retry-After", String(retryAfter));
        next(
          new ApiError(429, "RATE_LIMITED", "Too many requests; please try again later", {
            retryAfterSeconds: retryAfter,
          }),
        );
        return;
      }
      next();
    } catch (err) {
      if (opts.failClosed) {
        next(new ApiError(503, "RATE_LIMIT_UNAVAILABLE", "Rate limiter backend unavailable"));
        return;
      }
      next(err);
    }
  };
}
