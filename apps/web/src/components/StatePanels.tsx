import type { ReactNode } from "react";
import { AlertTriangle, Inbox, Lock, RefreshCw } from "lucide-react";
import { ApiError } from "../lib/api/client";
import { formatRequiredRole, type Role } from "../lib/roles";

export function LoadingSkeleton({
  rows = 5,
  variant = "table",
}: {
  rows?: number;
  variant?: "table" | "cards" | "dashboard";
}) {
  if (variant === "dashboard") {
    return (
      <div className="stack-4" aria-busy="true" aria-label="Loading dashboard">
        <div className="grid-kpi">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card stack-2">
              <div className="skeleton" style={{ height: 12, width: "45%" }} />
              <div className="skeleton" style={{ height: 30, width: "35%" }} />
              <div className="skeleton" style={{ height: 12, width: "65%" }} />
            </div>
          ))}
        </div>
        <div className="grid-2">
          <div className="card">
            <div className="skeleton" style={{ height: 220, width: "100%" }} />
          </div>
          <div className="card">
            <div className="skeleton" style={{ height: 220, width: "100%" }} />
          </div>
        </div>
      </div>
    );
  }

  if (variant === "cards") {
    return (
      <div className="grid-3" aria-busy="true" aria-label="Loading items">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="card stack-3">
            <div className="skeleton" style={{ height: 16, width: "60%" }} />
            <div className="skeleton" style={{ height: 12, width: "90%" }} />
            <div className="skeleton" style={{ height: 12, width: "40%" }} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="card stack-3" aria-busy="true" aria-label="Loading table">
      <div className="skeleton" style={{ height: 28, width: "100%" }} />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: 38, width: "100%" }} />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="state-panel">
      <div className="state-panel-icon" aria-hidden="true">
        {icon ?? <Inbox size={18} />}
      </div>
      <h3 className="section-title">{title}</h3>
      <p className="text-muted" style={{ maxWidth: 440 }}>
        {description}
      </p>
      {action ? <div style={{ marginTop: 4 }}>{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = "Unable to load data",
  error,
  onRetry,
}: {
  title?: string;
  error: unknown;
  onRetry?: () => void;
}) {
  const apiErr = error instanceof ApiError ? error : null;
  const message =
    apiErr?.message ??
    (error instanceof Error
      ? error.message
      : "An unexpected error occurred while contacting the API.");
  const requestId = apiErr?.requestId ?? null;

  return (
    <div className="state-panel" role="alert">
      <div
        className="state-panel-icon"
        style={{
          color: "var(--risk-critical)",
          borderColor: "var(--risk-critical-border)",
          background: "var(--risk-critical-bg)",
        }}
        aria-hidden="true"
      >
        <AlertTriangle size={18} />
      </div>
      <h3 className="section-title">{title}</h3>
      <p className="text-muted" style={{ maxWidth: 500 }}>
        {message}
      </p>
      {requestId ? (
        <span className="chip-hash" style={{ cursor: "default" }}>
          requestId: {requestId}
        </span>
      ) : null}
      {onRetry ? (
        <button type="button" className="btn" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" />
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function PermissionDenied({
  requiredRole,
  currentRole,
  message,
}: {
  requiredRole: Role | Role[];
  currentRole?: Role | null;
  message?: string;
}) {
  return (
    <div className="state-panel" role="alert" data-testid="permission-denied">
      <div
        className="state-panel-icon"
        style={{
          color: "var(--risk-medium)",
          borderColor: "var(--risk-medium-border)",
          background: "var(--risk-medium-bg)",
        }}
        aria-hidden="true"
      >
        <Lock size={18} />
      </div>
      <h3 className="section-title">Permission Denied</h3>
      <p className="text-muted" style={{ maxWidth: 460 }}>
        {message ??
          `This action requires role: ${formatRequiredRole(requiredRole)}.${currentRole ? ` Your current role is ${currentRole}.` : ""}`}
      </p>
      <span className="badge badge-medium">
        <Lock size={11} aria-hidden="true" />
        Required: {formatRequiredRole(requiredRole)}
      </span>
    </div>
  );
}
