export const MAX_REGEX_LENGTH = 256;
export const MAX_REGEX_INPUT_LENGTH = 8192;

export class PolicyRegexError extends Error {
  public readonly pattern: string;
  constructor(message: string, pattern: string) {
    super(message);
    this.name = "PolicyRegexError";
    this.pattern = pattern;
  }
}

/**
 * Checks whether a regex source contains constructs commonly associated with
 * catastrophic backtracking (ReDoS). Fails conservatively on ambiguous patterns.
 */
function assertSafeRegexSource(source: string, rawPattern: string): void {
  if (source.length === 0) {
    throw new PolicyRegexError("Empty regex pattern is not allowed", rawPattern);
  }
  if (rawPattern.length > MAX_REGEX_LENGTH) {
    throw new PolicyRegexError(`Regex exceeds maximum length of ${MAX_REGEX_LENGTH}`, rawPattern);
  }
  // Reject backreferences which can trigger exponential backtracking
  if (/\\[1-9]/.test(source)) {
    throw new PolicyRegexError("Regex backreferences are not permitted", rawPattern);
  }
  // Reject unsupported inline flags or lookbehind assertions
  if (/\(\?[=!<a-zA-Z]/.test(source)) {
    throw new PolicyRegexError("Unsupported inline regex group construct", rawPattern);
  }

  // Track group stack to detect nested quantifiers and quantified alternations
  interface GroupFrame {
    hasQuantifier: boolean;
    hasAlternation: boolean;
  }
  const stack: GroupFrame[] = [];
  let inCharClass = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "\\") {
      i += 1; // skip escaped char
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      // Allow non-capturing (?:...)
      if (source[i + 1] === "?" && source[i + 2] === ":") {
        i += 2;
      }
      stack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === "|") {
      const top = stack[stack.length - 1];
      if (top) top.hasAlternation = true;
      continue;
    }
    if (ch === ")") {
      const frame = stack.pop();
      if (!frame) {
        throw new PolicyRegexError("Unmatched closing parenthesis in regex", rawPattern);
      }
      // Check if this closing group is immediately followed by a quantifier
      const next = source[i + 1];
      const isQuantified =
        next === "+" ||
        next === "*" ||
        next === "?" ||
        (next === "{" && /^\{\d+(?:,\d*)?\}/.test(source.slice(i + 1)));
      const isRepeatable =
        next === "+" ||
        next === "*" ||
        (next === "{" &&
          /^\{\d+,(?:\d*)\}/.test(source.slice(i + 1)) &&
          !/^\{\d+,[01]\}/.test(source.slice(i + 1)));

      if (isRepeatable && frame.hasQuantifier) {
        throw new PolicyRegexError("Nested quantifier detected (ReDoS risk)", rawPattern);
      }
      if (isRepeatable && frame.hasAlternation) {
        throw new PolicyRegexError("Repeated alternation group detected (ReDoS risk)", rawPattern);
      }
      if (isQuantified) {
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
      }
      continue;
    }
    if (ch === "+" || ch === "*") {
      const top = stack[stack.length - 1];
      if (top) top.hasQuantifier = true;
      // Reject directly stacked quantifiers like a++ or a*+
      const prev = source[i - 1];
      if (prev === "+" || prev === "*") {
        throw new PolicyRegexError("Adjacent quantifiers detected (ReDoS risk)", rawPattern);
      }
      continue;
    }
    if (ch === "{") {
      const match = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i));
      if (match) {
        const top = stack[stack.length - 1];
        if (top) top.hasQuantifier = true;
        i += match[0].length - 1;
      }
    }
  }

  if (inCharClass) {
    throw new PolicyRegexError("Unterminated character class in regex", rawPattern);
  }
  if (stack.length > 0) {
    throw new PolicyRegexError("Unclosed group in regex", rawPattern);
  }
}

export function compileSafeRegex(rawPattern: string, defaultCaseInsensitive = false): RegExp {
  if (typeof rawPattern !== "string") {
    throw new PolicyRegexError("Regex pattern must be a string", String(rawPattern));
  }

  let source = rawPattern;
  let caseInsensitive = defaultCaseInsensitive;

  // Support leading inline (?i) flag since JS RegExp does not support inline flags.
  if (source.startsWith("(?i)")) {
    caseInsensitive = true;
    source = source.slice(4);
  }

  assertSafeRegexSource(source, rawPattern);

  try {
    return new RegExp(source, caseInsensitive ? "i" : "");
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Invalid regex syntax";
    throw new PolicyRegexError(`Invalid regex syntax: ${msg}`, rawPattern);
  }
}

export function safeRegexTest(
  rawPattern: string,
  value: string,
  defaultCaseInsensitive = false,
): boolean {
  if (value.length > MAX_REGEX_INPUT_LENGTH) {
    throw new PolicyRegexError(
      `Input length ${value.length} exceeds safe regex limit of ${MAX_REGEX_INPUT_LENGTH}`,
      rawPattern,
    );
  }
  const regex = compileSafeRegex(rawPattern, defaultCaseInsensitive);
  return regex.test(value);
}
