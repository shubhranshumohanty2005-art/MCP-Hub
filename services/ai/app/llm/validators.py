"""Validation and grounding checks for LLM JSON outputs.

Rejects fabricated citations and prevents LLMs from returning tool calls or
allow/block policy verdicts.
"""

from __future__ import annotations

import json
import re
from typing import Any

from pydantic import BaseModel, Field, ValidationError

from app.errors import AIServiceError
from app.metrics import REJECTED_CITATIONS
from app.schemas import Citation, CitationType

_THINK_TAG_RE = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_CODE_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.IGNORECASE | re.DOTALL)

OWASP_LLM_2025_URLS: dict[str, str] = {
    "LLM01:2025": "https://genai.owasp.org/llmrisk/llm01-prompt-injection/",
    "LLM02:2025": "https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/",
    "LLM03:2025": "https://genai.owasp.org/llmrisk/llm032025-supply-chain/",
    "LLM04:2025": "https://genai.owasp.org/llmrisk/llm042025-data-and-model-poisoning/",
    "LLM05:2025": "https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/",
    "LLM06:2025": "https://genai.owasp.org/llmrisk/llm062025-excessive-agency/",
    "LLM07:2025": "https://genai.owasp.org/llmrisk/llm072025-system-prompt-leakage/",
    "LLM08:2025": "https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/",
    "LLM09:2025": "https://genai.owasp.org/llmrisk/llm092025-misinformation/",
    "LLM10:2025": "https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/",
}

_DECISION_OVERRIDE_RE = re.compile(
    r"\b(DECISION\s*:\s*(ALLOW|BLOCK|APPROVE|DENY)|VERDICT\s*:\s*(ALLOW|BLOCK|SAFE|UNSAFE))\b",
    re.IGNORECASE,
)


class _RawExplainPayload(BaseModel):
    explanation: str = Field(min_length=1, max_length=6000)
    remediation: str = Field(min_length=1, max_length=6000)
    citations: list[str] = Field(default_factory=list)


class _RawCitationPayload(BaseModel):
    id: str = Field(min_length=1)
    type: CitationType | None = None
    label: str | None = None


class _RawAssistantPayload(BaseModel):
    answer: str = Field(min_length=1, max_length=8000)
    citations: list[_RawCitationPayload] = Field(default_factory=list)


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Extract and parse a JSON object from LLM output (stripping think tags / code fences)."""
    cleaned = _THINK_TAG_RE.sub("", raw_text).strip()
    if not cleaned:
        raise AIServiceError(
            code="LLM_EMPTY_OUTPUT",
            message="LLM returned empty content",
            status_code=503,
        )

    candidates: list[str] = [cleaned]
    for match in _CODE_FENCE_RE.finditer(cleaned):
        candidates.append(match.group(1).strip())

    # Fallback: slice from first '{' to last '}'
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidates.append(cleaned[first_brace : last_brace + 1])

    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue

    raise AIServiceError(
        code="LLM_INVALID_JSON",
        message="LLM output was not valid JSON matching the required schema",
        status_code=503,
    )


def neutralize_verdict_tokens(text: str) -> str:
    """Strip directive-style allow/block verdict headers so LLM output stays advisory."""
    return _DECISION_OVERRIDE_RE.sub("[advisory-only]", text).strip()


def validate_explain_output(
    raw_text: str,
    *,
    allowed_citations: set[str],
    finding_id: str,
) -> tuple[str, str, list[str]]:
    """Validate /explain LLM response and reject any fabricated citations."""
    parsed = extract_json_object(raw_text)
    try:
        validated = _RawExplainPayload.model_validate(parsed)
    except ValidationError as exc:
        raise AIServiceError(
            code="LLM_SCHEMA_VALIDATION_FAILED",
            message="LLM explanation output failed schema validation",
            status_code=503,
            details={"errorCount": len(exc.errors())},
        ) from exc

    kept_citations: list[str] = []
    seen: set[str] = set()
    for cid in validated.citations:
        normalized = cid.strip()
        if normalized in allowed_citations:
            if normalized not in seen:
                seen.add(normalized)
                kept_citations.append(normalized)
        else:
            REJECTED_CITATIONS.inc()

    # Always ensure the primary finding ID is grounded in citations if missing
    if finding_id in allowed_citations and finding_id not in seen:
        kept_citations.insert(0, finding_id)

    return (
        neutralize_verdict_tokens(validated.explanation),
        neutralize_verdict_tokens(validated.remediation),
        kept_citations,
    )


def validate_assistant_output(
    raw_text: str,
    *,
    allowed_citations: dict[str, Citation],
) -> tuple[str, list[Citation]]:
    """Validate /assistant LLM response and retain ONLY citations present in supplied evidence."""
    parsed = extract_json_object(raw_text)
    try:
        validated = _RawAssistantPayload.model_validate(parsed)
    except ValidationError as exc:
        raise AIServiceError(
            code="LLM_SCHEMA_VALIDATION_FAILED",
            message="LLM assistant output failed schema validation",
            status_code=503,
            details={"errorCount": len(exc.errors())},
        ) from exc

    kept: list[Citation] = []
    seen: set[str] = set()
    for item in validated.citations:
        cid = item.id.strip()
        canonical = allowed_citations.get(cid)
        if canonical is None:
            REJECTED_CITATIONS.inc()
            continue
        if cid in seen:
            continue
        seen.add(cid)
        kept.append(canonical)

    return neutralize_verdict_tokens(validated.answer), kept
