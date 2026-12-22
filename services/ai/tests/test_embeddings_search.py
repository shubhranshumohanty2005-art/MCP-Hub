"""Tests for /embed and /search (graceful 503 when ML deps unavailable + mocked Qdrant flow)."""

from __future__ import annotations

import sys
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


def test_embed_returns_explicit_503_when_model_unavailable(clean_env: None, monkeypatch: pytest.MonkeyPatch) -> None:
    # Even if sentence-transformers is installed in the full ML image, failing to import/load must NEVER fake vectors.
    monkeypatch.setitem(sys.modules, "sentence_transformers", None)
    client = TestClient(create_app())
    res = client.post("/embed", json={"items": [{"id": "s1", "text": "GitHub MCP server"}]})
    assert res.status_code == 503
    body = res.json()
    assert body["error"]["code"] == "EMBEDDING_MODEL_UNAVAILABLE"
    assert "sentence-transformers" in body["error"]["message"]


def test_search_returns_explicit_503_when_model_unavailable(clean_env: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "sentence_transformers", None)
    client = TestClient(create_app())
    res = client.post("/search", json={"query": "read github pull requests"})
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "EMBEDDING_MODEL_UNAVAILABLE"


def test_embed_upsert_and_search_with_mocked_backend(clean_env: None) -> None:
    app = create_app()
    emb_service = app.state.embedding_service

    # Deterministic stub ONLY inside tests/
    emb_service.embed_texts = lambda texts: ("mock-test-model", 3, [[0.1, 0.2, 0.3] for _ in texts])

    mock_qdrant = MagicMock()
    mock_qdrant.collection_exists.return_value = False
    mock_qdrant.query_points.return_value = SimpleNamespace(
        points=[
            SimpleNamespace(id="uuid-1", score=0.92, payload={"_original_id": "srv-1", "riskTier": "low"}),
        ]
    )
    emb_service._qdrant_client = mock_qdrant

    client = TestClient(app)

    embed_res = client.post(
        "/embed",
        json={
            "collection": "mcp_servers",
            "upsert": True,
            "items": [{"id": "srv-1", "text": "GitHub MCP", "payload": {"riskTier": "low"}}],
        },
    )
    assert embed_res.status_code == 200
    body = embed_res.json()
    assert body["model"] == "mock-test-model"
    assert body["dimension"] == 3
    assert body["upsertedCount"] == 1
    assert body["vectors"][0]["id"] == "srv-1"
    mock_qdrant.create_collection.assert_called_once()
    mock_qdrant.upsert.assert_called_once()

    search_res = client.post(
        "/search",
        json={
            "collection": "mcp_servers",
            "query": "github",
            "limit": 5,
            "scoreThreshold": 0.5,
            "filter": {"riskTier": "low"},
        },
    )
    assert search_res.status_code == 200
    s_body = search_res.json()
    assert len(s_body["results"]) == 1
    assert s_body["results"][0]["id"] == "srv-1"
    assert s_body["results"][0]["score"] == 0.92
    assert "_original_id" not in s_body["results"][0]["payload"]
