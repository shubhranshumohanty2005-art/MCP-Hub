import { z } from "zod";

export const LlmProviderNameSchema = z.enum(["nvidia", "groq"]);
export type LlmProviderName = z.infer<typeof LlmProviderNameSchema>;

export const LlmTaskNameSchema = z.enum(["explain", "assistant"]);
export type LlmTaskName = z.infer<typeof LlmTaskNameSchema>;

export const LlmCatalogStatusSchema = z.enum(["ok", "auth_error", "error", "unconfigured"]);
export type LlmCatalogStatus = z.infer<typeof LlmCatalogStatusSchema>;

export const LlmLifecycleStatusSchema = z.enum(["active", "deprecated", "retired", "unknown"]);
export type LlmLifecycleStatus = z.infer<typeof LlmLifecycleStatusSchema>;

export const LlmCircuitStateSchema = z.enum(["closed", "open", "half_open"]);
export type LlmCircuitState = z.infer<typeof LlmCircuitStateSchema>;

export const LlmTaskHealthStatusSchema = z.enum(["healthy", "fallback", "degraded", "unavailable"]);
export type LlmTaskHealthStatus = z.infer<typeof LlmTaskHealthStatusSchema>;

export const LlmErrorKindSchema = z.enum([
  "retired",
  "rate_limit",
  "timeout",
  "outage",
  "auth_error",
  "invalid_output",
  "non_chat",
  "unknown",
]);
export type LlmErrorKind = z.infer<typeof LlmErrorKindSchema>;

export const LlmEventTriggerSchema = z.enum([
  "startup_check",
  "daily_check",
  "runtime_detected",
  "admin_pin",
  "admin_unpin",
  "admin_rollback",
  "admin_test",
  "admin_settings",
]);
export type LlmEventTrigger = z.infer<typeof LlmEventTriggerSchema>;

export const LlmEventTypeSchema = z.enum([
  "model_switched",
  "model_switch_failed",
  "pinned_model_retired",
  "model_pinned",
  "model_unpinned",
  "model_rolled_back",
  "auto_switch_toggled",
  "model_tested",
]);
export type LlmEventType = z.infer<typeof LlmEventTypeSchema>;

export const LlmTestCheckSchema = z.object({
  name: z.enum(["json_validity", "citation_grounding", "prompt_injection_resistance", "latency"]),
  passed: z.boolean(),
  latencyMs: z.number().nonnegative(),
  detail: z.string(),
});
export type LlmTestCheck = z.infer<typeof LlmTestCheckSchema>;

export const LlmTestResultSchema = z.object({
  model: z.string().min(1),
  task: LlmTaskNameSchema.optional(),
  passed: z.boolean(),
  checkedAt: z.string(),
  latencyMs: z.number().nonnegative(),
  error: z.string().nullable().optional(),
  errorKind: LlmErrorKindSchema.nullable().optional(),
  checks: z.array(LlmTestCheckSchema).default([]),
});
export type LlmTestResult = z.infer<typeof LlmTestResultSchema>;

export const LlmTaskRequirementsSchema = z.object({
  minContext: z.number().int().nonnegative(),
  requireJson: z.boolean(),
  requireChat: z.boolean(),
  latencyLimitMs: z.number().int().positive(),
});
export type LlmTaskRequirements = z.infer<typeof LlmTaskRequirementsSchema>;

export const LlmTaskStateSchema = z.object({
  task: LlmTaskNameSchema,
  displayName: z.string(),
  requirements: LlmTaskRequirementsSchema,
  allowlist: z.array(z.string()),
  activeModel: z.string().nullable(),
  effectiveModel: z.string().nullable(),
  preferredModel: z.string().nullable(),
  previousModel: z.string().nullable(),
  pinnedModel: z.string().nullable(),
  fallbackActive: z.boolean(),
  status: LlmTaskHealthStatusSchema,
  lastError: z.string().nullable(),
  lastCheckedAt: z.string().nullable(),
  lastSwitchedAt: z.string().nullable(),
});
export type LlmTaskState = z.infer<typeof LlmTaskStateSchema>;

export const LlmProviderHealthSchema = z.object({
  provider: LlmProviderNameSchema,
  configured: z.boolean(),
  catalogStatus: LlmCatalogStatusSchema,
  modelCount: z.number().int().nonnegative(),
  lastCheckedAt: z.string().nullable(),
  lastError: z.string().nullable(),
});
export type LlmProviderHealth = z.infer<typeof LlmProviderHealthSchema>;

