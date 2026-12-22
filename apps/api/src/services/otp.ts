import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { ApiConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import type { ApiMetrics } from "../config/metrics.js";
import { ApiError } from "../middleware/errorHandler.js";
import type { Mailer } from "./mailer.js";
import type { RedisClientLike } from "./redis.js";

const GENERIC_OTP_MESSAGE =
  "If the email address is valid, a 6-digit verification code has been sent.";

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function otpCodeKey(email: string): string {
  return `mcphub:otp:code:${email}`;
}

function otpAttemptsKey(email: string): string {
  return `mcphub:otp:attempts:${email}`;
}

function otpCooldownKey(email: string): string {
  return `mcphub:otp:cooldown:${email}`;
}

function otpEmailRateKey(email: string): string {
  return `mcphub:otp:email_rl:${email}`;
}

export function computeOtpHmac(secret: string, email: string, code: string): string {
  return createHmac("sha256", secret)
    .update(`${normalizeEmail(email)}:${code}`, "utf8")
    .digest("hex");
}

function safeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export interface OtpServiceDeps {
  config: ApiConfig;
  redis: RedisClientLike | null;
  mailer: Mailer;
  logger: Logger;
  metrics: ApiMetrics;
}

export interface OtpService {
  requestOtp(email: string): Promise<{ message: string; cooldownSeconds: number }>;
  verifyOtp(email: string, code: string): Promise<void>;
}

export function createOtpService(deps: OtpServiceDeps): OtpService {
  const requireReady = (): RedisClientLike => {
    if (!deps.config.otpHmacSecret) {
      throw new ApiError(
        503,
        "OTP_NOT_CONFIGURED",
        "OTP signing secret (OTP_HMAC_SECRET) is not configured",
      );
    }
    if (!deps.redis) {
      throw new ApiError(503, "REDIS_UNAVAILABLE", "OTP store (Redis) is unavailable");
    }
    return deps.redis;
  };

  return {
    async requestOtp(rawEmail: string) {
      const redis = requireReady();
      const email = normalizeEmail(rawEmail);

      if (!deps.mailer.configured) {
        deps.metrics.otpEventsTotal.inc({ event: "request", outcome: "smtp_missing" });
        deps.logger.error("otp_request_smtp_unconfigured", {
          emailDomain: email.split("@")[1] ?? "",
        });
        throw new ApiError(
          503,
          "SMTP_NOT_CONFIGURED",
          "Email delivery service (SMTP) is not configured on this server",
        );
      }

      // Per-email resend cooldown (60s default)
      const cooldownTtl = await redis.ttl(otpCooldownKey(email));
      if (cooldownTtl > 0) {
        deps.metrics.otpEventsTotal.inc({ event: "request", outcome: "cooldown" });
        throw new ApiError(
          429,
          "OTP_COOLDOWN",
          `Please wait ${cooldownTtl} seconds before requesting a new verification code`,
          { retryAfterSeconds: cooldownTtl },
        );
      }

      // Per-email hourly rate limit
      const hourlyCount = await redis.incr(otpEmailRateKey(email));
      if (hourlyCount === 1) {
        await redis.expire(otpEmailRateKey(email), 3600);
      }
      if (hourlyCount > deps.config.otp.emailLimitPerHour) {
        const retryAfter = Math.max(1, await redis.ttl(otpEmailRateKey(email)));
        deps.metrics.otpEventsTotal.inc({ event: "request", outcome: "rate_limited" });
        throw new ApiError(
          429,
          "OTP_RATE_LIMITED",
          "Too many verification code requests for this email address",
          { retryAfterSeconds: retryAfter },
        );
      }

      // Generate CSPRNG 6-digit OTP; NEVER log the code or store plaintext
      const code = String(randomInt(100000, 1000000));
      const digest = computeOtpHmac(deps.config.otpHmacSecret, email, code);

      await redis.set(otpCodeKey(email), digest, "EX", deps.config.otp.ttlSeconds);
      await redis.del(otpAttemptsKey(email));
      await redis.set(otpCooldownKey(email), "1", "EX", deps.config.otp.cooldownSeconds);

      try {
        await deps.mailer.send({
          to: email,
          subject: "Your MCP Hub verification code",
          text: `Your MCP Hub verification code is: ${code}\n\nThis code expires in ${Math.floor(deps.config.otp.ttlSeconds / 60)} minutes. Do not share it with anyone.`,
        });
      } catch (err) {
        // Clean up stored code and cooldown if email delivery failed
        await redis.del(otpCodeKey(email), otpCooldownKey(email));
        deps.metrics.otpEventsTotal.inc({ event: "request", outcome: "mail_error" });
        deps.logger.error("otp_mail_send_failed", { error: err });
        throw new ApiError(503, "SMTP_DELIVERY_FAILED", "Failed to deliver verification email");
      }

      deps.metrics.otpEventsTotal.inc({ event: "request", outcome: "sent" });
      return {
        message: GENERIC_OTP_MESSAGE,
        cooldownSeconds: deps.config.otp.cooldownSeconds,
      };
    },

    async verifyOtp(rawEmail: string, code: string): Promise<void> {
      const redis = requireReady();
      const email = normalizeEmail(rawEmail);

      const storedDigest = await redis.get(otpCodeKey(email));
      if (!storedDigest) {
        deps.metrics.otpEventsTotal.inc({ event: "verify", outcome: "missing_or_expired" });
        throw new ApiError(
          401,
          "OTP_INVALID_OR_EXPIRED",
          "Verification code is invalid or has expired",
        );
      }

      const attempts = await redis.incr(otpAttemptsKey(email));
      if (attempts === 1) {
        await redis.expire(otpAttemptsKey(email), deps.config.otp.ttlSeconds);
      }

      if (attempts > deps.config.otp.maxAttempts) {
        await redis.del(otpCodeKey(email), otpAttemptsKey(email));
        deps.metrics.otpEventsTotal.inc({ event: "verify", outcome: "locked_out" });
        throw new ApiError(
          429,
          "OTP_MAX_ATTEMPTS",
          "Maximum verification attempts exceeded. Please request a new code.",
        );
      }

      const candidateDigest = computeOtpHmac(deps.config.otpHmacSecret, email, code);
      if (!safeHexEqual(storedDigest, candidateDigest)) {
        if (attempts >= deps.config.otp.maxAttempts) {
          await redis.del(otpCodeKey(email), otpAttemptsKey(email));
          deps.metrics.otpEventsTotal.inc({ event: "verify", outcome: "locked_out" });
          throw new ApiError(
            429,
            "OTP_MAX_ATTEMPTS",
            "Maximum verification attempts exceeded. Please request a new code.",
          );
        }
        deps.metrics.otpEventsTotal.inc({ event: "verify", outcome: "wrong_code" });
        throw new ApiError(
          401,
          "OTP_INVALID_OR_EXPIRED",
          "Verification code is invalid or has expired",
        );
      }

      // Single-use atomic consume: only one concurrent caller can win
      const consumed = await redis.compareAndDelete(otpCodeKey(email), storedDigest);
      await redis.del(otpAttemptsKey(email));
      if (!consumed) {
        deps.metrics.otpEventsTotal.inc({ event: "verify", outcome: "replay_blocked" });
        throw new ApiError(
          401,
          "OTP_INVALID_OR_EXPIRED",
          "Verification code is invalid or has expired",
        );
      }

      deps.metrics.otpEventsTotal.inc({ event: "verify", outcome: "success" });
    },
  };
}
