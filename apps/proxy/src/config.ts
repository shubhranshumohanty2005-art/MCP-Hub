export interface ProxyConfig {
  port: number;
  mongoUri?: string;
  redisUrl?: string;
  agentKeyPepper: string;
  aiServiceUrl?: string;
  internalServiceToken?: string;
  approvalTimeoutSeconds: number;
  maxRequestBodyBytes: number;
  maxToolResultBytes: number;
  anomalyTimeoutMs: number;
  anomalyScoreThreshold: number;
  policyCacheTtlMs: number;
  upstreamCallTimeoutMs: number;
  sandboxDefaultImage?: string;
  sandboxNetworkName: string;
  sinkholeUrl?: string;
  ipRateLimitPerMin: number;
  authFailureRateLimitPerMin: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function parseFloatInRange(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function loadProxyConfig(env: NodeJS.ProcessEnv = process.env): ProxyConfig {
  return {
    port: parsePositiveInt(env.PROXY_PORT, 4100),
    mongoUri: env.MONGO_URI || undefined,
    redisUrl: env.REDIS_URL || undefined,
    agentKeyPepper: env.AGENT_KEY_PEPPER ?? "",
    aiServiceUrl: env.AI_SERVICE_URL || undefined,
    internalServiceToken: env.INTERNAL_SERVICE_TOKEN || undefined,
    approvalTimeoutSeconds: parsePositiveInt(env.APPROVAL_TIMEOUT_SECONDS, 120),
    maxRequestBodyBytes: parsePositiveInt(env.MAX_REQUEST_BODY_BYTES, 1048576),
    maxToolResultBytes: parsePositiveInt(env.MAX_TOOL_RESULT_BYTES, 524288),
    anomalyTimeoutMs: parsePositiveInt(env.ANOMALY_TIMEOUT_MS, 1500),
    anomalyScoreThreshold: parseFloatInRange(env.ANOMALY_SCORE_THRESHOLD, 0.8, 0, 1),
    policyCacheTtlMs: parsePositiveInt(env.POLICY_CACHE_TTL_MS, 5000),
    upstreamCallTimeoutMs: parsePositiveInt(env.UPSTREAM_CALL_TIMEOUT_MS, 30000),
    sandboxDefaultImage: env.SANDBOX_DEFAULT_IMAGE || undefined,
    sandboxNetworkName: env.SANDBOX_NETWORK_NAME || "mcphub-sandbox-net",
    sinkholeUrl: env.SINKHOLE_URL || undefined,
    ipRateLimitPerMin: parsePositiveInt(env.PROXY_IP_RATE_LIMIT_PER_MIN, 120),
    authFailureRateLimitPerMin: parsePositiveInt(env.PROXY_AUTH_FAILURE_LIMIT_PER_MIN, 10),
  };
}
