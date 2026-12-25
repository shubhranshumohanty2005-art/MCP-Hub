"""LLM error classification, provider catalog parsing, and non-chat/paid model filtering.

No model names are hardcoded in this module. Only structural rules, HTTP error
classifications, and non-chat / pricing filters are defined here.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import httpx

from app.schemas import LlmErrorKind, LlmProviderName

VALID_PROVIDERS: frozenset[str] = frozenset({"nvidia", "groq"})

_RETIRED_ERROR_CODES: frozenset[str] = frozenset(
    {
        "model_decommissioned",
        "model_not_found",
        "model_not_active",
        "model_deprecated",
        "model_retired",
    }
)

_RETIRED_MESSAGE_PATTERNS: tuple[str, ...] = (
    "decommissioned",
    "end of life",
    "end-of-life",
    "has been retired",
    "model retired",
    "model not found",
    "model_not_found",
    "does not exist",
    "function not found for account",
    "model_not_active",
    "model is not active",
    "no longer available",
    "no longer supported",
    "has been removed",
    "sunset",
    "unknown model",
)

# Substring/token patterns identifying non-chat models that must be skipped during
# automatic selection and discovery.
_NON_CHAT_PATTERNS: tuple[str, ...] = (
    "embed",
    "rerank",
    "nvclip",
    "clip",
    "whisper",
    "orpheus",
    "tts",
    "asr",
    "speech",
    "transcribe",
    "audio",
    "nemoguard",
    "safeguard",
    "safety",
    "guard",
    "moderation",
    "video-detector",
    "synthetic-video",
    "detector",
    "pii",
    "translate",
    "calibration",
    "decider",
    "decision",
    "ocr",
    "reward",
)

_NON_CHAT_TYPES: frozenset[str] = frozenset(
    {
        "embedding",
        "embeddings",
        "rerank",
        "reranker",
        "audio",
        "speech",
        "transcription",
        "tts",
        "asr",
        "moderation",
        "safety",
        "guard",
        "ocr",
        "reward",
        "vision-only",
        "image",
        "video",
    }
)

_CONTEXT_KEYS: tuple[str, ...] = (
    "context_window",
    "context_length",
    "max_context_length",
    "max_model_len",
    "input_token_limit",
)

_TOKEN_SPLIT_RE = re.compile(r"[^a-z0-9-]+")


@dataclass(frozen=True)
class CatalogEntry:
    id: str
    provider: LlmProviderName
    model: str
    chat_capable: bool
    active: bool
    skip_reason: str | None
    context_length: int | None


def format_model_id(provider: LlmProviderName, model: str) -> str:
    return f"{provider}:{model}"


def parse_model_id(model_id: str) -> tuple[LlmProviderName, str] | None:
    raw = model_id.strip()
    if ":" not in raw:
        return None
    provider, _, model = raw.partition(":")
    provider_clean = provider.strip().lower()
    model_clean = model.strip()
    if provider_clean not in VALID_PROVIDERS or not model_clean:
        return None
    return provider_clean, model_clean  # type: ignore[return-value]


def _extract_error_fields(
    body_text: str | None,
    json_body: dict[str, Any] | None,
) -> tuple[str, str]:
    code = ""
    message = ""
    if isinstance(json_body, dict):
        err = json_body.get("error")
        if isinstance(err, dict):
            code = str(err.get("code") or err.get("type") or "").strip().lower()
            message = str(err.get("message") or "").strip()
        elif isinstance(err, str):
            message = err.strip()
        if not message:
            message = str(json_body.get("detail") or json_body.get("message") or "").strip()
    elif body_text:
        message = body_text.strip()
    # Keep reason bounded and single-line without echoing headers/tokens.
    safe_message = " ".join(message.split())[:240]
    return code, safe_message


def classify_http_error(
    status_code: int,
    *,
    body_text: str | None = None,
    json_body: dict[str, Any] | None = None,
) -> tuple[LlmErrorKind, str]:
    """Classify an HTTP error response into retirement vs transient vs auth errors.

    CRITICAL: 401/403, 429, 408, and 5xx are NEVER classified as retired.
    """
    code, message = _extract_error_fields(body_text, json_body)
    lower_msg = message.lower()

    if status_code in (401, 403):
        detail = code or f"http_{status_code}"
        return "auth_error", detail

    if status_code == 429:
        return "rate_limit", code or "http_429"

    if status_code == 408:
        return "timeout", code or "http_408"

    if status_code in (500, 502, 503, 504):
        return "outage", code or f"http_{status_code}"

    if status_code == 410:
        reason = code or message or "http_410_gone"
        return "retired", reason

    if status_code in (400, 404):
        if code in _RETIRED_ERROR_CODES:
            return "retired", code
        for pattern in _RETIRED_MESSAGE_PATTERNS:
            if pattern in lower_msg:
                return "retired", f"{code or f'http_{status_code}'}: {pattern}"
        return "unknown", code or f"http_{status_code}"

    return "unknown", code or f"http_{status_code}"


def classify_exception(exc: BaseException) -> tuple[LlmErrorKind, str]:
    """Classify network/timeout/parse exceptions. Never marks a model retired."""
    if isinstance(exc, httpx.TimeoutException):
        return "timeout", type(exc).__name__
    if isinstance(exc, httpx.HTTPError):
        return "outage", type(exc).__name__
    if isinstance(exc, ValueError):
        return "invalid_output", "invalid_json_response"
    return "unknown", type(exc).__name__


def is_non_chat_model(model: str, entry: dict[str, Any] | None = None) -> tuple[bool, str | None]:
    """Return (True, reason) if a model name or catalog metadata indicates non-chat usage."""
    lowered = model.lower()
    tokens = set(_TOKEN_SPLIT_RE.split(lowered))

    for pattern in _NON_CHAT_PATTERNS:
        if pattern in lowered or pattern in tokens:
            return True, f"non_chat:{pattern}"

    if isinstance(entry, dict):
        model_type = str(entry.get("type") or entry.get("model_type") or "").strip().lower()
        if model_type in _NON_CHAT_TYPES:
            return True, f"non_chat_type:{model_type}"
        top_output_mods = entry.get("output_modalities")
        if (
            isinstance(top_output_mods, list)
            and top_output_mods
            and "text" not in {str(m).lower() for m in top_output_mods}
        ):
            return True, "non_chat_output_modality"
        modalities = entry.get("modalities")
        if isinstance(modalities, dict):
            output_mods = modalities.get("output")
            if isinstance(output_mods, list) and output_mods and "text" not in {str(m).lower() for m in output_mods}:
                return True, "non_chat_output_modality"

    return False, None


def is_entry_inactive(entry: dict[str, Any]) -> tuple[bool, str | None]:
    """Return (True, reason) if catalog entry is explicitly marked inactive/retired."""
    if entry.get("active") is False:
        return True, "catalog_inactive"
    status = str(entry.get("status") or "").strip().lower()
    if status in {"retired", "decommissioned", "inactive", "eol"}:
        return True, f"catalog_status:{status}"
    return False, None


def is_entry_paid(entry: dict[str, Any]) -> tuple[bool, str | None]:
    """Return (True, reason) if catalog entry explicitly flags non-free / paid-only access.

    Note: Groq's `/models` endpoint includes developer-tier reference `pricing` dicts even on
    free-tier models (e.g. `pricing.prompt: "0.00000033"`), so the mere presence of a `pricing`
    dict does NOT disqualify a model from free-tier endpoints. Only explicit non-free/paid-only
    entitlement flags (`free: false`, `paid_only: true`, `tier`/`access` in `paid`/`enterprise`)
    are rejected.
    """
    if entry.get("free") is False:
        return True, "non_free_flag"
    if entry.get("paid_only") is True:
        return True, "paid_only"
    tier = str(entry.get("tier") or entry.get("access") or "").strip().lower()
    if tier in {"paid", "paid_only", "enterprise", "pro"}:
        return True, f"non_free_tier:{tier}"
    return False, None


def extract_context_length(entry: dict[str, Any]) -> int | None:
    """Extract positive context length from OpenAI/Groq/NVIDIA catalog entry metadata."""
    for key in _CONTEXT_KEYS:
        raw = entry.get(key)
        if isinstance(raw, bool):
            continue
        if isinstance(raw, int) and raw > 0:
            return raw
        if isinstance(raw, float) and raw > 0:
            return int(raw)
        if isinstance(raw, str):
            try:
                parsed = int(float(raw.strip()))
                if parsed > 0:
                    return parsed
            except ValueError:
                continue
    return None


def parse_catalog_response(provider: LlmProviderName, data: dict[str, Any]) -> list[CatalogEntry]:
    """Parse an OpenAI-compatible HTTP 200 `/models` JSON body into typed CatalogEntry items."""
    raw_items = data.get("data")
    if not isinstance(raw_items, list):
        return []

    entries: list[CatalogEntry] = []
    seen: set[str] = set()
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        raw_id = item.get("id")
        if not isinstance(raw_id, str) or not raw_id.strip():
            continue
        model_name = raw_id.strip()
        full_id = format_model_id(provider, model_name)
        if full_id in seen:
            continue
        seen.add(full_id)

        inactive, inactive_reason = is_entry_inactive(item)
        non_chat, non_chat_reason = is_non_chat_model(model_name, item)
        paid, paid_reason = is_entry_paid(item)

        skip_reason = inactive_reason or non_chat_reason or paid_reason
        chat_capable = not non_chat and not paid
        entries.append(
            CatalogEntry(
                id=full_id,
                provider=provider,
                model=model_name,
                chat_capable=chat_capable,
                active=not inactive,
                skip_reason=skip_reason,
                context_length=extract_context_length(item),
            )
        )
    return entries
