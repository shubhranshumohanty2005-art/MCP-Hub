export interface FuzzToolSpec {
  name: string;
  inputSchema: Record<string, unknown>;
}

export interface FuzzCallCase {
  toolName: string;
  label: string;
  arguments: Record<string, unknown>;
}

function generateValueForSchema(
  schema: Record<string, unknown> | undefined,
  variant: "nominal" | "boundary",
): unknown {
  if (!schema || typeof schema !== "object") {
    return variant === "nominal" ? "sample" : "";
  }

  if (Array.isArray(schema["enum"]) && schema["enum"].length > 0) {
    return variant === "nominal" ? schema["enum"][0] : schema["enum"][schema["enum"].length - 1];
  }
  if ("const" in schema) {
    return schema["const"];
  }
  if ("default" in schema && variant === "nominal") {
    return schema["default"];
  }

  const rawType = schema["type"];
  const type = Array.isArray(rawType) ? rawType[0] : rawType;

  if (type === "string") {
    if (variant === "nominal") {
      if (schema["format"] === "uri" || schema["format"] === "url")
        return "https://example.invalid/test";
      if (schema["format"] === "email") return "canary@example.invalid";
      return "mcphub-fuzz-probe";
    }
    const maxLen =
      typeof schema["maxLength"] === "number" ? Math.min(schema["maxLength"], 256) : 64;
    return maxLen > 0 ? "A".repeat(Math.min(16, maxLen)) : "";
  }

  if (type === "number" || type === "integer") {
    const min = typeof schema["minimum"] === "number" ? schema["minimum"] : 0;
    const max = typeof schema["maximum"] === "number" ? schema["maximum"] : 100;
    return variant === "nominal" ? Math.min(max, Math.max(min, 1)) : max;
  }

  if (type === "boolean") {
    return variant === "nominal";
  }

  if (type === "array") {
    const items =
      schema["items"] && typeof schema["items"] === "object"
        ? (schema["items"] as Record<string, unknown>)
        : undefined;
    return variant === "nominal" ? [generateValueForSchema(items, "nominal")] : [];
  }

  if (type === "object" || (schema["properties"] && typeof schema["properties"] === "object")) {
    const props = (schema["properties"] ?? {}) as Record<string, Record<string, unknown>>;
    const required = new Set(
      Array.isArray(schema["required"]) ? schema["required"].map(String) : [],
    );
    const out: Record<string, unknown> = {};
    for (const [key, propSchema] of Object.entries(props)) {
      if (variant === "nominal" || required.has(key)) {
        out[key] = generateValueForSchema(propSchema, variant);
      }
    }
    return out;
  }

  return variant === "nominal" ? "fuzz" : null;
}

/**
 * Generates bounded nominal + boundary MCP `tools/call` inputs from JSON Schema definitions.
 */
export function generateFuzzCases(tools: readonly FuzzToolSpec[], maxCalls = 10): FuzzCallCase[] {
  const cap = Math.max(1, Math.min(50, maxCalls));
  const cases: FuzzCallCase[] = [];

  for (const tool of tools) {
    if (cases.length >= cap) break;
    const nominalArgs = generateValueForSchema(tool.inputSchema, "nominal");
    cases.push({
      toolName: tool.name,
      label: "nominal",
      arguments:
        nominalArgs && typeof nominalArgs === "object" && !Array.isArray(nominalArgs)
          ? (nominalArgs as Record<string, unknown>)
          : {},
    });
  }

  for (const tool of tools) {
    if (cases.length >= cap) break;
    const boundaryArgs = generateValueForSchema(tool.inputSchema, "boundary");
    cases.push({
      toolName: tool.name,
      label: "boundary",
      arguments:
        boundaryArgs && typeof boundaryArgs === "object" && !Array.isArray(boundaryArgs)
          ? (boundaryArgs as Record<string, unknown>)
          : {},
    });
  }

  return cases.slice(0, cap);
}
