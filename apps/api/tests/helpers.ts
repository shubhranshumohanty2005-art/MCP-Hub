import { createServer, type Server as HttpServer } from "node:http";
import type { Express } from "express";
import type {
  DiffScanJob,
  LlmRegistryState,
  SandboxScanJob,
  StaticScanJob,
} from "@mcphub/shared";
import { loadConfig, type ApiConfig } from "../src/config/env.js";
import type {
  AuthProvider,
  FirebaseUserRecord,
  VerifiedFirebaseToken,
} from "../src/config/firebase.js";
import { createLogger } from "../src/config/logger.js";
import { createMetrics } from "../src/config/metrics.js";
import { ApiError } from "../src/middleware/errorHandler.js";
import type { AiServiceClient } from "../src/services/aiClient.js";
import { createEventPublisher } from "../src/services/events.js";
import type { Mailer, SendEmailInput } from "../src/services/mailer.js";
import type { ScanQueueProducer } from "../src/services/queues.js";
import type { RedisClientLike } from "../src/services/redis.js";
import type { DnsResolver } from "../src/services/ssrf.js";
import type { AppDeps } from "../src/types/context.js";

export class InMemoryRedis implements RedisClientLike {
  private store = new Map<string, { value: string; expiresAt: number | null }>();
  public published: Array<{ channel: string; message: string }> = [];
  private nowOffsetMs = 0;

  private now(): number {
    return Date.now() + this.nowOffsetMs;
  }

  public advanceMs(ms: number): void {
    this.nowOffsetMs += ms;
  }

  private purgeIfExpired(key: string): void {
    const entry = this.store.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= this.now()) {
      this.store.delete(key);
    }
  }

  async get(key: string): Promise<string | null> {
    this.purgeIfExpired(key);
    return this.store.get(key)?.value ?? null;
  }

  async set(key: string, value: string, mode?: "EX", duration?: number): Promise<string | null> {
    const expiresAt = mode === "EX" && duration !== undefined ? this.now() + duration * 1000 : null;
    this.store.set(key, { value, expiresAt });
    return "OK";
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const k of keys) {
      if (this.store.delete(k)) removed += 1;
    }
    return removed;
  }

  async incr(key: string): Promise<number> {
    this.purgeIfExpired(key);
    const existing = this.store.get(key);
    const next = existing ? Number(existing.value) + 1 : 1;
    this.store.set(key, { value: String(next), expiresAt: existing?.expiresAt ?? null });
    return next;
  }

  async expire(key: string, seconds: number): Promise<number> {
    this.purgeIfExpired(key);
    const existing = this.store.get(key);
    if (!existing) return 0;
    existing.expiresAt = this.now() + seconds * 1000;
    return 1;
  }

  async ttl(key: string): Promise<number> {
    this.purgeIfExpired(key);
    const existing = this.store.get(key);
    if (!existing) return -2;
    if (existing.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((existing.expiresAt - this.now()) / 1000));
  }

  async publish(channel: string, message: string): Promise<number> {
    this.published.push({ channel, message });
    return 1;
  }

  async ping(): Promise<string> {
    return "PONG";
  }

  async compareAndDelete(key: string, expectedValue: string): Promise<boolean> {
    this.purgeIfExpired(key);
    const existing = this.store.get(key);
    if (existing && existing.value === expectedValue) {
      this.store.delete(key);
      return true;
    }
    return false;
  }

  public snapshotKeys(): string[] {
    return [...this.store.keys()];
  }
}

export class FakeAuthProvider implements AuthProvider {
  public configured = true;
  public tokens = new Map<string, VerifiedFirebaseToken>();
  public usersByEmail = new Map<string, FirebaseUserRecord>();
  public usersByUid = new Map<string, FirebaseUserRecord>();
  private counter = 0;

  public registerToken(token: string, claims: VerifiedFirebaseToken): void {
    this.tokens.set(token, claims);
  }

  async verifyIdToken(token: string, _checkRevoked = true): Promise<VerifiedFirebaseToken> {
    const claims = this.tokens.get(token);
    if (!claims) {
      throw new Error("auth/id-token-revoked");
    }
    return claims;
  }

