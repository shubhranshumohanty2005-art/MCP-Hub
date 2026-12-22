/**
 * Pure scanner for invisible Unicode, bidirectional override controls,
 * ASCII/C1 control characters, and common Cyrillic/Greek confusable homoglyphs.
 * Used by HiddenCharRenderer to render untrusted strings safely as React text nodes.
 */

export interface CharSegment {
  kind: "text" | "hidden" | "homoglyph";
  value: string;
  codePoint?: string;
  label?: string;
  index: number;
}

const INVISIBLE_CODEPOINTS: Record<number, string> = {
  0x00ad: "SHY",
  0x034f: "CGJ",
  0x061c: "ALM",
  0x115f: "HJF",
  0x1160: "HJF",
  0x17b4: "KIV",
  0x17b5: "KIV",
  0x180e: "MVS",
  0x200b: "ZWSP",
  0x200c: "ZWNJ",
  0x200d: "ZWJ",
  0x200e: "LRM",
  0x200f: "RLM",
  0x202a: "LRE",
  0x202b: "RLE",
  0x202c: "PDF",
  0x202d: "LRO",
  0x202e: "RLO",
  0x2060: "WJ",
  0x2061: "FA",
  0x2062: "IT",
  0x2063: "IS",
  0x2064: "IP",
  0x2066: "LRI",
  0x2067: "RLI",
  0x2068: "FSI",
  0x2069: "PDI",
  0xfeff: "BOM",
  0xfff9: "IAA",
  0xfffa: "IAS",
  0xfffb: "IAT",
};

// Frequently abused Cyrillic/Greek Latin confusables
const HOMOGLYPH_CONFUSABLES: Record<number, string> = {
  0x0430: "CYR a",
  0x0435: "CYR e",
  0x043e: "CYR o",
  0x0440: "CYR p",
  0x0441: "CYR c",
  0x0443: "CYR y",
  0x0445: "CYR x",
  0x0456: "CYR i",
  0x0458: "CYR j",
  0x0410: "CYR A",
  0x0412: "CYR B",
  0x0415: "CYR E",
  0x041a: "CYR K",
  0x041c: "CYR M",
  0x041d: "CYR H",
  0x041e: "CYR O",
  0x0420: "CYR P",
  0x0421: "CYR C",
  0x0422: "CYR T",
  0x0425: "CYR X",
  0x0391: "GRK A",
  0x0392: "GRK B",
  0x0395: "GRK E",
  0x0397: "GRK H",
  0x0399: "GRK I",
  0x039a: "GRK K",
  0x039c: "GRK M",
  0x039d: "GRK N",
  0x039f: "GRK O",
  0x03a1: "GRK P",
  0x03a4: "GRK T",
  0x03a7: "GRK X",
  0x03bf: "GRK o",
};

export function formatCodePoint(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

function isControlChar(cp: number): boolean {
  // Keep normal newline (0x0A), carriage return (0x0D), and tab (0x09) readable
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return false;
  return cp < 0x20 || (cp >= 0x7f && cp <= 0x9f);
}

export function scanUnicodeSegments(input: string): {
  segments: CharSegment[];
  hiddenCount: number;
  homoglyphCount: number;
} {
  const segments: CharSegment[] = [];
  let buffer = "";
  let bufferStart = 0;
  let hiddenCount = 0;
  let homoglyphCount = 0;

  const flushText = () => {
    if (buffer.length > 0) {
      segments.push({ kind: "text", value: buffer, index: bufferStart });
      buffer = "";
    }
  };

  let i = 0;
  for (const ch of input) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) {
      i += ch.length;
      continue;
    }

    const invisibleName = INVISIBLE_CODEPOINTS[cp];
    if (invisibleName) {
      flushText();
      hiddenCount += 1;
      segments.push({
        kind: "hidden",
        value: ch,
        codePoint: formatCodePoint(cp),
        label: invisibleName,
        index: i,
      });
      i += ch.length;
      bufferStart = i;
      continue;
    }

    if (isControlChar(cp)) {
      flushText();
      hiddenCount += 1;
      segments.push({
        kind: "hidden",
        value: ch,
        codePoint: formatCodePoint(cp),
        label: `CTRL`,
        index: i,
      });
      i += ch.length;
      bufferStart = i;
      continue;
    }

    // Unicode Tag characters block (U+E0000..U+E007F) commonly used in prompt injection smuggling
    if (cp >= 0xe0000 && cp <= 0xe007f) {
      flushText();
      hiddenCount += 1;
      segments.push({
        kind: "hidden",
        value: ch,
        codePoint: formatCodePoint(cp),
        label: "TAG",
        index: i,
      });
      i += ch.length;
      bufferStart = i;
      continue;
    }

    const confusableLabel = HOMOGLYPH_CONFUSABLES[cp];
    if (confusableLabel) {
      flushText();
      homoglyphCount += 1;
      segments.push({
        kind: "homoglyph",
        value: ch,
        codePoint: formatCodePoint(cp),
        label: confusableLabel,
        index: i,
      });
      i += ch.length;
      bufferStart = i;
      continue;
    }

    if (buffer.length === 0) bufferStart = i;
    buffer += ch;
    i += ch.length;
  }

  flushText();
  return { segments, hiddenCount, homoglyphCount };
}
