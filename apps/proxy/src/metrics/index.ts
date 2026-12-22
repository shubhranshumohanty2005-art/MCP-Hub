import client from "prom-client";

export interface ProxyMetrics {
  registry: client.Registry;
  callsTotal: client.Counter<"decision" | "status">;
  blocksTotal: client.Counter<"rule_id">;
  driftDetectedTotal: client.Counter<"server_slug">;
  injectionDetectedTotal: client.Counter<"server_slug">;
  callLatencyMs: client.Histogram<"decision" | "status">;
  anomalyDegradedTotal: client.Counter<string>;
  approvalsTotal: client.Counter<"status">;
}

export function createProxyMetrics(collectDefaults = true): ProxyMetrics {
  const registry = new client.Registry();

  if (collectDefaults) {
    client.collectDefaultMetrics({ register: registry, prefix: "mcphub_proxy_" });
  }

  const callsTotal = new client.Counter({
    name: "mcphub_proxy_tool_calls_total",
    help: "Total MCP tool calls processed by the proxy, labeled by decision and status.",
    labelNames: ["decision", "status"] as const,
    registers: [registry],
  });

  const blocksTotal = new client.Counter({
    name: "mcphub_proxy_tool_blocks_total",
    help: "Total MCP tool calls blocked by the proxy, labeled by deciding rule_id.",
    labelNames: ["rule_id"] as const,
    registers: [registry],
  });

  const driftDetectedTotal = new client.Counter({
    name: "mcphub_proxy_drift_detected_total",
    help: "Total live tool-definition drift (rug-pull) detections.",
    labelNames: ["server_slug"] as const,
    registers: [registry],
  });

  const injectionDetectedTotal = new client.Counter({
    name: "mcphub_proxy_injection_detected_total",
    help: "Total tool results flagged for potential prompt injection.",
    labelNames: ["server_slug"] as const,
    registers: [registry],
  });

  const callLatencyMs = new client.Histogram({
    name: "mcphub_proxy_tool_call_latency_ms",
    help: "End-to-end tool call processing latency in milliseconds.",
    labelNames: ["decision", "status"] as const,
    buckets: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 15000],
    registers: [registry],
  });

  const anomalyDegradedTotal = new client.Counter({
    name: "mcphub_proxy_anomaly_degraded_total",
    help: "Total tool calls where AI anomaly scoring was unavailable and safe degradation applied.",
    registers: [registry],
  });

  const approvalsTotal = new client.Counter({
    name: "mcphub_proxy_approvals_total",
    help: "Total human-in-the-loop approval outcomes handled by the proxy.",
    labelNames: ["status"] as const,
    registers: [registry],
  });

  return {
    registry,
    callsTotal,
    blocksTotal,
    driftDetectedTotal,
    injectionDetectedTotal,
    callLatencyMs,
    anomalyDegradedTotal,
    approvalsTotal,
  };
}
