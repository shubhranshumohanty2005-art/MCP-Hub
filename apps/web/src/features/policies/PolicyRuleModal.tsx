import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal } from "../../components/Modal";
import { useCreatePolicy, useUpdatePolicy } from "../../lib/api/hooks";
import { ApiError } from "../../lib/api/client";
import {
  CAPABILITIES,
  DECISIONS,
  RISK_TIERS,
  type Capability,
  type Decision,
  type Policy,
  type RiskTier,
} from "../../lib/api/types";

function toggleInArray<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export function summarizePolicy(input: {
  effect: Decision;
  agentTags: string[];
  agentNamePattern: string;
  serverSlugs: string[];
  toolNamePattern: string;
  capabilitiesAny: Capability[];
  riskTiers: RiskTier[];
}): string {
  const subjects: string[] = [];
  if (input.agentTags.length) subjects.push(`agents tagged [${input.agentTags.join(", ")}]`);
  if (input.agentNamePattern.trim())
    subjects.push(`agents matching /${input.agentNamePattern.trim()}/`);
  const actor = subjects.length ? subjects.join(" or ") : "any agent";

  const targets: string[] = [];
  if (input.serverSlugs.length) targets.push(`servers [${input.serverSlugs.join(", ")}]`);
  if (input.toolNamePattern.trim())
    targets.push(`tools matching /${input.toolNamePattern.trim()}/`);
  if (input.capabilitiesAny.length)
    targets.push(`capabilities containing [${input.capabilitiesAny.join(" | ")}]`);
  if (input.riskTiers.length) targets.push(`risk tier in [${input.riskTiers.join(", ")}]`);
  const target = targets.length ? targets.join(" AND ") : "any MCP tool call";

  const action =
    input.effect === "block"
      ? "BLOCK"
      : input.effect === "needs_approval"
        ? "REQUIRE HUMAN APPROVAL for"
        : "ALLOW";

  return `${action} calls from ${actor} targeting ${target}.`;
}

