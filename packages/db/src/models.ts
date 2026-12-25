import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

// ---------------------------------------------------------------------------
// 1. users (Writer: apps/api)
// ---------------------------------------------------------------------------
const userSchema = new Schema(
  {
    firebaseUid: { type: String, required: true, unique: true },
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    emailVerified: { type: Boolean, required: true, default: false },
    displayName: { type: String },
    photoUrl: { type: String },
    role: {
      type: String,
      enum: ["admin", "reviewer", "developer"],
      default: "developer",
      index: true,
    },
    authProviders: { type: [String], default: [] },
    disabled: { type: Boolean, default: false },
    lastLoginAt: { type: Date },
  },
  { timestamps: true, collection: "users" },
);
export type UserDoc = InferSchemaType<typeof userSchema>;
export const UserModel = (mongoose.models.User ??
  mongoose.model("User", userSchema)) as Model<UserDoc>;

// ---------------------------------------------------------------------------
// 2. servers (Writers: api / worker / proxy drift revocation)
// ---------------------------------------------------------------------------
const serverSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    description: { type: String, required: true, maxlength: 4000 },
    sourceType: {
      type: String,
      enum: ["git", "manifest", "demo", "local_registry"],
      required: true,
    },
    sourceUrl: { type: String },
    transport: { type: String, enum: ["stdio", "streamable_http"], required: true },
    upstreamUrl: { type: String },
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: {
      type: String,
      enum: [
        "pending_scan",
        "scanning",
        "quarantined",
        "pending_review",
        "approved",
        "rejected",
        "revoked",
        "drift_detected",
        "archived",
      ],
      default: "pending_scan",
    },
    currentVersionId: { type: Schema.Types.ObjectId, ref: "ServerVersion" },
    approvedVersionId: { type: Schema.Types.ObjectId, ref: "ServerVersion" },
    approvedBundleHash: { type: String },
    riskScore: { type: Number, min: 0, max: 100, default: 0 },
    riskTier: {
      type: String,
      enum: ["safe", "low", "medium", "high", "critical"],
      default: "safe",
    },
    capabilities: {
      type: [String],
      enum: ["read", "write", "network", "destructive"],
      default: [],
      index: true,
    },
    tags: { type: [String], default: [], index: true },
    clusterId: { type: String },
    embeddingIndexed: { type: Boolean, default: false },
    revokedReason: { type: String },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvedAt: { type: Date },
    lastScannedAt: { type: Date },
  },
  { timestamps: true, collection: "servers" },
);
serverSchema.index({ status: 1, riskTier: 1 });
serverSchema.index({ name: "text", description: "text", tags: "text" });
export type ServerDoc = InferSchemaType<typeof serverSchema>;
export const ServerModel = (mongoose.models.Server ??
  mongoose.model("Server", serverSchema)) as Model<ServerDoc>;

// ---------------------------------------------------------------------------
// 3. versions (Writers: api / worker)
// ---------------------------------------------------------------------------
const versionSchema = new Schema(
  {
    serverId: { type: Schema.Types.ObjectId, ref: "Server", required: true },
    version: { type: String, required: true },
    gitCommit: { type: String },
    manifest: { type: Schema.Types.Mixed, default: {} },
    command: { type: String },
    args: { type: [String], default: [] },
    envKeys: { type: [String], default: [] },
    sandboxImage: { type: String },
    bundleHash: { type: String, index: true },
    permissionManifest: {
      shellExec: { type: Boolean, default: false },
      fileAccess: { type: [String], default: [] },
      networkEgress: { type: [String], default: [] },
      secretAccess: { type: [String], default: [] },
      capabilities: { type: [String], default: [] },
    },
    riskScore: { type: Number, min: 0, max: 100, default: 0 },
    riskTier: {
      type: String,
      enum: ["safe", "low", "medium", "high", "critical"],
      default: "safe",
    },
    riskBreakdown: {
      type: [
        {
          findingId: String,
          title: String,
          category: String,
          severity: String,
          points: Number,
          owaspLlm: String,
        },
      ],
      default: [],
    },
    status: {
      type: String,
      enum: [
        "pending_scan",
        "scanning",
        "quarantined",
        "pending_review",
        "approved",
        "rejected",
        "revoked",
        "drift_detected",
        "archived",
      ],
      default: "pending_scan",
    },
    diffFromVersionId: { type: Schema.Types.ObjectId, ref: "ServerVersion" },
    diffSummary: { type: Schema.Types.Mixed },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvedAt: { type: Date },
    reviewNote: { type: String },
  },
  { timestamps: true, collection: "versions" },
);
versionSchema.index({ serverId: 1, version: 1 }, { unique: true });
versionSchema.index({ serverId: 1, createdAt: -1 });
export type ServerVersionDoc = InferSchemaType<typeof versionSchema>;
export const ServerVersionModel = (mongoose.models.ServerVersion ??
  mongoose.model("ServerVersion", versionSchema)) as Model<ServerVersionDoc>;

