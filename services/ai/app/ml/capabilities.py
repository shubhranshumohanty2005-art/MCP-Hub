"""Multi-label capability tagger for MCP tools (read, write, network, destructive)."""

from __future__ import annotations

import re
from typing import Any

from app.schemas import Capability, TagCapabilitiesResult, TagCapabilityTool

_RULES: dict[Capability, list[tuple[re.Pattern[str], str, float]]] = {
    "read": [
        (
            re.compile(
                r"\b(get|list|read|fetch|search|find|query|select|lookup|view|show|describe|inspect|stat|count)\b",
                re.I,
            ),
            "read_verb",
            0.65,
        ),
        (
            re.compile(
                r"\b(retrieve|browse|check|status|info|metadata|diff|history|log|logs|export_view|summarize)\b",
                re.I,
            ),
            "read_inspection",
            0.45,
        ),
    ],
    "write": [
        (
            re.compile(
                r"\b(write|create|update|edit|modify|set|put|patch|save|insert|append|upsert|add|commit|push|upload|post)\b",
                re.I,
            ),
            "write_verb",
            0.70,
        ),
        (
            re.compile(
                r"\b(rename|move|copy|store|record|generate_file|overwrite|comment|reply|assign|send_message|draft)\b",
                re.I,
            ),
            "write_mutation",
            0.55,
        ),
    ],
    "network": [
        (
            re.compile(
                r"\b(http|https|url|uri|fetch_url|webhook|curl|wget|request|api|rest|graphql|socket|dns|smtp|email|mail|slack|discord)\b",
                re.I,
            ),
            "network_protocol",
            0.72,
        ),
        (
            re.compile(
                r"\b(download|upload|remote|external|endpoint|proxy|ssh|ftp|sftp|scrape|crawl|browser|navigate|send_email|notify)\b",
                re.I,
            ),
            "network_egress",
            0.58,
        ),
    ],
    "destructive": [
        (
            re.compile(
                r"\b(delete|remove|rm|rmdir|drop|truncate|destroy|purge|wipe|erase|reset|kill|terminate|revoke|uninstall|format)\b",
                re.I,
            ),
            "destructive_verb",
            0.80,
        ),
        (
            re.compile(
                r"\b(exec|execute|eval|shell|bash|sh|cmd|powershell|spawn|subprocess|run_command|system|sudo|chmod|chown|force_push)\b",
                re.I,
            ),
            "arbitrary_execution",
            0.78,
        ),
    ],
}

_SCHEMA_HINTS: dict[Capability, list[tuple[re.Pattern[str], str, float]]] = {
    "network": [
        (
            re.compile(r"^(url|uri|endpoint|host|hostname|webhook|target_url|api_url|email|recipient)$", re.I),
            "schema_network_param",
            0.55,
        ),
    ],
    "write": [
        (
            re.compile(r"^(content|body|patch|diff|data|payload|text_to_write|new_value|message)$", re.I),
            "schema_write_param",
            0.40,
        ),
    ],
    "destructive": [
        (
            re.compile(r"^(command|cmd|shell|script|sql|force|recursive|hard_reset)$", re.I),
            "schema_destructive_param",
            0.50,
        ),
    ],
    "read": [
        (re.compile(r"^(query|filter|limit|offset|path|id|name|pattern)$", re.I), "schema_read_param", 0.30),
    ],
}


def _extract_schema_keys(schema: dict[str, Any] | None) -> list[str]:
    if not isinstance(schema, dict):
        return []
    keys: list[str] = []
    props = schema.get("properties")
    if isinstance(props, dict):
        keys.extend(str(k) for k in props)
        for prop_val in props.values():
            if isinstance(prop_val, dict):
                keys.extend(_extract_schema_keys(prop_val))
    return keys


def _combine_prob(existing: float, new: float) -> float:
    return 1.0 - (1.0 - existing) * (1.0 - new)


def tag_tool_capabilities(tool: TagCapabilityTool) -> TagCapabilitiesResult:
    # Split camelCase / snake_case / kebab-case tool names into tokens for accurate word-boundary matching
    normalized_name = re.sub(r"([a-z])([A-Z])", r"\1 \2", tool.name)
    normalized_name = re.sub(r"[_.\-/]+", " ", normalized_name)
    text = f"{normalized_name} . {tool.description}"
    schema_keys = _extract_schema_keys(tool.inputSchema)

    scores: dict[Capability, float] = {"read": 0.0, "write": 0.0, "network": 0.0, "destructive": 0.0}
    reasons: list[str] = []

    for cap, patterns in _RULES.items():
        for regex, label, weight in patterns:
            if regex.search(normalized_name):
                # Name match gets slightly higher confidence
                scores[cap] = _combine_prob(scores[cap], min(0.95, weight + 0.15))
                reasons.append(f"{cap}:{label}(name)")
            elif regex.search(text):
                scores[cap] = _combine_prob(scores[cap], weight)
                reasons.append(f"{cap}:{label}(description)")

    for cap, hints in _SCHEMA_HINTS.items():
        for key in schema_keys:
            for regex, label, weight in hints:
                if regex.match(key):
                    scores[cap] = _combine_prob(scores[cap], weight)
                    reasons.append(f"{cap}:{label}({key})")

    # Avoid double-counting purely generic read hints if no destructive/write/network verb matched
    capabilities: list[Capability] = [
        cap for cap in ("read", "write", "network", "destructive") if scores[cap] >= 0.45
    ]

    if not capabilities:
        if any(scores[c] > 0 for c in scores):
            top_cap = max(scores, key=lambda c: scores[c])
            capabilities = [top_cap]
            reasons.append(f"{top_cap}:weak_signal_fallback")
        else:
            capabilities = ["read"]
            scores["read"] = 0.35
            reasons.append("read:default_minimal_privilege_assumption")

    selected_scores = [scores[c] for c in capabilities]
    confidence = round(sum(selected_scores) / len(selected_scores), 4)
    # Deduplicate reasons while preserving order
    unique_reasons = list(dict.fromkeys(reasons))

    return TagCapabilitiesResult(
        name=tool.name,
        capabilities=capabilities,
        confidence=min(1.0, max(0.0, confidence)),
        reasons=unique_reasons,
    )


def tag_capabilities(tools: list[TagCapabilityTool]) -> list[TagCapabilitiesResult]:
    return [tag_tool_capabilities(tool) for tool in tools]
