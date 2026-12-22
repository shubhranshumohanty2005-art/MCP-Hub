import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Ban, CheckCircle2, Clock } from "lucide-react";
import { useApprovals, useResolveApproval } from "../../lib/api/hooks";
import type { ApprovalStatus } from "../../lib/api/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { canReview } from "../../lib/roles";
import { formatCountdown, formatDateTime } from "../../lib/format";
import { ApprovalStatusBadge } from "../../components/StatusBadge";
import { RiskBadge } from "../../components/RiskBadge";
import { CapabilityChip } from "../../components/CapabilityChip";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/StatePanels";

export function ApprovalsPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const status = (searchParams.get("status") as ApprovalStatus) || "pending";
  const [nowMs, setNowMs] = useState(Date.now());
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const query = useApprovals({ status, limit: 50 });
  const resolveMutation = useResolveApproval();
  const reviewerAllowed = canReview(profile?.role);

  const handleResolve = async (approvalId: string, decision: "approved" | "denied") => {
    try {
      await resolveMutation.mutateAsync({
        approvalId,
        decision,
        note: notes[approvalId]?.trim() || undefined,
      });
      pushToast({
        tone: decision === "approved" ? "success" : "warning",
        title: decision === "approved" ? "Tool call approved" : "Tool call denied",
        description: `Approval ${approvalId} resolved.`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Failed to resolve approval",
        description:
          err instanceof Error ? err.message : "Approval may already be resolved or expired.",
      });
    }
  };

  return (
    <div className="stack-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Approval Queue</h1>
          <p className="page-header-subtitle">
            Human-in-the-loop gate for high-risk and destructive MCP tool calls. Live updates arrive
            over WebSocket.
          </p>
        </div>

        <div className="segmented" role="group" aria-label="Filter approvals by status">
          {(["pending", "approved", "denied", "expired"] as ApprovalStatus[]).map((s) => (
            <button
              key={s}
              type="button"
              className={`segmented-btn ${status === s ? "active" : ""}`}
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                next.set("status", s);
                setSearchParams(next);
              }}
            >
              {s.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {query.isLoading ? <LoadingSkeleton /> : null}
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : null}

      {!query.isLoading && !query.isError && (query.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          icon={<CheckCircle2 size={18} />}
          title={`No ${status} approvals`}
          description="Pending tool-call approval requests will appear here immediately when triggered by the policy proxy."
        />
      ) : null}

      {!query.isLoading && !query.isError && (query.data?.items.length ?? 0) > 0 ? (
        <div className="stack-3">
          {query.data!.items.map((item) => {
            const countdown = formatCountdown(item.expiresAt, nowMs);
            return (
              <div key={item.id} className="card stack-3">
                <div className="row-between" style={{ flexWrap: "wrap" }}>
                  <div className="row-wrap">
                    <ApprovalStatusBadge status={item.status} />
                    <RiskBadge tier={item.riskTier} />
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {item.toolName}
                    </span>
                    {typeof item.anomalyScore === "number" ? (
                      <span className="badge badge-high tabular-nums">
                        Anomaly: {item.anomalyScore.toFixed(2)}
                      </span>
                    ) : null}
                  </div>

                  {item.status === "pending" ? (
                    <span
                      className={`badge tabular-nums ${countdown.expired ? "badge-critical" : countdown.remainingSec < 30 ? "badge-high" : "badge-medium"}`}
                    >
                      <Clock size={12} aria-hidden="true" />
                      {countdown.expired ? "EXPIRED" : `Expires in ${countdown.label}`}
                    </span>
                  ) : (
                    <span className="text-xs text-muted tabular-nums">
                      {item.resolvedBy ? `${item.resolvedBy} · ` : ""}
                      {formatDateTime(item.resolvedAt ?? item.requestedAt)}
                    </span>
                  )}
                </div>

                <div className="row-wrap text-xs text-muted">
                  <span>
                    Agent: <strong className="mono">{item.agentId}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Server: <strong className="mono">{item.serverId}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Rule: <strong className="mono">{item.ruleId}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Trace: <code className="mono">{item.traceId}</code>
                  </span>
                </div>

                <p>{item.reason}</p>

                <div className="row-wrap">
                  {item.capabilities.map((c) => (
                    <CapabilityChip key={c} capability={c} />
                  ))}
                </div>

                <div>
                  <div className="text-xs text-muted" style={{ marginBottom: 4 }}>
                    Sanitized Tool Arguments
                  </div>
                  <pre className="code-block">
                    {JSON.stringify(item.sanitizedArgs ?? {}, null, 2)}
                  </pre>
                </div>

                {item.status === "pending" ? (
                  reviewerAllowed ? (
                    <div
                      className="row-wrap"
                      style={{ justifyContent: "space-between", paddingTop: 4 }}
                    >
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 220, maxWidth: 420 }}
                        placeholder="Optional resolution note for audit log…"
                        value={notes[item.id] ?? ""}
                        onChange={(e) =>
                          setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                      />
                      <div className="row">
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={resolveMutation.isPending || countdown.expired}
                          onClick={() => void handleResolve(item.id, "denied")}
                        >
                          <Ban size={14} aria-hidden="true" />
                          Deny
                        </button>
                        <button
                          type="button"
                          className="btn btn-success"
                          disabled={resolveMutation.isPending || countdown.expired}
                          onClick={() => void handleResolve(item.id, "approved")}
                        >
                          <CheckCircle2 size={14} aria-hidden="true" />
                          Approve
                        </button>
                      </div>
                    </div>
                  ) : (
                    <span className="text-xs text-muted">
                      Reviewer or Admin role required to approve or deny tool calls.
                    </span>
                  )
                ) : item.resolutionNote ? (
                  <div className="text-xs text-muted">
                    <strong>Note:</strong> {item.resolutionNote}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
