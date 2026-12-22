import client from "prom-client";

export interface ApiMetrics {
  registry: client.Registry;
  httpRequestsTotal: client.Counter<"method" | "route" | "status_code">;
  httpRequestDurationSeconds: client.Histogram<"method" | "route" | "status_code">;
  authAttemptsTotal: client.Counter<"provider" | "outcome">;
  otpEventsTotal: client.Counter<"event" | "outcome">;
  wsConnectionsGauge: client.Gauge;
}

export function createMetrics(useDefaultMetrics = true): ApiMetrics {
  const registry = new client.Registry();

  if (useDefaultMetrics) {
    client.collectDefaultMetrics({ prefix: "mcphub_api_", register: registry });
  }

  const httpRequestsTotal = new client.Counter({
    name: "mcphub_api_http_requests_total",
    help: "Total HTTP requests processed by MCP Hub API",
    labelNames: ["method", "route", "status_code"],
    registers: [registry],
  });

  const httpRequestDurationSeconds = new client.Histogram({
    name: "mcphub_api_http_request_duration_seconds",
    help: "HTTP request latency in seconds",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });

  const authAttemptsTotal = new client.Counter({
    name: "mcphub_api_auth_attempts_total",
    help: "Authentication verification attempts",
    labelNames: ["provider", "outcome"],
    registers: [registry],
  });

  const otpEventsTotal = new client.Counter({
    name: "mcphub_api_otp_events_total",
    help: "Email OTP lifecycle events",
    labelNames: ["event", "outcome"],
    registers: [registry],
  });

  const wsConnectionsGauge = new client.Gauge({
    name: "mcphub_api_ws_connections",
    help: "Active authenticated WebSocket connections",
    registers: [registry],
  });

  return {
    registry,
    httpRequestsTotal,
    httpRequestDurationSeconds,
    authAttemptsTotal,
    otpEventsTotal,
    wsConnectionsGauge,
  };
}
