import { useState, type FormEvent } from "react";
import { AlertTriangle, Check, Copy, Cpu, KeyRound, Plus, ShieldOff, Users } from "lucide-react";
import {
  useAgents,
  useCreateAgent,
  useCreateAgentKey,
  useRevokeAgentKey,
  useUpdateUserRole,
  useUsers,
} from "../../lib/api/hooks";
import type { CreatedAgentKey, Role } from "../../lib/api/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { canManageAgents, canManageLlm, canManageUsers } from "../../lib/roles";
import { Modal } from "../../components/Modal";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  PermissionDenied,
} from "../../components/StatePanels";
import { formatDateTime } from "../../lib/format";
import { LlmSettingsTab } from "./LlmSettingsTab";

export function SettingsPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const isAdmin = canManageAgents(profile?.role);
  const canEditRoles = canManageUsers(profile?.role);
  const canEditLlm = canManageLlm(profile?.role);

  const [tab, setTab] = useState<"agents" | "users" | "llm">("agents");
  const agentsQuery = useAgents();
  const usersQuery = useUsers({ limit: 50 }, canEditRoles && tab === "users");

  const createAgent = useCreateAgent();
  const createKey = useCreateAgentKey();
  const revokeKey = useRevokeAgentKey();
  const updateRole = useUpdateUserRole();

  const [newAgentOpen, setNewAgentOpen] = useState(false);
  const [agentName, setAgentName] = useState("");
  const [agentDesc, setAgentDesc] = useState("");
  const [agentTags, setAgentTags] = useState("");
  const [rateLimit, setRateLimit] = useState(60);

  const [keyModalAgentId, setKeyModalAgentId] = useState<string | null>(null);
  const [keyLabel, setKeyLabel] = useState("");
  const [keyDays, setKeyDays] = useState(90);
  const [revealedKey, setRevealedKey] = useState<CreatedAgentKey | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const handleCreateAgent = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await createAgent.mutateAsync({
        name: agentName.trim(),
        description: agentDesc.trim() || undefined,
        tags: agentTags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        rateLimitPerMin: Number(rateLimit) || 60,
      });
      setNewAgentOpen(false);
      setAgentName("");
      setAgentDesc("");
      setAgentTags("");
      pushToast({ tone: "success", title: "Agent created" });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Failed to create agent",
        description: err instanceof Error ? err.message : "",
      });
    }
  };

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!keyModalAgentId) return;
    try {
      const res = await createKey.mutateAsync({
        agentId: keyModalAgentId,
        label: keyLabel.trim(),
        expiresInDays: Number(keyDays) || undefined,
      });
      setKeyModalAgentId(null);
      setKeyLabel("");
      setRevealedKey(res);
      setCopiedKey(false);
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Key generation failed",
        description: err instanceof Error ? err.message : "",
      });
    }
  };

  const handleCopyKey = async () => {
    if (!revealedKey) return;
    try {
      await navigator.clipboard.writeText(revealedKey.rawKey);
      setCopiedKey(true);
    } catch {
      // ignore
    }
  };

  const handleRevoke = async (agentId: string, keyId: string) => {
    try {
      await revokeKey.mutateAsync({ agentId, keyId });
      pushToast({
        tone: "warning",
        title: "API key revoked",
        description: "Immediate revocation enforced at proxy.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Revocation failed",
        description: err instanceof Error ? err.message : "",
      });
    }
  };

  return (
    <div className="stack-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-header-subtitle">
            Manage AI agents, hashed API keys (shown once), and RBAC user roles.
          </p>
        </div>
        {tab === "agents" && isAdmin ? (
          <button type="button" className="btn btn-primary" onClick={() => setNewAgentOpen(true)}>
            <Plus size={14} aria-hidden="true" />
            New Agent
          </button>
        ) : null}
      </div>

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "agents"}
          className={`tab-btn ${tab === "agents" ? "active" : ""}`}
          onClick={() => setTab("agents")}
        >
          <KeyRound size={14} aria-hidden="true" />
          Agents & API Keys
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "users"}
          className={`tab-btn ${tab === "users" ? "active" : ""}`}
          onClick={() => setTab("users")}
        >
          <Users size={14} aria-hidden="true" />
          User Role Matrix
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "llm"}
          className={`tab-btn ${tab === "llm" ? "active" : ""}`}
          onClick={() => setTab("llm")}
        >
          <Cpu size={14} aria-hidden="true" />
          LLM Models
        </button>
      </div>

      {tab === "agents" ? (
        agentsQuery.isLoading ? (
          <LoadingSkeleton />
        ) : agentsQuery.isError ? (
          <ErrorState error={agentsQuery.error} onRetry={() => void agentsQuery.refetch()} />
        ) : (agentsQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            title="No agents registered"
            description="Create an AI agent and issue a scoped API key to connect clients to the MCP Hub proxy."
            action={
              isAdmin ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setNewAgentOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" />
                  Create Agent
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="stack-3">
            {agentsQuery.data!.items.map((agent) => (
              <div key={agent.id} className="card stack-3">
                <div className="row-between" style={{ flexWrap: "wrap" }}>
                  <div className="row-wrap">
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{agent.name}</span>
                    {agent.tags.map((tag) => (
                      <span key={tag} className="badge badge-accent mono">
                        {tag}
                      </span>
                    ))}
                    <span className="text-xs text-muted tabular-nums">
                      {agent.rateLimitPerMin} req/min
                    </span>
                  </div>
                  {isAdmin ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setKeyModalAgentId(agent.id);
                        setKeyLabel("");
                      }}
                    >
                      <KeyRound size={13} aria-hidden="true" />
                      Generate API Key
                    </button>
                  ) : null}
                </div>

                {agent.description ? (
                  <p className="text-xs text-muted">{agent.description}</p>
                ) : null}

                {agent.apiKeys.length === 0 ? (
                  <p className="text-xs text-muted">No API keys issued yet.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Label</th>
                          <th>Prefix</th>
                          <th>Status</th>
                          <th>Expires</th>
                          <th>Last Used</th>
                          {isAdmin ? <th style={{ textAlign: "right" }}>Action</th> : null}
                        </tr>
                      </thead>
                      <tbody>
                        {agent.apiKeys.map((k) => (
                          <tr key={k.keyId}>
                            <td style={{ fontWeight: 500 }}>{k.label}</td>
                            <td className="mono text-xs">{k.keyPrefix}…</td>
                            <td>
                              <span
                                className={`badge ${k.revoked ? "badge-critical" : "badge-safe"}`}
                              >
                                {k.revoked ? "REVOKED" : "ACTIVE"}
                              </span>
                            </td>
                            <td className="text-xs tabular-nums text-muted">
                              {formatDateTime(k.expiresAt)}
                            </td>
                            <td className="text-xs tabular-nums text-muted">
                              {formatDateTime(k.lastUsedAt)}
                            </td>
                            {isAdmin ? (
                              <td style={{ textAlign: "right" }}>
                                {!k.revoked ? (
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    disabled={revokeKey.isPending}
                                    onClick={() => void handleRevoke(agent.id, k.keyId)}
                                  >
                                    <ShieldOff size={12} aria-hidden="true" />
                                    Revoke
                                  </button>
                                ) : null}
                              </td>
                            ) : null}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      ) : null}

      {tab === "users" ? (
        !canEditRoles ? (
          <PermissionDenied requiredRole="admin" currentRole={profile?.role ?? null} />
        ) : usersQuery.isLoading ? (
          <LoadingSkeleton />
        ) : usersQuery.isError ? (
          <ErrorState error={usersQuery.error} onRetry={() => void usersQuery.refetch()} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Verified</th>
                  <th>Providers</th>
                  <th>Last Login</th>
                  <th>Role</th>
                </tr>
              </thead>
              <tbody>
                {(usersQuery.data?.items ?? []).map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{u.displayName || "—"}</div>
                      <div className="text-xs text-muted">{u.email}</div>
                    </td>
                    <td>
                      <span className={`badge ${u.emailVerified ? "badge-safe" : "badge-medium"}`}>
                        {u.emailVerified ? "VERIFIED" : "UNVERIFIED"}
                      </span>
                    </td>
                    <td className="text-xs mono text-muted">
                      {(u.authProviders ?? []).join(", ") || "—"}
                    </td>
                    <td className="text-xs tabular-nums text-muted">
                      {formatDateTime(u.lastLoginAt)}
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ width: 140 }}
                        aria-label={`Role for ${u.email}`}
                        value={u.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as Role;
                          void updateRole.mutateAsync({ userId: u.id, role: nextRole });
                          pushToast({
                            tone: "success",
                            title: "Role updated",
                            description: `${u.email} → ${nextRole}`,
                          });
                        }}
                      >
                        <option value="developer">developer</option>
                        <option value="reviewer">reviewer</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {tab === "llm" ? (
        !canEditLlm ? (
          <PermissionDenied requiredRole="admin" currentRole={profile?.role ?? null} />
        ) : (
          <LlmSettingsTab />
        )
      ) : null}

      {/* Create Agent Modal */}
      <Modal
        open={newAgentOpen}
        title="Register AI Agent"
        onClose={() => setNewAgentOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setNewAgentOpen(false)}>
              Cancel
            </button>
            <button
              type="submit"
              form="create-agent-form"
              className="btn btn-primary"
              disabled={createAgent.isPending}
            >
              {createAgent.isPending ? "Creating…" : "Create Agent"}
            </button>
          </>
        }
      >
        <form
          id="create-agent-form"
          className="stack-3"
          onSubmit={(e) => void handleCreateAgent(e)}
        >
          <div className="field">
            <label className="field-label" htmlFor="ag-name">
              Agent Name *
            </label>
            <input
              id="ag-name"
              className="input"
              required
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder="finance-agent"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ag-desc">
              Description
            </label>
            <input
              id="ag-desc"
              className="input"
              value={agentDesc}
              onChange={(e) => setAgentDesc(e.target.value)}
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label className="field-label" htmlFor="ag-tags">
                Tags (comma-separated)
              </label>
              <input
                id="ag-tags"
                className="input mono"
                value={agentTags}
                onChange={(e) => setAgentTags(e.target.value)}
                placeholder="finance, restricted"
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="ag-rate">
                Rate limit (req/min)
              </label>
              <input
                id="ag-rate"
                type="number"
                min={1}
                max={6000}
                className="input mono tabular-nums"
                value={rateLimit}
                onChange={(e) => setRateLimit(Number(e.target.value))}
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Generate Key Modal */}
      <Modal
        open={Boolean(keyModalAgentId)}
        title="Generate Agent API Key"
        onClose={() => setKeyModalAgentId(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setKeyModalAgentId(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="create-key-form"
              className="btn btn-primary"
              disabled={createKey.isPending}
            >
              {createKey.isPending ? "Generating…" : "Generate Key"}
            </button>
          </>
        }
      >
        <form id="create-key-form" className="stack-3" onSubmit={(e) => void handleCreateKey(e)}>
          <div className="field">
            <label className="field-label" htmlFor="key-label">
              Key Label *
            </label>
            <input
              id="key-label"
              className="input"
              required
              value={keyLabel}
              onChange={(e) => setKeyLabel(e.target.value)}
              placeholder="prod-runner-1"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="key-days">
              Expires In (days)
            </label>
            <input
              id="key-days"
              type="number"
              min={1}
              max={365}
              className="input mono tabular-nums"
              value={keyDays}
              onChange={(e) => setKeyDays(Number(e.target.value))}
            />
          </div>
        </form>
      </Modal>

      {/* One-Time Key Reveal Modal */}
      <Modal
        open={Boolean(revealedKey)}
        title="Copy Your New API Key Now"
        onClose={() => setRevealedKey(null)}
        footer={
          <button type="button" className="btn btn-primary" onClick={() => setRevealedKey(null)}>
            I have stored this key safely
          </button>
        }
      >
        {revealedKey ? (
          <div className="stack-3">
            <div className="callout warning" role="alert">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <div>
                <strong>Shown once only.</strong> MCP Hub stores only the HMAC-SHA256 hash of this
                key. You will not be able to view it again after closing this dialog.
              </div>
            </div>
            <div className="card-raised row-between" style={{ gap: 8 }}>
              <code
                className="text-mono-sm"
                style={{ wordBreak: "break-all" }}
                data-testid="revealed-api-key"
              >
                {revealedKey.rawKey}
              </code>
              <button type="button" className="btn btn-sm" onClick={() => void handleCopyKey()}>
                {copiedKey ? (
                  <Check size={13} aria-hidden="true" />
                ) : (
                  <Copy size={13} aria-hidden="true" />
                )}
                {copiedKey ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
