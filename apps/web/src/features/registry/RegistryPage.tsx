import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { LayoutGrid, List, Plus, Search, Sparkles } from "lucide-react";
import { useServers } from "../../lib/api/hooks";
import {
  CAPABILITIES,
  RISK_TIERS,
  SERVER_STATUSES,
  type Capability,
  type RiskTier,
  type ServerStatus,
} from "../../lib/api/types";
import { RiskBadge } from "../../components/RiskBadge";
import { ServerStatusBadge } from "../../components/StatusBadge";
import { CapabilityChip } from "../../components/CapabilityChip";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/StatePanels";
import { formatRelativeTime } from "../../lib/format";
import { AddServerWizard } from "./AddServerWizard";
import { useHubEvents } from "../../hooks/useHubEvents";

export function RegistryPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { scanProgressByServerId } = useHubEvents();

  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [wizardOpen, setWizardOpen] = useState(false);

  const q = searchParams.get("q") ?? "";
  const mode = (searchParams.get("mode") as "keyword" | "semantic") || "keyword";
  const status = (searchParams.get("status") as ServerStatus) || undefined;
  const riskTier = (searchParams.get("riskTier") as RiskTier) || undefined;
  const capability = (searchParams.get("capability") as Capability) || undefined;
  const page = Number(searchParams.get("page") ?? "1") || 1;

  const updateParam = (key: string, value: string | undefined) => {
    const next = new URLSearchParams(searchParams);
    if (!value) next.delete(key);
    else next.set(key, value);
    if (key !== "page") next.delete("page");
    setSearchParams(next);
  };

  const query = useServers({
    q: q.trim() || undefined,
    mode,
    status,
    riskTier,
    capability,
    page,
    limit: 25,
  });

  return (
    <div className="stack-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Server Registry</h1>
          <p className="page-header-subtitle">
            Browse, search, and quarantine MCP servers before exposing tools to AI agents.
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>
            <Plus size={15} aria-hidden="true" />
            Add Server
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="card">
        <div className="toolbar">
          <div className="toolbar-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              className="input"
              placeholder={
                mode === "semantic"
                  ? "Semantic query (e.g. 'reads invoices over HTTP')…"
                  : "Search servers by name, slug, or tag…"
              }
              value={q}
              onChange={(e) => updateParam("q", e.target.value)}
              aria-label="Search servers"
            />
          </div>

          <div className="segmented" role="group" aria-label="Search mode">
            <button
              type="button"
              className={`segmented-btn ${mode === "keyword" ? "active" : ""}`}
              onClick={() => updateParam("mode", "keyword")}
            >
              Keyword
            </button>
            <button
              type="button"
              className={`segmented-btn ${mode === "semantic" ? "active" : ""}`}
              onClick={() => updateParam("mode", "semantic")}
            >
              <Sparkles size={12} aria-hidden="true" />
              Semantic
            </button>
          </div>

          <select
            className="select"
            style={{ width: 160 }}
            aria-label="Filter by status"
            value={status ?? ""}
            onChange={(e) => updateParam("status", e.target.value || undefined)}
          >
            <option value="">All statuses</option>
            {SERVER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, " ")}
              </option>
            ))}
          </select>

          <select
            className="select"
            style={{ width: 140 }}
            aria-label="Filter by risk tier"
            value={riskTier ?? ""}
            onChange={(e) => updateParam("riskTier", e.target.value || undefined)}
          >
            <option value="">All risk tiers</option>
            {RISK_TIERS.map((r) => (
              <option key={r} value={r}>
                {r.toUpperCase()}
              </option>
            ))}
          </select>

          <select
            className="select"
            style={{ width: 145 }}
            aria-label="Filter by capability"
            value={capability ?? ""}
            onChange={(e) => updateParam("capability", e.target.value || undefined)}
          >
            <option value="">All capabilities</option>
            {CAPABILITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <div
            className="segmented"
            style={{ marginLeft: "auto" }}
            role="group"
            aria-label="View layout"
          >
            <button
              type="button"
              className={`segmented-btn ${viewMode === "table" ? "active" : ""}`}
              onClick={() => setViewMode("table")}
              aria-label="Table view"
            >
              <List size={14} />
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewMode === "cards" ? "active" : ""}`}
              onClick={() => setViewMode("cards")}
              aria-label="Card view"
            >
              <LayoutGrid size={14} />
            </button>
          </div>
        </div>

        {query.data?.searchModeUsed && q.trim() ? (
          <div className="text-xs text-muted" style={{ marginTop: 8 }}>
            Search mode used: <strong className="mono">{query.data.searchModeUsed}</strong>
          </div>
        ) : null}
      </div>

      {query.isLoading ? (
        <LoadingSkeleton variant={viewMode === "cards" ? "cards" : "table"} />
      ) : null}
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : null}

      {!query.isLoading && !query.isError && (query.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No MCP servers found"
          description="Try broadening your search filters or import a new MCP server to run static, poisoning, and sandbox analysis."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>
              <Plus size={14} aria-hidden="true" />
              Import MCP Server
            </button>
          }
        />
      ) : null}

      {!query.isLoading && !query.isError && (query.data?.items.length ?? 0) > 0 ? (
        <>
          {viewMode === "table" ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Server</th>
                    <th>Status</th>
                    <th>Risk Score</th>
                    <th>Capabilities</th>
                    <th>Transport</th>
                    <th>Last Scanned</th>
                  </tr>
                </thead>
                <tbody>
                  {query.data!.items.map((srv) => {
                    const live = scanProgressByServerId.get(srv.id);
                    return (
                      <tr
                        key={srv.id}
                        className="clickable"
                        onClick={() => navigate(`/app/servers/${srv.id}`)}
                      >
                        <td>
                          <div style={{ fontWeight: 600 }}>{srv.name}</div>
                          <div className="text-xs mono text-muted">{srv.slug}</div>
                          {live && (live.status === "queued" || live.status === "running") ? (
                            <div style={{ marginTop: 4, maxWidth: 200 }}>
                              <div className="progress-track">
                                <div
                                  className="progress-fill"
                                  style={{ width: `${live.progress}%` }}
                                />
                              </div>
                              <span className="text-xs text-muted mono">
                                {live.stage} · {live.progress}%
                              </span>
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <ServerStatusBadge status={srv.status} />
                        </td>
                        <td>
                          <RiskBadge tier={srv.riskTier} score={srv.riskScore} />
                        </td>
                        <td>
                          <div className="row-wrap">
                            {srv.capabilities.length > 0 ? (
                              srv.capabilities.map((cap) => (
                                <CapabilityChip key={cap} capability={cap} />
                              ))
                            ) : (
                              <span className="text-xs text-muted">none</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className="text-mono-sm text-muted">{srv.transport}</span>
                        </td>
                        <td className="tabular-nums text-muted">
                          {formatRelativeTime(srv.lastScannedAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid-3">
              {query.data!.items.map((srv) => (
                <button
                  key={srv.id}
                  type="button"
                  className="kpi-card"
                  style={{ gap: 10 }}
                  onClick={() => navigate(`/app/servers/${srv.id}`)}
                >
                  <div className="row-between" style={{ width: "100%", alignItems: "flex-start" }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{srv.name}</div>
                      <div className="text-xs mono text-muted">{srv.slug}</div>
                    </div>
                    <RiskBadge tier={srv.riskTier} score={srv.riskScore} />
                  </div>
                  <p
                    className="text-xs text-muted"
                    style={{
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    {srv.description || "No description provided."}
                  </p>
                  <div className="row-wrap">
                    <ServerStatusBadge status={srv.status} />
                    {srv.capabilities.map((cap) => (
                      <CapabilityChip key={cap} capability={cap} />
                    ))}
                  </div>
                </button>
              ))}
            </div>
          )}

          <div className="pagination">
            <span className="tabular-nums">
              Showing {query.data!.items.length} of {query.data!.total} servers (page{" "}
              {query.data!.page} of {Math.max(1, query.data!.totalPages)})
            </span>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                disabled={query.data!.page <= 1}
                onClick={() => updateParam("page", String(query.data!.page - 1))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={query.data!.page >= query.data!.totalPages}
                onClick={() => updateParam("page", String(query.data!.page + 1))}
              >
                Next
              </button>
            </div>
          </div>
        </>
      ) : null}

      <AddServerWizard open={wizardOpen} onClose={() => setWizardOpen(false)} />
    </div>
  );
}
