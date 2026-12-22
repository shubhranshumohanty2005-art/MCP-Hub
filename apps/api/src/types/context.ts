import type { Role } from "@mcphub/shared";
import type { ApiConfig } from "../config/env.js";
import type { AuthProvider } from "../config/firebase.js";
import type { Logger } from "../config/logger.js";
import type { ApiMetrics } from "../config/metrics.js";
import type { Mailer } from "../services/mailer.js";
import type { RedisClientLike } from "../services/redis.js";
import type { ScanQueueProducer } from "../services/queues.js";
import type { AiServiceClient } from "../services/aiClient.js";
import type { EventPublisher } from "../services/events.js";
import type { DnsResolver } from "../services/ssrf.js";

export interface AuthenticatedUser {
  id: string;
  firebaseUid: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
  photoUrl: string | null;
  role: Role;
  authProviders: string[];
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface AppDeps {
  config: ApiConfig;
  logger: Logger;
  metrics: ApiMetrics;
  auth: AuthProvider;
  redis: RedisClientLike | null;
  mailer: Mailer;
  queues: ScanQueueProducer;
  aiClient: AiServiceClient;
  events: EventPublisher;
  dnsResolver?: DnsResolver;
  readinessChecks?: () => Promise<Record<string, string>>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthenticatedUser;
      validatedBody?: unknown;
      validatedQuery?: unknown;
    }
  }
}
