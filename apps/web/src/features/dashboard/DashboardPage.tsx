import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, Ban, Clock, Server, ShieldAlert } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useDashboardSummary } from "../../lib/api/hooks";
import { OWASP_LLM_LIST, RISK_TIERS, type RiskTier } from "../../lib/api/types";
import { ErrorState, LoadingSkeleton } from "../../components/StatePanels";
import { RiskBadge } from "../../components/RiskBadge";

const RISK_COLOR: Record<RiskTier, string> = {
  safe: "var(--risk-safe)",
  low: "var(--risk-low)",
  medium: "var(--risk-medium)",
  high: "var(--risk-high)",
  critical: "var(--risk-critical)",
};

export function DashboardPage() {
  const navigate = useNavigate();
  const [windowHours, setWindowHours] = useState(24);
  const query = useDashboardSummary(windowHours);

  if (query.isLoading) {
    return (
      <div className="stack-4">
        <div className="page-header">
          <div>
            <h1 className="page-title">Security Overview</h1>
            <p className="page-header-subtitle">
              Real-time posture across registered MCP servers, policy blocks, and OWASP LLM Top 10.
            </p>
          </div>
        </div>
        <LoadingSkeleton variant="dashboard" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="stack-4">
        <div className="page-header">
          <h1 className="page-title">Security Overview</h1>
        </div>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const data = query.data;
  if (!data) return null;

  const tierData = RISK_TIERS.map((tier) => ({
    tier,
    label: tier.toUpperCase(),
    count: data.serversByRiskTier[tier] ?? 0,
  }));

  const owaspCounts = new Map(data.owaspDistribution.map((entry) => [entry.category, entry.count]));

  return (
    <div className="stack-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Security Overview</h1>
          <p className="page-header-subtitle">
            Live posture across MCP servers, runtime policy enforcement, and OWASP LLM Top 10
            (2025).
          </p>
        </div>

        <div className="segmented" role="group" aria-label="Dashboard time window">
          {[
            { label: "24h", value: 24 },
            { label: "7d", value: 168 },
            { label: "30d", value: 720 },
          ].map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`segmented-btn ${windowHours === opt.value ? "active" : ""}`}
              onClick={() => setWindowHours(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip — every KPI clicks through to a filtered view */}
      <section className="grid-kpi" aria-label="Key security metrics">
        <button type="button" className="kpi-card" onClick={() => navigate("/app/registry")}>
          <span className="kpi-label">
            <span>Registered Servers</span>
            <Server size={14} aria-hidden="true" />
          </span>
          <span className="kpi-value">
            {data.totalServers ?? tierData.reduce((a, b) => a + b.count, 0)}
          </span>
          <span className="kpi-meta row-between">
            <span>{data.approvedServers ?? 0} approved</span>
            <ArrowUpRight size={13} aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => navigate("/app/traces?decision=block")}
        >
          <span className="kpi-label">
            <span>Blocked Calls</span>
            <Ban size={14} style={{ color: "var(--risk-critical)" }} aria-hidden="true" />
          </span>
          <span
            className="kpi-value"
            style={{
              color: (data.blockedCallsTotal ?? 0) > 0 ? "var(--risk-critical)" : undefined,
            }}
          >
            {data.blockedCallsTotal ?? 0}
          </span>
          <span className="kpi-meta row-between">
            <span>Last {windowHours}h</span>
            <ArrowUpRight size={13} aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => navigate("/app/approvals?status=pending")}
        >
          <span className="kpi-label">
            <span>Pending Approvals</span>
            <Clock size={14} style={{ color: "var(--risk-medium)" }} aria-hidden="true" />
          </span>
          <span
            className="kpi-value"
            style={{ color: data.pendingApprovals > 0 ? "var(--risk-medium)" : undefined }}
          >
            {data.pendingApprovals}
          </span>
          <span className="kpi-meta row-between">
            <span>Human-in-the-loop queue</span>
            <ArrowUpRight size={13} aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => navigate("/app/traces?tab=alerts&status=open")}
        >
          <span className="kpi-label">
            <span>Open Drift Alerts</span>
            <AlertTriangle size={14} style={{ color: "var(--risk-high)" }} aria-hidden="true" />
          </span>
          <span
            className="kpi-value"
            style={{ color: data.openDriftAlerts > 0 ? "var(--risk-high)" : undefined }}
          >
            {data.openDriftAlerts}
          </span>
          <span className="kpi-meta row-between">
            <span>Auto-revoked on hash mismatch</span>
            <ArrowUpRight size={13} aria-hidden="true" />
          </span>
        </button>
      </section>

      {/* Charts Row */}
      <section className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2 className="section-title">Servers by Risk Tier</h2>
            <span className="text-xs text-muted">Click a bar to filter registry</span>
          </div>
          <div style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={tierData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border-default)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--text-muted)", fontSize: 11, fontFamily: "var(--font-mono)" }}
                  axisLine={{ stroke: "var(--border-default)" }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: "var(--text-muted)", fontSize: 11, fontFamily: "var(--font-mono)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--bg-raised)" }}
                  contentStyle={{
                    backgroundColor: "var(--bg-raised)",
                    borderColor: "var(--border-default)",
                    borderRadius: 8,
                    fontSize: 12,
                    color: "var(--text-primary)",
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Servers"
                  radius={[4, 4, 0, 0]}
                  style={{ cursor: "pointer" }}
                  onClick={(entry) => {
                    const tier = (entry as unknown as { tier?: string })?.tier;
                    if (tier) navigate(`/app/registry?riskTier=${encodeURIComponent(tier)}`);
                  }}
                >
                  {tierData.map((entry) => (
                    <Cell key={entry.tier} fill={RISK_COLOR[entry.tier]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="row-wrap" style={{ marginTop: 12 }}>
            {tierData.map((t) => (
              <button
                key={t.tier}
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => navigate(`/app/registry?riskTier=${t.tier}`)}
              >
                <RiskBadge tier={t.tier} />
                <span className="tabular-nums">{t.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="section-title">Proxy Decisions Over Time</h2>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate("/app/traces?decision=block")}
            >
              Inspect blocked <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          </div>
          <div style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer>
              <BarChart
                data={data.blockedCallsSeries}
                margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border-default)"
                  vertical={false}
                />
                <XAxis
                  dataKey="bucket"
                  tick={{ fill: "var(--text-muted)", fontSize: 11, fontFamily: "var(--font-mono)" }}
                  axisLine={{ stroke: "var(--border-default)" }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: "var(--text-muted)", fontSize: 11, fontFamily: "var(--font-mono)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--bg-raised)" }}
                  contentStyle={{
                    backgroundColor: "var(--bg-raised)",
                    borderColor: "var(--border-default)",
                    borderRadius: 8,
                    fontSize: 12,
                    color: "var(--text-primary)",
                  }}
                />
                <Bar dataKey="allowed" stackId="calls" name="Allowed" fill="var(--risk-safe)" />
                <Bar
                  dataKey="needsApproval"
                  stackId="calls"
                  name="Needs Approval"
                  fill="var(--risk-medium)"
                />
                <Bar
                  dataKey="blocked"
                  stackId="calls"
                  name="Blocked"
                  fill="var(--risk-critical)"
                  radius={[4, 4, 0, 0]}
                  style={{ cursor: "pointer" }}
                  onClick={() => navigate("/app/traces?decision=block")}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="row-wrap text-xs text-muted" style={{ marginTop: 12 }}>
            <span className="row">
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  background: "var(--risk-safe)",
                  display: "inline-block",
                }}
              />
              Allowed
            </span>
            <span className="row">
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  background: "var(--risk-medium)",
                  display: "inline-block",
                }}
              />
              Needs Approval
            </span>
            <span className="row">
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  background: "var(--risk-critical)",
                  display: "inline-block",
                }}
              />
              Blocked
            </span>
          </div>
        </div>
      </section>

      {/* OWASP LLM Top 10 (2025) Grid */}
      <section className="card">
        <div className="card-header">
          <div className="row">
            <ShieldAlert size={16} style={{ color: "var(--color-accent)" }} aria-hidden="true" />
            <h2 className="section-title">OWASP Top 10 for LLM Applications (2025)</h2>
          </div>
          <span className="text-xs text-muted">
            Click any category to inspect matching findings
          </span>
        </div>

        <div className="grid-owasp">
          {OWASP_LLM_LIST.map(({ code, title }) => {
            const count = owaspCounts.get(code) ?? 0;
            const activeTone =
              count >= 5
                ? "badge-critical"
                : count >= 2
                  ? "badge-high"
                  : count >= 1
                    ? "badge-medium"
                    : "badge-safe";
            return (
              <button
                key={code}
                type="button"
                className="kpi-card"
                style={{ padding: 12, gap: 6 }}
                onClick={() =>
                  navigate(`/app/traces?tab=findings&owaspLlm=${encodeURIComponent(code)}`)
                }
              >
                <div className="row-between" style={{ width: "100%" }}>
                  <span
                    className="text-mono-sm"
                    style={{ fontWeight: 600, color: "var(--color-accent)" }}
                  >
                    {code}
                  </span>
                  <span className={`badge ${activeTone}`}>{count}</span>
                </div>
                <span style={{ fontSize: 12, fontWeight: 500, color: "var(--text-primary)" }}>
                  {title}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
