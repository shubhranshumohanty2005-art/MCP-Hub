import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ALLOWLIST: z.string().default("http://localhost:5173,http://127.0.0.1:5173"),

  MONGO_URI: z.string().optional(),
  REDIS_URL: z.string().optional(),

  AI_SERVICE_URL: z.string().default("http://localhost:8000"),
  INTERNAL_SERVICE_TOKEN: z.string().default(""),

  OTP_HMAC_SECRET: z.string().default(""),
  AGENT_KEY_PEPPER: z.string().default(""),
  ADMIN_EMAIL: z.string().default(""),

  MAX_REQUEST_BODY_BYTES: z.coerce.number().int().positive().default(1_048_576),
  MAX_IMPORT_ARCHIVE_BYTES: z.coerce.number().int().positive().default(26_214_400),

  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default("MCP Hub <no-reply@localhost>"),

  OTP_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
  OTP_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  OTP_IP_LIMIT_PER_WINDOW: z.coerce.number().int().min(1).default(10),
  OTP_EMAIL_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(5),
  OTP_VERIFY_IP_LIMIT_PER_WINDOW: z.coerce.number().int().min(1).default(20),
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).default(240),

  WS_HEARTBEAT_MS: z.coerce.number().int().min(5000).default(25_000),
});

export interface ApiConfig {
  nodeEnv: "development" | "test" | "production";
  logLevel: "debug" | "info" | "warn" | "error";
  port: number;
  corsAllowlist: string[];
  mongoUri?: string;
  redisUrl?: string;
  aiServiceUrl: string;
  internalServiceToken: string;
  otpHmacSecret: string;
  agentKeyPepper: string;
  adminEmail: string;
  maxRequestBodyBytes: number;
  maxImportArchiveBytes: number;
  firebase: {
    projectId?: string;
    clientEmail?: string;
    privateKey?: string;
    credentialsPath?: string;
  };
  smtp: {
    host?: string;
    port: number;
    secure: boolean;
    user?: string;
    pass?: string;
    from: string;
  };
  otp: {
    ttlSeconds: number;
    cooldownSeconds: number;
    maxAttempts: number;
    ipLimitPerWindow: number;
    emailLimitPerHour: number;
    verifyIpLimitPerWindow: number;
  };
  apiRateLimitPerMin: number;
  wsHeartbeatMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = EnvSchema.parse(env);
  return {
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL,
    port: parsed.API_PORT,
    corsAllowlist: parsed.CORS_ALLOWLIST.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    mongoUri: parsed.MONGO_URI || undefined,
    redisUrl: parsed.REDIS_URL || undefined,
    aiServiceUrl: parsed.AI_SERVICE_URL.replace(/\/+$/, ""),
    internalServiceToken: parsed.INTERNAL_SERVICE_TOKEN,
    otpHmacSecret: parsed.OTP_HMAC_SECRET,
    agentKeyPepper: parsed.AGENT_KEY_PEPPER,
    adminEmail: parsed.ADMIN_EMAIL.trim().toLowerCase(),
    maxRequestBodyBytes: parsed.MAX_REQUEST_BODY_BYTES,
    maxImportArchiveBytes: parsed.MAX_IMPORT_ARCHIVE_BYTES,
    firebase: {
      projectId: parsed.FIREBASE_PROJECT_ID || undefined,
      clientEmail: parsed.FIREBASE_CLIENT_EMAIL || undefined,
      privateKey: parsed.FIREBASE_PRIVATE_KEY
        ? parsed.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n")
        : undefined,
      credentialsPath: parsed.GOOGLE_APPLICATION_CREDENTIALS || undefined,
    },
    smtp: {
      host: parsed.SMTP_HOST || undefined,
      port: parsed.SMTP_PORT,
      secure: parsed.SMTP_SECURE,
      user: parsed.SMTP_USER || undefined,
      pass: parsed.SMTP_PASS || undefined,
      from: parsed.SMTP_FROM,
    },
    otp: {
      ttlSeconds: parsed.OTP_TTL_SECONDS,
      cooldownSeconds: parsed.OTP_COOLDOWN_SECONDS,
      maxAttempts: parsed.OTP_MAX_ATTEMPTS,
      ipLimitPerWindow: parsed.OTP_IP_LIMIT_PER_WINDOW,
      emailLimitPerHour: parsed.OTP_EMAIL_LIMIT_PER_HOUR,
      verifyIpLimitPerWindow: parsed.OTP_VERIFY_IP_LIMIT_PER_WINDOW,
    },
    apiRateLimitPerMin: parsed.API_RATE_LIMIT_PER_MIN,
    wsHeartbeatMs: parsed.WS_HEARTBEAT_MS,
  };
}
