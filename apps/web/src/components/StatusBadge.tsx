import {
  Activity,
  AlertTriangle,
  Archive,
  Ban,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  ShieldX,
  XCircle,
} from "lucide-react";
import type { ApprovalStatus, ScanStatus, ServerStatus, Severity } from "../lib/api/types";

const SERVER_STATUS_CFG: Record<
  ServerStatus,
  { label: string; className: string; Icon: typeof CheckCircle2 }
> = {
  pending_scan: { label: "PENDING SCAN", className: "badge-low", Icon: Clock },
  scanning: { label: "SCANNING", className: "badge-accent", Icon: Loader2 },
  quarantined: { label: "QUARANTINED", className: "badge-high", Icon: ShieldAlert },
  pending_review: { label: "PENDING REVIEW", className: "badge-medium", Icon: Clock },
  approved: { label: "APPROVED", className: "badge-safe", Icon: ShieldCheck },
  rejected: { label: "REJECTED", className: "badge-critical", Icon: XCircle },
  revoked: { label: "REVOKED", className: "badge-critical", Icon: ShieldOff },
  drift_detected: { label: "DRIFT DETECTED", className: "badge-critical", Icon: AlertTriangle },
  archived: { label: "ARCHIVED", className: "", Icon: Archive },
};

export function ServerStatusBadge({ status }: { status: ServerStatus }) {
  const { label, className, Icon } = SERVER_STATUS_CFG[status];
  return (
    <span className={`badge ${className}`}>
      <Icon size={12} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

const SEVERITY_CFG: Record<Severity, { label: string; className: string; Icon: typeof Info }> = {
  info: { label: "INFO", className: "", Icon: Info },
  low: { label: "LOW", className: "badge-low", Icon: Info },
  medium: { label: "MEDIUM", className: "badge-medium", Icon: AlertTriangle },
  high: { label: "HIGH", className: "badge-high", Icon: ShieldAlert },
  critical: { label: "CRITICAL", className: "badge-critical", Icon: ShieldX },
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  const { label, className, Icon } = SEVERITY_CFG[severity];
  return (
    <span className={`badge ${className}`}>
      <Icon size={12} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

const SCAN_STATUS_CFG: Record<
  ScanStatus,
  { label: string; className: string; Icon: typeof Activity }
> = {
  queued: { label: "QUEUED", className: "badge-low", Icon: Clock },
  running: { label: "RUNNING", className: "badge-accent", Icon: Activity },
  completed: { label: "COMPLETED", className: "badge-safe", Icon: CheckCircle2 },
  failed: { label: "FAILED", className: "badge-critical", Icon: XCircle },
  cancelled: { label: "CANCELLED", className: "", Icon: Ban },
};

export function ScanStatusBadge({ status }: { status: ScanStatus }) {
  const { label, className, Icon } = SCAN_STATUS_CFG[status];
  return (
    <span className={`badge ${className}`}>
      <Icon size={12} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

const APPROVAL_STATUS_CFG: Record<
  ApprovalStatus,
  { label: string; className: string; Icon: typeof Clock }
> = {
  pending: { label: "PENDING", className: "badge-medium", Icon: Clock },
  approved: { label: "APPROVED", className: "badge-safe", Icon: CheckCircle2 },
  denied: { label: "DENIED", className: "badge-critical", Icon: Ban },
  expired: { label: "EXPIRED", className: "", Icon: XCircle },
};

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  const { label, className, Icon } = APPROVAL_STATUS_CFG[status];
  return (
    <span className={`badge ${className}`}>
      <Icon size={12} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
