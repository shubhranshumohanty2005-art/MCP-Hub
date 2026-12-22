function iso(d: unknown): string | null {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString();
  const parsed = new Date(String(d));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function idStr(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return String(v);
}

export function serializeUser(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    firebaseUid: doc.firebaseUid,
    email: doc.email,
    emailVerified: Boolean(doc.emailVerified),
    displayName: doc.displayName ?? null,
    photoUrl: doc.photoUrl ?? null,
    role: doc.role,
    authProviders: Array.isArray(doc.authProviders) ? doc.authProviders : [],
    lastLoginAt: iso(doc.lastLoginAt),
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

export function serializeServer(doc: Record<string, unknown>, similarityScore?: number | null) {
  return {
    id: String(doc._id ?? doc.id),
    slug: doc.slug,
    name: doc.name,
    description: doc.description,
    sourceType: doc.sourceType,
    sourceUrl: doc.sourceUrl ?? null,
    transport: doc.transport,
    upstreamUrl: doc.upstreamUrl ?? null,
    status: doc.status,
    currentVersionId: idStr(doc.currentVersionId),
    approvedVersionId: idStr(doc.approvedVersionId),
    approvedBundleHash: doc.approvedBundleHash ?? null,
    riskScore: Number(doc.riskScore ?? 0),
    riskTier: doc.riskTier ?? "safe",
    capabilities: Array.isArray(doc.capabilities) ? doc.capabilities : [],
    tags: Array.isArray(doc.tags) ? doc.tags : [],
    clusterId: doc.clusterId ?? null,
    revokedReason: doc.revokedReason ?? null,
    similarityScore: similarityScore ?? null,
    lastScannedAt: iso(doc.lastScannedAt),
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(doc.updatedAt) ?? new Date().toISOString(),
  };
}

export function serializeVersion(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    serverId: String(doc.serverId),
    version: doc.version,
    gitCommit: doc.gitCommit ?? null,
    bundleHash: doc.bundleHash ?? null,
    status: doc.status,
    riskScore: Number(doc.riskScore ?? 0),
    riskTier: doc.riskTier ?? "safe",
    riskBreakdown: Array.isArray(doc.riskBreakdown) ? doc.riskBreakdown : [],
    permissionManifest: doc.permissionManifest ?? {
      shellExec: false,
      fileAccess: [],
      networkEgress: [],
      secretAccess: [],
      capabilities: [],
    },
    reviewNote: doc.reviewNote ?? null,
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

export function serializeTool(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    serverId: String(doc.serverId),
    versionId: String(doc.versionId),
    name: doc.name,
    description: doc.description ?? "",
    inputSchema: doc.inputSchema ?? {},
    outputSchema: doc.outputSchema ?? null,
    toolHash: doc.toolHash,
    capabilities: Array.isArray(doc.capabilities) ? doc.capabilities : [],
    poisonScore: typeof doc.poisonScore === "number" ? doc.poisonScore : null,
    poisonLabel: doc.poisonLabel ?? null,
    hasHiddenChars: Boolean(doc.hasHiddenChars),
    hiddenCharCount: Number(doc.hiddenCharCount ?? 0),
  };
}

export function serializeScan(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    serverId: String(doc.serverId),
    versionId: String(doc.versionId),
    scanType: doc.scanType,
    status: doc.status,
    progress: Number(doc.progress ?? 0),
    stage: doc.stage ?? null,
    scannerResults: Array.isArray(doc.scannerResults) ? doc.scannerResults : [],
    sandboxTimeline: Array.isArray(doc.sandboxTimeline) ? doc.sandboxTimeline : [],
    sinkholeHits: Array.isArray(doc.sinkholeHits) ? doc.sinkholeHits : [],
    riskScore: typeof doc.riskScore === "number" ? doc.riskScore : null,
    riskTier: doc.riskTier ?? undefined,
    error: doc.error ?? null,
    startedAt: iso(doc.startedAt),
    completedAt: iso(doc.completedAt),
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

export function serializeFinding(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    scanId: idStr(doc.scanId),
    serverId: String(doc.serverId),
    versionId: idStr(doc.versionId),
    toolName: doc.toolName ?? null,
    scanner: doc.scanner,
    ruleId: doc.ruleId,
    category: doc.category,
    severity: doc.severity,
    title: doc.title,
    description: doc.description,
    file: doc.file ?? null,
    line: typeof doc.line === "number" ? doc.line : null,
    evidence: doc.evidence ?? null,
    hiddenChars: Array.isArray(doc.hiddenChars) ? doc.hiddenChars : [],
    owaspLlm: Array.isArray(doc.owaspLlm) ? doc.owaspLlm : [],
    cveIds: Array.isArray(doc.cveIds) ? doc.cveIds : [],
    riskPoints: Number(doc.riskPoints ?? 0),
    aiExplanation: doc.aiExplanation ?? null,
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

export function serializePolicy(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    ruleId: doc.ruleId,
    name: doc.name,
    description: doc.description,
    enabled: Boolean(doc.enabled),
    priority: Number(doc.priority),
    effect: doc.effect,
    conditions: doc.conditions ?? {},
    isSystem: Boolean(doc.isSystem),
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(doc.updatedAt) ?? new Date().toISOString(),
  };
}

export function serializeApproval(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    traceId: doc.traceId,
    agentId: String(doc.agentId),
    serverId: String(doc.serverId),
    versionId: String(doc.versionId),
    toolName: doc.toolName,
    toolHash: doc.toolHash,
    sanitizedArgs: doc.sanitizedArgs ?? {},
    ruleId: doc.ruleId,
    reason: doc.reason,
    riskTier: doc.riskTier,
    capabilities: Array.isArray(doc.capabilities) ? doc.capabilities : [],
    anomalyScore: typeof doc.anomalyScore === "number" ? doc.anomalyScore : null,
    status: doc.status,
    requestedAt: iso(doc.requestedAt) ?? new Date().toISOString(),
    expiresAt: iso(doc.expiresAt) ?? new Date().toISOString(),
    resolvedBy: idStr(doc.resolvedBy),
    resolvedAt: iso(doc.resolvedAt),
    resolutionNote: doc.resolutionNote ?? null,
  };
}

export function serializeAlert(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    type: doc.type,
    severity: doc.severity,
    title: doc.title,
    message: doc.message,
    serverId: idStr(doc.serverId),
    agentId: idStr(doc.agentId),
    traceId: doc.traceId ?? null,
    status: doc.status,
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

export function serializeAuditEntry(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    sequence: Number(doc.sequence),
    timestamp: iso(doc.timestamp) ?? new Date().toISOString(),
    actorType: doc.actorType,
    actorId: doc.actorId,
    actorLabel: doc.actorLabel ?? null,
    action: doc.action,
    resourceType: doc.resourceType,
    resourceId: doc.resourceId,
    traceId: doc.traceId ?? null,
    metadata: doc.metadata ?? {},
    prevHash: doc.prevHash,
    entryHash: doc.entryHash,
  };
}

export function serializeTrace(doc: Record<string, unknown>) {
  return {
    id: String(doc._id ?? doc.id),
    traceId: doc.traceId,
    agentId: String(doc.agentId),
    agentName: doc.agentName,
    serverId: idStr(doc.serverId),
    serverSlug: doc.serverSlug ?? null,
    toolName: doc.toolName,
    hashMatched: Boolean(doc.hashMatched),
    decision: doc.decision,
    ruleId: doc.ruleId,
    ruleName: doc.ruleName,
    reason: doc.reason,
    capabilities: Array.isArray(doc.capabilities) ? doc.capabilities : [],
    riskTier: doc.riskTier ?? "safe",
    anomalyScore: typeof doc.anomalyScore === "number" ? doc.anomalyScore : null,
    injectionDetected: Boolean(doc.injectionDetected),
    secretsRedacted: Boolean(doc.secretsRedacted),
    sanitizedArgs: doc.sanitizedArgs ?? {},
    resultSummary: doc.resultSummary ?? null,
    latencyMs: Number(doc.latencyMs ?? 0),
    status: doc.status,
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

/**
 * Serializes an Agent document while strictly stripping `keyHash` from every apiKey entry.
 */
export function serializeAgent(doc: Record<string, unknown>) {
  const rawKeys = Array.isArray(doc.apiKeys) ? (doc.apiKeys as Array<Record<string, unknown>>) : [];
  return {
    id: String(doc._id ?? doc.id),
    name: doc.name,
    description: doc.description ?? null,
    tags: Array.isArray(doc.tags) ? doc.tags : [],
    rateLimitPerMin: Number(doc.rateLimitPerMin ?? 60),
    enabled: Boolean(doc.enabled),
    apiKeys: rawKeys.map((k) => ({
      keyId: k.keyId,
      label: k.label,
      keyPrefix: k.keyPrefix,
      revoked: Boolean(k.revoked),
      lastUsedAt: iso(k.lastUsedAt),
      expiresAt: iso(k.expiresAt),
      createdAt: iso(k.createdAt) ?? new Date().toISOString(),
    })),
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}