  async getUserByEmail(email: string): Promise<FirebaseUserRecord | null> {
    return this.usersByEmail.get(email.toLowerCase()) ?? null;
  }

  async createUser(params: { email: string; emailVerified: boolean }): Promise<FirebaseUserRecord> {
    this.counter += 1;
    const record: FirebaseUserRecord = {
      uid: `fb-uid-${this.counter}`,
      email: params.email.toLowerCase(),
      emailVerified: params.emailVerified,
    };
    this.usersByEmail.set(record.email!, record);
    this.usersByUid.set(record.uid, record);
    return record;
  }

  async updateUser(uid: string, params: { emailVerified?: boolean }): Promise<FirebaseUserRecord> {
    const existing = this.usersByUid.get(uid);
    if (!existing) throw new Error("auth/user-not-found");
    if (params.emailVerified !== undefined) existing.emailVerified = params.emailVerified;
    return existing;
  }

  async createCustomToken(uid: string): Promise<string> {
    return `custom-token:${uid}`;
  }
}

export class FakeMailer implements Mailer {
  public configured = true;
  public sent: SendEmailInput[] = [];

  async send(input: SendEmailInput): Promise<void> {
    this.sent.push(input);
  }

  public lastOtpFor(email: string): string | null {
    const match = [...this.sent].reverse().find((m) => m.to.toLowerCase() === email.toLowerCase());
    if (!match) return null;
    const codeMatch = /\b([0-9]{6})\b/.exec(match.text);
    return codeMatch?.[1] ?? null;
  }
}

export class FakeQueueProducer implements ScanQueueProducer {
  public configured = true;
  public staticJobs: StaticScanJob[] = [];
  public sandboxJobs: SandboxScanJob[] = [];
  public diffJobs: DiffScanJob[] = [];

  async enqueueStaticScan(job: StaticScanJob): Promise<string> {
    this.staticJobs.push(job);
    return job.idempotencyKey;
  }

  async enqueueSandboxScan(job: SandboxScanJob): Promise<string> {
    this.sandboxJobs.push(job);
    return job.idempotencyKey;
  }

  async enqueueDiffScan(job: DiffScanJob): Promise<string> {
    this.diffJobs.push(job);
    return job.idempotencyKey;
  }

  async close(): Promise<void> {
    return;
  }
}

export function createSampleLlmRegistry(
  overrides: Partial<LlmRegistryState> = {},
): LlmRegistryState {
  return {
    autoSwitchEnabled: true,
    allowDiscovery: true,
    checkIntervalSeconds: 86400,
    lastCatalogCheckAt: "2026-12-25T00:00:00.000Z",
    nextCatalogCheckAt: "2026-12-26T00:00:00.000Z",
    lockedModels: {
      embedding: {
        model: "BAAI/bge-small-en-v1.5",
        dim: 384,
        autoSwitchAllowed: false,
        reason: "Requires Qdrant re-indexing and admin approval",
      },
      classifier: {
        modelPath: "/models/poison_classifier",
        mode: "baseline",
        autoSwitchAllowed: false,
        reason: "Local model requires retraining and admin approval",
      },
    },
    providers: [
      {
        provider: "groq",
        configured: true,
        catalogStatus: "ok",
        modelCount: 5,
        lastCheckedAt: "2026-12-25T00:00:00.000Z",
        lastError: null,
      },
    ],
    tasks: [
      {
        task: "explain",
        displayName: "Finding Explanation",
        requirements: {
          minContext: 8192,
          requireJson: true,
          requireChat: true,
          latencyLimitMs: 15000,
        },
        allowlist: ["groq:primary-model", "groq:backup-model"],
        activeModel: "groq:primary-model",
        effectiveModel: "groq:primary-model",
        preferredModel: "groq:primary-model",
        previousModel: null,
        pinnedModel: null,
        fallbackActive: false,
        status: "healthy",
        lastError: null,
        lastCheckedAt: "2026-12-25T00:00:00.000Z",
        lastSwitchedAt: null,
      },
      {
        task: "assistant",
        displayName: "RAG Assistant",
        requirements: {
          minContext: 16384,
          requireJson: true,
          requireChat: true,
          latencyLimitMs: 15000,
        },
        allowlist: ["groq:primary-model"],
        activeModel: "groq:primary-model",
        effectiveModel: "groq:primary-model",
        preferredModel: "groq:primary-model",
        previousModel: null,
        pinnedModel: null,
        fallbackActive: false,
        status: "healthy",
        lastError: null,
        lastCheckedAt: "2026-12-25T00:00:00.000Z",
        lastSwitchedAt: null,
      },
    ],
    models: [],
    history: [],
    ...overrides,
  };
}

