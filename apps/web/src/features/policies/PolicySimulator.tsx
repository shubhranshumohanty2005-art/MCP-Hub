import { useState, type FormEvent } from "react";
import { AlertTriangle, Play } from "lucide-react";
import { useTestPolicy } from "../../lib/api/hooks";
import { ApiError } from "../../lib/api/client";
import { CAPABILITIES, RISK_TIERS, type Capability, type RiskTier } from "../../lib/api/types";
import { DecisionBadge } from "../../components/DecisionBadge";

export function PolicySimulator() {
  const testMutation = useTestPolicy();
  const [agentName, setAgentName] = useState("finance-assistant");
  const [agentTags, setAgentTags] = useState("finance");
  const [serverSlug, setServerSlug] = useState("http-fetcher");
  const [toolName, setToolName] = useState("fetch_url");
  const [capabilities, setCapabilities] = useState<Capability[]>(["network"]);
  const [riskTier, setRiskTier] = useState<RiskTier>("low");
  const [argsJson, setArgsJson] = useState('{\n  "url": "https://example.com"\n}');
  const [error, setError] = useState<string | null>(null);

  const toggleCap = (cap: Capability) => {
    setCapabilities((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap],
    );
  };

  const handleSimulate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    let parsedArgs: Record<string, unknown> | undefined;
    if (argsJson.trim()) {
      try {
        const obj = JSON.parse(argsJson) as unknown;
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
          setError("Arguments JSON must be an object.");
          return;
        }
        parsedArgs = obj as Record<string, unknown>;
      } catch {
        setError("Arguments contain invalid JSON.");
        return;
      }
    }
    try {
      await testMutation.mutateAsync({
        agentName: agentName.trim(),
        agentTags: agentTags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        serverSlug: serverSlug.trim(),
        toolName: toolName.trim(),
        capabilities,
        riskTier,
        arguments: parsedArgs,
      });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(`${err.message} (requestId: ${err.requestId})`);
      } else {
        setError(err instanceof Error ? err.message : "Simulation failed.");
      }
    }
  };

  return (
    <div className="card stack-4">
      <div>
        <h2 className="section-title">Live Policy Simulator</h2>
        <p className="text-xs text-muted">
          Dry-run a tool call against active policies via{" "}
          <code className="mono">POST /api/v1/policies/test</code>.
        </p>
      </div>

      <form className="stack-3" onSubmit={(e) => void handleSimulate(e)}>
        {error ? (
          <div className="callout danger" role="alert">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="sim-agent">
              Agent Name
            </label>
            <input
              id="sim-agent"
              className="input mono"
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="sim-tags">
              Agent Tags
            </label>
            <input
              id="sim-tags"
              className="input mono"
              value={agentTags}
              onChange={(e) => setAgentTags(e.target.value)}
            />
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="sim-server">
              Server Slug
            </label>
            <input
              id="sim-server"
              className="input mono"
              value={serverSlug}
              onChange={(e) => setServerSlug(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="sim-tool">
              Tool Name
            </label>
            <input
              id="sim-tool"
              className="input mono"
              value={toolName}
              onChange={(e) => setToolName(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <span className="field-label">Capabilities</span>
            <div className="row-wrap">
              {CAPABILITIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`btn btn-sm ${capabilities.includes(c) ? "btn-primary" : ""}`}
                  onClick={() => toggleCap(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="sim-risk">
              Risk Tier
            </label>
            <select
              id="sim-risk"
              className="select"
              value={riskTier}
              onChange={(e) => setRiskTier(e.target.value as RiskTier)}
            >
              {RISK_TIERS.map((r) => (
                <option key={r} value={r}>
                  {r.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="sim-args">
            Arguments JSON
          </label>
          <textarea
            id="sim-args"
            className="textarea mono"
            style={{ minHeight: 84 }}
            value={argsJson}
            onChange={(e) => setArgsJson(e.target.value)}
          />
        </div>

        <div>
          <button type="submit" className="btn btn-primary" disabled={testMutation.isPending}>
            <Play size={14} aria-hidden="true" />
            {testMutation.isPending ? "Evaluating…" : "Run Simulation"}
          </button>
        </div>
      </form>

      {testMutation.data ? (
        <div className="card-raised stack-2" data-testid="simulation-result">
          <div className="row-between">
            <DecisionBadge decision={testMutation.data.decision} />
            <span className="text-xs mono text-muted">Rule: {testMutation.data.ruleId}</span>
          </div>
          <div style={{ fontWeight: 600 }}>{testMutation.data.ruleName}</div>
          <p className="text-xs text-muted">{testMutation.data.reason}</p>
        </div>
      ) : null}
    </div>
  );
}
