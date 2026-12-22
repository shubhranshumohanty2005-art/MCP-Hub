export interface RedactionResult<T = unknown> {
  value: T;
  redacted: boolean;
  matchCount: number;
  types: string[];
}

interface SecretPattern {
  type: string;
  regex: RegExp;
  replacement: string | ((match: string, ...groups: string[]) => string);
}

const SECRET_KEY_NAME_REGEX =
  /^(?:password|passwd|pwd|secret|client_?secret|api_?key|apikey|access_?token|refresh_?token|id_?token|auth_?token|token|authorization|private_?key|signing_?key|aws_secret_access_key|x-mcp-api-key|cookie)$/i;

const SECRET_PATTERNS: SecretPattern[] = [
  {
    type: "private_key",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED:PRIVATE_KEY]",
  },
  {
    type: "aws_access_key",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED:AWS_ACCESS_KEY]",
  },
  {
    type: "github_token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
    replacement: "[REDACTED:GITHUB_TOKEN]",
  },
  {
    type: "openai_key",
    regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED:API_KEY]",
  },
  {
    type: "groq_key",
    regex: /\bgsk_[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED:GROQ_KEY]",
  },
  {
    type: "nvidia_key",
    regex: /\bnvapi-[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED:NVIDIA_KEY]",
  },
  {
    type: "slack_token",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: "[REDACTED:SLACK_TOKEN]",
  },
  {
    type: "mcphub_agent_key",
    regex: /\bmcphub_ak_[A-Za-z0-9_-]{8,}\b/g,
    replacement: "[REDACTED:MCPHUB_API_KEY]",
  },
  {
    type: "jwt",
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: "[REDACTED:JWT]",
  },
  {
    type: "bearer_token",
    regex: /\b(Bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi,
    replacement: (_m, prefix: string) => `${prefix}[REDACTED:TOKEN]`,
  },
  {
    type: "generic_secret_assignment",
    regex:
      /\b(password|passwd|secret|client_secret|api_?key|access_token|refresh_token|auth_token|token|aws_secret_access_key)(\s*[:=]\s*)(["']?)([^\s"',;}\]]{4,})\3/gi,
    replacement: (_m, key: string, sep: string, quote: string) =>
      `${key}${sep}${quote}[REDACTED:SECRET]${quote}`,
  },
];

export function redactString(input: string): RedactionResult<string> {
  let output = input;
  let matchCount = 0;
  const types = new Set<string>();

  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const updated = output.replace(pattern.regex, (...args) => {
      matchCount += 1;
      types.add(pattern.type);
      if (typeof pattern.replacement === "function") {
        const groups = args.slice(1, args.length - 2) as string[];
        return pattern.replacement(args[0] as string, ...groups);
      }
      return pattern.replacement;
    });
    output = updated;
  }

  return {
    value: output,
    redacted: matchCount > 0,
    matchCount,
    types: [...types],
  };
}

function redactRecursive(
  value: unknown,
  seen: WeakSet<object>,
  types: Set<string>,
  counter: { count: number },
  depth: number,
): unknown {
  if (depth > 20) return "[REDACTED:MAX_DEPTH]";
  if (typeof value === "string") {
    const res = redactString(value);
    if (res.redacted) {
      counter.count += res.matchCount;
      for (const t of res.types) types.add(t);
    }
    return res.value;
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (seen.has(value)) {
    return "[CIRCULAR]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactRecursive(item, seen, types, counter, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY_NAME_REGEX.test(key) && entry !== undefined && entry !== null && entry !== "") {
      counter.count += 1;
      types.add("secret_field");
      out[key] = "[REDACTED:SECRET]";
    } else {
      out[key] = redactRecursive(entry, seen, types, counter, depth + 1);
    }
  }
  return out;
}

export function redactSecrets<T>(input: T): RedactionResult<T> {
  const types = new Set<string>();
  const counter = { count: 0 };
  const value = redactRecursive(input, new WeakSet<object>(), types, counter, 0) as T;
  return {
    value,
    redacted: counter.count > 0,
    matchCount: counter.count,
    types: [...types],
  };
}