export function createFakeAiClient(available = true): AiServiceClient {
  return {
    async search(query, limit) {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return { model: "test-embed", results: query && limit > 0 ? [] : [] };
    },
    async explainFinding(input) {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return {
        findingId: input.findingId,
        explanation: `Explanation for ${input.title}`,
        remediation: "Remediate the issue",
        citations: input.owaspLlm ?? [],
        modelUsed: "test-llm",
      };
    },
    async chat(input) {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return {
        answer: `Answer to: ${input.question}`,
        citations: [],
        evidenceComplete: true,
        modelUsed: "test-llm",
      };
    },
    async getLlmRegistry() {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return createSampleLlmRegistry();
    },
    async testLlmModels() {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return {
        registry: createSampleLlmRegistry(),
        testResults: [
          {
            model: "groq:primary-model",
            task: "explain",
            passed: true,
            checkedAt: "2026-12-25T00:00:00.000Z",
            latencyMs: 250,
            error: null,
            errorKind: null,
            checks: [
              { name: "json_validity", passed: true, latencyMs: 120, detail: "valid json" },
            ],
          },
        ],
      };
    },
    async pinLlmModel() {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return createSampleLlmRegistry();
    },
    async rollbackLlmModel() {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return createSampleLlmRegistry();
    },
    async updateLlmSettings(input) {
      if (!available) throw new ApiError(503, "AI_SERVICE_UNAVAILABLE", "AI unavailable");
      return createSampleLlmRegistry({ autoSwitchEnabled: input.autoSwitchEnabled });
    },
  };
}

export function createTestDeps(overrides: Partial<AppDeps> = {}): {
  deps: AppDeps;
  redis: InMemoryRedis;
  auth: FakeAuthProvider;
  mailer: FakeMailer;
  queues: FakeQueueProducer;
} {
  const config: ApiConfig = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "error",
    OTP_HMAC_SECRET: "test-otp-hmac-secret-0123456789abcdef",
    AGENT_KEY_PEPPER: "test-agent-key-pepper-0123456789abcdef",
    ADMIN_EMAIL: "admin@mcphub.test",
    INTERNAL_SERVICE_TOKEN: "test-internal-token",
    OTP_TTL_SECONDS: "300",
    OTP_COOLDOWN_SECONDS: "60",
    OTP_MAX_ATTEMPTS: "5",
    OTP_IP_LIMIT_PER_WINDOW: "100",
    OTP_EMAIL_LIMIT_PER_HOUR: "20",
    OTP_VERIFY_IP_LIMIT_PER_WINDOW: "100",
    CORS_ALLOWLIST: "http://localhost:5173",
  });
  const logger = createLogger("error", "api-test");
  const metrics = createMetrics(false);
  const redis = new InMemoryRedis();
  const auth = new FakeAuthProvider();
  const mailer = new FakeMailer();
  const queues = new FakeQueueProducer();
  const aiClient = createFakeAiClient(true);
  const events = createEventPublisher(overrides.redis ?? redis, logger);

  const dnsResolver: DnsResolver = async (hostname) => {
    if (hostname === "github.com" || hostname === "example.com") {
      return [{ address: "93.184.216.34", family: 4 }];
    }
    return [{ address: "127.0.0.1", family: 4 }];
  };

  const deps: AppDeps = {
    config,
    logger,
    metrics,
    auth,
    redis,
    mailer,
    queues,
    aiClient,
    events,
    dnsResolver,
    ...overrides,
  };

  return { deps, redis, auth, mailer, queues };
}

export async function startTestServer(app: Express): Promise<{
  baseUrl: string;
  server: HttpServer;
  close: () => Promise<void>;
}> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    server,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
