import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertTriangle, CheckCircle2, Download, ShieldCheck, ShieldX } from "lucide-react";
import {
  useAlerts,
  useAudit,
  useExportAudit,
  useFindings,
  useTraces,
  useUpdateAlert,
  useVerifyAuditChain,
} from "../../lib/api/hooks";
import type { Decision, OwaspLlmCategory, Severity, ToolCallTrace } from "../../lib/api/types";
import { OWASP_LLM_LIST, SEVERITIES } from "../../lib/api/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { canExportAudit, canReview, canVerifyAudit } from "../../lib/roles";
import { DecisionBadge } from "../../components/DecisionBadge";
import { HashChip } from "../../components/HashChip";
import { HiddenCharRenderer } from "../../components/HiddenCharRenderer";
import { SeverityBadge } from "../../components/StatusBadge";
import { Drawer } from "../../components/Modal";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/StatePanels";
import { formatDateTime } from "../../lib/format";

type TabId = "traces" | "audit" | "alerts" | "findings";

export function TracesAuditPage() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = (searchParams.get("tab") as TabId) || "traces";
  const decision = (searchParams.get("decision") as Decision) || undefined;
  const traceIdFilter = searchParams.get("traceId") ?? "";
  const alertStatus =
    (searchParams.get("status") as "open" | "acknowledged" | "resolved") || undefined;
  const owaspLlm = (searchParams.get("owaspLlm") as OwaspLlmCategory) || undefined;
  const severity = (searchParams.get("severity") as Severity) || undefined;
  const page = Number(searchParams.get("page") ?? "1") || 1;

  const [selectedTrace, setSelectedTrace] = useState<ToolCallTrace | null>(null);

  const setParam = (key: string, value: string | undefined) => {
    const next = new URLSearchParams(searchParams);
    if (!value) next.delete(key);
    else next.set(key, value);
    if (key !== "page") next.delete("page");
    setSearchParams(next);
  };

  const tracesQuery = useTraces({
    page,
    limit: 50,
    decision,
    traceId: traceIdFilter.trim() || undefined,
  });
  const auditQuery = useAudit({
    page,
    limit: 50,
    traceId: traceIdFilter.trim() || undefined,
  });
  const alertsQuery = useAlerts({ page, limit: 50, status: alertStatus });
  const findingsQuery = useFindings({ page, limit: 50, owaspLlm, severity });

  const verifyMutation = useVerifyAuditChain();
  const exportMutation = useExportAudit();
  const updateAlertMutation = useUpdateAlert();

  const parentRef = useRef<HTMLDivElement>(null);
  const traceItems = tracesQuery.data?.items ?? [];
  const rowVirtualizer = useVirtualizer({
    count: traceItems.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 52,
    overscan: 8,
  });

  const handleVerify = async () => {
    try {
      const rep = await verifyMutation.mutateAsync();
      pushToast({
        tone: rep.valid ? "success" : "error",
        title: rep.valid ? "Audit hash-chain intact" : "TAMPER DETECTED in audit chain",
        description: rep.valid
          ? `Verified ${rep.totalEntries} entries.`
          : `Broken at sequence ${rep.brokenAtSequence ?? "unknown"}: ${rep.reason ?? ""}`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Verification failed",
        description: err instanceof Error ? err.message : "Unable to verify audit chain.",
      });
    }
  };

  const handleExport = async (format: "json" | "csv") => {
    try {
      const filename = await exportMutation.mutateAsync({ format });
      pushToast({ tone: "success", title: "Audit log exported", description: filename });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Export failed",
        description: err instanceof Error ? err.message : "Export requires reviewer or admin role.",
      });
    }
  };

  return (
    <div className="stack-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Traces & Audit Log</h1>
          <p className="page-header-subtitle">
            Inspect proxy call traces, tamper-evident SHA-256 audit entries, drift alerts, and
            platform findings.
          </p>
        </div>

        <div className="page-actions">
          {canVerifyAudit(profile?.role) ? (
            <button
              type="button"
              className="btn"
              disabled={verifyMutation.isPending}
              onClick={() => void handleVerify()}
            >
              <ShieldCheck size={14} aria-hidden="true" />
              {verifyMutation.isPending ? "Verifying…" : "Verify Hash Chain"}
            </button>
          ) : null}
          {canExportAudit(profile?.role) ? (
            <>
              <button
                type="button"
                className="btn"
                disabled={exportMutation.isPending}
                onClick={() => void handleExport("json")}
              >
                <Download size={14} aria-hidden="true" />
                JSON
              </button>
              <button
                type="button"
                className="btn"
                disabled={exportMutation.isPending}
                onClick={() => void handleExport("csv")}
              >
                <Download size={14} aria-hidden="true" />
                CSV
              </button>
            </>
          ) : null}
        </div>
      </div>

      {verifyMutation.data ? (
        <div
          className={`callout ${verifyMutation.data.valid ? "success" : "danger"}`}
          role="status"
          data-testid="hash-chain-report"
        >
          {verifyMutation.data.valid ? (
            <CheckCircle2 size={16} aria-hidden="true" />
          ) : (
            <ShieldX size={16} aria-hidden="true" />
          )}
          <div>
            <strong>
              {verifyMutation.data.valid
                ? "Hash-Chain Verification PASSED"
                : "Hash-Chain Integrity BROKEN"}
            </strong>{" "}
            — {verifyMutation.data.totalEntries} entries checked at{" "}
            {formatDateTime(verifyMutation.data.checkedAt)}.
            {!verifyMutation.data.valid && verifyMutation.data.brokenAtSequence !== null ? (
              <span>
                {" "}
                Broken at sequence #{verifyMutation.data.brokenAtSequence}.{" "}
                {verifyMutation.data.reason}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="tabs" role="tablist">
        {(
          [
            { id: "traces", label: "Tool Call Traces" },
            { id: "audit", label: "Immutable Audit Log" },
            { id: "alerts", label: "Drift & Security Alerts" },
            { id: "findings", label: "Findings Explorer" },
          ] as Array<{ id: TabId; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`tab-btn ${tab === t.id ? "active" : ""}`}
            onClick={() => setParam("tab", t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TRACES TAB (Virtualized) */}
      {tab === "traces" ? (
        <div className="stack-3">
          <div className="card toolbar">
            <input
              className="input mono"
              style={{ maxWidth: 280 }}
              placeholder="Filter by traceId…"
              value={traceIdFilter}
              onChange={(e) => setParam("traceId", e.target.value || undefined)}
            />
            <select
              className="select"
              style={{ width: 170 }}
              value={decision ?? ""}
              onChange={(e) => setParam("decision", e.target.value || undefined)}
            >
              <option value="">All decisions</option>
              <option value="allow">ALLOW</option>
              <option value="needs_approval">NEEDS_APPROVAL</option>
              <option value="block">BLOCK</option>
            </select>
          </div>

          {tracesQuery.isLoading ? <LoadingSkeleton /> : null}
          {tracesQuery.isError ? (
            <ErrorState error={tracesQuery.error} onRetry={() => void tracesQuery.refetch()} />
          ) : null}
          {!tracesQuery.isLoading && !tracesQuery.isError && traceItems.length === 0 ? (
            <EmptyState
              title="No tool call traces recorded"
              description="Route agent tool calls through the MCP Hub proxy (:4100/mcp) to capture live traces."
            />
          ) : null}

          {!tracesQuery.isLoading && !tracesQuery.isError && traceItems.length > 0 ? (
            <div className="table-wrap">
              <div
                className="row text-xs text-muted"
                style={{
                  padding: "8px 12px",
                  borderBottom: "1px solid var(--border-default)",
                  background: "var(--bg-raised)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  display: "grid",
                  gridTemplateColumns: "155px 150px 1fr 140px 80px 90px",
                  gap: 12,
                  minWidth: 780,
                }}
              >
                <span>Timestamp</span>
                <span>Agent</span>
                <span>Server / Tool</span>
                <span>Decision</span>
                <span>Hash</span>
                <span style={{ textAlign: "right" }}>Latency</span>
              </div>
              <div
                ref={parentRef}
                style={{ height: 480, overflow: "auto", minWidth: 780 }}
                role="table"
                aria-label="Virtualized tool call traces"
              >
                <div
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                    position: "relative",
                    width: "100%",
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const tr = traceItems[vRow.index];
                    if (!tr) return null;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => setSelectedTrace(tr)}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`,
                          display: "grid",
                          gridTemplateColumns: "155px 150px 1fr 140px 80px 90px",
                          gap: 12,
                          alignItems: "center",
                          padding: "0 12px",
                          background: "transparent",
                          border: "none",
                          borderBottom: "1px solid var(--border-default)",
                          textAlign: "left",
                          cursor: "pointer",
                        }}
                      >
                        <span className="text-xs mono tabular-nums text-muted">
                          {formatDateTime(tr.createdAt)}
                        </span>
                        <span
                          className="mono text-xs"
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {tr.agentName}
                        </span>
                        <span
                          className="mono text-xs"
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {tr.serverSlug ? `${tr.serverSlug}.` : ""}
                          <strong>{tr.toolName}</strong>
                        </span>
                        <span>
                          <DecisionBadge decision={tr.decision} />
                        </span>
                        <span>
                          {tr.hashMatched ? (
                            <span className="badge badge-safe">OK</span>
                          ) : (
                            <span className="badge badge-critical">DRIFT</span>
                          )}
                        </span>
                        <span className="mono text-xs tabular-nums" style={{ textAlign: "right" }}>
                          {Math.round(tr.latencyMs)}ms
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* AUDIT TAB */}
      {tab === "audit" ? (
        auditQuery.isLoading ? (
          <LoadingSkeleton />
        ) : auditQuery.isError ? (
          <ErrorState error={auditQuery.error} onRetry={() => void auditQuery.refetch()} />
        ) : (auditQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            title="No audit log entries"
            description="Administrative actions, reviews, policy edits, and tool decisions are logged here with SHA-256 chaining."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Seq</th>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Resource</th>
                  <th>Entry Hash</th>
                </tr>
              </thead>
              <tbody>
                {auditQuery.data!.items.map((entry) => (
                  <tr key={entry.id}>
                    <td className="mono tabular-nums">#{entry.sequence}</td>
                    <td className="text-xs mono tabular-nums text-muted">
                      {formatDateTime(entry.timestamp)}
                    </td>
                    <td className="text-xs">
                      <span className="badge">{entry.actorType}</span>{" "}
                      {entry.actorLabel ?? entry.actorId}
                    </td>
                    <td className="mono text-xs" style={{ fontWeight: 600 }}>
                      {entry.action}
                    </td>
                    <td className="mono text-xs text-muted">
                      {entry.resourceType}:{entry.resourceId}
                    </td>
                    <td>
                      <HashChip hash={entry.entryHash} label="audit entry" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {/* ALERTS TAB */}
      {tab === "alerts" ? (
        alertsQuery.isLoading ? (
          <LoadingSkeleton />
        ) : alertsQuery.isError ? (
          <ErrorState error={alertsQuery.error} onRetry={() => void alertsQuery.refetch()} />
        ) : (alertsQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            title="No open alerts"
            description="Runtime drift detections, poisoning attempts, and anomaly alerts will appear here."
          />
        ) : (
          <div className="stack-3">
            {alertsQuery.data!.items.map((al) => (
              <div
                key={al.id}
                className="card row-between"
                style={{ alignItems: "flex-start", flexWrap: "wrap" }}
              >
                <div className="stack-2">
                  <div className="row-wrap">
                    <SeverityBadge severity={al.severity} />
                    <span style={{ fontWeight: 600 }}>{al.title}</span>
                    <span className="badge mono">{al.status}</span>
                  </div>
                  <p className="text-xs text-muted">{al.message}</p>
                  <span className="text-xs text-muted tabular-nums">
                    {formatDateTime(al.createdAt)}
                  </span>
                </div>
                {canReview(profile?.role) && al.status !== "resolved" ? (
                  <div className="row">
                    {al.status === "open" ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void updateAlertMutation.mutateAsync({
                            alertId: al.id,
                            status: "acknowledged",
                          })
                        }
                      >
                        Acknowledge
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-sm btn-success"
                      onClick={() =>
                        void updateAlertMutation.mutateAsync({ alertId: al.id, status: "resolved" })
                      }
                    >
                      Resolve
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )
      ) : null}

      {/* FINDINGS EXPLORER TAB */}
      {tab === "findings" ? (
        <div className="stack-3">
          <div className="card toolbar">
            <select
              className="select"
              style={{ width: 220 }}
              value={owaspLlm ?? ""}
              onChange={(e) => setParam("owaspLlm", e.target.value || undefined)}
            >
              <option value="">All OWASP LLM (2025)</option>
              {OWASP_LLM_LIST.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.code} — {o.title}
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ width: 150 }}
              value={severity ?? ""}
              onChange={(e) => setParam("severity", e.target.value || undefined)}
            >
              <option value="">All severities</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          {findingsQuery.isLoading ? <LoadingSkeleton /> : null}
          {findingsQuery.isError ? (
            <ErrorState error={findingsQuery.error} onRetry={() => void findingsQuery.refetch()} />
          ) : null}
          {!findingsQuery.isLoading &&
          !findingsQuery.isError &&
          (findingsQuery.data?.items.length ?? 0) === 0 ? (
            <EmptyState
              title="No matching findings"
              description="Adjust the OWASP category or severity filter to explore scan findings across servers."
            />
          ) : null}
          {!findingsQuery.isLoading &&
          !findingsQuery.isError &&
          (findingsQuery.data?.items.length ?? 0) > 0 ? (
            <div className="stack-3">
              {findingsQuery.data!.items.map((f) => (
                <div key={f.id} className="card stack-2">
                  <div className="row-between" style={{ flexWrap: "wrap" }}>
                    <div className="row-wrap">
                      <SeverityBadge severity={f.severity} />
                      <span style={{ fontWeight: 600 }}>{f.title}</span>
                      <span className="badge mono">{f.scanner}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => navigate(`/app/servers/${f.serverId}`)}
                    >
                      View Server
                    </button>
                  </div>
                  <p className="text-xs text-muted">{f.description}</p>
                  {f.evidence ? (
                    <div className="card-raised">
                      <HiddenCharRenderer text={f.evidence} showSummary />
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TRACE DETAIL DRAWER */}
      <Drawer
        open={Boolean(selectedTrace)}
        title={`Trace ${selectedTrace?.traceId ?? ""}`}
        onClose={() => setSelectedTrace(null)}
      >
        {selectedTrace ? (
          <div className="stack-3">
            <div className="row-wrap">
              <DecisionBadge decision={selectedTrace.decision} />
              <span
                className={`badge ${selectedTrace.hashMatched ? "badge-safe" : "badge-critical"}`}
              >
                {selectedTrace.hashMatched ? "HASH MATCHED" : "HASH MISMATCH"}
              </span>
              {selectedTrace.injectionDetected ? (
                <span className="badge badge-critical">
                  <AlertTriangle size={11} aria-hidden="true" />
                  INJECTION
                </span>
              ) : null}
              {selectedTrace.secretsRedacted ? (
                <span className="badge badge-medium">SECRETS REDACTED</span>
              ) : null}
            </div>

            <div className="card-raised stack-2 text-xs">
              <div>
                <span className="text-muted">Agent:</span>{" "}
                <code className="mono">{selectedTrace.agentName}</code>
              </div>
              <div>
                <span className="text-muted">Server:</span>{" "}
                <code className="mono">{selectedTrace.serverSlug ?? "—"}</code>
              </div>
              <div>
                <span className="text-muted">Tool:</span>{" "}
                <code className="mono">{selectedTrace.toolName}</code>
              </div>
              <div>
                <span className="text-muted">Deciding Rule:</span>{" "}
                <code className="mono">{selectedTrace.ruleId}</code> ({selectedTrace.ruleName})
              </div>
              <div>
                <span className="text-muted">Latency:</span>{" "}
                <span className="mono tabular-nums">{Math.round(selectedTrace.latencyMs)}ms</span>
              </div>
              <div>
                <span className="text-muted">Timestamp:</span>{" "}
                {formatDateTime(selectedTrace.createdAt)}
              </div>
            </div>

            <div className="stack-2">
              <div className="text-xs text-muted">Decision Reason</div>
              <p>{selectedTrace.reason}</p>
            </div>

            <div className="stack-2">
              <div className="text-xs text-muted">Sanitized Arguments</div>
              <pre className="code-block">
                {JSON.stringify(selectedTrace.sanitizedArgs ?? {}, null, 2)}
              </pre>
            </div>

            {selectedTrace.resultSummary ? (
              <div className="stack-2">
                <div className="text-xs text-muted">Result Summary</div>
                <div className="card-raised">
                  <HiddenCharRenderer text={selectedTrace.resultSummary} showSummary />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
