import path from "node:path";

export interface WorkerConfig {
  healthPort: number;
  mongoUri?: string;
  redisUrl?: string;
  aiServiceUrl: string;
  internalServiceToken: string;
  sinkholeUrl: string;
  sinkholeControlUrl?: string;
  sandboxNetworkName: string;
  sandboxTimeoutMs: number;
  sandboxDefaultImage: string;
  semgrepRulesPath: string;
  scannerTimeoutMs: number;
  aiTimeoutMs: number;
}

export function loadWorkerConfig(): WorkerConfig {
  const defaultRulesPath = path.resolve(process.cwd(), "rules/mcp-security.yml");
  return {
    healthPort: Number(process.env.WORKER_HEALTH_PORT ?? 4200),
    mongoUri: process.env.MONGO_URI || undefined,
    redisUrl: process.env.REDIS_URL || undefined,
    aiServiceUrl: (process.env.AI_SERVICE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, ""),
    internalServiceToken: process.env.INTERNAL_SERVICE_TOKEN ?? "",
    sinkholeUrl: process.env.SINKHOLE_URL ?? "http://sinkhole:8080",
    sinkholeControlUrl: process.env.SINKHOLE_CONTROL_URL || undefined,
    sandboxNetworkName: process.env.SANDBOX_NETWORK_NAME ?? "mcphub-sandbox-net",
    sandboxTimeoutMs: Number(process.env.SANDBOX_TIMEOUT_SECONDS ?? 60) * 1000,
    sandboxDefaultImage: process.env.SANDBOX_DEFAULT_IMAGE ?? "node:22-alpine",
    semgrepRulesPath: process.env.SEMGREP_RULES_PATH ?? defaultRulesPath,
    scannerTimeoutMs: Number(process.env.SCANNER_CLI_TIMEOUT_MS ?? 90_000),
    aiTimeoutMs: Number(process.env.AI_CLIENT_TIMEOUT_MS ?? 10_000),
  };
}
