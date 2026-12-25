"""Persistent LLM model registry, failover state machine, discovery, and daily scheduler.

Security & reliability invariants:
- No hardcoded model names; seeded exclusively from environment variables or /models discovery.
- Atomic JSON persistence (temp file + fsync + os.replace).
- Failed /models checks NEVER mark models retired.
- Transient failures (429, 408, 5xx, timeouts, network errors, 401/403) NEVER trigger permanent switches.
- Pinned models are NEVER silently unpinned; retired pinned models fail closed with LLM_PINNED_MODEL_RETIRED.
- Discovered free-tier chat models are promoted ONLY if meeting minContext (when provided) AND passing eval suite.
- Embedding model and local DistilBERT classifier are locked (`autoSwitchAllowed: false`).
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import tempfile
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from app.config import Settings
from app.errors import AIServiceError
from app.llm.catalog import (
    classify_exception,
    classify_http_error,
    format_model_id,
    is_non_chat_model,
    parse_catalog_response,
    parse_model_id,
)
from app.llm.circuit_breaker import ModelCircuitBreaker
from app.llm.eval_suite import evaluate_candidate_model
from app.llm.notifier import LlmEventNotifier
from app.metrics import LLM_CATALOG_CHECK_STATUS, LLM_CIRCUIT_OPEN, LLM_SWITCHES
from app.schemas import (
    ClassifierMode,
    LlmCatalogStatus,
    LlmErrorKind,
    LlmEventTrigger,
    LlmEventType,
    LlmLifecycleStatus,
    LlmLockedClassifier,
    LlmLockedEmbedding,
    LlmLockedModels,
    LlmModelRecord,
    LlmProviderHealth,
    LlmProviderName,
    LlmRegistryState,
    LlmSwitchEvent,
    LlmTaskHealthStatus,
    LlmTaskName,
    LlmTaskRequirements,
    LlmTaskState,
    LlmTestResult,
)

logger = logging.getLogger(__name__)

TASKS: tuple[LlmTaskName, ...] = ("explain", "assistant")
_TASK_DISPLAY_NAMES: dict[LlmTaskName, str] = {
    "explain": "Finding Explanations",
    "assistant": "Security Assistant (RAG)",
}
MAX_HISTORY_EVENTS = 200
_STATE_SCHEMA_VERSION = 1


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _to_iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt is not None else None


def _parse_iso(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed.astimezone(UTC)
    except ValueError:
        return None


@dataclass
class _ProviderState:
    provider: LlmProviderName
    catalog_status: LlmCatalogStatus = "unconfigured"
    model_count: int = 0
    last_checked_at: datetime | None = None
    last_error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "catalogStatus": self.catalog_status,
            "modelCount": self.model_count,
            "lastCheckedAt": _to_iso(self.last_checked_at),
            "lastError": self.last_error,
        }

    @classmethod
    def from_dict(cls, provider: LlmProviderName, data: dict[str, Any] | None) -> _ProviderState:
        if not isinstance(data, dict):
            return cls(provider=provider)
        status = str(data.get("catalogStatus") or "unconfigured")
        valid_statuses = {"ok", "auth_error", "error", "unconfigured"}
        return cls(
            provider=provider,
            catalog_status=status if status in valid_statuses else "unconfigured",  # type: ignore[arg-type]
            model_count=max(0, int(data.get("modelCount") or 0)),
            last_checked_at=_parse_iso(data.get("lastCheckedAt")),
            last_error=data.get("lastError") if isinstance(data.get("lastError"), str) else None,
        )


@dataclass
class _ModelEntry:
    id: str
    provider: LlmProviderName
    model: str
    source: str = "allowlist"
    chat_capable: bool = True
    skip_reason: str | None = None
    context_length: int | None = None
    in_catalog: bool = False
    lifecycle_status: LlmLifecycleStatus = "unknown"
    circuit: ModelCircuitBreaker = field(default_factory=ModelCircuitBreaker)
    last_error_kind: LlmErrorKind | None = None
    last_error: str | None = None
    last_checked_at: datetime | None = None
    last_latency_ms: float | None = None
    last_test_result: LlmTestResult | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "provider": self.provider,
            "model": self.model,
            "source": self.source,
            "chatCapable": self.chat_capable,
            "skipReason": self.skip_reason,
            "contextLength": self.context_length,
            "inCatalog": self.in_catalog,
            "lifecycleStatus": self.lifecycle_status,
            "circuit": self.circuit.to_dict(),
            "lastErrorKind": self.last_error_kind,
            "lastError": self.last_error,
            "lastCheckedAt": _to_iso(self.last_checked_at),
            "lastLatencyMs": self.last_latency_ms,
            "lastTestResult": (
                self.last_test_result.model_dump(mode="json") if self.last_test_result is not None else None
            ),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> _ModelEntry | None:
        raw_id = data.get("id")
        if not isinstance(raw_id, str):
            return None
        parsed = parse_model_id(raw_id)
        if parsed is None:
            return None
        provider, model = parsed
        raw_lifecycle = str(data.get("lifecycleStatus") or "unknown")
        valid_lifecycle = {"active", "deprecated", "retired", "unknown"}
        lifecycle: LlmLifecycleStatus = (
            raw_lifecycle if raw_lifecycle in valid_lifecycle else "unknown"  # type: ignore[assignment]
        )
        raw_err_kind = data.get("lastErrorKind")
        valid_err = {
            "retired",
            "rate_limit",
            "timeout",
            "outage",
            "auth_error",
            "invalid_output",
            "non_chat",
            "unknown",
        }
        err_kind: LlmErrorKind | None = (
            raw_err_kind if isinstance(raw_err_kind, str) and raw_err_kind in valid_err else None  # type: ignore[assignment]
        )
        raw_test = data.get("lastTestResult")
        last_test: LlmTestResult | None = None
        if isinstance(raw_test, dict):
            with contextlib.suppress(Exception):
                last_test = LlmTestResult.model_validate(raw_test)
        raw_source = str(data.get("source") or "allowlist")
        source = raw_source if raw_source in {"allowlist", "discovered"} else "allowlist"
        raw_ctx = data.get("contextLength")
        ctx = int(raw_ctx) if isinstance(raw_ctx, (int, float)) and raw_ctx > 0 else None
        raw_lat = data.get("lastLatencyMs")
        latency = float(raw_lat) if isinstance(raw_lat, (int, float)) and raw_lat >= 0 else None
        return cls(
            id=format_model_id(provider, model),
            provider=provider,
            model=model,
            source=source,
            chat_capable=bool(data.get("chatCapable", True)),
            skip_reason=data.get("skipReason") if isinstance(data.get("skipReason"), str) else None,
            context_length=ctx,
            in_catalog=bool(data.get("inCatalog", False)),
            lifecycle_status=lifecycle,
            circuit=ModelCircuitBreaker.from_dict(data.get("circuit")),
            last_error_kind=err_kind,
            last_error=data.get("lastError") if isinstance(data.get("lastError"), str) else None,
            last_checked_at=_parse_iso(data.get("lastCheckedAt")),
            last_latency_ms=latency,
            last_test_result=last_test,
        )


@dataclass
class _TaskStateData:
    task: LlmTaskName
    allowlist: list[str] = field(default_factory=list)
    active_model: str | None = None
    preferred_model: str | None = None
    previous_model: str | None = None
    pinned_model: str | None = None
    env_primary: str | None = None
    last_error: str | None = None
    last_checked_at: datetime | None = None
    last_switched_at: datetime | None = None
    pinned_retired_notified_for: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "task": self.task,
            "allowlist": list(self.allowlist),
            "activeModel": self.active_model,
            "preferredModel": self.preferred_model,
            "previousModel": self.previous_model,
            "pinnedModel": self.pinned_model,
            "envPrimary": self.env_primary,
            "lastError": self.last_error,
            "lastCheckedAt": _to_iso(self.last_checked_at),
            "lastSwitchedAt": _to_iso(self.last_switched_at),
            "pinnedRetiredNotifiedFor": self.pinned_retired_notified_for,
        }

    @classmethod
    def from_dict(cls, task: LlmTaskName, data: dict[str, Any] | None) -> _TaskStateData:
        if not isinstance(data, dict):
            return cls(task=task)
        raw_allowlist = data.get("allowlist")
        allowlist = (
            [str(item) for item in raw_allowlist if isinstance(item, str) and parse_model_id(item)]
            if isinstance(raw_allowlist, list)
            else []
        )
        return cls(
            task=task,
            allowlist=allowlist,
            active_model=data.get("activeModel") if isinstance(data.get("activeModel"), str) else None,
            preferred_model=data.get("preferredModel") if isinstance(data.get("preferredModel"), str) else None,
            previous_model=data.get("previousModel") if isinstance(data.get("previousModel"), str) else None,
            pinned_model=data.get("pinnedModel") if isinstance(data.get("pinnedModel"), str) else None,
            env_primary=data.get("envPrimary") if isinstance(data.get("envPrimary"), str) else None,
            last_error=data.get("lastError") if isinstance(data.get("lastError"), str) else None,
            last_checked_at=_parse_iso(data.get("lastCheckedAt")),
            last_switched_at=_parse_iso(data.get("lastSwitchedAt")),
            pinned_retired_notified_for=(
                data.get("pinnedRetiredNotifiedFor")
                if isinstance(data.get("pinnedRetiredNotifiedFor"), str)
                else None
            ),
        )


class LlmRegistry:
    """Manages per-task LLM routing, health, failover, pins, rollback, and persistence."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        notifier: LlmEventNotifier | None = None,
        classifier_mode_provider: Callable[[], ClassifierMode] | None = None,
        cache_invalidator: Callable[[str], int] | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._notifier = notifier or LlmEventNotifier(settings)
        self._classifier_mode_provider = classifier_mode_provider
        self._cache_invalidator = cache_invalidator
        self._clock = clock or time.time

        self._lock = asyncio.Lock()
        self._scheduler_task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

        self._auto_switch_enabled: bool = settings.llm_auto_switch_enabled
        self._last_catalog_check_at: datetime | None = None
        self._next_catalog_check_at: datetime | None = None
        self._providers: dict[LlmProviderName, _ProviderState] = {
            "groq": _ProviderState(provider="groq"),
            "nvidia": _ProviderState(provider="nvidia"),
        }
        self._models: dict[str, _ModelEntry] = {}
        self._tasks: dict[LlmTaskName, _TaskStateData] = {
            task: _TaskStateData(task=task) for task in TASKS
        }
        self._history: list[LlmSwitchEvent] = []
        self._pending_primary_reeval: dict[LlmTaskName, tuple[str | None, str | None]] = {}

        self._load_state()
        self._sync_env_allowlists()

    def set_cache_invalidator(self, fn: Callable[[str], int]) -> None:
        self._cache_invalidator = fn

    def set_classifier_mode_provider(self, fn: Callable[[], ClassifierMode]) -> None:
        self._classifier_mode_provider = fn

    def _provider_credentials(self, provider: LlmProviderName) -> tuple[str, str]:
        if provider == "groq":
            return self.settings.groq_base_url, self.settings.groq_api_key
        return self.settings.nvidia_base_url, self.settings.nvidia_api_key

    def _is_provider_configured(self, provider: LlmProviderName) -> bool:
        base_url, api_key = self._provider_credentials(provider)
        return bool(base_url and api_key)

    def _ensure_model_entry(self, model_id: str, *, source: str = "allowlist") -> _ModelEntry | None:
        parsed = parse_model_id(model_id)
        if parsed is None:
            return None
        provider, model = parsed
        canonical = format_model_id(provider, model)
        existing = self._models.get(canonical)
        if existing is not None:
            if source == "allowlist" and existing.source != "allowlist":
                existing.source = "allowlist"
            return existing
        non_chat, skip_reason = is_non_chat_model(model)
        entry = _ModelEntry(
            id=canonical,
            provider=provider,
            model=model,
            source=source,
            chat_capable=not non_chat,
            skip_reason=skip_reason,
        )
        self._models[canonical] = entry
        return entry

    def _sync_env_allowlists(self) -> None:
        """Seed/reconcile task allowlists from current environment configuration."""
        for task in TASKS:
            env_allowlist = list(self.settings.resolve_task_allowlist(task))
            task_data = self._tasks[task]
            old_env_primary = task_data.env_primary
            new_env_primary = env_allowlist[0] if env_allowlist else None

            for model_id in env_allowlist:
                self._ensure_model_entry(model_id, source="allowlist")
            if task_data.pinned_model:
                self._ensure_model_entry(task_data.pinned_model, source="allowlist")
            if task_data.active_model:
                self._ensure_model_entry(task_data.active_model, source="allowlist")

            task_data.allowlist = env_allowlist

            # Detect if env primary changed since last persisted state.
            if new_env_primary != old_env_primary and old_env_primary is not None:
                self._pending_primary_reeval[task] = (old_env_primary, new_env_primary)
                task_data.env_primary = new_env_primary
                if not task_data.pinned_model:
                    task_data.preferred_model = new_env_primary
            else:
                if task_data.env_primary is None and new_env_primary is not None:
                    task_data.env_primary = new_env_primary
                if task_data.preferred_model is None:
                    task_data.preferred_model = task_data.pinned_model or new_env_primary

            # Ensure initial activeModel is set from preferred/allowlist when starting fresh.
            if task_data.active_model is None:
                if task_data.pinned_model:
                    task_data.active_model = task_data.pinned_model
                elif new_env_primary:
                    task_data.active_model = new_env_primary

    def _load_state(self) -> None:
        path = self.settings.llm_state_path
        if not path or not os.path.exists(path):
            return
        try:
            with open(path, encoding="utf-8") as fh:
                raw = json.load(fh)
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("Could not load LLM registry state from %s (%s); starting fresh", path, type(exc).__name__)
            return

        if not isinstance(raw, dict):
            return

        if isinstance(raw.get("autoSwitchEnabled"), bool):
            self._auto_switch_enabled = raw["autoSwitchEnabled"]
        self._last_catalog_check_at = _parse_iso(raw.get("lastCatalogCheckAt"))
        self._next_catalog_check_at = _parse_iso(raw.get("nextCatalogCheckAt"))

        providers_raw = raw.get("providers")
        if isinstance(providers_raw, dict):
            for provider in ("groq", "nvidia"):
                self._providers[provider] = _ProviderState.from_dict(provider, providers_raw.get(provider))

        models_raw = raw.get("models")
        if isinstance(models_raw, list):
            for item in models_raw:
                if isinstance(item, dict):
                    entry = _ModelEntry.from_dict(item)
                    if entry is not None:
                        self._models[entry.id] = entry

        tasks_raw = raw.get("tasks")
        if isinstance(tasks_raw, dict):
            for task in TASKS:
                self._tasks[task] = _TaskStateData.from_dict(task, tasks_raw.get(task))

        history_raw = raw.get("history")
        if isinstance(history_raw, list):
            loaded_events: list[LlmSwitchEvent] = []
            for item in history_raw:
                if isinstance(item, dict):
                    with contextlib.suppress(Exception):
                        loaded_events.append(LlmSwitchEvent.model_validate(item))
            self._history = loaded_events[-MAX_HISTORY_EVENTS:]

    def _persist_state(self) -> None:
        path = self.settings.llm_state_path
        if not path:
            return
        parent = os.path.dirname(os.path.abspath(path))
        payload = {
            "version": _STATE_SCHEMA_VERSION,
            "autoSwitchEnabled": self._auto_switch_enabled,
            "lastCatalogCheckAt": _to_iso(self._last_catalog_check_at),
            "nextCatalogCheckAt": _to_iso(self._next_catalog_check_at),
            "providers": {p: st.to_dict() for p, st in self._providers.items()},
            "tasks": {t: td.to_dict() for t, td in self._tasks.items()},
            "models": [entry.to_dict() for entry in self._models.values()],
            "history": [
                event.model_dump(mode="json", exclude_none=True)
                for event in self._history[-MAX_HISTORY_EVENTS:]
            ],
        }
        tmp_path: str | None = None
        try:
            os.makedirs(parent, exist_ok=True)
            fd, tmp_path = tempfile.mkstemp(prefix=".llm_state.", suffix=".tmp", dir=parent)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    json.dump(payload, fh, indent=2, sort_keys=True)
                    fh.flush()
                    os.fsync(fh.fileno())
            except BaseException:
                with contextlib.suppress(OSError):
                    os.close(fd)
                raise
            os.replace(tmp_path, path)
            tmp_path = None
        except OSError as exc:
            logger.warning("Failed to persist LLM registry state to %s: %s", path, type(exc).__name__)
        finally:
            if tmp_path is not None:
                with contextlib.suppress(OSError):
                    os.remove(tmp_path)

    def _append_event(
        self,
        *,
        task: str,
        trigger: LlmEventTrigger,
        event_type: LlmEventType,
        reason: str,
        old_model: str | None = None,
        new_model: str | None = None,
        actor_label: str | None = None,
        test_results: LlmTestResult | None = None,
    ) -> LlmSwitchEvent:
        event = LlmSwitchEvent(
            eventId=f"llm-evt-{uuid.uuid4().hex[:16]}",
            timestamp=_utc_now(),
            task=task,  # type: ignore[arg-type]
            trigger=trigger,
            eventType=event_type,
            oldModel=old_model,
            newModel=new_model,
            reason=reason,
            actorLabel=actor_label,
            testResults=test_results,
        )
        self._history.append(event)
        if len(self._history) > MAX_HISTORY_EVENTS:
            self._history = self._history[-MAX_HISTORY_EVENTS:]
        LLM_SWITCHES.labels(task, trigger, event_type).inc()
        return event

    async def _emit_events(self, events: list[LlmSwitchEvent]) -> None:
        if events:
            await self._notifier.notify(events)

    def _invalidate_task_cache(self, task: LlmTaskName) -> None:
        if self._cache_invalidator is not None:
            self._cache_invalidator(task)

    def _record_circuit_metric(self, entry: _ModelEntry) -> None:
        is_open = 1.0 if entry.circuit.effective_state(self._clock()) == "open" else 0.0
        LLM_CIRCUIT_OPEN.labels(entry.provider, entry.model).set(is_open)

    def _build_locked_models(self) -> LlmLockedModels:
        mode: ClassifierMode = "baseline"
        if self._classifier_mode_provider is not None:
            mode = self._classifier_mode_provider()
        return LlmLockedModels(
            embedding=LlmLockedEmbedding(
                model=self.settings.embedding_model,
                dim=self.settings.embedding_dim,
                autoSwitchAllowed=False,
                reason="Embedding model is locked because changing it invalidates existing Qdrant vector indices.",
            ),
            classifier=LlmLockedClassifier(
                modelPath=self.settings.classifier_model_path,
                mode=mode,
                autoSwitchAllowed=False,
                reason=(
                    "Local DistilBERT poisoning classifier is pinned and checksum-verified; "
                    "auto-switching is disabled."
                ),
            ),
        )

    def _compute_effective_and_status(
        self,
        task_data: _TaskStateData,
        now: float,
    ) -> tuple[str | None, bool, LlmTaskHealthStatus]:
        candidates = self._ordered_candidate_ids(task_data.task, include_open=False, now=now)
        active = task_data.active_model
        pinned = task_data.pinned_model

        if pinned:
            pinned_entry = self._models.get(pinned)
            if pinned_entry is not None and pinned_entry.lifecycle_status == "retired":
                return None, False, "unavailable"
            if pinned in candidates:
                return pinned, False, "healthy"
            if candidates:
                return candidates[0], True, "fallback"
            # All candidates open/unhealthy
            configured = pinned_entry and self._is_provider_configured(pinned_entry.provider)
            return pinned if configured else None, False, "degraded"

        if active:
            active_entry = self._models.get(active)
            if active_entry is not None and active_entry.lifecycle_status != "retired" and active in candidates:
                return active, False, "healthy"
            if candidates:
                return candidates[0], True, "fallback"
            if active_entry is not None and active_entry.lifecycle_status == "retired":
                return None, False, "unavailable"
            if active_entry is not None and self._is_provider_configured(active_entry.provider):
                return active, False, "degraded"
            return None, False, "unavailable"

        if candidates:
            return candidates[0], True, "fallback"
        return None, False, "unavailable"

    def _ordered_candidate_ids(
        self,
        task: LlmTaskName,
        *,
        include_open: bool,
        now: float | None = None,
    ) -> list[str]:
        current = self._clock() if now is None else now
        task_data = self._tasks[task]
        min_context = self.settings.task_min_context(task)

        ordered: list[str] = []
        seen: set[str] = set()

        def _consider(model_id: str | None, *, is_discovered: bool = False) -> None:
            if not model_id or model_id in seen:
                return
            entry = self._models.get(model_id)
            if entry is None:
                parsed = parse_model_id(model_id)
                if parsed is None:
                    return
                entry = self._ensure_model_entry(model_id, source="discovered" if is_discovered else "allowlist")
                if entry is None:
                    return
            if not self._is_provider_configured(entry.provider):
                return
            if entry.lifecycle_status == "retired":
                return
            if not entry.chat_capable:
                return
            if is_discovered:
                if not self.settings.llm_allow_discovery:
                    return
                if not entry.in_catalog:
                    return
                if entry.context_length is not None and entry.context_length < min_context:
                    return
            if not include_open and not entry.circuit.can_attempt(current):
                return
            seen.add(entry.id)
            ordered.append(entry.id)

        if task_data.pinned_model:
            _consider(task_data.pinned_model)
        else:
            _consider(task_data.active_model)
            # Preferred model is probed automatically once its circuit closes/half-opens.
            _consider(task_data.preferred_model)

        for model_id in task_data.allowlist:
            _consider(model_id)

        # Discovered models only as runtime candidates if already tested & passed.
        for entry in self._models.values():
            if (
                entry.source == "discovered"
                and entry.last_test_result is not None
                and entry.last_test_result.passed
                and entry.last_test_result.task in (None, task)
            ):
                _consider(entry.id, is_discovered=True)

        return ordered

    def get_active_model(self, task: LlmTaskName) -> str | None:
        return self._tasks[task].active_model

    def get_runtime_candidates(self, task: LlmTaskName) -> list[tuple[LlmProviderName, str, str]]:
        """Return ordered `(provider, model, full_id)` candidates for runtime inference.

        Raises AIServiceError(503) immediately when:
        - pinned model is retired (`LLM_PINNED_MODEL_RETIRED`), or
        - no configured, non-retired candidate is available (`LLM_NO_SUITABLE_MODEL`).
        """
        now = self._clock()
        task_data = self._tasks[task]

        if task_data.pinned_model:
            pinned_entry = self._models.get(task_data.pinned_model)
            if pinned_entry is not None and pinned_entry.lifecycle_status == "retired":
                raise AIServiceError(
                    code="LLM_PINNED_MODEL_RETIRED",
                    message=(
                        f"Pinned model '{task_data.pinned_model}' for task '{task}' is retired; "
                        "unpin or change pin to resume."
                    ),
                    status_code=503,
                    details={"task": task, "pinnedModel": task_data.pinned_model},
                )

        if not self._auto_switch_enabled and task_data.active_model:
            active_entry = self._models.get(task_data.active_model)
            if active_entry is not None and active_entry.lifecycle_status == "retired":
                raise AIServiceError(
                    code="LLM_AUTO_SWITCH_DISABLED",
                    message=(
                        f"Active model '{task_data.active_model}' for task '{task}' is retired "
                        "and automatic switching is disabled."
                    ),
                    status_code=503,
                    details={"task": task, "activeModel": task_data.active_model},
                )

        candidate_ids = self._ordered_candidate_ids(task, include_open=False, now=now)
        if not candidate_ids:
            # Check whether all configured candidates are merely in open-circuit cooldown.
            open_ids = self._ordered_candidate_ids(task, include_open=True, now=now)
            if open_ids:
                # Try the soonest-expiring open circuit only if no other exists? Better to
                # report clearly or attempt the pinned/active candidate so we don't fail unnecessarily.
                candidate_ids = open_ids

        if not candidate_ids:
            raise AIServiceError(
                code="LLM_NO_SUITABLE_MODEL",
                message=f"No suitable configured LLM model is available for task '{task}'.",
                status_code=503,
                details={"task": task, "autoSwitchEnabled": self._auto_switch_enabled},
            )

        result: list[tuple[LlmProviderName, str, str]] = []
        for model_id in candidate_ids:
            entry = self._models.get(model_id)
            if entry is not None:
                result.append((entry.provider, entry.model, entry.id))
        return result

    async def handle_model_success(
        self,
        *,
        task: LlmTaskName,
        model_id: str,
        latency_ms: float,
    ) -> None:
        async with self._lock:
            entry = self._ensure_model_entry(model_id)
            if entry is None:
                return
            changed = entry.circuit.record_success()
            had_error = entry.last_error is not None or entry.last_error_kind is not None
            entry.last_error = None
            entry.last_error_kind = None
            entry.last_latency_ms = round(latency_ms, 2)
            entry.last_checked_at = _utc_now()
            if entry.lifecycle_status == "unknown":
                entry.lifecycle_status = "active"
            self._record_circuit_metric(entry)
            task_data = self._tasks[task]
            if task_data.active_model == entry.id and task_data.last_error is not None:
                task_data.last_error = None
                changed = True
            if changed or had_error:
                self._persist_state()

    async def handle_model_error(
        self,
        *,
        task: LlmTaskName,
        model_id: str,
        error_kind: LlmErrorKind,
        error_message: str,
    ) -> str | None:
        """Record a runtime error and trigger verified failover ONLY on retirement.

        Returns a newly promoted model_id if a retirement switch succeeded, else None.
        Raises AIServiceError when pinned model is retired or auto-switch is disabled.
        """
        events_to_emit: list[LlmSwitchEvent] = []
        promoted_model_id: str | None = None
        raise_error: AIServiceError | None = None

        async with self._lock:
            now_dt = _utc_now()
            entry = self._ensure_model_entry(model_id)
            if entry is None:
                return None

            entry.last_checked_at = now_dt
            entry.last_error_kind = error_kind
            entry.last_error = error_message

            task_data = self._tasks[task]
            task_data.last_checked_at = now_dt

            if error_kind == "auth_error":
                # NEVER retire or permanently switch on bad API key.
                self._providers[entry.provider].catalog_status = "auth_error"
                self._providers[entry.provider].last_error = error_message
                self._providers[entry.provider].last_checked_at = now_dt
                LLM_CATALOG_CHECK_STATUS.labels(entry.provider).set(0.0)
                if task_data.active_model == entry.id:
                    task_data.last_error = f"auth_error: {error_message}"
                self._persist_state()
                return None

            if error_kind in ("rate_limit", "timeout", "outage"):
                # NEVER retire or permanently switch on transient errors.
                entry.circuit.record_transient_failure(
                    threshold=self.settings.llm_circuit_failure_threshold,
                    recovery_seconds=self.settings.llm_circuit_recovery_seconds,
                    now=self._clock(),
                )
                self._record_circuit_metric(entry)
                if task_data.active_model == entry.id:
                    task_data.last_error = f"{error_kind}: {error_message}"
                self._persist_state()
                return None

            if error_kind == "retired":
                entry.lifecycle_status = "retired"
                entry.in_catalog = False
                self._record_circuit_metric(entry)

                if task_data.pinned_model == entry.id:
                    task_data.last_error = f"pinned_model_retired: {error_message}"
                    if task_data.pinned_retired_notified_for != entry.id:
                        events_to_emit.append(
                            self._append_event(
                                task=task,
                                trigger="runtime_detected",
                                event_type="pinned_model_retired",
                                old_model=entry.id,
                                new_model=None,
                                reason=(
                                    f"Pinned model '{entry.id}' is retired ({error_message}). "
                                    "Manual intervention required."
                                ),
                            )
                        )
                        task_data.pinned_retired_notified_for = entry.id
                    self._persist_state()
                    raise_error = AIServiceError(
                        code="LLM_PINNED_MODEL_RETIRED",
                        message=(
                            f"Pinned model '{entry.id}' for task '{task}' is retired; "
                            "unpin or change pin to resume."
                        ),
                        status_code=503,
                        details={"task": task, "pinnedModel": entry.id, "reason": error_message},
                    )
                elif task_data.active_model == entry.id:
                    if not self._auto_switch_enabled:
                        task_data.last_error = f"retired_auto_switch_disabled: {error_message}"
                        events_to_emit.append(
                            self._append_event(
                                task=task,
                                trigger="runtime_detected",
                                event_type="model_switch_failed",
                                old_model=entry.id,
                                new_model=None,
                                reason=f"Model '{entry.id}' is retired ({error_message}) but auto-switch is disabled.",
                            )
                        )
                        self._persist_state()
                        raise_error = AIServiceError(
                            code="LLM_AUTO_SWITCH_DISABLED",
                            message=f"Active model '{entry.id}' is retired and automatic switching is disabled.",
                            status_code=503,
                            details={"task": task, "activeModel": entry.id, "reason": error_message},
                        )
                    else:
                        promoted_model_id, promo_events = await self._promote_replacement_locked(
                            task=task,
                            trigger="runtime_detected",
                            old_model=entry.id,
                            reason=f"Runtime retirement detected for '{entry.id}': {error_message}",
                        )
                        events_to_emit.extend(promo_events)
                        self._persist_state()
                else:
                    self._persist_state()
            else:
                self._persist_state()

        await self._emit_events(events_to_emit)
        if raise_error is not None:
            raise raise_error
        return promoted_model_id

    def _promotion_candidates(self, task: LlmTaskName, *, exclude_id: str | None = None) -> list[_ModelEntry]:
        """Ordered candidate entries for permanent promotion: allowlist first, then discovered."""
        task_data = self._tasks[task]
        min_context = self.settings.task_min_context(task)
        ordered: list[_ModelEntry] = []
        seen: set[str] = set()

        def _eligible(entry: _ModelEntry, *, discovered: bool) -> bool:
            if entry.id == exclude_id or entry.id in seen:
                return False
            if not self._is_provider_configured(entry.provider):
                return False
            if self._providers[entry.provider].catalog_status == "auth_error":
                return False
            if entry.lifecycle_status == "retired":
                return False
            if not entry.chat_capable:
                return False
            if discovered:
                if not self.settings.llm_allow_discovery:
                    return False
                if not entry.in_catalog:
                    return False
                if entry.context_length is not None and entry.context_length < min_context:
                    return False
            return True

        for model_id in task_data.allowlist:
            entry = self._ensure_model_entry(model_id, source="allowlist")
            if entry is not None and _eligible(entry, discovered=False):
                seen.add(entry.id)
                ordered.append(entry)

        if self.settings.llm_allow_discovery:
            # Respect LLM_PROVIDER_ORDER first, then prefer known sufficient context length.
            provider_rank = {p: idx for idx, p in enumerate(self.settings.llm_provider_order)}
            discovered = [
                e for e in self._models.values() if e.source == "discovered" and _eligible(e, discovered=True)
            ]
            discovered.sort(
                key=lambda e: (
                    provider_rank.get(e.provider, len(provider_rank)),
                    e.context_length is None,
                    -(e.context_length or 0),
                    e.id,
                )
            )
            for entry in discovered:
                seen.add(entry.id)
                ordered.append(entry)

        return ordered

    async def _run_eval(self, entry: _ModelEntry, task: LlmTaskName) -> LlmTestResult:
        base_url, api_key = self._provider_credentials(entry.provider)
        result = await evaluate_candidate_model(
            settings=self.settings,
            provider=entry.provider,
            model=entry.model,
            task=task,
            base_url=base_url,
            api_key=api_key,
            transport=self._transport,
        )
        entry.last_checked_at = result.checkedAt
        entry.last_latency_ms = result.latencyMs
        entry.last_test_result = result
        if result.passed:
            entry.lifecycle_status = "active"
            entry.last_error = None
            entry.last_error_kind = None
            entry.circuit.record_success()
            self._record_circuit_metric(entry)
        elif result.errorKind == "retired":
            entry.lifecycle_status = "retired"
            entry.in_catalog = False
            entry.last_error_kind = "retired"
            entry.last_error = result.error
        elif result.errorKind == "auth_error":
            entry.last_error_kind = "auth_error"
            entry.last_error = result.error
            self._providers[entry.provider].catalog_status = "auth_error"
            self._providers[entry.provider].last_error = result.error
        else:
            entry.last_error_kind = result.errorKind
            entry.last_error = result.error
        return result

    async def _promote_replacement_locked(
        self,
        *,
        task: LlmTaskName,
        trigger: LlmEventTrigger,
        old_model: str | None,
        reason: str,
    ) -> tuple[str | None, list[LlmSwitchEvent]]:
        task_data = self._tasks[task]
        events: list[LlmSwitchEvent] = []
        candidates = self._promotion_candidates(task, exclude_id=old_model)
        failures: list[str] = []

        for candidate in candidates:
            result = await self._run_eval(candidate, task)
            if result.passed:
                prev = (
                    task_data.active_model
                    if task_data.active_model and task_data.active_model != candidate.id
                    else old_model
                )
                task_data.previous_model = prev
                task_data.active_model = candidate.id
                task_data.last_error = None
                task_data.last_switched_at = _utc_now()
                task_data.last_checked_at = result.checkedAt
                self._invalidate_task_cache(task)
                events.append(
                    self._append_event(
                        task=task,
                        trigger=trigger,
                        event_type="model_switched",
                        old_model=old_model,
                        new_model=candidate.id,
                        reason=f"{reason}. Promoted verified {candidate.source} model '{candidate.id}'.",
                        test_results=result,
                    )
                )
                return candidate.id, events
            failures.append(f"{candidate.id}: {result.error or 'failed'}")

        task_data.last_error = (
            f"No suitable candidate passed verification ({'; '.join(failures)})"
            if failures
            else "No eligible candidate models found"
        )
        events.append(
            self._append_event(
                task=task,
                trigger=trigger,
                event_type="model_switch_failed",
                old_model=old_model,
                new_model=None,
                reason=f"{reason}. {task_data.last_error}",
            )
        )
        return None, events

    async def _fetch_provider_catalog(
        self,
        provider: LlmProviderName,
    ) -> tuple[LlmCatalogStatus, int, str | None, list[Any]]:
        base_url, api_key = self._provider_credentials(provider)
        if not base_url or not api_key:
            return "unconfigured", 0, None, []

        url = f"{base_url}/models"
        headers = {"Authorization": f"Bearer {api_key}"}
        timeout = httpx.Timeout(min(self.settings.llm_timeout_seconds, 15.0))
        try:
            async with httpx.AsyncClient(timeout=timeout, transport=self._transport) as client:
                resp = await client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            kind, msg = classify_exception(exc)
            return "error", 0, f"{kind}:{msg}", []

        if resp.status_code != 200:
            json_body: dict[str, Any] | None = None
            try:
                parsed = resp.json()
                if isinstance(parsed, dict):
                    json_body = parsed
            except ValueError:
                json_body = None
            kind, msg = classify_http_error(resp.status_code, body_text=resp.text, json_body=json_body)
            status: LlmCatalogStatus = "auth_error" if kind == "auth_error" else "error"
            return status, 0, msg, []

        try:
            data = resp.json()
        except ValueError:
            return "error", 0, "invalid_models_json", []

        if not isinstance(data, dict) or not isinstance(data.get("data"), list):
            return "error", 0, "invalid_models_schema", []

        entries = parse_catalog_response(provider, data)
        return "ok", len(entries), None, entries

    async def run_catalog_check(self, trigger: LlmEventTrigger = "daily_check") -> LlmRegistryState:
        """Query /models on each configured provider, detect retirements/discoveries, and evaluate failover."""
        events_to_emit: list[LlmSwitchEvent] = []
        async with self._lock:
            now_dt = _utc_now()
            self._last_catalog_check_at = now_dt
            self._next_catalog_check_at = now_dt + timedelta(seconds=self.settings.llm_check_interval_seconds)

            for provider in ("groq", "nvidia"):
                status, count, err, catalog_entries = await self._fetch_provider_catalog(provider)
                prov_state = self._providers[provider]
                prov_state.catalog_status = status
                prov_state.model_count = count
                prov_state.last_checked_at = now_dt
                prov_state.last_error = err
                LLM_CATALOG_CHECK_STATUS.labels(provider).set(1.0 if status == "ok" else 0.0)

                if status != "ok":
                    # CRITICAL: NEVER mark models retired when /models check fails!
                    continue

                catalog_by_id = {entry.id: entry for entry in catalog_entries}

                # Update all existing models belonging to this provider.
                for model_entry in list(self._models.values()):
                    if model_entry.provider != provider:
                        continue
                    cat = catalog_by_id.get(model_entry.id)
                    model_entry.last_checked_at = now_dt
                    if cat is None:
                        model_entry.in_catalog = False
                        model_entry.lifecycle_status = "retired"
                        model_entry.last_error_kind = "retired"
                        model_entry.last_error = "missing_from_provider_catalog"
                    else:
                        model_entry.in_catalog = True
                        model_entry.context_length = cat.context_length
                        model_entry.chat_capable = cat.chat_capable
                        model_entry.skip_reason = cat.skip_reason
                        if not cat.active:
                            model_entry.lifecycle_status = "retired"
                            model_entry.last_error_kind = "retired"
                            model_entry.last_error = cat.skip_reason or "catalog_inactive"
                        elif model_entry.lifecycle_status in ("unknown", "retired"):
                            model_entry.lifecycle_status = "active"
                            if model_entry.last_error_kind == "retired":
                                model_entry.last_error_kind = None
                                model_entry.last_error = None

                # Register newly discovered entries (both chat and non-chat/paid for visibility).
                if self.settings.llm_allow_discovery:
                    for cat in catalog_entries:
                        if cat.id not in self._models:
                            self._models[cat.id] = _ModelEntry(
                                id=cat.id,
                                provider=cat.provider,
                                model=cat.model,
                                source="discovered",
                                chat_capable=cat.chat_capable,
                                skip_reason=cat.skip_reason,
                                context_length=cat.context_length,
                                in_catalog=True,
                                lifecycle_status="active" if cat.active else "retired",
                                last_checked_at=now_dt,
                            )

            # Evaluate each task after catalog update.
            for task in TASKS:
                task_data = self._tasks[task]
                task_data.last_checked_at = now_dt
                pending_reeval = self._pending_primary_reeval.pop(task, None)

                if task_data.pinned_model:
                    pinned_entry = self._models.get(task_data.pinned_model)
                    if pinned_entry is not None and pinned_entry.lifecycle_status == "retired":
                        task_data.last_error = f"pinned_model_retired: {pinned_entry.last_error or 'retired'}"
                        if task_data.pinned_retired_notified_for != pinned_entry.id:
                            events_to_emit.append(
                                self._append_event(
                                    task=task,
                                    trigger=trigger,
                                    event_type="pinned_model_retired",
                                    old_model=pinned_entry.id,
                                    new_model=None,
                                    reason=(
                                        f"Pinned model '{pinned_entry.id}' is retired "
                                        f"({pinned_entry.last_error or 'catalog_missing'}). "
                                        "Manual intervention required."
                                    ),
                                )
                            )
                            task_data.pinned_retired_notified_for = pinned_entry.id
                    else:
                        task_data.pinned_retired_notified_for = None
                    continue

                # If env primary changed to a new model, evaluate it.
                if pending_reeval is not None:
                    _old_env, new_env = pending_reeval
                    if new_env:
                        new_entry = self._ensure_model_entry(new_env, source="allowlist")
                        if new_entry is not None and new_entry.lifecycle_status == "retired":
                            if self._auto_switch_enabled:
                                _promoted, promo_events = await self._promote_replacement_locked(
                                    task=task,
                                    trigger=trigger,
                                    old_model=new_entry.id,
                                    reason=(
                                        f"Configured primary model '{new_entry.id}' is retired "
                                        f"({new_entry.last_error or 'missing_from_provider_catalog'})"
                                    ),
                                )
                                events_to_emit.extend(promo_events)
                            else:
                                events_to_emit.append(
                                    self._append_event(
                                        task=task,
                                        trigger=trigger,
                                        event_type="model_switch_failed",
                                        old_model=new_entry.id,
                                        new_model=None,
                                        reason=(
                                            f"Configured primary model '{new_entry.id}' is retired "
                                            "but auto-switch is disabled."
                                        ),
                                    )
                                )
                            continue
                        elif (
                            new_entry is not None
                            and new_entry.id != task_data.active_model
                            and self._is_provider_configured(new_entry.provider)
                        ):
                            eval_res = await self._run_eval(new_entry, task)
                            if eval_res.passed:
                                old_active = task_data.active_model
                                task_data.previous_model = old_active
                                task_data.active_model = new_entry.id
                                task_data.last_error = None
                                task_data.last_switched_at = now_dt
                                self._invalidate_task_cache(task)
                                events_to_emit.append(
                                    self._append_event(
                                        task=task,
                                        trigger=trigger,
                                        event_type="model_switched",
                                        old_model=old_active,
                                        new_model=new_entry.id,
                                        reason=f"Environment primary model changed to verified model '{new_entry.id}'.",
                                        test_results=eval_res,
                                    )
                                )
                                continue

                # Check current activeModel health.
                active_id = task_data.active_model
                active_entry = self._models.get(active_id) if active_id else None
                if active_id is None or (active_entry is not None and active_entry.lifecycle_status == "retired"):
                    if not self._auto_switch_enabled:
                        reason = f"Active model '{active_id}' is retired and auto-switch is disabled."
                        task_data.last_error = reason
                        events_to_emit.append(
                            self._append_event(
                                task=task,
                                trigger=trigger,
                                event_type="model_switch_failed",
                                old_model=active_id,
                                new_model=None,
                                reason=reason,
                            )
                        )
                    else:
                        err_label = active_entry.last_error or "missing_from_provider_catalog" if active_entry else ""
                        reason = (
                            f"Active model '{active_id}' is retired ({err_label})"
                            if active_entry is not None
                            else "No active model configured for task"
                        )
                        _promoted, promo_events = await self._promote_replacement_locked(
                            task=task,
                            trigger=trigger,
                            old_model=active_id,
                            reason=reason,
                        )
                        events_to_emit.extend(promo_events)

            self._persist_state()

        await self._emit_events(events_to_emit)
        return self.get_state()

    async def run_manual_test(
        self,
        *,
        task: LlmTaskName | None = None,
        model: str | None = None,
        run_catalog_check: bool = False,
        actor_label: str | None = None,
    ) -> tuple[LlmRegistryState, list[LlmTestResult]]:
        if run_catalog_check:
            await self.run_catalog_check(trigger="admin_test")

        results: list[LlmTestResult] = []
        events_to_emit: list[LlmSwitchEvent] = []
        target_tasks: tuple[LlmTaskName, ...] = (task,) if task else TASKS

        async with self._lock:
            for t in target_tasks:
                target_model_id = model or self._tasks[t].active_model
                if not target_model_id:
                    continue
                parsed = parse_model_id(target_model_id)
                if parsed is None:
                    raise AIServiceError(
                        code="INVALID_MODEL_ID",
                        message=f"Model ID must use 'provider:model' format, got '{target_model_id}'.",
                        status_code=400,
                    )
                entry = self._ensure_model_entry(target_model_id, source="allowlist")
                assert entry is not None
                eval_res = await self._run_eval(entry, t)
                results.append(eval_res)
                events_to_emit.append(
                    self._append_event(
                        task=t,
                        trigger="admin_test",
                        event_type="model_tested",
                        old_model=self._tasks[t].active_model,
                        new_model=entry.id,
                        reason=(
                            "Verification suite passed."
                            if eval_res.passed
                            else (eval_res.error or "Verification suite failed.")
                        ),
                        actor_label=actor_label,
                        test_results=eval_res,
                    )
                )
            self._persist_state()

        await self._emit_events(events_to_emit)
        return self.get_state(), results

    async def pin_model(
        self,
        *,
        task: LlmTaskName,
        model: str | None,
        reason: str | None = None,
        actor_label: str | None = None,
    ) -> LlmRegistryState:
        events_to_emit: list[LlmSwitchEvent] = []
        async with self._lock:
            task_data = self._tasks[task]
            if model is None:
                old_pin = task_data.pinned_model
                task_data.pinned_model = None
                task_data.pinned_retired_notified_for = None
                task_data.preferred_model = task_data.env_primary or (
                    task_data.allowlist[0] if task_data.allowlist else None
                )
                self._invalidate_task_cache(task)
                events_to_emit.append(
                    self._append_event(
                        task=task,
                        trigger="admin_unpin",
                        event_type="model_unpinned",
                        old_model=old_pin,
                        new_model=task_data.active_model,
                        reason=reason or f"Unpinned model '{old_pin}' for task '{task}'.",
                        actor_label=actor_label,
                    )
                )
                self._persist_state()
            else:
                parsed = parse_model_id(model)
                if parsed is None:
                    raise AIServiceError(
                        code="INVALID_MODEL_ID",
                        message=f"Model ID must use 'provider:model' format, got '{model}'.",
                        status_code=400,
                    )
                provider, model_name = parsed
                if not self._is_provider_configured(provider):
                    raise AIServiceError(
                        code="PROVIDER_NOT_CONFIGURED",
                        message=f"Provider '{provider}' is not configured with an API key.",
                        status_code=400,
                    )
                entry = self._ensure_model_entry(format_model_id(provider, model_name), source="allowlist")
                assert entry is not None
                eval_res = await self._run_eval(entry, task)
                if not eval_res.passed:
                    self._persist_state()
                    status_code = 409 if eval_res.errorKind == "retired" else 503
                    raise AIServiceError(
                        code="LLM_PIN_VALIDATION_FAILED",
                        message=f"Cannot pin '{entry.id}': {eval_res.error or 'verification failed'}",
                        status_code=status_code,
                        details={"testResult": eval_res.model_dump(mode="json")},
                    )
                old_active = task_data.active_model
                if old_active and old_active != entry.id:
                    task_data.previous_model = old_active
                task_data.pinned_model = entry.id
                task_data.active_model = entry.id
                task_data.preferred_model = entry.id
                task_data.pinned_retired_notified_for = None
                task_data.last_error = None
                task_data.last_switched_at = _utc_now()
                self._invalidate_task_cache(task)
                events_to_emit.append(
                    self._append_event(
                        task=task,
                        trigger="admin_pin",
                        event_type="model_pinned",
                        old_model=old_active,
                        new_model=entry.id,
                        reason=reason or f"Admin pinned '{entry.id}' for task '{task}'.",
                        actor_label=actor_label,
                        test_results=eval_res,
                    )
                )
                self._persist_state()

        await self._emit_events(events_to_emit)
        return self.get_state()

    async def rollback_model(
        self,
        *,
        task: LlmTaskName,
        target_model: str | None = None,
        reason: str | None = None,
        actor_label: str | None = None,
    ) -> LlmRegistryState:
        events_to_emit: list[LlmSwitchEvent] = []
        async with self._lock:
            task_data = self._tasks[task]
            target = target_model or task_data.previous_model
            if not target:
                raise AIServiceError(
                    code="NO_ROLLBACK_TARGET",
                    message=f"No previous model recorded to roll back task '{task}'.",
                    status_code=409,
                )
            parsed = parse_model_id(target)
            if parsed is None:
                raise AIServiceError(
                    code="INVALID_MODEL_ID",
                    message=f"Model ID must use 'provider:model' format, got '{target}'.",
                    status_code=400,
                )
            provider, model_name = parsed
            if not self._is_provider_configured(provider):
                raise AIServiceError(
                    code="PROVIDER_NOT_CONFIGURED",
                    message=f"Provider '{provider}' is not configured with an API key.",
                    status_code=400,
                )
            entry = self._ensure_model_entry(format_model_id(provider, model_name), source="allowlist")
            assert entry is not None
            eval_res = await self._run_eval(entry, task)
            if not eval_res.passed:
                self._persist_state()
                status_code = 409 if eval_res.errorKind == "retired" else 503
                raise AIServiceError(
                    code="LLM_ROLLBACK_VALIDATION_FAILED",
                    message=f"Cannot roll back to '{entry.id}': {eval_res.error or 'verification failed'}",
                    status_code=status_code,
                    details={"testResult": eval_res.model_dump(mode="json")},
                )

            old_active = task_data.active_model
            task_data.previous_model = old_active
            task_data.active_model = entry.id
            if task_data.pinned_model and task_data.pinned_model != entry.id:
                task_data.pinned_model = None
                task_data.pinned_retired_notified_for = None
            task_data.last_error = None
            task_data.last_switched_at = _utc_now()
            self._invalidate_task_cache(task)
            events_to_emit.append(
                self._append_event(
                    task=task,
                    trigger="admin_rollback",
                    event_type="model_rolled_back",
                    old_model=old_active,
                    new_model=entry.id,
                    reason=reason or f"Admin rolled back task '{task}' from '{old_active}' to '{entry.id}'.",
                    actor_label=actor_label,
                    test_results=eval_res,
                )
            )
            self._persist_state()

        await self._emit_events(events_to_emit)
        return self.get_state()

    async def update_settings(
        self,
        *,
        auto_switch_enabled: bool,
        actor_label: str | None = None,
    ) -> LlmRegistryState:
        async with self._lock:
            self._auto_switch_enabled = auto_switch_enabled
            event = self._append_event(
                task="system",
                trigger="admin_settings",
                event_type="auto_switch_toggled",
                reason=f"Automatic LLM model switching {'enabled' if auto_switch_enabled else 'disabled'}.",
                actor_label=actor_label,
            )
            self._persist_state()
        await self._emit_events([event])
        return self.get_state()

    def get_state(self) -> LlmRegistryState:
        now = self._clock()
        providers_out: list[LlmProviderHealth] = []
        for provider in ("groq", "nvidia"):
            st = self._providers[provider]
            configured = self._is_provider_configured(provider)
            providers_out.append(
                LlmProviderHealth(
                    provider=provider,
                    configured=configured,
                    catalogStatus=st.catalog_status if configured else "unconfigured",
                    modelCount=st.model_count,
                    lastCheckedAt=st.last_checked_at,
                    lastError=st.last_error,
                )
            )

        tasks_out: list[LlmTaskState] = []
        for task in TASKS:
            td = self._tasks[task]
            effective, fallback_active, status = self._compute_effective_and_status(td, now)
            tasks_out.append(
                LlmTaskState(
                    task=task,
                    displayName=_TASK_DISPLAY_NAMES[task],
                    requirements=LlmTaskRequirements(
                        minContext=self.settings.task_min_context(task),
                        requireJson=True,
                        requireChat=True,
                        latencyLimitMs=self.settings.llm_eval_latency_limit_ms,
                    ),
                    allowlist=list(td.allowlist),
                    activeModel=td.active_model,
                    effectiveModel=effective,
                    preferredModel=td.preferred_model,
                    previousModel=td.previous_model,
                    pinnedModel=td.pinned_model,
                    fallbackActive=fallback_active,
                    status=status,
                    lastError=td.last_error,
                    lastCheckedAt=td.last_checked_at,
                    lastSwitchedAt=td.last_switched_at,
                )
            )

        models_out: list[LlmModelRecord] = []
        for entry in sorted(self._models.values(), key=lambda e: (e.source != "allowlist", e.provider, e.model)):
            c_state = entry.circuit.effective_state(now)
            models_out.append(
                LlmModelRecord(
                    id=entry.id,
                    provider=entry.provider,
                    model=entry.model,
                    source=entry.source,  # type: ignore[arg-type]
                    chatCapable=entry.chat_capable,
                    skipReason=entry.skip_reason,
                    contextLength=entry.context_length,
                    inCatalog=entry.in_catalog,
                    lifecycleStatus=entry.lifecycle_status,
                    circuitState=c_state,
                    consecutiveFailures=entry.circuit.consecutive_failures,
                    lastErrorKind=entry.last_error_kind,
                    lastError=entry.last_error,
                    lastCheckedAt=entry.last_checked_at,
                    lastLatencyMs=entry.last_latency_ms,
                    openUntil=entry.circuit.open_until_datetime(now),
                    lastTestResult=entry.last_test_result,
                )
            )

        return LlmRegistryState(
            autoSwitchEnabled=self._auto_switch_enabled,
            allowDiscovery=self.settings.llm_allow_discovery,
            checkIntervalSeconds=self.settings.llm_check_interval_seconds,
            lastCatalogCheckAt=self._last_catalog_check_at,
            nextCatalogCheckAt=self._next_catalog_check_at,
            lockedModels=self._build_locked_models(),
            providers=providers_out,
            tasks=tasks_out,
            models=models_out,
            history=list(reversed(self._history)),
        )

    async def start_scheduler(self) -> None:
        """Start optional startup check and periodic daily catalog check loop."""
        if self._scheduler_task is not None and not self._scheduler_task.done():
            return
        self._stop_event = asyncio.Event()

        async def _loop() -> None:
            if self.settings.llm_startup_check:
                try:
                    await self.run_catalog_check(trigger="startup_check")
                except Exception as exc:  # pragma: no cover - defensive guard
                    logger.warning("Startup LLM catalog check failed: %s", type(exc).__name__)
            interval = max(60, self.settings.llm_check_interval_seconds)
            while not self._stop_event.is_set():
                try:
                    await asyncio.wait_for(self._stop_event.wait(), timeout=interval)
                    break
                except TimeoutError:
                    pass
                try:
                    await self.run_catalog_check(trigger="daily_check")
                except Exception as exc:  # pragma: no cover - defensive guard
                    logger.warning("Daily LLM catalog check failed: %s", type(exc).__name__)

        self._scheduler_task = asyncio.create_task(_loop())

    async def stop_scheduler(self) -> None:
        self._stop_event.set()
        if self._scheduler_task is not None:
            self._scheduler_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._scheduler_task
            self._scheduler_task = None
