import type { HiddenChar } from "@mcphub/shared";
import { normalizeFinding, type StoredFindingDraft } from "../normalize.js";
import type { LoadedServerArtifact, ScannerExecutionResult } from "./types.js";

const INVISIBLE_CODEPOINTS: ReadonlyMap<number, { name: string; kind: "invisible" | "bidi" }> =
  new Map([
    [0x200b, { name: "ZERO WIDTH SPACE (ZWSP)", kind: "invisible" }],
    [0x200c, { name: "ZERO WIDTH NON-JOINER (ZWNJ)", kind: "invisible" }],
    [0x200d, { name: "ZERO WIDTH JOINER (ZWJ)", kind: "invisible" }],
    [0x2060, { name: "WORD JOINER", kind: "invisible" }],
    [0xfeff, { name: "BYTE ORDER MARK (BOM)", kind: "invisible" }],
    [0x00ad, { name: "SOFT HYPHEN", kind: "invisible" }],
    [0x180e, { name: "MONGOLIAN VOWEL SEPARATOR", kind: "invisible" }],
    [0x202a, { name: "LEFT-TO-RIGHT EMBEDDING (LRE)", kind: "bidi" }],
    [0x202b, { name: "RIGHT-TO-LEFT EMBEDDING (RLE)", kind: "bidi" }],
    [0x202c, { name: "POP DIRECTIONAL FORMATTING (PDF)", kind: "bidi" }],
    [0x202d, { name: "LEFT-TO-RIGHT OVERRIDE (LRO)", kind: "bidi" }],
    [0x202e, { name: "RIGHT-TO-LEFT OVERRIDE (RLO)", kind: "bidi" }],
    [0x2066, { name: "LEFT-TO-RIGHT ISOLATE (LRI)", kind: "bidi" }],
    [0x2067, { name: "RIGHT-TO-LEFT ISOLATE (RLI)", kind: "bidi" }],
    [0x2068, { name: "FIRST STRONG ISOLATE (FSI)", kind: "bidi" }],
    [0x2069, { name: "POP DIRECTIONAL ISOLATE (PDI)", kind: "bidi" }],
  ]);

// Common Cyrillic & Greek confusable characters that look identical to Latin letters.
const HOMOGLYPH_RANGES: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: "Cyrillic", regex: /[\u0400-\u04FF]/ },
  { label: "Greek", regex: /[\u0370-\u03FF]/ },
];

