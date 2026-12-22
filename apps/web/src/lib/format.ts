export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatShortTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatRelativeTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
  if (Math.abs(diffSec) < 10) return "just now";
  if (diffSec > 0 && diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin > 0 && diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr > 0 && diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay > 0 && diffDay < 30) return `${diffDay}d ago`;
  return d.toLocaleDateString();
}

export function formatCountdown(expiresAt: string, nowMs: number = Date.now()): {
  label: string;
  expired: boolean;
  remainingSec: number;
} {
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return { label: "—", expired: true, remainingSec: 0 };
  const remainingSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (remainingSec <= 0) return { label: "Expired", expired: true, remainingSec: 0 };
  const m = Math.floor(remainingSec / 60);
  const s = remainingSec % 60;
  return {
    label: `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`,
    expired: false,
    remainingSec,
  };
}

export function truncateHash(hash: string | null | undefined): string {
  if (!hash) return "—";
  const clean = hash.replace(/^sha256:/i, "");
  if (clean.length <= 12) return hash;
  return `${hash.startsWith("sha256:") ? "sha256:" : ""}${clean.slice(0, 6)}…${clean.slice(-4)}`;
}

/**
 * Only allows http/https URLs for external links to prevent javascript: XSS vectors.
 */
export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function formatCsvSafe(text: string): string {
  return text.replace(/_/g, " ");
}