// ---------------------------------------------------------------------------
// 4. tools (Writer: apps/worker)
// ---------------------------------------------------------------------------
const toolSchema = new Schema(
  {
    serverId: { type: Schema.Types.ObjectId, ref: "Server", required: true },
    versionId: { type: Schema.Types.ObjectId, ref: "ServerVersion", required: true },
    name: { type: String, required: true },
    description: { type: String, default: "" },
    inputSchema: { type: Schema.Types.Mixed, default: {} },
    outputSchema: { type: Schema.Types.Mixed },
    toolHash: { type: String, required: true, index: true },
    capabilities: {
      type: [String],
      enum: ["read", "write", "network", "destructive"],
      default: [],
      index: true,
    },
    capabilityConfidence: { type: Number },
    poisonScore: { type: Number },
    poisonLabel: { type: String, enum: ["benign", "suspicious", "malicious"] },
    hasHiddenChars: { type: Boolean, default: false },
    hiddenCharCount: { type: Number, default: 0 },
  },
  { timestamps: true, collection: "tools" },
);
toolSchema.index({ versionId: 1, name: 1 }, { unique: true });
toolSchema.index({ serverId: 1, name: 1 });
export type ToolDoc = InferSchemaType<typeof toolSchema>;
export const ToolModel = (mongoose.models.Tool ??
  mongoose.model("Tool", toolSchema)) as Model<ToolDoc>;

// ---------------------------------------------------------------------------
// 5. scans (Writers: api / worker)
// ---------------------------------------------------------------------------
const scanSchema = new Schema(
  {
    serverId: { type: Schema.Types.ObjectId, ref: "Server", required: true },
    versionId: { type: Schema.Types.ObjectId, ref: "ServerVersion", required: true },
    scanType: { type: String, enum: ["static", "sandbox", "diff", "full"], required: true },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "failed", "cancelled"],
      default: "queued",
      index: true,
    },
    idempotencyKey: { type: String, required: true, unique: true },
    jobId: { type: String },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    stage: { type: String },
    scannerResults: { type: [Schema.Types.Mixed], default: [] },
    sandboxTimeline: { type: [Schema.Types.Mixed], default: [] },
    sinkholeHits: { type: [Schema.Types.Mixed], default: [] },
    riskScore: { type: Number },
    riskTier: { type: String, enum: ["safe", "low", "medium", "high", "critical"] },
    error: { type: String },
    triggeredBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    startedAt: { type: Date },
    completedAt: { type: Date },
  },
  { timestamps: true, collection: "scans" },
);
scanSchema.index({ serverId: 1, createdAt: -1 });
scanSchema.index({ versionId: 1, scanType: 1 });
export type ScanDoc = InferSchemaType<typeof scanSchema>;
export const ScanModel = (mongoose.models.Scan ??
  mongoose.model("Scan", scanSchema)) as Model<ScanDoc>;

