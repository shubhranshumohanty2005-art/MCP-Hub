import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Background,
  Controls,
  EdgeLabelRenderer,
  MarkerType,
  MiniMap,
  ReactFlow,
  BaseEdge,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Ban, Bot, CheckCircle2, Clock, Server, Wrench } from "lucide-react";
import { usePermissionGraph } from "../../lib/api/hooks";
import type { Decision } from "../../lib/api/types";
import { DecisionBadge } from "../../components/DecisionBadge";
import { Drawer } from "../../components/Modal";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/StatePanels";

const DECISION_STYLE: Record<
  Decision,
  { stroke: string; dash?: string; label: string; Icon: typeof CheckCircle2 }
> = {
  allow: { stroke: "var(--risk-safe)", label: "ALLOW", Icon: CheckCircle2 },
  needs_approval: { stroke: "var(--risk-medium)", dash: "6 4", label: "APPROVAL", Icon: Clock },
  block: { stroke: "var(--risk-critical)", label: "BLOCK", Icon: Ban },
};

function PolicyEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps) {
  const decision = (data?.decision as Decision) ?? "block";
  const cfg = DECISION_STYLE[decision];
  const Icon = cfg.Icon;
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: cfg.stroke,
          strokeWidth: 1.75,
          strokeDasharray: cfg.dash,
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: "all",
            background: "var(--bg-raised)",
            border: `1px solid ${cfg.stroke}`,
            color: cfg.stroke,
            borderRadius: 4,
            padding: "1px 6px",
            fontSize: 10,
            fontWeight: 600,
            display: "inline-flex",
            alignItems: "center",
            gap: 3,
          }}
        >
          <Icon size={10} aria-hidden="true" />
          <span>{cfg.label}</span>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const edgeTypes = { policy: PolicyEdge };

type SelectedItem =
  | {
      kind: "node";
      id: string;
      nodeType: "agent" | "server" | "tool";
      label: string;
      data: Record<string, unknown>;
    }
  | {
      kind: "edge";
      id: string;
      source: string;
      target: string;
      decision: Decision;
      ruleId: string;
      reason?: string;
    };