export function PolicyRuleModal({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: Policy | null;
  onClose: () => void;
}) {
  const createMutation = useCreatePolicy();
  const updateMutation = useUpdatePolicy();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState(100);
  const [effect, setEffect] = useState<Decision>("block");
  const [enabled, setEnabled] = useState(true);
  const [agentTags, setAgentTags] = useState("");
  const [agentNamePattern, setAgentNamePattern] = useState("");
  const [serverSlugs, setServerSlugs] = useState("");
  const [toolNamePattern, setToolNamePattern] = useState("");
  const [capabilitiesAny, setCapabilitiesAny] = useState<Capability[]>([]);
  const [riskTiers, setRiskTiers] = useState<RiskTier[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setName(editing.name);
      setDescription(editing.description);
      setPriority(editing.priority);
      setEffect(editing.effect);
      setEnabled(editing.enabled ?? true);
      setAgentTags((editing.conditions?.agentTags ?? []).join(", "));
      setAgentNamePattern(editing.conditions?.agentNamePattern ?? "");
      setServerSlugs((editing.conditions?.serverSlugs ?? []).join(", "));
      setToolNamePattern(editing.conditions?.toolNamePattern ?? "");
      setCapabilitiesAny(editing.conditions?.capabilitiesAny ?? []);
      setRiskTiers(editing.conditions?.riskTiers ?? []);
    } else {
      setName("");
      setDescription("");
      setPriority(100);
      setEffect("block");
      setEnabled(true);
      setAgentTags("");
      setAgentNamePattern("");
      setServerSlugs("");
      setToolNamePattern("");
      setCapabilitiesAny([]);
      setRiskTiers([]);
    }
  }, [editing, open]);

  const parsedTags = agentTags
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const parsedSlugs = serverSlugs
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const plainPreview = summarizePolicy({
    effect,
    agentTags: parsedTags,
    agentNamePattern,
    serverSlugs: parsedSlugs,
    toolNamePattern,
    capabilitiesAny,
    riskTiers,
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const payload = {
      name: name.trim(),
      description: description.trim() || plainPreview,
      priority: Number(priority) || 100,
      effect,
      enabled,
      conditions: {
        agentTags: parsedTags.length ? parsedTags : undefined,
        agentNamePattern: agentNamePattern.trim() || undefined,
        serverSlugs: parsedSlugs.length ? parsedSlugs : undefined,
        toolNamePattern: toolNamePattern.trim() || undefined,
        capabilitiesAny: capabilitiesAny.length ? capabilitiesAny : undefined,
        riskTiers: riskTiers.length ? riskTiers : undefined,
      },
    };
    try {
      if (editing) {
        await updateMutation.mutateAsync({ policyId: editing.id, payload });
      } else {
        await createMutation.mutateAsync(payload);
      }
      onClose();
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(`${err.message} (requestId: ${err.requestId})`);
      } else {
        setError(err instanceof Error ? err.message : "Failed to save policy.");
      }
    }
  };

  const pending = createMutation.isPending || updateMutation.isPending;

  return (
    <Modal
      open={open}
      wide
      title={editing ? `Edit Policy: ${editing.name}` : "Create Policy Rule"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="policy-rule-form"
            className="btn btn-primary"
            disabled={pending}
          >
            {pending ? "Saving…" : editing ? "Save Changes" : "Create Policy"}
          </button>
        </>
      }
    >
      <form id="policy-rule-form" className="stack-4" onSubmit={(e) => void handleSubmit(e)}>
        {error ? (
          <div className="callout danger" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="card-raised stack-2">
          <span className="text-xs text-muted" style={{ fontWeight: 600 }}>
            PLAIN-LANGUAGE PREVIEW
          </span>
          <p style={{ fontWeight: 500 }}>{plainPreview}</p>
        </div>

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="pol-name">
              Rule Name *
            </label>
            <input
              id="pol-name"
              className="input"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label className="field-label" htmlFor="pol-priority">
                Priority
              </label>
              <input
                id="pol-priority"
                type="number"
                min={1}
                max={10000}
                className="input mono tabular-nums"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="pol-effect">
                Effect
              </label>
              <select
                id="pol-effect"
                className="select"
                value={effect}
                onChange={(e) => setEffect(e.target.value as Decision)}
              >
                {DECISIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="pol-desc">
            Description
          </label>
          <input
            id="pol-desc"
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short security rationale"
          />
        </div>

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="pol-agent-tags">
              Agent Tags (comma-separated)
            </label>
            <input
              id="pol-agent-tags"
              className="input mono"
              value={agentTags}
              onChange={(e) => setAgentTags(e.target.value)}
              placeholder="finance, prod"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="pol-agent-pattern">
              Agent Name Pattern
            </label>
            <input
              id="pol-agent-pattern"
              className="input mono"
              value={agentNamePattern}
              onChange={(e) => setAgentNamePattern(e.target.value)}
              placeholder="finance.*"
            />
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="pol-server-slugs">
              Server Slugs (comma-separated)
            </label>
            <input
              id="pol-server-slugs"
              className="input mono"
              value={serverSlugs}
              onChange={(e) => setServerSlugs(e.target.value)}
              placeholder="filesystem-mcp"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="pol-tool-pattern">
              Tool Name Pattern
            </label>
            <input
              id="pol-tool-pattern"
              className="input mono"
              value={toolNamePattern}
              onChange={(e) => setToolNamePattern(e.target.value)}
              placeholder="delete_.*"
            />
          </div>
        </div>

        <div className="field">
          <span className="field-label">Capabilities (match any)</span>
          <div className="row-wrap">
            {CAPABILITIES.map((cap) => {
              const active = capabilitiesAny.includes(cap);
              return (
                <button
                  key={cap}
                  type="button"
                  className={`btn btn-sm ${active ? "btn-primary" : ""}`}
                  onClick={() => setCapabilitiesAny((prev) => toggleInArray(prev, cap))}
                >
                  {cap}
                </button>
              );
            })}
          </div>
        </div>

        <div className="field">
          <span className="field-label">Risk Tiers</span>
          <div className="row-wrap">
            {RISK_TIERS.map((tier) => {
              const active = riskTiers.includes(tier);
              return (
                <button
                  key={tier}
                  type="button"
                  className={`btn btn-sm ${active ? "btn-primary" : ""}`}
                  onClick={() => setRiskTiers((prev) => toggleInArray(prev, tier))}
                >
                  {tier.toUpperCase()}
                </button>
              );
            })}
          </div>
        </div>

        <label className="row" style={{ cursor: "pointer" }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>Rule enabled</span>
        </label>
      </form>
    </Modal>
  );
}
