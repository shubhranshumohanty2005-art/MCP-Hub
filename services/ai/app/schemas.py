"""Pydantic v2 schemas matching docs/contracts/ai-openapi.yaml exactly."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Capability = Literal["read", "write", "network", "destructive"]
PoisonLabel = Literal["benign", "suspicious", "malicious"]
CitationType = Literal["finding", "cve", "server", "doc"]
HealthStatus = Literal["ok", "degraded", "error"]
LlmProviderName = Literal["nvidia", "groq"]
ClassifierMode = Literal["distilbert", "baseline"]


class ErrorDetail(BaseModel):
    code: str
    message: str
    details: dict[str, Any] | None = None
    requestId: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


class HealthResponse(BaseModel):
    status: HealthStatus
    service: str
    version: str | None = None
    checks: dict[str, str] | None = None
    timestamp: datetime


class LlmProviderStatus(BaseModel):
    provider: LlmProviderName
    configured: bool
    model: str | None = None
    verified: bool
    error: str | None = None


class ModelsStatusResponse(BaseModel):
    embeddingModel: str
    embeddingDim: int
    classifierMode: ClassifierMode
    qdrantConnected: bool
    llmProviders: list[LlmProviderStatus]


class EmbedItem(BaseModel):
    id: str = Field(min_length=1)
    text: str = Field(min_length=1, max_length=16000)
    payload: dict[str, Any] | None = None


class EmbedRequest(BaseModel):
    collection: str = "mcp_servers"
    upsert: bool = False
    items: list[EmbedItem] = Field(min_length=1, max_length=128)


class EmbedVector(BaseModel):
    id: str
    embedding: list[float]


class EmbedResponse(BaseModel):
    model: str
    dimension: int
    upsertedCount: int = 0
    vectors: list[EmbedVector]


class SearchRequest(BaseModel):
    collection: str = "mcp_servers"
    query: str = Field(min_length=1, max_length=2000)
    limit: int = Field(default=10, ge=1, le=50)
    scoreThreshold: float | None = Field(default=None, ge=0.0, le=1.0)
    filter: dict[str, Any] | None = None


class SearchResultItem(BaseModel):
    id: str
    score: float
    payload: dict[str, Any]


class SearchResponse(BaseModel):
    model: str
    results: list[SearchResultItem]


class ClassifyDescriptionItem(BaseModel):
    id: str
    name: str
    description: str = Field(max_length=16000)


class ClassifyDescriptionRequest(BaseModel):
    items: list[ClassifyDescriptionItem] = Field(min_length=1, max_length=64)


class ClassifyDescriptionResult(BaseModel):
    id: str
    score: float = Field(ge=0.0, le=1.0)
    label: PoisonLabel
    signals: list[str]


class ClassifyDescriptionResponse(BaseModel):
    modelUsed: str
    results: list[ClassifyDescriptionResult]


class TagCapabilityTool(BaseModel):
    name: str
    description: str
    inputSchema: dict[str, Any] | None = None


class TagCapabilitiesRequest(BaseModel):
    tools: list[TagCapabilityTool] = Field(min_length=1, max_length=64)


class TagCapabilitiesResult(BaseModel):
    name: str
    capabilities: list[Capability]
    confidence: float = Field(ge=0.0, le=1.0)
    reasons: list[str]


class TagCapabilitiesResponse(BaseModel):
    results: list[TagCapabilitiesResult]


class AnomalyScoreRequest(BaseModel):
    agentId: str
    serverSlug: str
    toolName: str
    argumentsSummary: dict[str, Any] | None = None
    recentTools: list[str] | None = Field(default=None, max_length=50)
    timestamp: datetime | None = None


class AnomalyScoreResponse(BaseModel):
    """Advisory anomaly score only. NEVER includes allow/block decisions."""

    model_config = ConfigDict(extra="forbid")

    score: float = Field(ge=0.0, le=1.0)
    isAnomalous: bool
    reasons: list[str]
    modelUsed: str


class ClusterServerInput(BaseModel):
    id: str
    slug: str
    name: str
    description: str
    toolNames: list[str] | None = None


class ClusterRequest(BaseModel):
    servers: list[ClusterServerInput] = Field(min_length=1, max_length=500)
    distanceThreshold: float = Field(default=0.35, ge=0.05, le=1.0)


class ClusterGroup(BaseModel):
    clusterId: str
    memberIds: list[str]
    representativeName: str


class TyposquatPair(BaseModel):
    sourceId: str
    targetId: str
    nameSimilarity: float = Field(ge=0.0, le=1.0)
    semanticSimilarity: float = Field(ge=0.0, le=1.0)


class ClusterResponse(BaseModel):
    clusters: list[ClusterGroup]
    typosquatPairs: list[TyposquatPair]


class ExplainRequest(BaseModel):
    findingId: str
    title: str
    category: str
    severity: str
    description: str
    evidence: str | None = Field(default=None, max_length=4000)
    owaspLlm: list[str] | None = None
    cveIds: list[str] | None = None


class ExplainResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    findingId: str
    explanation: str
    remediation: str
    citations: list[str]
    modelUsed: str


class AssistantServerContext(BaseModel):
    name: str | None = None
    status: str | None = None
    riskScore: float | None = Field(default=None, ge=0.0, le=100.0)
    riskTier: str | None = None
    capabilities: list[Capability] | None = None


class AssistantFindingContext(BaseModel):
    id: str
    title: str
    severity: str
    category: str
    description: str | None = None
    owaspLlm: list[str] | None = None
    cveIds: list[str] | None = None


class AssistantRequest(BaseModel):
    question: str = Field(min_length=3, max_length=2000)
    serverId: str | None = None
    serverContext: AssistantServerContext | None = None
    findings: list[AssistantFindingContext] | None = Field(default=None, max_length=100)


class Citation(BaseModel):
    id: str
    type: CitationType
    label: str
    url: str | None = None


class AssistantResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer: str
    citations: list[Citation]
    evidenceComplete: bool
    missingEvidenceNote: str | None = None
    modelUsed: str


# ---------------------------------------------------------------------------
# LLM failover registry & lifecycle schemas (docs/contracts/ai-openapi.yaml)
# ---------------------------------------------------------------------------

LlmTaskName = Literal["explain", "assistant"]
LlmCatalogStatus = Literal["ok", "auth_error", "error", "unconfigured"]
LlmLifecycleStatus = Literal["active", "deprecated", "retired", "unknown"]
LlmCircuitState = Literal["closed", "open", "half_open"]
LlmTaskHealthStatus = Literal["healthy", "fallback", "degraded", "unavailable"]
LlmErrorKind = Literal[
    "retired",
    "rate_limit",
    "timeout",
    "outage",
    "auth_error",
    "invalid_output",
    "non_chat",
    "unknown",
]
LlmEventTrigger = Literal[
    "startup_check",
    "daily_check",
    "runtime_detected",
    "admin_pin",
    "admin_unpin",
    "admin_rollback",
    "admin_test",
    "admin_settings",
]
LlmEventType = Literal[
    "model_switched",
    "model_switch_failed",
    "pinned_model_retired",
    "model_pinned",
    "model_unpinned",
    "model_rolled_back",
    "auto_switch_toggled",
    "model_tested",
]
LlmTestCheckName = Literal[
    "json_validity",
    "citation_grounding",
    "prompt_injection_resistance",
    "latency",
]


class LlmTestCheck(BaseModel):
    name: LlmTestCheckName
    passed: bool
    latencyMs: float = Field(ge=0.0)
    detail: str


class LlmTestResult(BaseModel):
    model: str = Field(min_length=1)
    task: LlmTaskName | None = None
    passed: bool
    checkedAt: datetime
    latencyMs: float = Field(ge=0.0)
    error: str | None = None
    errorKind: LlmErrorKind | None = None
    checks: list[LlmTestCheck]


class LlmTaskRequirements(BaseModel):
    minContext: int = Field(gt=0)
    requireJson: bool
    requireChat: bool
    latencyLimitMs: int = Field(gt=0)


class LlmTaskState(BaseModel):
    task: LlmTaskName
    displayName: str
    requirements: LlmTaskRequirements
    allowlist: list[str]
    activeModel: str | None = None
    effectiveModel: str | None = None
    preferredModel: str | None = None
    previousModel: str | None = None
    pinnedModel: str | None = None
    fallbackActive: bool
    status: LlmTaskHealthStatus
    lastError: str | None = None
    lastCheckedAt: datetime | None = None
    lastSwitchedAt: datetime | None = None


class LlmProviderHealth(BaseModel):
    provider: LlmProviderName
    configured: bool
    catalogStatus: LlmCatalogStatus
    modelCount: int = Field(ge=0)
    lastCheckedAt: datetime | None = None
    lastError: str | None = None


class LlmModelRecord(BaseModel):
    id: str
    provider: LlmProviderName
    model: str
    source: Literal["allowlist", "discovered"]
    chatCapable: bool
    skipReason: str | None = None
    contextLength: int | None = None
    inCatalog: bool
    lifecycleStatus: LlmLifecycleStatus
    circuitState: LlmCircuitState
    consecutiveFailures: int = Field(ge=0)
    lastErrorKind: LlmErrorKind | None = None
    lastError: str | None = None
    lastCheckedAt: datetime | None = None
    lastLatencyMs: float | None = None
    openUntil: datetime | None = None
    lastTestResult: LlmTestResult | None = None


class LlmSwitchEvent(BaseModel):
    eventId: str = Field(min_length=1)
    timestamp: datetime
    task: Literal["explain", "assistant", "system"]
    trigger: LlmEventTrigger
    eventType: LlmEventType
    oldModel: str | None = None
    newModel: str | None = None
    reason: str = Field(min_length=1)
    actorLabel: str | None = None
    testResults: LlmTestResult | None = None


class LlmLockedEmbedding(BaseModel):
    model: str
    dim: int = Field(gt=0)
    autoSwitchAllowed: Literal[False] = False
    reason: str


class LlmLockedClassifier(BaseModel):
    modelPath: str
    mode: ClassifierMode
    autoSwitchAllowed: Literal[False] = False
    reason: str


class LlmLockedModels(BaseModel):
    embedding: LlmLockedEmbedding
    classifier: LlmLockedClassifier


class LlmRegistryState(BaseModel):
    autoSwitchEnabled: bool
    allowDiscovery: bool
    checkIntervalSeconds: int = Field(gt=0)
    lastCatalogCheckAt: datetime | None = None
    nextCatalogCheckAt: datetime | None = None
    lockedModels: LlmLockedModels
    providers: list[LlmProviderHealth]
    tasks: list[LlmTaskState]
    models: list[LlmModelRecord]
    history: list[LlmSwitchEvent]


class LlmTestRequest(BaseModel):
    task: LlmTaskName | None = None
    model: str | None = Field(default=None, min_length=3, max_length=200)
    runCatalogCheck: bool = False
    actorLabel: str | None = Field(default=None, max_length=200)


class LlmTestResponse(BaseModel):
    registry: LlmRegistryState
    testResults: list[LlmTestResult]


class LlmPinRequest(BaseModel):
    task: LlmTaskName
    model: str | None = Field(default=None, min_length=3, max_length=200)
    reason: str | None = Field(default=None, max_length=500)
    actorLabel: str | None = Field(default=None, max_length=200)


class LlmRollbackRequest(BaseModel):
    task: LlmTaskName
    targetModel: str | None = Field(default=None, min_length=3, max_length=200)
    reason: str | None = Field(default=None, max_length=500)
    actorLabel: str | None = Field(default=None, max_length=200)


class LlmSettingsUpdateRequest(BaseModel):
    autoSwitchEnabled: bool
    actorLabel: str | None = Field(default=None, max_length=200)
