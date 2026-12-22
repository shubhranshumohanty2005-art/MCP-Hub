import { Eye, Globe, Pencil, Trash2 } from "lucide-react";
import type { Capability } from "../lib/api/types";

const CAP_CFG: Record<Capability, { label: string; className: string; Icon: typeof Eye }> = {
  read: { label: "read", className: "", Icon: Eye },
  write: { label: "write", className: "badge-low", Icon: Pencil },
  network: { label: "network", className: "badge-medium", Icon: Globe },
  destructive: { label: "destructive", className: "badge-critical", Icon: Trash2 },
};

export function CapabilityChip({ capability }: { capability: Capability }) {
  const { label, className, Icon } = CAP_CFG[capability];
  return (
    <span className={`badge ${className}`}>
      <Icon size={11} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
