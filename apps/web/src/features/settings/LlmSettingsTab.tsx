import { useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Lock,
  Mail,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  useLlmStatus,
  usePinLlmModel,
  useRollbackLlmModel,
  useTestLlmModels,
  useUpdateLlmSettings,
} from "../../lib/api/hooks";
import type {
  LlmModelRecord,
  LlmProviderHealth,
  LlmSwitchEvent,
  LlmTaskState,
  LlmTestCheck,
  LlmTestResult,
} from "../../lib/api/types";
import { useToast } from "../../context/ToastContext";
import { Modal } from "../../components/Modal";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/StatePanels";
import { formatDateTime } from "../../lib/format";

type LlmTaskName = "explain" | "assistant";

const CUSTOM_MODEL_OPTION = "__custom__";

function taskStatusBadgeClass(status: LlmTaskState["status"]): string {
  switch (status) {
    case "healthy":
      return "badge-safe";
    case "fallback":
      return "badge-medium";
    case "degraded":
      return "badge-high";
    case "unavailable":
      return "badge-critical";
  }
}

function providerLabel(provider: LlmProviderHealth["provider"]): string {
  switch (provider) {
    case "groq":
      return "Groq";
    case "nvidia":
      return "NVIDIA";
  }
}

function providerBadgeClass(status: LlmProviderHealth["catalogStatus"]): string {
  switch (status) {
    case "ok":
      return "badge-safe";
    case "unconfigured":
      return "";
    case "auth_error":
    case "error":
      return "badge-critical";
  }
}

function lifecycleBadgeClass(status: LlmModelRecord["lifecycleStatus"]): string {
  switch (status) {
    case "active":
      return "badge-safe";
    case "deprecated":
      return "badge-medium";
    case "retired":
      return "badge-critical";
    case "unknown":
      return "";
  }
}

function circuitBadgeClass(state: LlmModelRecord["circuitState"]): string {
  switch (state) {
    case "closed":
      return "badge-safe";
    case "half_open":
      return "badge-medium";
    case "open":
      return "badge-critical";
  }
}

function eventTypeBadgeClass(eventType: LlmSwitchEvent["eventType"]): string {
  switch (eventType) {
    case "model_switch_failed":
    case "pinned_model_retired":
      return "badge-critical";
    case "model_switched":
    case "model_rolled_back":
      return "badge-medium";
    case "model_pinned":
    case "model_unpinned":
    case "auto_switch_toggled":
      return "badge-accent";
    case "model_tested":
      return "badge-low";
  }
}

