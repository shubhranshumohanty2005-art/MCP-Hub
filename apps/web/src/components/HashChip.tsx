import { useState } from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { truncateHash } from "../lib/format";

export interface HashChipProps {
  hash: string | null | undefined;
  mismatch?: boolean;
  label?: string;
}

export function HashChip({ hash, mismatch = false, label }: HashChipProps) {
  const [copied, setCopied] = useState(false);

  if (!hash) {
    return <span className="text-muted text-mono-sm">—</span>;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <button
      type="button"
      className={`chip-hash ${mismatch ? "mismatch" : ""}`}
      onClick={() => void handleCopy()}
      title={mismatch ? `Hash mismatch: ${hash}` : `Click to copy: ${hash}`}
      aria-label={label ? `Copy ${label} hash` : "Copy SHA-256 hash"}
    >
      {mismatch ? <AlertTriangle size={11} aria-hidden="true" /> : null}
      <span>{truncateHash(hash)}</span>
      {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
    </button>
  );
}