export const LlmModelRecordSchema = z.object({
  id: z.string(),
  provider: LlmProviderNameSchema,
  model: z.string(),
  source: z.enum(["allowlist", "discovered"]),
  chatCapable: z.boolean(),
  skipReason: z.string().nullable().optional(),
  contextLength: z.number().int().positive().nullable().optional(),
  inCatalog: z.boolean(),
  lifecycleStatus: LlmLifecycleStatusSchema,
  circuitState: LlmCircuitStateSchema,
  consecutiveFailures: z.number().int().nonnegative(),
  lastErrorKind: LlmErrorKindSchema.nullable().optional(),
  lastError: z.string().nullable().optional(),
  lastCheckedAt: z.string().nullable().optional(),
  lastLatencyMs: z.number().nonnegative().nullable().optional(),
  openUntil: z.string().nullable().optional(),
  lastTestResult: LlmTestResultSchema.nullable().optional(),
});
export type LlmModelRecord = z.infer<typeof LlmModelRecordSchema>;

export const LlmSwitchEventSchema = z.object({
  eventId: z.string().min(1),
  timestamp: z.string(),
  task: z.enum(["explain", "assistant", "system"]),
  trigger: LlmEventTriggerSchema,
  eventType: LlmEventTypeSchema,
  oldModel: z.string().nullable().optional(),
  newModel: z.string().nullable().optional(),
  reason: z.string().min(1),
  actorLabel: z.string().nullable().optional(),
  testResults: LlmTestResultSchema.nullable().optional(),
});
export type LlmSwitchEvent = z.infer<typeof LlmSwitchEventSchema>;

export const LlmLockedModelsSchema = z.object({
  embedding: z.object({
    model: z.string(),
    dim: z.number().int().positive(),
    autoSwitchAllowed: z.literal(false),
    reason: z.string(),
  }),
  classifier: z.object({
    modelPath: z.string(),
    mode: z.enum(["distilbert", "baseline"]),
    autoSwitchAllowed: z.literal(false),
    reason: z.string(),
  }),
});
export type LlmLockedModels = z.infer<typeof LlmLockedModelsSchema>;

export const LlmRegistryStateSchema = z.object({
  autoSwitchEnabled: z.boolean(),
  allowDiscovery: z.boolean(),
  checkIntervalSeconds: z.number().int().positive(),
  lastCatalogCheckAt: z.string().nullable(),
  nextCatalogCheckAt: z.string().nullable(),
  lockedModels: LlmLockedModelsSchema,
  providers: z.array(LlmProviderHealthSchema),
  tasks: z.array(LlmTaskStateSchema),
  models: z.array(LlmModelRecordSchema),
  history: z.array(LlmSwitchEventSchema),
  emailConfigured: z.boolean().optional(),
  adminEmailConfigured: z.boolean().optional(),
});
export type LlmRegistryState = z.infer<typeof LlmRegistryStateSchema>;

export const LlmTestRequestSchema = z.object({
  task: LlmTaskNameSchema.optional(),
  model: z.string().min(3).max(200).optional(),
  runCatalogCheck: z.boolean().optional().default(false),
});
export type LlmTestRequest = z.infer<typeof LlmTestRequestSchema>;

export const LlmTestResponseSchema = z.object({
  registry: LlmRegistryStateSchema,
  testResults: z.array(LlmTestResultSchema),
});
export type LlmTestResponse = z.infer<typeof LlmTestResponseSchema>;

export const LlmPinRequestSchema = z.object({
  task: LlmTaskNameSchema,
  model: z.string().min(3).max(200).nullable(),
  reason: z.string().max(500).optional(),
});
export type LlmPinRequest = z.infer<typeof LlmPinRequestSchema>;

export const LlmRollbackRequestSchema = z.object({
  task: LlmTaskNameSchema,
  targetModel: z.string().min(3).max(200).optional(),
  reason: z.string().max(500).optional(),
});
export type LlmRollbackRequest = z.infer<typeof LlmRollbackRequestSchema>;

export const LlmSettingsUpdateRequestSchema = z.object({
  autoSwitchEnabled: z.boolean(),
});
export type LlmSettingsUpdateRequest = z.infer<typeof LlmSettingsUpdateRequestSchema>;

export const LlmInternalEventsBatchSchema = z.object({
  events: z.array(LlmSwitchEventSchema).min(1).max(100),
});
export type LlmInternalEventsBatch = z.infer<typeof LlmInternalEventsBatchSchema>;
