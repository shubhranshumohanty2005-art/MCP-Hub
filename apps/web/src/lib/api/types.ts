import type { components, paths } from "./schema";

export type { paths, components };

type Schemas = components["schemas"];

export type Role = Schemas["Role"];
export type ServerStatus = Schemas["ServerStatus"];
export type Severity = Schemas["Severity"];
export type Capability = Schemas["Capability"];
export type RiskTier = Schemas["RiskTier"];
export type Decision = Schemas["Decision"];
export type ApprovalStatus = Schemas["ApprovalStatus"];
export type ScanStatus = Schemas["ScanStatus"];
export type TransportType = Schemas["TransportType"];
export type OwaspLlmCategory = Schemas["OwaspLlmCategory"];
export type FindingCategory = Schemas["FindingCategory"];

export type ErrorResponse = Schemas["ErrorResponse"];
export type PaginatedMeta = Schemas["PaginatedMeta"];
export type User = Schemas["User"];
export type Server = Schemas["Server"];
export type ServerImportRequest = Schemas["ServerImportRequest"];
export type RiskBreakdownItem = Schemas["RiskBreakdownItem"];
export type ServerVersion = Schemas["ServerVersion"];
export type VersionDiff = Schemas["VersionDiff"];
export type ToolDefinition = Schemas["ToolDefinition"];
export type Scan = Schemas["Scan"];
export type Finding = Schemas["Finding"];
export type PolicyConditions = Schemas["PolicyConditions"];
export type PolicyInput = Schemas["PolicyInput"];
export type Policy = Schemas["Policy"];
export type PolicyTestRequest = Schemas["PolicyTestRequest"];
export type PolicyDecision = Schemas["PolicyDecision"];
export type ApprovalRequest = Schemas["ApprovalRequest"];
export type Alert = Schemas["Alert"];
export type AuditEntry = Schemas["AuditEntry"];
export type ToolCallTrace = Schemas["ToolCallTrace"];
export type Agent = Schemas["Agent"];
export type DashboardSummary = Schemas["DashboardSummary"];
export type PermissionGraph = Schemas["PermissionGraph"];
export type AssistantResponse = Schemas["AssistantResponse"];
export type LlmRegistryState = Schemas["LlmRegistryState"];
export type LlmTaskState = Schemas["LlmTaskState"];
export type LlmModelRecord = Schemas["LlmModelRecord"];
export type LlmProviderHealth = Schemas["LlmProviderHealth"];
export type LlmSwitchEvent = Schemas["LlmSwitchEvent"];
export type LlmTestResult = Schemas["LlmTestResult"];
export type LlmTestCheck = Schemas["LlmTestCheck"];
export type LlmTestResponse = Schemas["LlmTestResponse"];

export type AuditVerifyReport =
  paths["/api/v1/audit/verify"]["get"]["responses"]["200"]["content"]["application/json"];
export type FindingExplanation =
  paths["/api/v1/findings/{findingId}/explain"]["post"]["responses"]["200"]["content"]["application/json"];
export type CreatedAgentKey =
  paths["/api/v1/agents/{agentId}/keys"]["post"]["responses"]["201"]["content"]["application/json"];
export type OtpRequestResult =
  paths["/api/v1/auth/otp/request"]["post"]["responses"]["200"]["content"]["application/json"];
export type OtpVerifyResult =
  paths["/api/v1/auth/otp/verify"]["post"]["responses"]["200"]["content"]["application/json"];

export type Paginated<T> = PaginatedMeta & { items: T[] };

export const OWASP_LLM_LIST: ReadonlyArray<{ code: OwaspLlmCategory; title: string }> = [
  { code: "LLM01:2025", title: "Prompt Injection" },
  { code: "LLM02:2025", title: "Sensitive Info Disclosure" },
  { code: "LLM03:2025", title: "Supply Chain" },
  { code: "LLM04:2025", title: "Data & Model Poisoning" },
  { code: "LLM05:2025", title: "Improper Output Handling" },
  { code: "LLM06:2025", title: "Excessive Agency" },
  { code: "LLM07:2025", title: "System Prompt Leakage" },
  { code: "LLM08:2025", title: "Vector & Embedding Weaknesses" },
  { code: "LLM09:2025", title: "Misinformation" },
  { code: "LLM10:2025", title: "Unbounded Consumption" },
];

export const CAPABILITIES: readonly Capability[] = ["read", "write", "network", "destructive"];
export const RISK_TIERS: readonly RiskTier[] = ["safe", "low", "medium", "high", "critical"];
export const SEVERITIES: readonly Severity[] = ["info", "low", "medium", "high", "critical"];
export const SERVER_STATUSES: readonly ServerStatus[] = [
  "pending_scan",
  "scanning",
  "quarantined",
  "pending_review",
  "approved",
  "rejected",
  "revoked",
  "drift_detected",
  "archived",
];
export const DECISIONS: readonly Decision[] = ["allow", "needs_approval", "block"];
