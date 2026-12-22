import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, FileCode2, GitBranch, Loader2 } from "lucide-react";
import { Modal } from "../../components/Modal";
import { RiskBadge } from "../../components/RiskBadge";
import { ScanStatusBadge } from "../../components/StatusBadge";
import { useImportServer } from "../../lib/api/hooks";
import { ApiError } from "../../lib/api/client";
import { useHubEvents } from "../../hooks/useHubEvents";
import type { TransportType } from "../../lib/api/types";

export function AddServerWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const importMutation = useImportServer();
  const { scanProgressById } = useHubEvents();

  const [sourceType, setSourceType] = useState<"git" | "manifest">("git");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const [transport, setTransport] = useState<TransportType>("stdio");
  const [sourceUrl, setSourceUrl] = useState("");
  const [upstreamUrl, setUpstreamUrl] = useState("");
  const [tags, setTags] = useState("");
  const [manifestJson, setManifestJson] = useState('{\n  "tools": []\n}');
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ serverId: string; scanId: string; name: string } | null>(
    null,
  );

  const liveScan = created ? scanProgressById.get(created.scanId) : undefined;

  const resetAndClose = () => {
    setFormError(null);
    setCreated(null);
    setName("");
    setSlug("");
    setDescription("");
    setSourceUrl("");
    setUpstreamUrl("");
    setTags("");
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (name.trim().length < 2) {
      setFormError("Server name must be at least 2 characters.");
      return;
    }

    let parsedManifest: Record<string, unknown> | undefined;
    if (sourceType === "manifest") {
      try {
        const obj = JSON.parse(manifestJson) as unknown;
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
          setFormError("Manifest JSON must be an object.");
          return;
        }
        parsedManifest = obj as Record<string, unknown>;
      } catch {
        setFormError("Manifest contains invalid JSON.");
        return;
      }
    } else if (!sourceUrl.trim()) {
      setFormError("Enter a Git repository URL to import.");
      return;
    }

    if (transport === "streamable_http" && !upstreamUrl.trim()) {
      setFormError("Enter an upstream HTTP URL for streamable_http transport.");
      return;
    }

    try {
      const result = await importMutation.mutateAsync({
        name: name.trim(),
        slug: slug.trim() || undefined,
        description: description.trim() || undefined,
        sourceType,
        sourceUrl: sourceType === "git" ? sourceUrl.trim() : undefined,
        manifest: parsedManifest,
        version: version.trim() || "1.0.0",
        transport,
        upstreamUrl: transport === "streamable_http" ? upstreamUrl.trim() : undefined,
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setCreated({
        serverId: result.server.id,
        scanId: result.scan.id,
        name: result.server.name,
      });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setFormError(`${err.message} (requestId: ${err.requestId})`);
      } else {
        setFormError(err instanceof Error ? err.message : "Failed to import server.");
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      wide
      title={created ? "Live Security Scan Progress" : "Register & Scan MCP Server"}
      footer={
        created ? (
          <>
            <button type="button" className="btn" onClick={resetAndClose}>
              Close
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const target = `/app/servers/${created.serverId}`;
                resetAndClose();
                navigate(target);
              }}
            >
              Open Server Detail
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn" onClick={resetAndClose}>
              Cancel
            </button>
            <button
              type="submit"
              form="add-server-form"
              className="btn btn-primary"
              disabled={importMutation.isPending}
            >
              {importMutation.isPending ? (
                <>
                  <Loader2 size={14} aria-hidden="true" />
                  Submitting…
                </>
              ) : (
                "Import & Queue Scan"
              )}
            </button>
          </>
        )
      }
    >
      {created ? (
        <div className="stack-4" aria-live="polite">
          <div className="callout success">
            <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <div>
              <strong>{created.name}</strong> has been registered in quarantine and queued for
              automated scanning.
            </div>
          </div>

          <div className="card-raised stack-3">
            <div className="row-between">
              <div className="row">
                <span style={{ fontWeight: 600 }}>Scan ID:</span>
                <code className="text-mono-sm text-muted">{created.scanId}</code>
              </div>
              <ScanStatusBadge status={liveScan?.status ?? "queued"} />
            </div>

            <div
              className="progress-track"
              role="progressbar"
              aria-valuenow={liveScan?.progress ?? 5}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="progress-fill"
                style={{ width: `${Math.max(4, liveScan?.progress ?? 5)}%` }}
              />
            </div>

            <div className="row-between text-xs text-muted">
              <span>
                Stage: <strong className="mono">{liveScan?.stage ?? "awaiting worker"}</strong>
              </span>
              <span className="tabular-nums">{liveScan?.progress ?? 0}%</span>
            </div>

            {liveScan?.message ? <p className="text-xs text-muted">{liveScan.message}</p> : null}

            {liveScan?.riskTier ? (
              <div className="row">
                <span className="text-xs text-muted">Computed Risk:</span>
                <RiskBadge tier={liveScan.riskTier} score={liveScan.riskScore} />
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <form id="add-server-form" className="stack-4" onSubmit={(e) => void handleSubmit(e)}>
          {formError ? (
            <div className="callout danger" role="alert">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>{formError}</span>
            </div>
          ) : null}

          <div className="segmented" role="group" aria-label="Import source type">
            <button
              type="button"
              className={`segmented-btn ${sourceType === "git" ? "active" : ""}`}
              onClick={() => setSourceType("git")}
            >
              <GitBranch size={13} aria-hidden="true" />
              Git URL
            </button>
            <button
              type="button"
              className={`segmented-btn ${sourceType === "manifest" ? "active" : ""}`}
              onClick={() => setSourceType("manifest")}
            >
              <FileCode2 size={13} aria-hidden="true" />
              JSON Manifest
            </button>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label" htmlFor="srv-name">
                Server Name *
              </label>
              <input
                id="srv-name"
                className="input"
                placeholder="Filesystem MCP"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="srv-slug">
                Slug (optional)
              </label>
              <input
                id="srv-slug"
                className="input mono"
                placeholder="filesystem-mcp"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label" htmlFor="srv-version">
                Version
              </label>
              <input
                id="srv-version"
                className="input mono"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="srv-transport">
                Transport *
              </label>
              <select
                id="srv-transport"
                className="select"
                value={transport}
                onChange={(e) => setTransport(e.target.value as TransportType)}
              >
                <option value="stdio">stdio (Docker SandboxRunner)</option>
                <option value="streamable_http">streamable_http</option>
              </select>
            </div>
          </div>

          {sourceType === "git" ? (
            <div className="field">
              <label className="field-label" htmlFor="srv-url">
                Git Repository URL *
              </label>
              <input
                id="srv-url"
                type="url"
                className="input mono"
                placeholder="https://github.com/org/mcp-server.git"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
              />
              <span className="field-hint">
                SSRF-protected: private IPs, loopback, and metadata endpoints are rejected by the
                API.
              </span>
            </div>
          ) : (
            <div className="field">
              <label className="field-label" htmlFor="srv-manifest">
                Manifest JSON *
              </label>
              <textarea
                id="srv-manifest"
                className="textarea mono"
                style={{ minHeight: 140 }}
                value={manifestJson}
                onChange={(e) => setManifestJson(e.target.value)}
              />
            </div>
          )}

          {transport === "streamable_http" ? (
            <div className="field">
              <label className="field-label" htmlFor="srv-upstream">
                Upstream HTTP URL *
              </label>
              <input
                id="srv-upstream"
                type="url"
                className="input mono"
                placeholder="https://mcp.example.com/mcp"
                value={upstreamUrl}
                onChange={(e) => setUpstreamUrl(e.target.value)}
              />
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="srv-desc">
              Description
            </label>
            <textarea
              id="srv-desc"
              className="textarea"
              placeholder="Briefly describe the server's intended purpose and permissions."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="srv-tags">
              Tags (comma-separated)
            </label>
            <input
              id="srv-tags"
              className="input"
              placeholder="productivity, internal"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
            />
          </div>
        </form>
      )}
    </Modal>
  );
}
