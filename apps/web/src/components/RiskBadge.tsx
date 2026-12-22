import { AlertTriangle, Info, ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import type { RiskTier } from "../lib/api/types";

const CONFIG: Record<
  RiskTier,
  { label: string; className: string; Icon: typeof ShieldCheck }
> = {
  safe: { label: "SAFE", className: "badge-safe", Icon: ShieldCheck },
  low: { label: "LOW", className: "badge-low", Icon: Info },
  medium: { label: "MEDIUM", className: "badge-medium", Icon: AlertTriangle },
  high: { label: "HIGH", className: "badge-high", Icon: ShieldAlert },
  critical: { label: "CRITICAL", className: "badge-critical", Icon: ShieldX },
};

export interface RiskBadgeProps {
  tier: RiskTier;
  score?: number | null;
}

export function RiskBadge({ tier, score }: RiskBadgeProps) {
  const { label, className, Icon } = CONFIG[tier];
  const roundedScore = typeof score === "number" && Number.isFinite(score) ? Math.round(score) : null;
  return (
    <span className={`badge ${className}`} data-risk-tier={tier}>
      <Icon size={12} aria-hidden="true" />
      <span>
        {label}
        {roundedScore !== null ? ` · ${roundedScore}` : ""}
      </span>
    </span>
  );
}
