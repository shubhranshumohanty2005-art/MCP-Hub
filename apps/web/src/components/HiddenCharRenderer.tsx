import { useMemo } from "react";
import { scanUnicodeSegments } from "../lib/unicode";

export interface HiddenCharRendererProps {
  text: string;
  className?: string;
  showSummary?: boolean;
}

/**
 * XSS-safe renderer for untrusted tool descriptions, findings, and evidence.
 * Strictly renders React text nodes — NEVER uses dangerouslySetInnerHTML.
 * Highlights invisible Unicode, bidi overrides, control characters, and homoglyphs
 * as explicit inline pill tokens (e.g. `[U+202E RLO]`).
 */
export function HiddenCharRenderer({
  text,
  className = "",
  showSummary = false,
}: HiddenCharRendererProps) {
  const { segments, hiddenCount, homoglyphCount } = useMemo(
    () => scanUnicodeSegments(text),
    [text],
  );

  return (
    <div className={className}>
      {showSummary && (hiddenCount > 0 || homoglyphCount > 0) ? (
        <div className="row-wrap" style={{ marginBottom: 6 }}>
          {hiddenCount > 0 ? (
            <span className="badge badge-critical" data-testid="hidden-char-summary">
              {hiddenCount} hidden Unicode {hiddenCount === 1 ? "char" : "chars"}
            </span>
          ) : null}
          {homoglyphCount > 0 ? (
            <span className="badge badge-medium" data-testid="homoglyph-summary">
              {homoglyphCount} {homoglyphCount === 1 ? "homoglyph" : "homoglyphs"}
            </span>
          ) : null}
        </div>
      ) : null}
      <span className="hidden-char-text">
        {segments.map((seg) => {
          if (seg.kind === "text") {
            return <span key={`t-${seg.index}`}>{seg.value}</span>;
          }
          if (seg.kind === "hidden") {
            return (
              <span
                key={`h-${seg.index}`}
                className="hidden-char-token"
                data-codepoint={seg.codePoint}
                title={`Invisible/control character at index ${seg.index}: ${seg.codePoint} (${seg.label})`}
              >
                [{seg.codePoint} {seg.label}]
              </span>
            );
          }
          return (
            <span
              key={`g-${seg.index}`}
              className="hidden-char-token homoglyph"
              data-codepoint={seg.codePoint}
              title={`Potential homoglyph at index ${seg.index}: ${seg.codePoint} (${seg.label})`}
            >
              {seg.value} [{seg.codePoint} {seg.label}]
            </span>
          );
        })}
      </span>
    </div>
  );
}
