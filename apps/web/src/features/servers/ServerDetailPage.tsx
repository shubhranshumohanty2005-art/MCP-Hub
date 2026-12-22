import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Diff,
  KeyRound,
  Play,
  ShieldOff,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  useExplainFinding,
  useFindings,
  useScans,
  useServer,
  useServerTools,
  useServerVersions,
  useTriggerScan,
  useVersionDiff,
} from "../../lib/api/hooks";
import type { FindingExplanation } from "../../lib/api/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { canReview } from "../../lib/roles";
import { RiskBadge } from "../../components/RiskBadge";
import { ServerStatusBadge, ScanStatusBadge, SeverityBadge } from "../../components/StatusBadge";
import { CapabilityChip } from "../../components/CapabilityChip";
import { HashChip } from "../../components/HashChip";
import { HiddenCharRenderer } from "../../components/HiddenCharRenderer";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/StatePanels";
import { formatDateTime } from "../../lib/format";
import { ReviewModal, type ReviewAction } from "./ReviewModal";
import { useHubEvents } from "../../hooks/useHubEvents";

type TabId = "overview" | "tools" | "permissions" | "findings" | "sandbox" | "versions";

export function ServerDetailPage() {
  const { serverId } = useParams<{ serverId: string }>();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const { scanProgressByServerId } = useHubEvents();

  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [reviewAction, setReviewAction] = useState<ReviewAction | null>(null);
  const [baseVersionId, setBaseVersionId] = useState<string>("");
  const [targetVersionId, setTargetVersionId] = useState<string>("");
  const [explanations, setExplanations] = useState<Record<string, FindingExplanation>>({});

  const serverQuery = useServer(serverId);
  const versionsQuery = useServerVersions(serverId);
  const currentVersionId = serverQuery.data?.currentVersionId ?? versionsQuery.data?.items[0]?.id;
  const toolsQuery = useServerTools(serverId, currentVersionId);
  const findingsQuery = useFindings({ serverId, limit: 100 });
  const scansQuery = useScans({ serverId, limit: 20 });

  const resolvedTarget = targetVersionId || currentVersionId;
  const resolvedBase = baseVersionId || versionsQuery.data?.items[1]?.id;
  const diffQuery = useVersionDiff(
    serverId,
    activeTab === "versions" ? resolvedTarget : undefined,
    resolvedBase,
  );

  const triggerScan = useTriggerScan();
  const explainMutation = useExplainFinding();

  if (serverQuery.isLoading) {
    return <LoadingSkeleton variant="dashboard" />;
  }

  if (serverQuery.isError || !serverQuery.data) {
    return <ErrorState error={serverQuery.error} onRetry={() => void serverQuery.refetch()} />;
  }

  const server = serverQuery.data;
  const versions = versionsQuery.data?.items ?? [];
  const currentVersion = versions.find((v) => v.id === currentVersionId) ?? versions[0];
  const latestScan = scansQuery.data?.items[0];
  const liveScan = scanProgressByServerId.get(server.id);
  const reviewerAllowed = canReview(profile?.role);

  const handleExplain = async (findingId: string) => {
    try {
      const result = await explainMutation.mutateAsync(findingId);
      setExplanations((prev) => ({ ...prev, [findingId]: result }));
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "AI explanation failed",
        description: err instanceof Error ? err.message : "AI service unavailable.",
      });
    }
  };

  const handleRescan = async () => {
    if (!currentVersionId) return;
    try {
      await triggerScan.mutateAsync({
        serverId: server.id,
        versionId: currentVersionId,
        scanType: "full",
      });
      pushToast({
        tone: "info",
        title: "Scan queued",
        description: "Live progress will stream over WebSocket.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Failed to queue scan",
        description: err instanceof Error ? err.message : "Try again.",
      });
    }
  };

  const tabs: Array<{ id: TabId; label: string; count?: number }> = [
    { id: "overview", label: "Overview" },
    { id: "tools", label: "Tools", count: toolsQuery.data?.items.length },
    { id: "permissions", label: "Permissions" },
    { id: "findings", label: "Findings", count: findingsQuery.data?.total },
    { id: "sandbox", label: "Sandbox & Sinkhole", count: latestScan?.sinkholeHits?.length },
    { id: "versions", label: "Versions & Diff", count: versions.length },
  ];

  return (
    <div className="stack-4">
      <div>
        <Link
          to="/app/registry"
          className="row text-xs text-muted"
          style={{ display: "inline-flex" }}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          Back to Registry
        </Link>
      </div>

      {/* Header */}
      <div className="page-header">
        <div className="stack-2">
          <div className="row-wrap">
            <h1 className="page-title">{server.name}</h1>
            <ServerStatusBadge status={server.status} />
            <RiskBadge tier={server.riskTier} score={server.riskScore} />
          </div>
          <div className="row-wrap text-xs text-muted">
            <span className="mono">{server.slug}</span>
            <span>·</span>
            <span className="mono">{server.transport}</span>
            <span>·</span>
            <span>Source: {server.sourceType}</span>
            {server.approvedBundleHash ? (
              <>
                <span>·</span>
                <HashChip hash={server.approvedBundleHash} label="approved bundle" />
              </>
            ) : null}
          </div>
        </div>

        <div className="page-actions">
          <button
            type="button"
            className="btn"
            disabled={!currentVersionId || triggerScan.isPending}
            onClick={() => void handleRescan()}
          >
            <Play size={14} aria-hidden="true" />
            Re-scan
          </button>

          {reviewerAllowed && currentVersionId ? (
            <>
              <button
                type="button"
                className="btn btn-success"
                onClick={() => setReviewAction("approve")}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                Approve
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => setReviewAction("reject")}
              >
                <XCircle size={14} aria-hidden="true" />
                Reject
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => setReviewAction("revoke")}
              >
                <ShieldOff size={14} aria-hidden="true" />
                Revoke
              </button>
            </>
          ) : (
            <span
              className="badge"
              title="Reviewer or admin role required to approve/reject/revoke"
            >
              Read-only review (requires reviewer+)
            </span>
          )}
        </div>
      </div>

      {server.revokedReason ? (
        <div className="callout danger" role="alert">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
          <div>
            <strong>Revoked:</strong> {server.revokedReason}
          </div>
        </div>
      ) : null}

      {liveScan && (liveScan.status === "queued" || liveScan.status === "running") ? (
        <div className="card stack-2" aria-live="polite">
          <div className="row-between">
            <span style={{ fontWeight: 600 }}>Live scan in progress ({liveScan.stage})</span>
            <ScanStatusBadge status={liveScan.status} />
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${liveScan.progress}%` }} />
          </div>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="tabs" role="tablist" aria-label="Server detail sections">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            className={`tab-btn ${activeTab === t.id ? "active" : ""}`}
            onClick={() => setActiveTab(t.id)}
          >
            <span>{t.label}</span>
            {typeof t.count === "number" ? (
              <span className="badge" style={{ padding: "0 6px" }}>
                {t.count}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {activeTab === "overview" ? (
        <div className="grid-2">
          <div className="card stack-3">
            <h2 className="section-title">Description & Capabilities</h2>
            <p className="text-muted">{server.description || "No server description recorded."}</p>
            <div className="row-wrap">
              {server.capabilities.map((c) => (
                <CapabilityChip key={c} capability={c} />
              ))}
            </div>
            <div
              className="stack-2 text-xs text-muted"
              style={{ borderTop: "1px solid var(--border-default)", paddingTop: 12 }}
            >
              <div className="row-between">
                <span>Source URL</span>
                <span className="mono">{server.sourceUrl ?? "—"}</span>
              </div>
              <div className="row-between">
                <span>Upstream URL</span>
                <span className="mono">{server.upstreamUrl ?? "—"}</span>
              </div>
              <div className="row-between">
                <span>Last Scanned</span>
                <span className="tabular-nums">{formatDateTime(server.lastScannedAt)}</span>
              </div>
              <div className="row-between">
                <span>Created</span>
                <span className="tabular-nums">{formatDateTime(server.createdAt)}</span>
              </div>
            </div>
          </div>

          <div className="card stack-3">
            <div className="row-between">
              <h2 className="section-title">Explainable Risk Breakdown</h2>
              <RiskBadge tier={server.riskTier} score={server.riskScore} />
            </div>
            {(currentVersion?.riskBreakdown?.length ?? 0) === 0 ? (
              <p className="text-muted">
                No risk points attributed to findings for the current version.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Finding</th>
                      <th>Severity</th>
                      <th style={{ textAlign: "right" }}>Points</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentVersion!.riskBreakdown!.map((item) => (
                      <tr
                        key={item.findingId}
                        className="clickable"
                        onClick={() => setActiveTab("findings")}
                      >
                        <td>
                          <div style={{ fontWeight: 500 }}>{item.title}</div>
                          <div className="text-xs mono text-muted">
                            {item.category}
                            {item.owaspLlm ? ` · ${item.owaspLlm}` : ""}
                          </div>
                        </td>
                        <td>
                          <SeverityBadge severity={item.severity} />
                        </td>
                        <td style={{ textAlign: "right" }} className="mono tabular-nums">
                          +{item.points}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* TOOLS */}
      {activeTab === "tools" ? (
        toolsQuery.isLoading ? (
          <LoadingSkeleton />
        ) : toolsQuery.isError ? (
          <ErrorState error={toolsQuery.error} onRetry={() => void toolsQuery.refetch()} />
        ) : (toolsQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            icon={<Wrench size={18} />}
            title="No tools discovered"
            description="Run a scan to enumerate MCP tool definitions and schemas."
          />
        ) : (
          <div className="stack-3">
            {toolsQuery.data!.items.map((tool) => (
              <div key={tool.id} className="card stack-3">
                <div className="row-between" style={{ flexWrap: "wrap" }}>
                  <div className="row-wrap">
                    <Wrench size={14} className="text-muted" aria-hidden="true" />
                    <span className="mono" style={{ fontWeight: 600, fontSize: 13 }}>
                      {tool.name}
                    </span>
                    <HashChip hash={tool.toolHash} label={`${tool.name} tool`} />
                    {tool.hasHiddenChars ? (
                      <span className="badge badge-critical">
                        <AlertTriangle size={11} aria-hidden="true" />
                        {tool.hiddenCharCount} Hidden Chars
                      </span>
                    ) : null}
                    {tool.poisonLabel && tool.poisonLabel !== "benign" ? (
                      <span
                        className={`badge ${tool.poisonLabel === "malicious" ? "badge-critical" : "badge-medium"}`}
                      >
                        Poison: {tool.poisonLabel}
                      </span>
                    ) : null}
                  </div>
                  <div className="row-wrap">
                    {tool.capabilities.map((c) => (
                      <CapabilityChip key={c} capability={c} />
                    ))}
                  </div>
                </div>
                <div className="card-raised">
                  <div className="text-xs text-muted" style={{ marginBottom: 4 }}>
                    Description (sanitized plain-text inspection)
                  </div>
                  <HiddenCharRenderer text={tool.description} showSummary />
                </div>
                <details>
                  <summary className="text-xs text-muted" style={{ cursor: "pointer" }}>
                    View Input JSON Schema
                  </summary>
                  <pre className="code-block" style={{ marginTop: 8 }}>
                    {JSON.stringify(tool.inputSchema, null, 2)}
                  </pre>
                </details>
              </div>
            ))}
          </div>
        )
      ) : null}

      {/* PERMISSIONS */}
      {activeTab === "permissions" ? (
        <div className="card stack-4">
          <div className="row">
            <KeyRound size={16} className="text-muted" aria-hidden="true" />
            <h2 className="section-title">Declared & Inferred Permission Manifest</h2>
          </div>
          {!currentVersion?.permissionManifest ? (
            <EmptyState
              title="No permission manifest available"
              description="Permission boundaries are populated during static and sandbox scanning."
            />
          ) : (
            <div className="grid-2">
              <div className="card-raised stack-2">
                <div className="text-xs text-muted">Shell Execution</div>
                <span
                  className={`badge ${currentVersion.permissionManifest.shellExec ? "badge-critical" : "badge-safe"}`}
                  style={{ width: "fit-content" }}
                >
                  {currentVersion.permissionManifest.shellExec ? "ENABLED" : "NONE"}
                </span>
              </div>
              <div className="card-raised stack-2">
                <div className="text-xs text-muted">Capabilities</div>
                <div className="row-wrap">
                  {(currentVersion.permissionManifest.capabilities ?? []).map((c) => (
                    <CapabilityChip key={c} capability={c} />
                  ))}
                </div>
              </div>
              <div className="card-raised stack-2">
                <div className="text-xs text-muted">File Access Paths</div>
                <pre className="code-block">
                  {(currentVersion.permissionManifest.fileAccess ?? []).join("\n") ||
                    "None declared"}
                </pre>
              </div>
              <div className="card-raised stack-2">
                <div className="text-xs text-muted">Network Egress Targets</div>
                <pre className="code-block">
                  {(currentVersion.permissionManifest.networkEgress ?? []).join("\n") ||
                    "None declared"}
                </pre>
              </div>
              <div className="card-raised stack-2">
                <div className="text-xs text-muted">Secret / Env Access</div>
                <pre className="code-block">
                  {(currentVersion.permissionManifest.secretAccess ?? []).join("\n") ||
                    "None declared"}
                </pre>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* FINDINGS */}
      {activeTab === "findings" ? (
        findingsQuery.isLoading ? (
          <LoadingSkeleton />
        ) : findingsQuery.isError ? (
          <ErrorState error={findingsQuery.error} onRetry={() => void findingsQuery.refetch()} />
        ) : (findingsQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            title="No security findings"
            description="No vulnerabilities, poisoning attempts, or policy violations were reported for this server."
          />
        ) : (
          <div className="stack-3">
            {findingsQuery.data!.items.map((f) => {
              const aiExp = explanations[f.id];
              return (
                <div key={f.id} className="card stack-3">
                  <div className="row-between" style={{ flexWrap: "wrap" }}>
                    <div className="row-wrap">
                      <SeverityBadge severity={f.severity} />
                      <span style={{ fontWeight: 600 }}>{f.title}</span>
                      <span className="badge mono">{f.scanner}</span>
                      <span className="badge mono">+{f.riskPoints} pts</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={explainMutation.isPending}
                      onClick={() => void handleExplain(f.id)}
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      Explain
                    </button>
                  </div>

                  <p className="text-muted">{f.description}</p>

                  <div className="row-wrap text-xs text-muted">
                    <span className="mono">{f.ruleId}</span>
                    {f.file ? (
                      <span className="mono">
                        {f.file}
                        {f.line ? `:${f.line}` : ""}
                      </span>
                    ) : null}
                    {f.owaspLlm.map((code) => (
                      <span key={code} className="badge badge-accent mono">
                        {code}
                      </span>
                    ))}
                    {f.cveIds?.map((cve) => (
                      <span key={cve} className="badge mono">
                        {cve}
                      </span>
                    ))}
                  </div>

                  {f.evidence ? (
                    <div className="card-raised">
                      <div className="text-xs text-muted" style={{ marginBottom: 4 }}>
                        Evidence
                      </div>
                      <HiddenCharRenderer text={f.evidence} showSummary />
                    </div>
                  ) : null}

                  {aiExp ? (
                    <div
                      className="card-raised stack-2"
                      style={{ borderColor: "var(--color-accent-border)" }}
                    >
                      <div className="row-between">
                        <span
                          className="text-xs"
                          style={{ fontWeight: 600, color: "var(--color-accent)" }}
                        >
                          AI Explanation ({aiExp.modelUsed})
                        </span>
                      </div>
                      <p style={{ whiteSpace: "pre-wrap" }}>{aiExp.explanation}</p>
                      {aiExp.remediation ? (
                        <div className="text-xs text-muted">
                          <strong>Remediation:</strong> {aiExp.remediation}
                        </div>
                      ) : null}
                    </div>
                  ) : f.aiExplanation ? (
                    <div className="card-raised stack-2">
                      <div className="text-xs text-muted" style={{ fontWeight: 600 }}>
                        AI Explanation
                      </div>
                      <p style={{ whiteSpace: "pre-wrap" }}>{f.aiExplanation}</p>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )
      ) : null}

      {/* SANDBOX & SINKHOLE */}
      {activeTab === "sandbox" ? (
        scansQuery.isLoading ? (
          <LoadingSkeleton />
        ) : !latestScan ? (
          <EmptyState
            icon={<Activity size={18} />}
            title="No sandbox run yet"
            description="Trigger a scan to execute dynamic fuzzing inside the isolated SandboxRunner container."
          />
        ) : (
          <div className="grid-2">
            <div className="card stack-3">
              <div className="row-between">
                <h2 className="section-title">Sandbox Timeline</h2>
                <ScanStatusBadge status={latestScan.status} />
              </div>
              {(latestScan.sandboxTimeline?.length ?? 0) === 0 ? (
                <p className="text-muted">No timeline events captured for scan {latestScan.id}.</p>
              ) : (
                <div className="stack-2">
                  {latestScan.sandboxTimeline!.map((ev, idx) => (
                    <div
                      key={idx}
                      className="card-raised row-between"
                      style={{ alignItems: "flex-start" }}
                    >
                      <div className="stack-2" style={{ gap: 2 }}>
                        <div className="row">
                          <span className="mono" style={{ fontWeight: 600 }}>
                            {ev.event}
                          </span>
                          {ev.blocked ? (
                            <span className="badge badge-critical">BLOCKED</span>
                          ) : null}
                        </div>
                        <span className="text-xs text-muted">{ev.detail}</span>
                      </div>
                      <span className="text-xs mono text-muted">{formatDateTime(ev.ts)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card stack-3">
              <h2 className="section-title">Sinkhole Egress Hits</h2>
              {(latestScan.sinkholeHits?.length ?? 0) === 0 ? (
                <EmptyState
                  title="Zero sinkhole hits"
                  description="The server did not attempt unexpected outbound HTTP traffic during fuzzing."
                />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Method</th>
                        <th>URL</th>
                        <th>Canary</th>
                      </tr>
                    </thead>
                    <tbody>
                      {latestScan.sinkholeHits!.map((hit, idx) => (
                        <tr key={idx}>
                          <td className="mono">{hit.method}</td>
                          <td className="mono text-xs">{hit.url}</td>
                          <td>
                            {hit.matchedCanary ? (
                              <span className="badge badge-critical">
                                EXFIL: {hit.matchedCanary}
                              </span>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )
      ) : null}

      {/* VERSIONS & DIFF */}
      {activeTab === "versions" ? (
        <div className="stack-4">
          <div className="card toolbar">
            <Diff size={16} className="text-muted" aria-hidden="true" />
            <div className="row">
              <label className="text-xs text-muted" htmlFor="base-ver">
                Base:
              </label>
              <select
                id="base-ver"
                className="select"
                style={{ width: 180 }}
                value={resolvedBase ?? ""}
                onChange={(e) => setBaseVersionId(e.target.value)}
              >
                <option value="">None / Initial</option>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.version} ({v.status})
                  </option>
                ))}
              </select>
            </div>
            <div className="row">
              <label className="text-xs text-muted" htmlFor="target-ver">
                Target:
              </label>
              <select
                id="target-ver"
                className="select"
                style={{ width: 180 }}
                value={resolvedTarget ?? ""}
                onChange={(e) => setTargetVersionId(e.target.value)}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.version} ({v.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {diffQuery.isLoading ? <LoadingSkeleton /> : null}
          {diffQuery.isError ? (
            <ErrorState error={diffQuery.error} onRetry={() => void diffQuery.refetch()} />
          ) : null}

          {diffQuery.data ? (
            <div className="stack-3">
              {diffQuery.data.approvalRevoked ? (
                <div className="callout danger">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <span>
                    Approval was automatically revoked due to breaking tool or capability changes.
                  </span>
                </div>
              ) : null}

              {diffQuery.data.modifiedTools.length === 0 &&
              diffQuery.data.addedTools.length === 0 &&
              diffQuery.data.removedTools.length === 0 ? (
                <EmptyState
                  title="No tool changes detected"
                  description="The selected versions have identical tool hashes and descriptions."
                />
              ) : (
                <>
                  {diffQuery.data.modifiedTools.map((mt) => (
                    <div key={mt.name} className="card stack-3">
                      <div className="row-between">
                        <span className="mono" style={{ fontWeight: 600 }}>
                          MODIFIED: {mt.name}
                        </span>
                        <div className="row">
                          <HashChip hash={mt.oldHash} label="old" />
                          <span className="text-muted">→</span>
                          <HashChip hash={mt.newHash} mismatch label="new" />
                        </div>
                      </div>
                      <div className="grid-2">
                        <div className="card-raised stack-2">
                          <div className="text-xs text-muted">Previous Description</div>
                          <HiddenCharRenderer text={mt.oldDescription ?? "—"} />
                        </div>
                        <div
                          className="card-raised stack-2"
                          style={{ borderColor: "var(--risk-medium-border)" }}
                        >
                          <div className="text-xs text-muted">New Description</div>
                          <HiddenCharRenderer text={mt.newDescription ?? "—"} showSummary />
                        </div>
                      </div>
                    </div>
                  ))}
                  {diffQuery.data.addedTools.map((t) => (
                    <div key={t.id} className="card row-between">
                      <span className="badge badge-safe">ADDED</span>
                      <span className="mono" style={{ flex: 1, marginLeft: 8 }}>
                        {t.name}
                      </span>
                      <HashChip hash={t.toolHash} />
                    </div>
                  ))}
                  {diffQuery.data.removedTools.map((t) => (
                    <div key={t.id} className="card row-between">
                      <span className="badge badge-critical">REMOVED</span>
                      <span className="mono" style={{ flex: 1, marginLeft: 8 }}>
                        {t.name}
                      </span>
                      <HashChip hash={t.toolHash} />
                    </div>
                  ))}
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {reviewAction && currentVersionId ? (
        <ReviewModal
          open
          serverId={server.id}
          versionId={currentVersionId}
          action={reviewAction}
          onClose={() => setReviewAction(null)}
        />
      ) : null}
    </div>
  );
}
