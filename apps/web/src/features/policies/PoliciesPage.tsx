import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useDeletePolicy, usePolicies } from "../../lib/api/hooks";
import type { Policy } from "../../lib/api/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { canDeletePolicies, canManagePolicies } from "../../lib/roles";
import { DecisionBadge } from "../../components/DecisionBadge";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/StatePanels";
import { PolicyRuleModal } from "./PolicyRuleModal";
import { PolicySimulator } from "./PolicySimulator";

export function PoliciesPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const query = usePolicies();
  const deleteMutation = useDeletePolicy();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Policy | null>(null);

  const canEdit = canManagePolicies(profile?.role);
  const canDelete = canDeletePolicies(profile?.role);

  const handleDelete = async (pol: Policy) => {
    try {
      await deleteMutation.mutateAsync(pol.id);
      pushToast({ tone: "success", title: "Policy deleted", description: pol.name });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Delete failed",
        description: err instanceof Error ? err.message : "Could not delete policy.",
      });
    }
  };

  return (
    <div className="stack-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Policy Engine</h1>
          <p className="page-header-subtitle">
            Deterministic fail-closed rules. Explicit <strong>BLOCK</strong> always wins over
            approval and allow.
          </p>
        </div>
        {canEdit ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            <Plus size={15} aria-hidden="true" />
            New Policy
          </button>
        ) : (
          <span className="badge">Read-only (simulation enabled)</span>
        )}
      </div>

      <div className="grid-2" style={{ alignItems: "start" }}>
        <div className="stack-3">
          {query.isLoading ? <LoadingSkeleton /> : null}
          {query.isError ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : null}
          {!query.isLoading && !query.isError && (query.data?.items.length ?? 0) === 0 ? (
            <EmptyState
              title="No policies configured"
              description="Create a policy rule. When zero rules match, MCP Hub defaults to BLOCK."
            />
          ) : null}

          {!query.isLoading && !query.isError && (query.data?.items.length ?? 0) > 0 ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Priority</th>
                    <th>Rule</th>
                    <th>Effect</th>
                    <th>Status</th>
                    {canEdit ? <th style={{ textAlign: "right" }}>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {query.data!.items.map((pol) => (
                    <tr key={pol.id}>
                      <td className="mono tabular-nums">{pol.priority}</td>
                      <td>
                        <div className="row-wrap">
                          <span style={{ fontWeight: 600 }}>{pol.name}</span>
                          {pol.isSystem ? <span className="badge">SYSTEM</span> : null}
                        </div>
                        <div className="text-xs text-muted">{pol.description}</div>
                        <div className="text-xs mono text-muted">{pol.ruleId}</div>
                      </td>
                      <td>
                        <DecisionBadge decision={pol.effect} />
                      </td>
                      <td>
                        <span className={`badge ${pol.enabled !== false ? "badge-safe" : ""}`}>
                          {pol.enabled !== false ? "ENABLED" : "DISABLED"}
                        </span>
                      </td>
                      {canEdit ? (
                        <td style={{ textAlign: "right" }}>
                          <div className="row" style={{ justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              aria-label={`Edit ${pol.name}`}
                              onClick={() => {
                                setEditing(pol);
                                setModalOpen(true);
                              }}
                            >
                              <Pencil size={14} />
                            </button>
                            {canDelete && !pol.isSystem ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                style={{ color: "var(--risk-critical)" }}
                                aria-label={`Delete ${pol.name}`}
                                onClick={() => void handleDelete(pol)}
                              >
                                <Trash2 size={14} />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>

        <PolicySimulator />
      </div>

      <PolicyRuleModal open={modalOpen} editing={editing} onClose={() => setModalOpen(false)} />
    </div>
  );
}