export function PermissionGraphPage() {
  const navigate = useNavigate();
  const [decisionFilter, setDecisionFilter] = useState<Decision | undefined>(undefined);
  const [agentFilter, setAgentFilter] = useState("");
  const [selected, setSelected] = useState<SelectedItem | null>(null);

  const query = usePermissionGraph({
    decision: decisionFilter,
    agentId: agentFilter.trim() || undefined,
  });

  const { nodes, edges } = useMemo(() => {
    const raw = query.data;
    if (!raw) return { nodes: [] as Node[], edges: [] as Edge[] };

    const columns: Record<"agent" | "server" | "tool", typeof raw.nodes> = {
      agent: [],
      server: [],
      tool: [],
    };
    for (const n of raw.nodes) {
      columns[n.type].push(n);
    }

    const colX: Record<"agent" | "server" | "tool", number> = {
      agent: 40,
      server: 380,
      tool: 740,
    };

    const layoutNodes: Node[] = [];
    (["agent", "server", "tool"] as const).forEach((type) => {
      columns[type].forEach((n, idx) => {
        const Icon = type === "agent" ? Bot : type === "server" ? Server : Wrench;
        layoutNodes.push({
          id: n.id,
          position: { x: colX[type], y: 40 + idx * 92 },
          data: {
            rawType: type,
            rawLabel: n.label,
            rawData: n.data,
            label: (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Icon
                  size={14}
                  style={{ color: "var(--color-accent)", flexShrink: 0 }}
                  aria-hidden="true"
                />
                <div style={{ minWidth: 0, textAlign: "left" }}>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: 12,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {n.label}
                  </div>
                  <div className="text-xs text-muted mono" style={{ textTransform: "uppercase" }}>
                    {type}
                  </div>
                </div>
              </div>
            ),
          },
          style: {
            background: "var(--bg-surface)",
            border: "1px solid var(--border-default)",
            borderRadius: 8,
            color: "var(--text-primary)",
            width: 210,
            padding: "8px 10px",
          },
        });
      });
    });

    const layoutEdges: Edge[] = raw.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: "policy",
      markerEnd: { type: MarkerType.ArrowClosed, color: DECISION_STYLE[e.decision].stroke },
      data: { decision: e.decision, ruleId: e.ruleId, reason: e.reason },
    }));

    return { nodes: layoutNodes, edges: layoutEdges };
  }, [query.data]);

  return (
    <div className="stack-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Permission Graph</h1>
          <p className="page-header-subtitle">
            Hierarchical blast-radius map: Agent → MCP Server → Tool with effective policy
            decisions.
          </p>
        </div>
        <div className="row-wrap text-xs text-muted">
          <DecisionBadge decision="allow" />
          <DecisionBadge decision="needs_approval" />
          <DecisionBadge decision="block" />
        </div>
      </div>

      <div className="card toolbar">
        <input
          className="input"
          style={{ maxWidth: 260 }}
          placeholder="Filter by agent ID…"
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          aria-label="Filter graph by agent ID"
        />
        <select
          className="select"
          style={{ width: 180 }}
          value={decisionFilter ?? ""}
          onChange={(e) => setDecisionFilter((e.target.value as Decision) || undefined)}
          aria-label="Filter graph by policy decision"
        >
          <option value="">All decisions</option>
          <option value="allow">ALLOW</option>
          <option value="needs_approval">NEEDS_APPROVAL</option>
          <option value="block">BLOCK</option>
        </select>
        <span className="text-xs text-muted" style={{ marginLeft: "auto" }}>
          Click any node or edge to inspect details
        </span>
      </div>

      {query.isLoading ? <LoadingSkeleton variant="dashboard" /> : null}
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : null}

      {!query.isLoading && !query.isError && nodes.length === 0 ? (
        <EmptyState
          title="No permission graph edges yet"
          description="Register an agent and approve or scan MCP servers to visualize Agent → Server → Tool access paths."
        />
      ) : null}

      {!query.isLoading && !query.isError && nodes.length > 0 ? (
        <div className="flow-container">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            edgeTypes={edgeTypes}
            fitView
            nodesDraggable={false}
            onNodeClick={(_evt, node) => {
              const d = node.data as {
                rawType: "agent" | "server" | "tool";
                rawLabel: string;
                rawData: Record<string, unknown>;
              };
              setSelected({
                kind: "node",
                id: node.id,
                nodeType: d.rawType,
                label: d.rawLabel,
                data: d.rawData,
              });
            }}
            onEdgeClick={(_evt, edge) => {
              const d = edge.data as { decision: Decision; ruleId: string; reason?: string };
              setSelected({
                kind: "edge",
                id: edge.id,
                source: edge.source,
                target: edge.target,
                decision: d.decision,
                ruleId: d.ruleId,
                reason: d.reason,
              });
            }}
          >
            <Background color="var(--border-default)" gap={20} />
            <Controls />
            <MiniMap
              nodeColor="var(--bg-raised)"
              maskColor="rgba(10, 12, 16, 0.72)"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border-default)" }}
            />
          </ReactFlow>
        </div>
      ) : null}

      <Drawer
        open={Boolean(selected)}
        title={selected?.kind === "edge" ? "Policy Edge Details" : `Node: ${selected?.label ?? ""}`}
        onClose={() => setSelected(null)}
      >
        {selected?.kind === "edge" ? (
          <div className="stack-3">
            <DecisionBadge decision={selected.decision} />
            <div className="card-raised stack-2 text-xs">
              <div>
                <span className="text-muted">Source:</span>{" "}
                <code className="mono">{selected.source}</code>
              </div>
              <div>
                <span className="text-muted">Target:</span>{" "}
                <code className="mono">{selected.target}</code>
              </div>
              <div>
                <span className="text-muted">Deciding Rule:</span>{" "}
                <code className="mono">{selected.ruleId}</code>
              </div>
            </div>
            {selected.reason ? (
              <div className="stack-2">
                <div className="text-xs text-muted">Reason</div>
                <p>{selected.reason}</p>
              </div>
            ) : null}
          </div>
        ) : selected?.kind === "node" ? (
          <div className="stack-3">
            <span
              className="badge badge-accent"
              style={{ width: "fit-content", textTransform: "uppercase" }}
            >
              {selected.nodeType}
            </span>
            <pre className="code-block">{JSON.stringify(selected.data, null, 2)}</pre>
            {selected.nodeType === "server" && typeof selected.data.serverId === "string" ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => navigate(`/app/servers/${String(selected.data.serverId)}`)}
              >
                Open Server Detail
              </button>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
