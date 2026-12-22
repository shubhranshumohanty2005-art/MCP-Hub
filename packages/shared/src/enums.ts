import { z } from "zod";

export const RoleSchema = z.enum(["admin", "reviewer", "developer"]);
export type Role = z.infer<typeof RoleSchema>;

export const ServerStatusSchema = z.enum([
  "pending_scan",
  "scanning",
  "quarantined",
  "pending_review",
  "approved",
  "rejected",
  "revoked",
  "drift_detected",
  "archived",
]);
export type ServerStatus = z.infer<typeof ServerStatusSchema>;

export const SeveritySchema = z.enum(["info", "low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const CapabilitySchema = z.enum(["read", "write", "network", "destructive"]);
export type Capability = z.infer<typeof CapabilitySchema>;

export const RiskTierSchema = z.enum(["safe", "low", "medium", "high", "critical"]);
export type RiskTier = z.infer<typeof RiskTierSchema>;

export const DecisionSchema = z.enum(["allow", "block", "needs_approval"]);
export type Decision = z.infer<typeof DecisionSchema>;

export const ApprovalStatusSchema = z.enum(["pending", "approved", "denied", "expired"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const ScanStatusSchema = z.enum(["queued", "running", "completed", "failed", "cancelled"]);
export type ScanStatus = z.infer<typeof ScanStatusSchema>;

export const TransportTypeSchema = z.enum(["stdio", "streamable_http"]);
export type TransportType = z.infer<typeof TransportTypeSchema>;

export const OwaspLlmCategorySchema = z.enum([
  "LLM01:2025",
  "LLM02:2025",
  "LLM03:2025",
  "LLM04:2025",
  "LLM05:2025",
  "LLM06:2025",
  "LLM07:2025",
  "LLM08:2025",
  "LLM09:2025",
  "LLM10:2025",
]);
export type OwaspLlmCategory = z.infer<typeof OwaspLlmCategorySchema>;

export const FindingCategorySchema = z.enum([
  "sast",
  "dependency_vuln",
  "container_vuln",
  "secret",
  "capability",
  "poisoning",
  "typosquat",
  "shadowing",
  "sandbox_behavior",
  "drift",
  "injection",
]);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const SourceTypeSchema = z.enum(["git", "manifest", "demo", "local_registry"]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

export const AlertTypeSchema = z.enum([
  "drift",
  "poisoning",
  "exfiltration",
  "injection",
  "anomaly",
  "critical_finding",
  "policy_violation",
  "system",
]);
export type AlertType = z.infer<typeof AlertTypeSchema>;

export const AlertStatusSchema = z.enum(["open", "acknowledged", "resolved"]);
export type AlertStatus = z.infer<typeof AlertStatusSchema>;

export const ActorTypeSchema = z.enum(["user", "agent", "system", "proxy", "worker"]);
export type ActorType = z.infer<typeof ActorTypeSchema>;

export const OWASP_LLM_LABELS: Record<OwaspLlmCategory, string> = {
  "LLM01:2025": "Prompt Injection",
  "LLM02:2025": "Sensitive Information Disclosure",
  "LLM03:2025": "Supply Chain",
  "LLM04:2025": "Data and Model Poisoning",
  "LLM05:2025": "Improper Output Handling",
  "LLM06:2025": "Excessive Agency",
  "LLM07:2025": "System Prompt Leakage",
  "LLM08:2025": "Vector and Embedding Weaknesses",
  "LLM09:2025": "Misinformation",
  "LLM10:2025": "Unbounded Consumption",
};

export function riskScoreToTier(score: number): RiskTier {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  if (clamped >= 80) return "critical";
  if (clamped >= 55) return "high";
  if (clamped >= 30) return "medium";
  if (clamped >= 10) return "low";
  return "safe";
}
