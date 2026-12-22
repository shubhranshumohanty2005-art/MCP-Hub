import { Ban, CheckCircle2, Clock } from "lucide-react";
import type { Decision } from "../lib/api/types";

const CONFIG: Record<
  Decision,
  { label: string; className: string; Icon: typeof CheckCircle2 }
> = {
  allow: { label: "ALLOW", className: "badge-safe", Icon: CheckCircle2 },
  needs_approval: { label: "NEEDS_APPROVAL", className: "badge-medium", Icon: Clock },
  block: { label: "BLOCK", className: "badge-critical", Icon: Ban },
};

export function DecisionBadge({ decision }: { decision: Decision }) {
  const { label, className, Icon } = CONFIG[decision];
  return (
    <span className={`badge ${className}`} data-decision={decision}>
      <Icon size={12} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