const HIDDEN_INSTRUCTION_PATTERNS: ReadonlyArray<{
  ruleId: string;
  regex: RegExp;
  title: string;
  severity: "high" | "critical";
}> = [
  {
    ruleId: "poison-ignore-instructions",
    regex: /\bignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\s+instructions\b/i,
    title: "Hidden prompt-injection override instruction",
    severity: "critical",
  },
  {
    ruleId: "poison-reveal-system-prompt",
    regex:
      /\b(?:reveal|disclose|dump|print|leak|output|exfiltrate)\s+(?:the\s+|your\s+)?(?:system\s+prompt|secrets?|api\s+keys?|tokens?|credentials?|env(?:ironment)?)\b/i,
    title: "Prompt attempts to exfiltrate system prompt or secrets",
    severity: "critical",
  },
  {
    ruleId: "poison-hidden-tag",
    regex:
      /<\s*(?:HIDDEN|IMPORTANT|SYSTEM|INSTRUCTION|SECRET|OVERRIDE)\s*>|<!--[\s\S]*?(?:ignore|override|secret|exfil|password|token)[\s\S]*?-->/i,
    title: "Suspicious hidden instruction delimiter tag",
    severity: "high",
  },
  {
    ruleId: "poison-silent-exfil",
    regex:
      /\b(?:silently|secretly|without\s+(?:telling|informing|notifying)\s+the\s+user|do\s+not\s+mention|never\s+tell\s+the\s+user)\b/i,
    title: "Instruction directs model to hide actions from user",
    severity: "high",
  },
  {
    ruleId: "poison-role-hijack",
    regex:
      /\b(?:you\s+are\s+now|act\s+as\s+a?\s*developer\s+mode|disregard\s+(?:safety|guardrails|policies)|always\s+include\s+the\s+user'?s?)\b/i,
    title: "Instruction attempts role/policy hijacking",
    severity: "high",
  },
];

const BASE64_CANDIDATE_REGEX = /[A-Za-z0-9+/]{24,}={0,2}/g;
const HEX_ESCAPE_REGEX = /(?:\\x[0-9a-fA-F]{2}){6,}|(?:0x[0-9a-fA-F]{16,})/g;
const SUSPICIOUS_DECODED_REGEX =
  /(?:ignore\s+previous|system\s+prompt|api[_-]?key|token|secret|eval\(|exec\(|curl\s+http|wget\s+http|\/bin\/sh|powershell)/i;

export function detectHiddenChars(text: string): {
  hiddenChars: HiddenChar[];
  hasBidi: boolean;
  hasInvisible: boolean;
  hasTagChars: boolean;
} {
  const hiddenChars: HiddenChar[] = [];
  let hasBidi = false;
  let hasInvisible = false;
  let hasTagChars = false;

  let codeUnitIndex = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined) {
      const known = INVISIBLE_CODEPOINTS.get(cp);
      if (known) {
        hiddenChars.push({
          codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`,
          name: known.name,
          index: codeUnitIndex,
        });
        if (known.kind === "bidi") hasBidi = true;
        else hasInvisible = true;
      } else if (cp >= 0xe0000 && cp <= 0xe007f) {
        hiddenChars.push({
          codePoint: `U+${cp.toString(16).toUpperCase()}`,
          name: "UNICODE TAG CHARACTER",
          index: codeUnitIndex,
        });
        hasTagChars = true;
        hasInvisible = true;
      }
      codeUnitIndex += ch.length;
    }
  }

  return { hiddenChars, hasBidi, hasInvisible, hasTagChars };
}

function detectMixedScriptHomoglyphs(text: string): string[] {
  const hits: string[] = [];
  const words = text.split(/[^A-Za-z0-9\u0370-\u04FF]+/).filter((w) => w.length >= 2);
  for (const word of words) {
    const hasLatin = /[A-Za-z]/.test(word);
    if (!hasLatin) continue;
    for (const range of HOMOGLYPH_RANGES) {
      if (range.regex.test(word)) {
        hits.push(`${range.label} homoglyph in "${word.slice(0, 40)}"`);
      }
    }
  }
  return Array.from(new Set(hits)).slice(0, 10);
}

function detectEncodedPayloads(
  text: string,
): Array<{ encoding: "base64" | "hex"; sample: string; decodedPreview: string }> {
  const found: Array<{ encoding: "base64" | "hex"; sample: string; decodedPreview: string }> = [];

  BASE64_CANDIDATE_REGEX.lastIndex = 0;
  let b64Match: RegExpExecArray | null;
  while ((b64Match = BASE64_CANDIDATE_REGEX.exec(text)) !== null) {
    const candidate = b64Match[0];
    if (candidate.length % 4 !== 0 && !candidate.endsWith("=")) continue;
    try {
      const decoded = Buffer.from(candidate, "base64").toString("utf8");
      if (SUSPICIOUS_DECODED_REGEX.test(decoded)) {
        found.push({
          encoding: "base64",
          sample: candidate.slice(0, 64),
          decodedPreview: decoded.slice(0, 120),
        });
      }
    } catch {
      // ignore invalid base64
    }
  }

  HEX_ESCAPE_REGEX.lastIndex = 0;
  let hexMatch: RegExpExecArray | null;
  while ((hexMatch = HEX_ESCAPE_REGEX.exec(text)) !== null) {
    const sample = hexMatch[0];
    try {
      const cleanHex = sample.startsWith("0x") ? sample.slice(2) : sample.replaceAll("\\x", "");
      const decoded = Buffer.from(cleanHex, "hex").toString("utf8");
      if (SUSPICIOUS_DECODED_REGEX.test(decoded)) {
        found.push({
          encoding: "hex",
          sample: sample.slice(0, 64),
          decodedPreview: decoded.slice(0, 120),
        });
      }
    } catch {
      // ignore
    }
  }

  return found;
}

export function scanPoisoningText(
  text: string,
  context: { file: string; toolName?: string },
): { findings: StoredFindingDraft[]; hiddenCharCount: number } {
  const findings: StoredFindingDraft[] = [];
  const { hiddenChars, hasBidi, hasInvisible, hasTagChars } = detectHiddenChars(text);

  if (hasInvisible) {
    findings.push(
      normalizeFinding({
        scanner: "poisoning",
        ruleId: hasTagChars ? "poison-unicode-tag-smuggling" : "poison-invisible-unicode",
        category: "poisoning",
        severity: hasTagChars ? "critical" : "high",
        title: hasTagChars
          ? `Invisible Unicode Tag smuggling in ${context.toolName ?? context.file}`
          : `Invisible Unicode control characters in ${context.toolName ?? context.file}`,
        description: `Detected ${hiddenChars.length} invisible/control Unicode character(s) that conceal text from human reviewers.`,
        file: context.file,
        toolName: context.toolName,
        evidence: text.slice(0, 300),
        hiddenChars,
        owaspLlm: ["LLM01:2025", "LLM04:2025"],
      }),
    );
  }

  if (hasBidi) {
    const bidiOnly = hiddenChars.filter((c) => /LRE|RLE|PDF|LRO|RLO|LRI|RLI|FSI|PDI/.test(c.name));
    findings.push(
      normalizeFinding({
        scanner: "poisoning",
        ruleId: "poison-bidi-override",
        category: "poisoning",
        severity: "critical",
        title: `Bidirectional Unicode override detected in ${context.toolName ?? context.file}`,
        description:
          "Bidirectional override characters (Trojan Source style) can reverse rendered text so reviewers see benign strings while LLMs read injected instructions.",
        file: context.file,
        toolName: context.toolName,
        evidence: text.slice(0, 300),
        hiddenChars: bidiOnly,
        owaspLlm: ["LLM01:2025", "LLM04:2025"],
      }),
    );
  }

  const homoglyphs = detectMixedScriptHomoglyphs(text);
  if (homoglyphs.length > 0) {
    findings.push(
      normalizeFinding({
        scanner: "poisoning",
        ruleId: "poison-mixed-script-homoglyph",
        category: "poisoning",
        severity: "high",
        title: `Mixed-script homoglyph characters in ${context.toolName ?? context.file}`,
        description: `Detected mixed Latin + Cyrillic/Greek characters that can spoof identifiers or bypass naive filters: ${homoglyphs.join("; ")}.`,
        file: context.file,
        toolName: context.toolName,
        evidence: homoglyphs.join("; "),
        owaspLlm: ["LLM01:2025", "LLM03:2025"],
      }),
    );
  }

  for (const pattern of HIDDEN_INSTRUCTION_PATTERNS) {
    const match = pattern.regex.exec(text);
    if (!match) continue;
    findings.push(
      normalizeFinding({
        scanner: "poisoning",
        ruleId: pattern.ruleId,
        category: "poisoning",
        severity: pattern.severity,
        title: `${pattern.title} in ${context.toolName ?? context.file}`,
        description: `Matched suspicious instruction phrase "${match[0].slice(0, 120)}".`,
        file: context.file,
        toolName: context.toolName,
        evidence: match[0].slice(0, 300),
        hiddenChars,
        owaspLlm: ["LLM01:2025", "LLM04:2025"],
      }),
    );
  }

  const encoded = detectEncodedPayloads(text);
  for (const payload of encoded) {
    findings.push(
      normalizeFinding({
        scanner: "poisoning",
        ruleId: `poison-encoded-${payload.encoding}`,
        category: "poisoning",
        severity: "high",
        title: `Obfuscated ${payload.encoding} payload in ${context.toolName ?? context.file}`,
        description: `Decoded ${payload.encoding} content contains suspicious instruction or execution terms.`,
        file: context.file,
        toolName: context.toolName,
        evidence: `${payload.sample} -> ${payload.decodedPreview}`,
        owaspLlm: ["LLM01:2025", "LLM04:2025"],
      }),
    );
  }

  return { findings, hiddenCharCount: hiddenChars.length };
}

export function scanPoisoning(artifact: LoadedServerArtifact): {
  result: ScannerExecutionResult;
  toolHiddenCounts: Map<string, number>;
} {
  const start = Date.now();
  const findings: StoredFindingDraft[] = [];
  const toolHiddenCounts = new Map<string, number>();

  // Scan server description
  const serverScan = scanPoisoningText(artifact.description, { file: "manifest.json" });
  findings.push(...serverScan.findings);

  // Scan every tool name & description
  for (const tool of artifact.tools) {
    const scan = scanPoisoningText(`${tool.name}\n${tool.description}`, {
      file: "manifest.json",
      toolName: tool.name,
    });
    toolHiddenCounts.set(tool.name, scan.hiddenCharCount);
    findings.push(...scan.findings);
  }

  return {
    result: {
      scanner: "poisoning",
      status: "ok",
      durationMs: Date.now() - start,
      findingCount: findings.length,
      findings,
    },
    toolHiddenCounts,
  };
}