// ---------------------------------------------------------------------------
// 6. findings (Writers: worker / proxy)
// ---------------------------------------------------------------------------
const findingSchema = new Schema(
  {
    scanId: { type: Schema.Types.ObjectId, ref: "Scan", index: true },
    serverId: { type: Schema.Types.ObjectId, ref: "Server", required: true },
    versionId: { type: Schema.Types.ObjectId, ref: "ServerVersion" },
    toolName: { type: String },
    fingerprint: { type: String, required: true },
    scanner: { type: String, required: true },
    ruleId: { type: String, required: true },
    category: {
      type: String,
      enum: [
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
      ],
      required: true,
      index: true,
    },
    severity: { type: String, enum: ["info", "low", "medium", "high", "critical"], required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    file: { type: String },
    line: { type: Number },
    column: { type: Number },
    evidence: { type: String, maxlength: 4000 },
    hiddenChars: { type: [{ codePoint: String, name: String, index: Number }], default: [] },
    owaspLlm: { type: [String], default: [], index: true },
    cveIds: { type: [String], default: [] },
    riskPoints: { type: Number, default: 0 },
    aiExplanation: { type: String },
    resolved: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "findings" },
);
findingSchema.index({ serverId: 1, versionId: 1, severity: 1 });
findingSchema.index({ fingerprint: 1, versionId: 1 }, { unique: true, sparse: true });
export type FindingDoc = InferSchemaType<typeof findingSchema>;
export const FindingModel = (mongoose.models.Finding ??
  mongoose.model("Finding", findingSchema)) as Model<FindingDoc>;

// ---------------------------------------------------------------------------
// 7. policies (Writer: apps/api)
// ---------------------------------------------------------------------------
const policySchema = new Schema(
  {
    ruleId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    description: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    priority: { type: Number, required: true },
    effect: { type: String, enum: ["allow", "block", "needs_approval"], required: true },
    conditions: { type: Schema.Types.Mixed, default: {} },
    isSystem: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "policies" },
);
policySchema.index({ enabled: 1, priority: 1 });
export type PolicyDoc = InferSchemaType<typeof policySchema>;
export const PolicyModel = (mongoose.models.Policy ??
  mongoose.model("Policy", policySchema)) as Model<PolicyDoc>;

// ---------------------------------------------------------------------------
// 8. approvals (Writers: proxy / api)
// ---------------------------------------------------------------------------
const approvalSchema = new Schema(
  {
    traceId: { type: String, required: true, unique: true },
    agentId: { type: Schema.Types.ObjectId, ref: "Agent", required: true },
    serverId: { type: Schema.Types.ObjectId, ref: "Server", required: true },
    versionId: { type: Schema.Types.ObjectId, ref: "ServerVersion", required: true },
    toolName: { type: String, required: true },
    toolHash: { type: String, required: true },
    sanitizedArgs: { type: Schema.Types.Mixed, default: {} },
    ruleId: { type: String, required: true },
    reason: { type: String, required: true },
    riskTier: { type: String, enum: ["safe", "low", "medium", "high", "critical"], required: true },
    capabilities: { type: [String], default: [] },
    anomalyScore: { type: Number },
    status: {
      type: String,
      enum: ["pending", "approved", "denied", "expired"],
      default: "pending",
    },
    requestedAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
    resolvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    resolvedAt: { type: Date },
    resolutionNote: { type: String },
  },
  { timestamps: true, collection: "approvals" },
);
approvalSchema.index({ status: 1, expiresAt: 1 });
approvalSchema.index({ agentId: 1, createdAt: -1 });
approvalSchema.index({ serverId: 1, createdAt: -1 });
export type ApprovalDoc = InferSchemaType<typeof approvalSchema>;
export const ApprovalModel = (mongoose.models.Approval ??
  mongoose.model("Approval", approvalSchema)) as Model<ApprovalDoc>;

// ---------------------------------------------------------------------------
// 9. agents (Writer: apps/api)
// ---------------------------------------------------------------------------
const apiKeySubSchema = new Schema(
  {
    keyId: { type: String, required: true },
    label: { type: String, required: true },
    keyPrefix: { type: String, required: true },
    keyHash: { type: String, required: true },
    revoked: { type: Boolean, default: false },
    revokedAt: { type: Date },
    lastUsedAt: { type: Date },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date },
  },
  { _id: false },
);

const agentSchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    description: { type: String },
    tags: { type: [String], default: [], index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    apiKeys: { type: [apiKeySubSchema], default: [] },
    allowedServerIds: { type: [Schema.Types.ObjectId], ref: "Server", default: [] },
    rateLimitPerMin: { type: Number, default: 60 },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "agents" },
);
agentSchema.index({ "apiKeys.keyHash": 1 }, { unique: true, sparse: true });
agentSchema.index({ "apiKeys.keyPrefix": 1 });
export type AgentDoc = InferSchemaType<typeof agentSchema>;
export const AgentModel = (mongoose.models.Agent ??
  mongoose.model("Agent", agentSchema)) as Model<AgentDoc>;

// ---------------------------------------------------------------------------
// 10. tool_calls (Writer: apps/proxy)
// ---------------------------------------------------------------------------
const toolCallSchema = new Schema(
  {
    traceId: { type: String, required: true, index: true },
    agentId: { type: Schema.Types.ObjectId, ref: "Agent", required: true },
    agentName: { type: String, required: true },
    serverId: { type: Schema.Types.ObjectId, ref: "Server" },
    serverSlug: { type: String },
    versionId: { type: Schema.Types.ObjectId, ref: "ServerVersion" },
    toolName: { type: String, required: true },
    expectedHash: { type: String },
    observedHash: { type: String },
    hashMatched: { type: Boolean, required: true },
    decision: { type: String, enum: ["allow", "block", "needs_approval"], required: true },
    ruleId: { type: String, required: true },
    ruleName: { type: String, required: true },
    reason: { type: String, required: true },
    capabilities: { type: [String], default: [] },
    riskTier: {
      type: String,
      enum: ["safe", "low", "medium", "high", "critical"],
      default: "safe",
    },
    anomalyScore: { type: Number },
    anomalyDegraded: { type: Boolean, default: false },
    injectionDetected: { type: Boolean, default: false },
    secretsRedacted: { type: Boolean, default: false },
    approvalId: { type: Schema.Types.ObjectId, ref: "Approval" },
    sanitizedArgs: { type: Schema.Types.Mixed, default: {} },
    resultSummary: { type: String, maxlength: 1000 },
    latencyMs: { type: Number, required: true },
    status: { type: String, enum: ["ok", "blocked", "error", "timeout"], required: true },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { collection: "tool_calls" },
);
toolCallSchema.index({ createdAt: -1 });
toolCallSchema.index({ agentId: 1, createdAt: -1 });
toolCallSchema.index({ serverId: 1, createdAt: -1 });
toolCallSchema.index({ decision: 1, createdAt: -1 });
toolCallSchema.index({ toolName: 1, createdAt: -1 });
export type ToolCallDoc = InferSchemaType<typeof toolCallSchema>;
export const ToolCallModel = (mongoose.models.ToolCall ??
  mongoose.model("ToolCall", toolCallSchema)) as Model<ToolCallDoc>;

// ---------------------------------------------------------------------------
// 11. audit_log (Append-only, hash-chained; Writers: proxy / api)
// ---------------------------------------------------------------------------
const auditLogSchema = new Schema(
  {
    sequence: { type: Number, required: true, unique: true },
    timestamp: { type: Date, required: true, default: Date.now },
    actorType: {
      type: String,
      enum: ["user", "agent", "system", "proxy", "worker"],
      required: true,
    },
    actorId: { type: String, required: true },
    actorLabel: { type: String },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String, required: true },
    traceId: { type: String, index: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    prevHash: { type: String, required: true },
    entryHash: { type: String, required: true, unique: true },
  },
  { collection: "audit_log" },
);
auditLogSchema.index({ timestamp: -1 });
auditLogSchema.index({ action: 1, timestamp: -1 });
auditLogSchema.index({ resourceType: 1, resourceId: 1 });
export type AuditLogDoc = InferSchemaType<typeof auditLogSchema>;
export const AuditLogModel = (mongoose.models.AuditLog ??
  mongoose.model("AuditLog", auditLogSchema)) as Model<AuditLogDoc>;

// Internal sequence counter doc for atomic audit_log appends
const counterSchema = new Schema(
  { _id: { type: String, required: true }, seq: { type: Number, default: 0 } },
  { collection: "_counters" },
);
export type CounterDoc = InferSchemaType<typeof counterSchema>;
export const CounterModel = (mongoose.models.Counter ??
  mongoose.model("Counter", counterSchema)) as Model<CounterDoc>;

// ---------------------------------------------------------------------------
// 12. alerts (Writers: proxy / worker / api ack)
// ---------------------------------------------------------------------------
const alertSchema = new Schema(
  {
    type: {
      type: String,
      enum: [
        "drift",
        "poisoning",
        "exfiltration",
        "injection",
        "anomaly",
        "critical_finding",
        "policy_violation",
        "system",
      ],
      required: true,
    },
    severity: { type: String, enum: ["info", "low", "medium", "high", "critical"], required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    serverId: { type: Schema.Types.ObjectId, ref: "Server" },
    versionId: { type: Schema.Types.ObjectId, ref: "ServerVersion" },
    agentId: { type: Schema.Types.ObjectId, ref: "Agent" },
    traceId: { type: String },
    findingId: { type: Schema.Types.ObjectId, ref: "Finding" },
    status: { type: String, enum: ["open", "acknowledged", "resolved"], default: "open" },
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: "User" },
    acknowledgedAt: { type: Date },
    resolvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    resolvedAt: { type: Date },
  },
  { timestamps: true, collection: "alerts" },
);
alertSchema.index({ status: 1, severity: 1, createdAt: -1 });
alertSchema.index({ type: 1, createdAt: -1 });
alertSchema.index({ serverId: 1, createdAt: -1 });
export type AlertDoc = InferSchemaType<typeof alertSchema>;
export const AlertModel = (mongoose.models.Alert ??
  mongoose.model("Alert", alertSchema)) as Model<AlertDoc>;

// ---------------------------------------------------------------------------
// 13. llm_model_events (Writer: apps/api; idempotent sync from services/ai)
// ---------------------------------------------------------------------------
const llmModelEventSchema = new Schema(
  {
    eventId: { type: String, required: true, unique: true },
    timestamp: { type: Date, required: true },
    task: { type: String, enum: ["explain", "assistant", "system"], required: true },
    trigger: { type: String, required: true },
    eventType: { type: String, required: true },
    oldModel: { type: String, default: null },
    newModel: { type: String, default: null },
    reason: { type: String, required: true },
    actorLabel: { type: String, default: null },
    testResults: { type: Schema.Types.Mixed, default: null },
    alertId: { type: Schema.Types.ObjectId, ref: "Alert" },
    auditRecorded: { type: Boolean, default: false },
    emailStatus: {
      type: String,
      enum: ["sent", "skipped", "failed", "not_required"],
      default: "not_required",
    },
    emailError: { type: String, default: null },
  },
  { timestamps: true, collection: "llm_model_events" },
);
llmModelEventSchema.index({ timestamp: -1 });
llmModelEventSchema.index({ task: 1, timestamp: -1 });
export type LlmModelEventDoc = InferSchemaType<typeof llmModelEventSchema>;
export const LlmModelEventModel = (mongoose.models.LlmModelEvent ??
  mongoose.model("LlmModelEvent", llmModelEventSchema)) as Model<LlmModelEventDoc>;
