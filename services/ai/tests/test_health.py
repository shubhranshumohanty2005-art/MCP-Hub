"""Tests for /health, /ready, /metrics, and /models/status."""

from __future__ import annotations

import json
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.llm.client import LLMClient
from app.main import create_app


def test_health_endpoint(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "ai"
    assert "timestamp" in body
    assert res.headers.get("X-Request-Id")


def test_ready_endpoint_ok_and_degraded(clean_env: None) -> None:
    app = create_app()
    app.state.embedding_service.check_qdrant_ready = AsyncMock(return_value=True)
    app.state.embedding_service.check_model_ready = lambda: (True, "ok:sentence-transformers/all-MiniLM-L6-v2")
    client = TestClient(app)
    res = client.get("/ready")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
    assert res.json()["checks"]["qdrant"] == "ok"
    assert res.json()["checks"]["embeddings"].startswith("ok:")

    app.state.embedding_service.check_qdrant_ready = AsyncMock(return_value=False)
    res_qdrant_down = client.get("/ready")
    assert res_qdrant_down.status_code == 503
    assert res_qdrant_down.json()["status"] == "error"
    assert res_qdrant_down.json()["checks"]["qdrant"] == "down"

    app.state.embedding_service.check_qdrant_ready = AsyncMock(return_value=True)
    app.state.embedding_service.check_model_ready = lambda: (False, "down:EMBEDDING_MODEL_UNAVAILABLE")
    res_emb_down = client.get("/ready")
    assert res_emb_down.status_code == 503
    assert res_emb_down.json()["status"] == "error"
    assert res_emb_down.json()["checks"]["embeddings"] == "down:EMBEDDING_MODEL_UNAVAILABLE"


def test_metrics_endpoint(client: TestClient) -> None:
    client.get("/health")
    res = client.get("/metrics")
    assert res.status_code == 200
    assert "mcphub_ai_requests_total" in res.text


def test_models_status_verifies_providers_without_exposing_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("INTERNAL_SERVICE_TOKEN", raising=False)
    secret_groq = "test-secret-groq-value-never-expose"
    secret_nvidia = "test-secret-nvidia-value-never-expose"

    def handler(request: httpx.Request) -> httpx.Response:
        if "groq.com" in str(request.url):
            assert request.headers["Authorization"] == f"Bearer {secret_groq}"
            return httpx.Response(200, json={"data": [{"id": "openai/gpt-oss-120b"}]})
        if "nvidia.com" in str(request.url):
            assert request.headers["Authorization"] == f"Bearer {secret_nvidia}"
            return httpx.Response(200, json={"data": [{"id": "some-other-model"}]})
        return httpx.Response(404)

    settings = Settings(
        internal_service_token="",
        classifier_model_path="/nonexistent/classifier-path",
        groq_api_key=secret_groq,
        groq_model="openai/gpt-oss-120b",
        nvidia_api_key=secret_nvidia,
        nvidia_model="nvidia/nemotron-3.5-lightning-30b-a3b",
    )
    app = create_app()
    app.state.settings = settings
    app.state.classifier = app.state.classifier.__class__(settings)
    app.state.embedding_service.check_qdrant_ready = AsyncMock(return_value=False)
    app.state.llm_client = LLMClient(settings, transport=httpx.MockTransport(handler))

    client = TestClient(app)
    res = client.get("/models/status")
    assert res.status_code == 200
    raw = json.dumps(res.json())
    assert secret_groq not in raw
    assert secret_nvidia not in raw

    providers = {p["provider"]: p for p in res.json()["llmProviders"]}
    assert providers["groq"]["configured"] is True
    assert providers["groq"]["verified"] is True
    assert providers["nvidia"]["configured"] is True
    assert providers["nvidia"]["verified"] is False
    assert providers["nvidia"]["error"] == "model_not_found_in_provider_catalog"
    assert res.json()["classifierMode"] == "baseline"
