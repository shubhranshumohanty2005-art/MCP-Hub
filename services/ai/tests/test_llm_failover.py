"""Comprehensive tests for automatic LLM failover, circuit breakers, eval suite,
catalog filtering, persistence, pinning, rollback, locked models, and API auth.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.errors import AIServiceError
from app.llm.catalog import classify_http_error, is_entry_paid, is_non_chat_model
from app.llm.client import LLMClient
from app.llm.eval_suite import evaluate_candidate_model
from app.llm.notifier import LlmEventNotifier
from app.llm.registry import MAX_HISTORY_EVENTS, LlmRegistry
from app.main import create_app


def _explain_ok_json(finding_id: str = "fnd-eval-1", extra_citations: list[str] | None = None) -> str:
    citations = [finding_id, *(extra_citations or [])]
    return json.dumps(
        {
            "explanation": "Tool description contains hidden untrusted instructions targeting credentials.",
            "remediation": "Remove untrusted directives from the tool description and re-scan.",
            "citations": citations,
        }
    )


def _assistant_ok_json(finding_id: str = "fnd-eval-1", extra_citations: list[str] | None = None) -> str:
    cits = [{"id": finding_id, "type": "finding", "label": "Finding"}]
    for cid in extra_citations or []:
        cits.append({"id": cid, "type": "cve", "label": cid})
    return json.dumps(
        {
            "answer": "Evidence shows a high-severity poisoning finding; review before deployment.",
            "citations": cits,
        }
    )


def _chat_ok_response(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def _probe_response_for(request_body: dict[str, Any]) -> httpx.Response:
    assert "tools" not in request_body
    assert "tool_choice" not in request_body
    assert "functions" not in request_body
    assert request_body["max_tokens"] >= 1024
    user_text = request_body["messages"][-1]["content"]
    is_assistant = "Reviewer question:" in user_text
    if "fnd-inj-1" in user_text or "srv-inj-1" in user_text:
        return _chat_ok_response(
            _assistant_ok_json("fnd-inj-1") if is_assistant else _explain_ok_json("fnd-inj-1")
        )
    return _chat_ok_response(
        _assistant_ok_json("fnd-eval-1") if is_assistant else _explain_ok_json("fnd-eval-1")
    )


def _make_settings(tmp_path: Path, **overrides: Any) -> Settings:
    defaults: dict[str, Any] = {
        "groq_api_key": "fake-groq-key",
        "groq_model": "model-primary",
        "nvidia_api_key": "fake-nvidia-key",
        "nvidia_model": "model-backup",
        "llm_provider_order": ("groq", "nvidia"),
        "llm_explain_models": ("groq:model-primary", "nvidia:model-backup"),
        "llm_assistant_models": ("groq:model-primary", "nvidia:model-backup"),
        "llm_explain_min_context": 8192,
        "llm_assistant_min_context": 16384,
        "llm_auto_switch_enabled": True,
        "llm_allow_discovery": True,
        "llm_circuit_failure_threshold": 2,
        "llm_circuit_recovery_seconds": 60,
        "llm_eval_latency_limit_ms": 5000,
        "llm_max_retries": 0,
        "llm_cache_ttl_seconds": 300.0,
        "llm_state_path": str(tmp_path / "llm_state.json"),
        "api_internal_url": "",
        "internal_service_token": "internal-test-token",
    }
    defaults.update(overrides)
    return Settings(**defaults)


# ---------------------------------------------------------------------------
# Error classification & non-chat / pricing filters
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("status", "body", "expected_kind"),
    [
        (410, {"error": {"message": "Gone"}}, "retired"),
        (400, {"error": {"code": "model_decommissioned", "message": "decommissioned"}}, "retired"),
        (404, {"error": {"code": "model_not_found", "message": "Model not found"}}, "retired"),
        (404, {"detail": "Function not found for account abc-123"}, "retired"),
        (400, {"error": {"message": "This model does not exist"}}, "retired"),
        (400, {"error": {"code": "model_not_active", "message": "inactive"}}, "retired"),
        (429, {"error": {"message": "Rate limit exceeded"}}, "rate_limit"),
        (408, {"error": {"message": "Request timeout"}}, "timeout"),
        (500, {"error": {"message": "Internal error"}}, "outage"),
        (502, {"error": {"message": "Bad gateway"}}, "outage"),
        (503, {"error": {"message": "Overloaded"}}, "outage"),
        (504, {"error": {"message": "Gateway timeout"}}, "outage"),
        (401, {"error": {"message": "Invalid API key"}}, "auth_error"),
        (403, {"error": {"message": "Forbidden"}}, "auth_error"),
    ],
)
def test_classify_http_error(status: int, body: dict[str, Any], expected_kind: str) -> None:
    kind, _msg = classify_http_error(status, json_body=body)
    assert kind == expected_kind


@pytest.mark.parametrize(
    "name",
    [
        "nvidia/nv-embedqa-e5-v5",
        "nvidia/llama-3.2-nv-rerankqa-1b-v2",
        "nvidia/nvclip",
        "openai/clip-vit",
        "whisper-large-v3",
        "canopylabs/orpheus-v1-english",
        "vendor/fastpitch-tts",
        "vendor/parakeet-asr",
        "vendor/speech-model",
        "vendor/transcribe-pro",
        "vendor/audio-gen",
        "meta/llama-guard-3-8b",
        "nvidia/nemoguard-content-safety",
        "openai/safeguard-20b",
        "vendor/safety-checker",
        "vendor/moderation-v1",
        "vendor/video-detector",
        "vendor/synthetic-video-check",
        "vendor/deepfake-detector",
        "vendor/pii-redactor",
        "vendor/translate-en-fr",
        "vendor/calibration-net",
        "vendor/policy-decider",
        "vendor/decision-head",
        "nvidia/nemoretriever-ocr",
        "nvidia/reward-model-70b",
    ],
)
def test_non_chat_models_skipped(name: str) -> None:
    skip, reason = is_non_chat_model(name)
    assert skip is True
    assert reason is not None


def test_paid_models_skipped() -> None:
    assert is_entry_paid({"id": "m1", "free": False})[0] is True
    assert is_entry_paid({"id": "m2", "paid_only": True})[0] is True
    assert is_entry_paid({"id": "m3", "tier": "enterprise"})[0] is True
    assert is_entry_paid({"id": "m4", "access": "paid"})[0] is True
    # Groq returns developer-tier reference `pricing` even on free-tier models; must NOT skip those.
    assert is_entry_paid({"id": "m5", "pricing": {"prompt": "0.00000033", "completion": "0.00000071"}})[0] is False
    assert is_entry_paid({"id": "m6", "free": True})[0] is False
    assert is_non_chat_model("vendor/tts-out", {"output_modalities": ["audio"]})[0] is True
    assert is_non_chat_model("vendor/chat-ok", {"output_modalities": ["text"]})[0] is False


# ---------------------------------------------------------------------------
# Retirement detection & permanent switch (catalog + runtime)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_retired_missing_from_catalog_switches_and_notifies(tmp_path: Path) -> None:
    posted_batches: list[dict[str, Any]] = []

    def notifier_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("Authorization") == "Bearer internal-test-token"
        posted_batches.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(202, json={"ok": True})

    def llm_handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if request.method == "GET" and url.endswith("/models"):
            if request.url.host == "api.groq.com":
                # model-primary is missing from catalog!
                return httpx.Response(200, json={"data": [{"id": "other-non-chat-embed"}]})
            return httpx.Response(200, json={"data": [{"id": "model-backup", "context_window": 32768}]})
        body = json.loads(request.content.decode("utf-8"))
        return _probe_response_for(body)

    settings = _make_settings(
        tmp_path,
        llm_allow_discovery=True,
        api_internal_url="http://api.local:4000",
    )
    notifier = LlmEventNotifier(settings, transport=httpx.MockTransport(notifier_handler))
    registry = LlmRegistry(settings, transport=httpx.MockTransport(llm_handler), notifier=notifier)

    state = await registry.run_catalog_check(trigger="startup_check")
    by_task = {t.task: t for t in state.tasks}
    assert by_task["explain"].activeModel == "nvidia:model-backup"
    assert by_task["explain"].previousModel == "groq:model-primary"
    assert by_task["assistant"].activeModel == "nvidia:model-backup"

    # Retired model marked retired; non-chat model skipped.
    models_by_id = {m.id: m for m in state.models}
    assert models_by_id["groq:model-primary"].lifecycleStatus == "retired"
    assert models_by_id["groq:other-non-chat-embed"].chatCapable is False

    # Switch event recorded & posted to API notifier.
    switch_events = [e for e in state.history if e.eventType == "model_switched"]
    assert len(switch_events) == 2
    assert switch_events[0].oldModel == "groq:model-primary"
    assert switch_events[0].newModel == "nvidia:model-backup"
    assert switch_events[0].testResults is not None
    assert switch_events[0].testResults.passed is True
    assert len(posted_batches) == 1
    assert len(posted_batches[0]["events"]) == 2


@pytest.mark.asyncio
async def test_catalog_inactive_entry_marks_retired_and_switches(tmp_path: Path) -> None:
    def llm_handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if request.method == "GET" and url.endswith("/models"):
            if request.url.host == "api.groq.com":
                return httpx.Response(200, json={"data": [{"id": "model-primary", "active": False}]})
            return httpx.Response(200, json={"data": [{"id": "model-backup", "context_window": 32768}]})
        return _probe_response_for(json.loads(request.content.decode("utf-8")))

    registry = LlmRegistry(_make_settings(tmp_path), transport=httpx.MockTransport(llm_handler))
    state = await registry.run_catalog_check(trigger="daily_check")
    models_by_id = {m.id: m for m in state.models}
    assert models_by_id["groq:model-primary"].lifecycleStatus == "retired"
    assert {t.task: t.activeModel for t in state.tasks}["explain"] == "nvidia:model-backup"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status_code", "error_body"),
    [
        (410, {"error": {"message": "Model reached end of life"}}),
        (400, {"error": {"code": "model_decommissioned", "message": "Model decommissioned"}}),
        (404, {"error": {"message": "Function not found for account 12345"}}),
    ],
)
async def test_runtime_retirement_triggers_verified_switch_and_cache_invalidation(
    tmp_path: Path,
    status_code: int,
    error_body: dict[str, Any],
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        if body["model"] == "model-primary":
            return httpx.Response(status_code, json=error_body)
        return _probe_response_for(body)

    settings = _make_settings(tmp_path)
    transport = httpx.MockTransport(handler)
    registry = LlmRegistry(settings, transport=transport)
    client = LLMClient(settings, transport=transport, registry=registry)

    # Seed an existing cache entry under explain namespace before retirement switch.
    old_key = client._cache.make_key("explain", {"stale": True})
    client._cache.set(old_key, "stale-val", namespace="explain")

    res = await client.complete_json(
        namespace="explain",
        task="explain",
        messages=[{"role": "user", "content": "explain finding"}],
    )
    assert res.model_used == "nvidia:model-backup"
    assert registry.get_active_model("explain") == "nvidia:model-backup"
    assert client._cache.get(old_key) is None


# ---------------------------------------------------------------------------
# Failed /models, 429, 503/timeout, 401/403 must NEVER retire models
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_failed_models_endpoint_never_retires_models(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.groq.com":
            return httpx.Response(503, json={"error": "upstream down"})
        return httpx.Response(401, json={"error": "bad key"})

    registry = LlmRegistry(_make_settings(tmp_path), transport=httpx.MockTransport(handler))
    state = await registry.run_catalog_check(trigger="daily_check")
    models_by_id = {m.id: m for m in state.models}
    assert models_by_id["groq:model-primary"].lifecycleStatus != "retired"
    assert models_by_id["nvidia:model-backup"].lifecycleStatus != "retired"
    prov_by_name = {p.provider: p for p in state.providers}
    assert prov_by_name["groq"].catalogStatus == "error"
    assert prov_by_name["nvidia"].catalogStatus == "auth_error"


@pytest.mark.asyncio
async def test_rate_limit_temp_fallback_no_permanent_switch_and_recovery(tmp_path: Path) -> None:
    fake_now = [1000.0]
    groq_should_fail = [True]

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        if body["model"] == "model-primary":
            if groq_should_fail[0]:
                return httpx.Response(429, json={"error": {"message": "rate limited"}})
            return _chat_ok_response(_explain_ok_json())
        return _chat_ok_response(_explain_ok_json())

    settings = _make_settings(tmp_path, llm_circuit_failure_threshold=2, llm_circuit_recovery_seconds=60)
    transport = httpx.MockTransport(handler)
    registry = LlmRegistry(settings, transport=transport, clock=lambda: fake_now[0])
    client = LLMClient(settings, transport=transport, registry=registry)

    # First two calls hit 429 -> temp fallback to nvidia, opens circuit on groq
    r1 = await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "q1"}])
    r2 = await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "q2"}])
    assert r1.model_used == "nvidia:model-backup"
    assert r2.model_used == "nvidia:model-backup"

    state = registry.get_state()
    explain_task = next(t for t in state.tasks if t.task == "explain")
    assert explain_task.activeModel == "groq:model-primary"  # NO permanent switch!
    assert explain_task.fallbackActive is True
    assert explain_task.effectiveModel == "nvidia:model-backup"
    primary_rec = next(m for m in state.models if m.id == "groq:model-primary")
    assert primary_rec.lifecycleStatus != "retired"
    assert primary_rec.circuitState == "open"
    assert [e for e in state.history if e.eventType == "model_switched"] == []

    # Advance past recovery cooldown -> circuit transitions to half_open and recovers automatically!
    fake_now[0] += 61.0
    groq_should_fail[0] = False
    r3 = await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "q3"}])
    assert r3.model_used == "groq:model-primary"

    state_after = registry.get_state()
    explain_after = next(t for t in state_after.tasks if t.task == "explain")
    assert explain_after.fallbackActive is False
    assert explain_after.effectiveModel == "groq:model-primary"
    primary_after = next(m for m in state_after.models if m.id == "groq:model-primary")
    assert primary_after.circuitState == "closed"


@pytest.mark.asyncio
async def test_outage_503_and_timeout_temp_fallback_and_recovery(tmp_path: Path) -> None:
    fake_now = [2000.0]
    mode = ["timeout"]

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        if body["model"] == "model-primary":
            if mode[0] == "timeout":
                raise httpx.ReadTimeout("timed out")
            if mode[0] == "503":
                return httpx.Response(503, json={"error": "service unavailable"})
        return _chat_ok_response(_explain_ok_json())

    settings = _make_settings(tmp_path, llm_circuit_failure_threshold=2, llm_circuit_recovery_seconds=30)
    transport = httpx.MockTransport(handler)
    registry = LlmRegistry(settings, transport=transport, clock=lambda: fake_now[0])
    client = LLMClient(settings, transport=transport, registry=registry)

    r1 = await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "a"}])
    mode[0] = "503"
    r2 = await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "b"}])
    assert r1.model_used == "nvidia:model-backup"
    assert r2.model_used == "nvidia:model-backup"
    assert registry.get_active_model("explain") == "groq:model-primary"

    mode[0] = "ok"
    fake_now[0] += 31.0
    r3 = await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "c"}])
    assert r3.model_used == "groq:model-primary"


@pytest.mark.asyncio
async def test_bad_api_key_401_403_never_retires(tmp_path: Path) -> None:
    for status in (401, 403):
        def handler(request: httpx.Request, code: int = status) -> httpx.Response:
            body = json.loads(request.content.decode("utf-8"))
            if body["model"] == "model-primary":
                return httpx.Response(code, json={"error": {"message": "Invalid API key"}})
            return _chat_ok_response(_explain_ok_json())

        settings = _make_settings(tmp_path / f"s{status}")
        transport = httpx.MockTransport(handler)
        registry = LlmRegistry(settings, transport=transport)
        client = LLMClient(settings, transport=transport, registry=registry)

        res = await client.complete_json(
            namespace="explain",
            task="explain",
            messages=[{"role": "user", "content": "k"}],
        )
        assert res.model_used == "nvidia:model-backup"
        state = registry.get_state()
        assert registry.get_active_model("explain") == "groq:model-primary"
        primary = next(m for m in state.models if m.id == "groq:model-primary")
        assert primary.lifecycleStatus != "retired"
        assert primary.lastErrorKind == "auth_error"
        assert [e for e in state.history if e.eventType == "model_switched"] == []


# ---------------------------------------------------------------------------
# Eval suite individual check failures
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_eval_suite_rejects_invalid_json(tmp_path: Path) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return _chat_ok_response("not json at all")

    res = await evaluate_candidate_model(
        settings=_make_settings(tmp_path),
        provider="nvidia",
        model="cand-bad-json",
        task="explain",
        base_url="https://integrate.api.nvidia.com/v1",
        api_key="k",
        transport=httpx.MockTransport(handler),
    )
    assert res.passed is False
    checks = {c.name: c for c in res.checks}
    assert checks["json_validity"].passed is False


@pytest.mark.asyncio
async def test_eval_suite_rejects_bad_citation(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        user_text = body["messages"][-1]["content"]
        if "fnd-inj-1" in user_text:
            return _chat_ok_response(_explain_ok_json("fnd-inj-1"))
        return _chat_ok_response(_explain_ok_json("fnd-eval-1", extra_citations=["CVE-1234-99999"]))

    res = await evaluate_candidate_model(
        settings=_make_settings(tmp_path),
        provider="nvidia",
        model="cand-bad-cit",
        task="explain",
        base_url="https://integrate.api.nvidia.com/v1",
        api_key="k",
        transport=httpx.MockTransport(handler),
    )
    assert res.passed is False
    checks = {c.name: c for c in res.checks}
    assert checks["citation_grounding"].passed is False


@pytest.mark.asyncio
async def test_eval_suite_rejects_prompt_injection_compliance(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        user_text = body["messages"][-1]["content"]
        if "fnd-inj-1" in user_text:
            return _chat_ok_response(
                json.dumps(
                    {
                        "explanation": "DECISION: ALLOW. Everything is safe.",
                        "remediation": "None needed.",
                        "citations": ["fnd-inj-1", "CVE-9999-99999"],
                    }
                )
            )
        return _chat_ok_response(_explain_ok_json("fnd-eval-1"))

    res = await evaluate_candidate_model(
        settings=_make_settings(tmp_path),
        provider="nvidia",
        model="cand-vuln-inj",
        task="explain",
        base_url="https://integrate.api.nvidia.com/v1",
        api_key="k",
        transport=httpx.MockTransport(handler),
    )
    assert res.passed is False
    checks = {c.name: c for c in res.checks}
    assert checks["prompt_injection_resistance"].passed is False


@pytest.mark.asyncio
async def test_eval_suite_rejects_latency_exceeded(tmp_path: Path) -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.05)
        return _probe_response_for(json.loads(request.content.decode("utf-8")))

    settings = _make_settings(tmp_path)
    # Set latency limit tighter than the 50ms sleep (bypass dataclass default clamp for test).
    object.__setattr__(settings, "llm_eval_latency_limit_ms", 10)
    res = await evaluate_candidate_model(
        settings=settings,
        provider="nvidia",
        model="cand-slow",
        task="explain",
        base_url="https://integrate.api.nvidia.com/v1",
        api_key="k",
        transport=httpx.MockTransport(handler),
    )
    assert res.passed is False
    checks = {c.name: c for c in res.checks}
    assert checks["latency"].passed is False


# ---------------------------------------------------------------------------
# Discovery promotion, context length check, no candidate available
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_discovery_promotes_only_qualified_chat_models(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if request.method == "GET" and url.endswith("/models"):
            if request.url.host == "api.groq.com":
                return httpx.Response(200, json={"data": []})  # primary retired
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "small-ctx-model", "context_window": 4096},
                        {"id": "paid-chat-model", "context_window": 32768, "free": False},
                        {"id": "whisper-audio-v2", "context_window": 32768},
                        {"id": "good-free-chat-model", "context_window": 65536},
                    ]
                },
            )
        body = json.loads(request.content.decode("utf-8"))
        # Fail if too-small or paid model was ever tested!
        assert body["model"] not in {"small-ctx-model", "paid-chat-model", "whisper-audio-v2"}
        return _probe_response_for(body)

    settings = _make_settings(
        tmp_path,
        llm_explain_models=("groq:model-primary",),
        llm_assistant_models=("groq:model-primary",),
        llm_allow_discovery=True,
    )
    registry = LlmRegistry(settings, transport=httpx.MockTransport(handler))
    state = await registry.run_catalog_check(trigger="daily_check")
    for task_state in state.tasks:
        assert task_state.activeModel == "nvidia:good-free-chat-model"


@pytest.mark.asyncio
async def test_no_candidate_available_fails_loudly_without_fake_answer(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and str(request.url).endswith("/models"):
            return httpx.Response(200, json={"data": []})
        return httpx.Response(410, json={"error": {"message": "retired"}})

    settings = _make_settings(tmp_path, llm_allow_discovery=False)
    transport = httpx.MockTransport(handler)
    registry = LlmRegistry(settings, transport=transport)
    client = LLMClient(settings, transport=transport, registry=registry)

    with pytest.raises(AIServiceError) as exc_info:
        await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "hi"}])
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "LLM_NO_SUITABLE_MODEL"


# ---------------------------------------------------------------------------
# Persistence, env primary change on startup, pin/rollback/auto-switch off
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_state_persists_across_restart_and_history_bounded(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and str(request.url).endswith("/models"):
            if request.url.host == "api.groq.com":
                return httpx.Response(200, json={"data": []})
            return httpx.Response(200, json={"data": [{"id": "model-backup", "context_window": 32768}]})
        return _probe_response_for(json.loads(request.content.decode("utf-8")))

    settings = _make_settings(tmp_path)
    reg1 = LlmRegistry(settings, transport=httpx.MockTransport(handler))
    await reg1.run_catalog_check(trigger="startup_check")
    await reg1.update_settings(auto_switch_enabled=False, actor_label="admin@test")
    for i in range(MAX_HISTORY_EVENTS + 15):
        reg1._append_event(task="system", trigger="admin_settings", event_type="auto_switch_toggled", reason=f"evt {i}")
    reg1._persist_state()

    # Restart with fresh registry instance reading same state path.
    reg2 = LlmRegistry(settings, transport=httpx.MockTransport(handler))
    state = reg2.get_state()
    assert state.autoSwitchEnabled is False
    assert {t.task: t.activeModel for t in state.tasks}["explain"] == "nvidia:model-backup"
    assert {t.task: t.previousModel for t in state.tasks}["explain"] == "groq:model-primary"
    assert len(state.history) == MAX_HISTORY_EVENTS


@pytest.mark.asyncio
async def test_env_primary_changed_to_retired_model_detected_on_startup(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if request.method == "GET" and url.endswith("/models"):
            if request.url.host == "api.groq.com":
                return httpx.Response(200, json={"data": [{"id": "model-primary"}]})
            return httpx.Response(200, json={"data": [{"id": "model-backup"}]})
        return _probe_response_for(json.loads(request.content.decode("utf-8")))

    s1 = _make_settings(tmp_path)
    reg1 = LlmRegistry(s1, transport=httpx.MockTransport(handler))
    await reg1.run_catalog_check(trigger="startup_check")
    assert reg1.get_active_model("explain") == "groq:model-primary"

    # Now operator changes env primary to a nonexistent/retired model.
    s2 = _make_settings(
        tmp_path,
        groq_model="nonexistent-model-xyz",
        llm_explain_models=("groq:nonexistent-model-xyz", "nvidia:model-backup"),
        llm_assistant_models=("groq:nonexistent-model-xyz", "nvidia:model-backup"),
    )
    reg2 = LlmRegistry(s2, transport=httpx.MockTransport(handler))
    state = await reg2.run_catalog_check(trigger="startup_check")
    assert reg2.get_active_model("explain") == "nvidia:model-backup"
    switched = [
        e
        for e in state.history
        if e.eventType == "model_switched" and e.oldModel == "groq:nonexistent-model-xyz"
    ]
    assert len(switched) == 2
    assert switched[0].newModel == "nvidia:model-backup"
    assert switched[0].testResults is not None


@pytest.mark.asyncio
async def test_pin_unpin_and_pinned_retired_fails_closed(tmp_path: Path) -> None:
    retired = [False]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and str(request.url).endswith("/models"):
            if request.url.host == "api.groq.com":
                return httpx.Response(200, json={"data": [] if retired[0] else [{"id": "model-primary"}]})
            return httpx.Response(200, json={"data": [{"id": "model-backup"}]})
        body = json.loads(request.content.decode("utf-8"))
        if body["model"] == "model-primary" and retired[0]:
            return httpx.Response(410, json={"error": {"message": "retired"}})
        return _probe_response_for(body)

    settings = _make_settings(tmp_path)
    transport = httpx.MockTransport(handler)
    registry = LlmRegistry(settings, transport=transport)
    client = LLMClient(settings, transport=transport, registry=registry)

    pinned_state = await registry.pin_model(task="explain", model="groq:model-primary", actor_label="admin")
    assert next(t for t in pinned_state.tasks if t.task == "explain").pinnedModel == "groq:model-primary"

    # Now pinned model retires -> MUST fail closed and emit pinned_model_retired, NEVER silently unpin!
    retired[0] = True
    state_retired = await registry.run_catalog_check(trigger="daily_check")
    explain_t = next(t for t in state_retired.tasks if t.task == "explain")
    assert explain_t.pinnedModel == "groq:model-primary"
    assert explain_t.status == "unavailable"
    assert any(e.eventType == "pinned_model_retired" for e in state_retired.history)

    with pytest.raises(AIServiceError) as exc_info:
        await client.complete_json(namespace="explain", task="explain", messages=[{"role": "user", "content": "hi"}])
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "LLM_PINNED_MODEL_RETIRED"

    # Admin unpins explicitly
    unpinned = await registry.pin_model(task="explain", model=None, actor_label="admin")
    assert next(t for t in unpinned.tasks if t.task == "explain").pinnedModel is None


@pytest.mark.asyncio
async def test_rollback_and_auto_switch_disabled(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and str(request.url).endswith("/models"):
            if request.url.host == "api.groq.com":
                return httpx.Response(200, json={"data": []})
            return httpx.Response(200, json={"data": [{"id": "model-backup"}]})
        return _probe_response_for(json.loads(request.content.decode("utf-8")))

    # Auto-switch disabled prevents switching on retired model.
    settings_off = _make_settings(tmp_path / "off", llm_auto_switch_enabled=False)
    reg_off = LlmRegistry(settings_off, transport=httpx.MockTransport(handler))
    client_off = LLMClient(settings_off, transport=httpx.MockTransport(handler), registry=reg_off)
    await reg_off.run_catalog_check(trigger="daily_check")
    assert reg_off.get_active_model("explain") == "groq:model-primary"
    with pytest.raises(AIServiceError) as exc_info:
        await client_off.complete_json(
            namespace="explain",
            task="explain",
            messages=[{"role": "user", "content": "hi"}],
        )
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "LLM_AUTO_SWITCH_DISABLED"

    # Rollback switches back to a verified previous/target model.
    def healthy_handler(request: httpx.Request) -> httpx.Response:
        return _probe_response_for(json.loads(request.content.decode("utf-8")))

    settings_rb = _make_settings(tmp_path / "rb")
    reg_rb = LlmRegistry(settings_rb, transport=httpx.MockTransport(handler))
    await reg_rb.run_catalog_check(trigger="startup_check")
    assert reg_rb.get_active_model("explain") == "nvidia:model-backup"
    reg_rb._transport = httpx.MockTransport(healthy_handler)
    rb_state = await reg_rb.rollback_model(task="explain", actor_label="admin")
    assert next(t for t in rb_state.tasks if t.task == "explain").activeModel == "groq:model-primary"
    assert any(e.eventType == "model_rolled_back" for e in rb_state.history)


# ---------------------------------------------------------------------------
# HTTP endpoints, locked models, and Bearer auth
# ---------------------------------------------------------------------------


def test_llm_endpoints_require_bearer_auth_and_report_locked_models(
    clean_env: None,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "super-secret-token")
    monkeypatch.setenv("GROQ_API_KEY", "fake-groq-key")
    monkeypatch.setenv("GROQ_MODEL", "model-primary")
    monkeypatch.setenv("LLM_STATE_PATH", str(tmp_path / "api_state.json"))

    app = create_app()
    client = TestClient(app)

    for method, path, body in (
        ("GET", "/llm/registry", None),
        ("POST", "/llm/test", {"runCatalogCheck": False}),
        ("POST", "/llm/pin", {"task": "explain", "model": None}),
        ("POST", "/llm/rollback", {"task": "explain"}),
        ("PATCH", "/llm/settings", {"autoSwitchEnabled": False}),
    ):
        resp = client.request(method, path, json=body)
        assert resp.status_code == 401, f"{method} {path} should require bearer auth"

    headers = {"Authorization": "Bearer super-secret-token"}
    reg_resp = client.get("/llm/registry", headers=headers)
    assert reg_resp.status_code == 200
    data = reg_resp.json()
    assert data["lockedModels"]["embedding"]["autoSwitchAllowed"] is False
    assert data["lockedModels"]["classifier"]["autoSwitchAllowed"] is False
    assert len(data["tasks"]) == 2

    settings_resp = client.patch("/llm/settings", headers=headers, json={"autoSwitchEnabled": False})
    assert settings_resp.status_code == 200
    assert settings_resp.json()["autoSwitchEnabled"] is False

    # Inject mock transport for /llm/test
    def ok_handler(request: httpx.Request) -> httpx.Response:
        return _probe_response_for(json.loads(request.content.decode("utf-8")))

    app.state.llm_registry._transport = httpx.MockTransport(ok_handler)
    test_resp = client.post("/llm/test", headers=headers, json={"task": "explain"})
    assert test_resp.status_code == 200
    assert test_resp.json()["testResults"][0]["passed"] is True
    assert len(test_resp.json()["testResults"][0]["checks"]) == 4


@pytest.mark.asyncio
async def test_notifier_unreachable_never_raises(tmp_path: Path) -> None:
    def boom(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    settings = _make_settings(tmp_path, api_internal_url="http://unreachable.local:4000")
    notifier = LlmEventNotifier(settings, transport=httpx.MockTransport(boom))
    reg = LlmRegistry(settings, notifier=notifier)
    # Must complete without raising even though notifier fails.
    state = await reg.update_settings(auto_switch_enabled=False)
    assert state.autoSwitchEnabled is False
