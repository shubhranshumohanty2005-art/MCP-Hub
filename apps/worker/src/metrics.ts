import client from "prom-client";

export const workerRegistry = client.register;

let defaultsInitialized = false;
export function ensureDefaultMetrics(): void {
  if (!defaultsInitialized) {
    client.collectDefaultMetrics({ prefix: "mcphub_worker_" });
    defaultsInitialized = true;
  }
}

export const scansTotal = new client.Counter({
  name: "mcphub_worker_scans_total",
  help: "Total scan jobs processed by type and status",
  labelNames: ["scan_type", "status"] as const,
});

export const scanDurationSeconds = new client.Histogram({
  name: "mcphub_worker_scan_duration_seconds",
  help: "Duration of scan jobs in seconds",
  labelNames: ["scan_type"] as const,
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300],
});

export const scannerRunsTotal = new client.Counter({
  name: "mcphub_worker_scanner_runs_total",
  help: "Individual scanner executions by scanner name and status",
  labelNames: ["scanner", "status"] as const,
});

export const findingsCreatedTotal = new client.Counter({
  name: "mcphub_worker_findings_created_total",
  help: "Findings created by scanner and severity",
  labelNames: ["scanner", "severity"] as const,
});

export const sandboxRunsTotal = new client.Counter({
  name: "mcphub_worker_sandbox_runs_total",
  help: "Dynamic sandbox runs by outcome",
  labelNames: ["outcome"] as const,
});

export const driftRevocationsTotal = new client.Counter({
  name: "mcphub_worker_drift_revocations_total",
  help: "Approval revocations caused by version diff drift",
});