function formatInterval(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

function formatCheckLabel(name: LlmTestCheck["name"]): string {
  switch (name) {
    case "json_validity":
      return "JSON validity";
    case "citation_grounding":
      return "Citation grounding";
    case "prompt_injection_resistance":
      return "Prompt injection resistance";
    case "latency":
      return "Latency";
  }
}

function getCandidateModels(task: LlmTaskState, models: LlmModelRecord[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (id: string | null | undefined) => {
    const trimmed = id?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  for (const m of task.allowlist) push(m);
  for (const m of models) {
    if (m.chatCapable && m.lifecycleStatus !== "retired") {
      push(m.id);
    }
  }
  push(task.activeModel);
  push(task.previousModel);
  push(task.pinnedModel);
  return out;
}

export function LlmSettingsTab() {
  const { pushToast } = useToast();
  const statusQuery = useLlmStatus(true);
  const testMutation = useTestLlmModels();
  const pinMutation = usePinLlmModel();
  const rollbackMutation = useRollbackLlmModel();
  const settingsMutation = useUpdateLlmSettings();

  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testModalTitle, setTestModalTitle] = useState("LLM Verification Results");
  const [activeTestResults, setActiveTestResults] = useState<LlmTestResult[]>([]);
  const [testingTask, setTestingTask] = useState<LlmTaskName | "all" | null>(null);

  const [pinTask, setPinTask] = useState<LlmTaskState | null>(null);
  const [pinSelection, setPinSelection] = useState("");
  const [pinCustomModel, setPinCustomModel] = useState("");
  const [pinReason, setPinReason] = useState("");

  const [rollbackTask, setRollbackTask] = useState<LlmTaskState | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState("");
  const [rollbackReason, setRollbackReason] = useState("");

  const data = statusQuery.data;

  const providersByName = useMemo(() => {
    const list = data?.providers ?? [];
    const byProvider = new Map<LlmProviderHealth["provider"], LlmProviderHealth>();
    for (const p of list) byProvider.set(p.provider, p);
    return [
      byProvider.get("groq") ?? null,
      byProvider.get("nvidia") ?? null,
      ...list.filter((p) => p.provider !== "groq" && p.provider !== "nvidia"),
    ].filter((p): p is LlmProviderHealth => p !== null);
  }, [data?.providers]);

  const openTestResultsModal = (title: string, results: LlmTestResult[]) => {
    setTestModalTitle(title);
    setActiveTestResults(results);
    setTestModalOpen(true);
  };

  const handleToggleAutoSwitch = async () => {
    if (!data) return;
    const next = !data.autoSwitchEnabled;
    try {
      await settingsMutation.mutateAsync({ autoSwitchEnabled: next });
      pushToast({
        tone: "success",
        title: `Auto-switching ${next ? "enabled" : "disabled"}`,
        description: next
          ? "Eligible tasks can fail over to verified chat models."
          : "Automatic failover is paused until re-enabled.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Failed to update auto-switch setting",
        description: err instanceof Error ? err.message : "",
      });
    }
  };

  const handleRunCatalogCheckAndTestAll = async () => {
    setTestingTask("all");
    try {
      const res = await testMutation.mutateAsync({ runCatalogCheck: true });
      const passedCount = res.testResults.filter((r) => r.passed).length;
      pushToast({
        tone:
          res.testResults.length === 0 || passedCount === res.testResults.length
            ? "success"
            : "warning",
        title: "Catalog check & tests completed",
        description: `${passedCount}/${res.testResults.length} model checks passed.`,
      });
      openTestResultsModal("Catalog Check & Test Suite Results", res.testResults);
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Catalog check failed",
        description: err instanceof Error ? err.message : "",
      });
    } finally {
      setTestingTask(null);
    }
  };

  const handleTestTask = async (task: LlmTaskState) => {
    setTestingTask(task.task);
    try {
      const res = await testMutation.mutateAsync({
        task: task.task,
        runCatalogCheck: false,
      });
      const passedCount = res.testResults.filter((r) => r.passed).length;
      pushToast({
        tone:
          res.testResults.length > 0 && passedCount === res.testResults.length
            ? "success"
            : "warning",
        title: `${task.displayName} test finished`,
        description: `${passedCount}/${res.testResults.length} passed.`,
      });
      openTestResultsModal(`${task.displayName} — Verification Results`, res.testResults);
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: `Failed to test ${task.displayName}`,
        description: err instanceof Error ? err.message : "",
      });
    } finally {
      setTestingTask(null);
    }
  };

  const openPinModal = (task: LlmTaskState) => {
    const candidates = getCandidateModels(task, data?.models ?? []);
    const initial =
      task.pinnedModel ?? task.effectiveModel ?? task.activeModel ?? candidates[0] ?? CUSTOM_MODEL_OPTION;
    setPinTask(task);
    if (candidates.includes(initial)) {
      setPinSelection(initial);
      setPinCustomModel("");
    } else {
      setPinSelection(CUSTOM_MODEL_OPTION);
      setPinCustomModel(initial === CUSTOM_MODEL_OPTION ? "" : initial);
    }
    setPinReason("");
  };

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinTask) return;
    const model = (pinSelection === CUSTOM_MODEL_OPTION ? pinCustomModel : pinSelection).trim();
    if (!model) {
      pushToast({ tone: "error", title: "Model identifier is required" });
      return;
    }
    try {
      await pinMutation.mutateAsync({
        task: pinTask.task,
        model,
        reason: pinReason.trim() || undefined,
      });
      pushToast({
        tone: "success",
        title: `Pinned ${pinTask.displayName}`,
        description: model,
      });
      setPinTask(null);
      setPinReason("");
      setPinCustomModel("");
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Failed to pin model",
        description: err instanceof Error ? err.message : "",
      });
    }
  };

  const handleUnpin = async (task: LlmTaskState) => {
    try {
      await pinMutation.mutateAsync({
        task: task.task,
        model: null,
        reason: "Unpinned by admin",
      });
      pushToast({
        tone: "info",
        title: `Unpinned ${task.displayName}`,
        description: "Task returned to automatic model selection.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Failed to unpin model",
        description: err instanceof Error ? err.message : "",
      });
    }
  };

  const openRollbackModal = (task: LlmTaskState) => {
    setRollbackTask(task);
    setRollbackTarget(task.previousModel ?? "");
    setRollbackReason("");
  };

  const handleRollbackSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rollbackTask) return;
    const target = rollbackTarget.trim();
    try {
      await rollbackMutation.mutateAsync({
        task: rollbackTask.task,
        targetModel: target || undefined,
        reason: rollbackReason.trim() || undefined,
      });
      pushToast({
        tone: "warning",
        title: `Rolled back ${rollbackTask.displayName}`,
        description: target || "Reverted to previous model",
      });
      setRollbackTask(null);
      setRollbackTarget("");
      setRollbackReason("");
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Rollback failed",
        description: err instanceof Error ? err.message : "",
      });
    }
  };

  if (statusQuery.isLoading) {
    return <LoadingSkeleton variant="table" rows={6} />;
  }

  if (statusQuery.isError) {
    return (
      <ErrorState
        title="Unable to load LLM registry"
        error={statusQuery.error}
        onRetry={() => void statusQuery.refetch()}
      />
    );
  }

  if (!data) {
    return (
      <EmptyState
        title="LLM registry unavailable"
        description="No LLM status payload was returned by the API."
        action={
          <button type="button" className="btn" onClick={() => void statusQuery.refetch()}>
            <RefreshCw size={14} aria-hidden="true" />
            Retry
          </button>
        }
      />
    );
  }

  const emailReady = Boolean(data.emailConfigured && data.adminEmailConfigured);
  const emailBadgeLabel = emailReady
    ? "Email alerts ready"
    : data.emailConfigured && !data.adminEmailConfigured
      ? "Admin email not set"
      : "SMTP not configured";

  const pinCandidates = pinTask ? getCandidateModels(pinTask, data.models) : [];
  const rollbackCandidates = rollbackTask
    ? Array.from(
        new Set(
          [rollbackTask.previousModel, ...getCandidateModels(rollbackTask, data.models)].filter(
            (v): v is string => Boolean(v),
          ),
        ),
      )
    : [];

  return (
    <div className="stack-4" data-testid="llm-settings-tab">
      {/* Header Control Bar */}
      <div className="card stack-3">
        <div className="row-between" style={{ flexWrap: "wrap", gap: 12 }}>
          <div className="row-wrap" style={{ gap: 12 }}>
            <button
              type="button"
              role="switch"
              aria-checked={data.autoSwitchEnabled}
              aria-label="Toggle automatic LLM model switching"
              className={`btn btn-sm ${data.autoSwitchEnabled ? "btn-success" : ""}`}
              disabled={settingsMutation.isPending}
              onClick={() => void handleToggleAutoSwitch()}
              data-testid="llm-autoswitch-toggle"
            >
              <Activity size={13} aria-hidden="true" />
              Auto-switching: {data.autoSwitchEnabled ? "ON" : "OFF"}
            </button>

            <span
              className={`badge ${emailReady ? "badge-safe" : "badge-medium"}`}
              data-testid="llm-email-status"
            >
              <Mail size={11} aria-hidden="true" />
              {emailBadgeLabel}
            </span>

            {providersByName.map((p) => (
              <span
                key={p.provider}
                className={`badge ${providerBadgeClass(p.catalogStatus)}`}
                title={p.lastError ?? `${p.modelCount} catalog models`}
                data-testid={`provider-badge-${p.provider}`}
              >
                {providerLabel(p.provider)}: {p.catalogStatus} ({p.modelCount})
              </span>
            ))}
          </div>

          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void statusQuery.refetch()}
              disabled={statusQuery.isFetching}
              aria-label="Refresh LLM status"
            >
              <RefreshCw size={13} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={testMutation.isPending}
              onClick={() => void handleRunCatalogCheckAndTestAll()}
            >
              <FlaskConical size={13} aria-hidden="true" />
              {testingTask === "all" ? "Checking…" : "Check catalog & test all"}
            </button>
          </div>
        </div>

        <div className="row-wrap text-xs text-muted" style={{ gap: 16 }}>
          <span className="tabular-nums">
            Last catalog check: <strong>{formatDateTime(data.lastCatalogCheckAt)}</strong>
          </span>
          <span className="tabular-nums">
            Next catalog check: <strong>{formatDateTime(data.nextCatalogCheckAt)}</strong>
          </span>
          <span>
            Interval: <strong className="mono">{formatInterval(data.checkIntervalSeconds)}</strong>
          </span>
          <span>
            Discovery: <strong>{data.allowDiscovery ? "Allowed" : "Allowlist only"}</strong>
          </span>
        </div>

        {providersByName.some((p) => p.lastError) ? (
          <div className="stack-2">
            {providersByName
              .filter((p) => Boolean(p.lastError))
              .map((p) => (
                <div key={p.provider} className="callout warning" role="alert">
                  <AlertTriangle
                    size={15}
                    style={{ flexShrink: 0, marginTop: 1 }}
                    aria-hidden="true"
                  />
                  <div style={{ wordBreak: "break-word" }}>
                    <strong>{providerLabel(p.provider)} catalog warning:</strong> {p.lastError}
                  </div>
                </div>
              ))}
          </div>
        ) : null}
      </div>

      {/* Locked Models Card */}
      <div className="card stack-3" data-testid="llm-locked-models">
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="row">
            <Lock size={15} aria-hidden="true" />
            <h2 className="section-title">Locked Models</h2>
          </div>
          <span className="badge badge-medium">
            <Lock size={11} aria-hidden="true" />
            Never Auto-Switched
          </span>
        </div>
        <div className="grid-2">
          <div className="card-raised stack-2">
            <div className="row-between" style={{ flexWrap: "wrap" }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>EMBEDDING_MODEL</span>
              <span className="badge badge-medium">
                <Lock size={11} aria-hidden="true" />
                LOCKED
              </span>
            </div>
            <div className="mono text-xs" style={{ wordBreak: "break-all" }}>
              {data.lockedModels.embedding.model}{" "}
              <span className="text-muted tabular-nums">
                ({data.lockedModels.embedding.dim} dim)
              </span>
            </div>
            <p className="text-xs text-muted" style={{ wordBreak: "break-word" }}>
              {data.lockedModels.embedding.reason}
            </p>
          </div>

          <div className="card-raised stack-2">
            <div className="row-between" style={{ flexWrap: "wrap" }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>Local DistilBERT Classifier</span>
              <span className="badge badge-medium">
                <Lock size={11} aria-hidden="true" />
                LOCKED
              </span>
            </div>
            <div className="row-wrap text-xs">
              <span className="mono" style={{ wordBreak: "break-all" }}>
                {data.lockedModels.classifier.modelPath}
              </span>
              <span className="badge badge-accent mono">{data.lockedModels.classifier.mode}</span>
            </div>
            <p className="text-xs text-muted" style={{ wordBreak: "break-word" }}>
              {data.lockedModels.classifier.reason}
            </p>
          </div>
        </div>
      </div>

      {/* Active Models per Task */}
      <div className="stack-3">
        <h2 className="section-title">Active Models per Task</h2>
        {data.tasks.length === 0 ? (
          <EmptyState
            title="No LLM tasks registered"
            description="No chat tasks (Finding Explanation or RAG Assistant) were returned by the registry."
          />
        ) : (
          <div className="grid-2">
            {data.tasks.map((task) => {
              const isTestingThis = testingTask === task.task;
              return (
                <div
                  key={task.task}
                  className="card stack-3"
                  data-testid={`llm-task-card-${task.task}`}
                >
                  <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
                    <div className="row-wrap">
                      <h3 style={{ fontWeight: 600, fontSize: 14, margin: 0 }}>
                        {task.displayName}
                      </h3>
                      <span className={`badge ${taskStatusBadgeClass(task.status)}`}>
                        {task.status.toUpperCase()}
                      </span>
                      {task.fallbackActive ? (
                        <span className="badge badge-high">TEMP FALLBACK</span>
                      ) : null}
                      {task.pinnedModel ? (
                        <span className="badge badge-accent">
                          <Pin size={10} aria-hidden="true" />
                          PINNED
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {task.lastError ? (
                    <div
                      className={`callout ${task.status === "unavailable" || task.status === "degraded" ? "danger" : "warning"}`}
                      role="alert"
                    >
                      <ShieldAlert
                        size={15}
                        style={{ flexShrink: 0, marginTop: 1 }}
                        aria-hidden="true"
                      />
                      <div style={{ wordBreak: "break-word" }}>
                        <strong>Last error:</strong> {task.lastError}
                      </div>
                    </div>
                  ) : null}

                  <div className="card-raised stack-2 text-xs">
                    <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="text-muted">Active model</span>
                      <span className="mono" style={{ wordBreak: "break-all" }}>
                        {task.activeModel ?? "—"}
                      </span>
                    </div>
                    <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="text-muted">Effective model</span>
                      <span className="mono" style={{ wordBreak: "break-all", fontWeight: 600 }}>
                        {task.effectiveModel ?? "—"}
                      </span>
                    </div>
                    <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="text-muted">Preferred model</span>
                      <span className="mono" style={{ wordBreak: "break-all" }}>
                        {task.preferredModel ?? "—"}
                      </span>
                    </div>
                    <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="text-muted">Previous model</span>
                      <span className="mono" style={{ wordBreak: "break-all" }}>
                        {task.previousModel ?? "—"}
                      </span>
                    </div>
                    {task.pinnedModel ? (
                      <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                        <span className="text-muted">Pinned model</span>
                        <span className="mono" style={{ wordBreak: "break-all" }}>
                          {task.pinnedModel}
                        </span>
                      </div>
                    ) : null}
                    <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="text-muted">Last switched</span>
                      <span className="tabular-nums">{formatDateTime(task.lastSwitchedAt)}</span>
                    </div>
                    <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="text-muted">Last checked</span>
                      <span className="tabular-nums">{formatDateTime(task.lastCheckedAt)}</span>
                    </div>
                  </div>

                  <div className="row-wrap">
                    <span className="badge mono tabular-nums">
                      minContext {task.requirements.minContext.toLocaleString()}
                    </span>
                    <span className="badge">
                      JSON: {task.requirements.requireJson ? "required" : "optional"}
                    </span>
                    <span className="badge">
                      Chat: {task.requirements.requireChat ? "required" : "optional"}
                    </span>
                    <span className="badge mono tabular-nums">
                      ≤ {task.requirements.latencyLimitMs}ms
                    </span>
                  </div>

                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={testMutation.isPending}
                      onClick={() => void handleTestTask(task)}
                    >
                      <FlaskConical size={13} aria-hidden="true" />
                      {isTestingThis ? "Testing…" : "Test now"}
                    </button>

                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={pinMutation.isPending}
                      onClick={() => openPinModal(task)}
                    >
                      <Pin size={13} aria-hidden="true" />
                      Pin model
                    </button>

                    {task.pinnedModel ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={pinMutation.isPending}
                        onClick={() => void handleUnpin(task)}
                      >
                        <PinOff size={13} aria-hidden="true" />
                        Unpin
                      </button>
                    ) : null}

                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!task.previousModel || rollbackMutation.isPending}
                      onClick={() => openRollbackModal(task)}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      Roll back
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Model Health & Circuit Breakers */}
      <div className="stack-3">
        <h2 className="section-title">Model Health & Circuit Breakers</h2>
        {data.models.length === 0 ? (
          <EmptyState
            title="No models tracked"
            description="Run a catalog check to discover and validate eligible chat models."
          />
        ) : (
          <div className="table-wrap">
            <table className="table" data-testid="llm-models-table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Source</th>
                  <th>Lifecycle</th>
                  <th>Chat / Skip</th>
                  <th>Circuit</th>
                  <th>Failures</th>
                  <th>Last Error</th>
                  <th>Latency</th>
                  <th>Last Test</th>
                </tr>
              </thead>
              <tbody>
                {data.models.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="mono text-xs" style={{ fontWeight: 600 }}>
                        {m.id}
                      </div>
                      {m.contextLength ? (
                        <div className="text-xs text-muted tabular-nums">
                          {m.contextLength.toLocaleString()} ctx
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <span className={`badge ${m.source === "allowlist" ? "badge-accent" : ""}`}>
                        {m.source}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${lifecycleBadgeClass(m.lifecycleStatus)}`}>
                        {m.lifecycleStatus}
                      </span>
                    </td>
                    <td>
                      {m.chatCapable ? (
                        <span className="badge badge-safe">chat</span>
                      ) : (
                        <div className="stack-2" style={{ gap: 2 }}>
                          <span className="badge badge-medium">skip</span>
                          {m.skipReason ? (
                            <span
                              className="text-xs text-muted"
                              style={{ maxWidth: 200, wordBreak: "break-word" }}
                            >
                              {m.skipReason}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="stack-2" style={{ gap: 2 }}>
                        <span className={`badge ${circuitBadgeClass(m.circuitState)}`}>
                          {m.circuitState}
                        </span>
                        {m.openUntil ? (
                          <span className="text-xs text-muted tabular-nums">
                            until {formatDateTime(m.openUntil)}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="tabular-nums text-xs">{m.consecutiveFailures}</td>
                    <td>
                      {m.lastError || m.lastErrorKind ? (
                        <div className="stack-2" style={{ gap: 2, maxWidth: 260 }}>
                          {m.lastErrorKind ? (
                            <span className="badge badge-critical mono">{m.lastErrorKind}</span>
                          ) : null}
                          {m.lastError ? (
                            <span
                              className="text-xs text-muted"
                              style={{ wordBreak: "break-word" }}
                            >
                              {m.lastError}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                    <td className="tabular-nums text-xs text-muted">
                      {typeof m.lastLatencyMs === "number" ? `${m.lastLatencyMs}ms` : "—"}
                    </td>
                    <td>
                      {m.lastTestResult ? (
                        <div className="row" style={{ gap: 6 }}>
                          <span
                            className={`badge ${m.lastTestResult.passed ? "badge-safe" : "badge-critical"}`}
                          >
                            {m.lastTestResult.passed ? "PASS" : "FAIL"}
                          </span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() =>
                              openTestResultsModal(`Test Result — ${m.id}`, [m.lastTestResult!])
                            }
                          >
                            Details
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Switch & Audit History */}
      <div className="stack-3">
        <h2 className="section-title">Switch & Audit History</h2>
        {data.history.length === 0 ? (
          <EmptyState
            title="No switch events recorded"
            description="Model failovers, pins, rollbacks, and verification runs will appear here."
          />
        ) : (
          <div className="table-wrap">
            <table className="table" data-testid="llm-history-table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Task</th>
                  <th>Trigger / Event</th>
                  <th>Transition</th>
                  <th>Reason</th>
                  <th>Actor</th>
                  <th>Test Result</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((ev) => (
                  <tr key={ev.eventId}>
                    <td className="text-xs tabular-nums text-muted" style={{ whiteSpace: "nowrap" }}>
                      {formatDateTime(ev.timestamp)}
                    </td>
                    <td>
                      <span className="badge mono">{ev.task}</span>
                    </td>
                    <td>
                      <div className="stack-2" style={{ gap: 2 }}>
                        <span className={`badge ${eventTypeBadgeClass(ev.eventType)}`}>
                          {ev.eventType}
                        </span>
                        <span className="text-xs text-muted mono">{ev.trigger}</span>
                      </div>
                    </td>
                    <td className="mono text-xs" style={{ wordBreak: "break-word" }}>
                      {ev.oldModel || ev.newModel
                        ? `${ev.oldModel ?? "—"} → ${ev.newModel ?? "—"}`
                        : "—"}
                    </td>
                    <td className="text-xs" style={{ maxWidth: 280, wordBreak: "break-word" }}>
                      {ev.reason}
                    </td>
                    <td className="text-xs text-muted">{ev.actorLabel || "system"}</td>
                    <td>
                      {ev.testResults ? (
                        <div className="row" style={{ gap: 6 }}>
                          <span
                            className={`badge ${ev.testResults.passed ? "badge-safe" : "badge-critical"}`}
                          >
                            {ev.testResults.passed ? "PASS" : "FAIL"}
                          </span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() =>
                              openTestResultsModal(
                                `Event Checks — ${ev.testResults!.model}`,
                                [ev.testResults!],
                              )
                            }
                          >
                            View
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Test Results Modal */}
      <Modal
        open={testModalOpen}
        title={testModalTitle}
        onClose={() => setTestModalOpen(false)}
        wide
        footer={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setTestModalOpen(false)}
          >
            Close
          </button>
        }
      >
        {activeTestResults.length === 0 ? (
          <EmptyState
            title="No test results returned"
            description="No eligible model checks were executed for this request."
          />
        ) : (
          <div className="stack-4">
            {activeTestResults.map((result, idx) => (
              <div key={`${result.model}-${result.task ?? "all"}-${idx}`} className="card-raised stack-3">
                <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
                  <div className="row-wrap">
                    <span className="mono" style={{ fontWeight: 600, wordBreak: "break-all" }}>
                      {result.model}
                    </span>
                    {result.task ? <span className="badge mono">{result.task}</span> : null}
                    <span className={`badge ${result.passed ? "badge-safe" : "badge-critical"}`}>
                      {result.passed ? (
                        <CheckCircle2 size={11} aria-hidden="true" />
                      ) : (
                        <XCircle size={11} aria-hidden="true" />
                      )}
                      {result.passed ? "PASS" : "FAIL"}
                    </span>
                  </div>
                  <span className="text-xs text-muted tabular-nums">
                    {result.latencyMs}ms · {formatDateTime(result.checkedAt)}
                  </span>
                </div>

                {result.error ? (
                  <div className="callout danger" role="alert">
                    <AlertTriangle
                      size={14}
                      style={{ flexShrink: 0, marginTop: 1 }}
                      aria-hidden="true"
                    />
                    <div style={{ wordBreak: "break-word" }}>
                      {result.errorKind ? (
                        <strong className="mono" style={{ marginRight: 6 }}>
                          [{result.errorKind}]
                        </strong>
                      ) : null}
                      {result.error}
                    </div>
                  </div>
                ) : null}

                {result.checks.length > 0 ? (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Check</th>
                          <th>Status</th>
                          <th>Latency</th>
                          <th>Detail</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.checks.map((chk) => (
                          <tr key={chk.name}>
                            <td style={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                              {formatCheckLabel(chk.name)}
                            </td>
                            <td>
                              <span
                                className={`badge ${chk.passed ? "badge-safe" : "badge-critical"}`}
                              >
                                {chk.passed ? "PASS" : "FAIL"}
                              </span>
                            </td>
                            <td className="tabular-nums text-xs text-muted">{chk.latencyMs}ms</td>
                            <td className="text-xs" style={{ wordBreak: "break-word" }}>
                              {chk.detail}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Pin Model Modal */}
      <Modal
        open={Boolean(pinTask)}
        title={pinTask ? `Pin Model — ${pinTask.displayName}` : "Pin Model"}
        onClose={() => setPinTask(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setPinTask(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="llm-pin-form"
              className="btn btn-primary"
              disabled={pinMutation.isPending}
            >
              {pinMutation.isPending ? "Pinning…" : "Confirm Pin"}
            </button>
          </>
        }
      >
        <form id="llm-pin-form" className="stack-3" onSubmit={(e) => void handlePinSubmit(e)}>
          <div className="field">
            <label className="field-label" htmlFor="llm-pin-select">
              Model
            </label>
            <select
              id="llm-pin-select"
              className="select mono"
              value={pinSelection}
              onChange={(e) => setPinSelection(e.target.value)}
            >
              {pinCandidates.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
              <option value={CUSTOM_MODEL_OPTION}>Custom provider:model…</option>
            </select>
          </div>

          {pinSelection === CUSTOM_MODEL_OPTION ? (
            <div className="field">
              <label className="field-label" htmlFor="llm-pin-custom">
                Custom model (provider:model) *
              </label>
              <input
                id="llm-pin-custom"
                className="input mono"
                required
                value={pinCustomModel}
                onChange={(e) => setPinCustomModel(e.target.value)}
                placeholder="groq:llama-3.3-70b-versatile"
              />
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="llm-pin-reason">
              Reason (optional)
            </label>
            <input
              id="llm-pin-reason"
              className="input"
              value={pinReason}
              onChange={(e) => setPinReason(e.target.value)}
              placeholder="Stabilize output during incident review"
            />
          </div>
        </form>
      </Modal>

      {/* Rollback Model Modal */}
      <Modal
        open={Boolean(rollbackTask)}
        title={rollbackTask ? `Roll Back — ${rollbackTask.displayName}` : "Roll Back Model"}
        onClose={() => setRollbackTask(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setRollbackTask(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="llm-rollback-form"
              className="btn btn-primary"
              disabled={rollbackMutation.isPending}
            >
              {rollbackMutation.isPending ? "Rolling back…" : "Confirm Rollback"}
            </button>
          </>
        }
      >
        <form
          id="llm-rollback-form"
          className="stack-3"
          onSubmit={(e) => void handleRollbackSubmit(e)}
        >
          <div className="field">
            <label className="field-label" htmlFor="llm-rollback-target">
              Target model
            </label>
            <select
              id="llm-rollback-target"
              className="select mono"
              value={rollbackTarget}
              onChange={(e) => setRollbackTarget(e.target.value)}
            >
              {rollbackCandidates.map((id) => (
                <option key={id} value={id}>
                  {id}
                  {id === rollbackTask?.previousModel ? " (previous)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="llm-rollback-reason">
              Reason (optional)
            </label>
            <input
              id="llm-rollback-reason"
              className="input"
              value={rollbackReason}
              onChange={(e) => setRollbackReason(e.target.value)}
              placeholder="Regression observed after switch"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
