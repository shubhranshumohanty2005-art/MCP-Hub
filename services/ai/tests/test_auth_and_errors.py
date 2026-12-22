"""Tests for INTERNAL_SERVICE_TOKEN enforcement and consistent ErrorResponse envelopes."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.mark.parametrize(
    ("method", "path", "payload"),
    [
        ("GET", "/models/status", None),
        ("POST", "/embed", {"items": [{"id": "1", "text": "hello"}]}),
        ("POST", "/search", {"query": "filesystem"}),
        ("POST", "/classify-description", {"items": [{"id": "1", "name": "read", "description": "Reads file"}]}),
        ("POST", "/tag-capabilities", {"tools": [{"name": "read_file", "description": "Reads file"}]}),
        ("POST", "/anomaly/score", {"agentId": "a1", "serverSlug": "fs", "toolName": "read_file"}),
        ("POST", "/cluster", {"servers": [{"id": "1", "slug": "fs", "name": "FS", "description": "Files"}]}),
        (
            "POST",
            "/explain",
            {"findingId": "f1", "title": "t", "category": "sast", "severity": "high", "description": "d"},
        ),
        ("POST", "/assistant", {"question": "Is this safe?"}),
    ],
)
def test_internal_token_required_on_protected_endpoints(
    monkeypatch: pytest.MonkeyPatch,
    method: str,
    path: str,
    payload: dict | None,
) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "super-secret-token-123")
    client = TestClient(create_app())

    res = client.request(method, path, json=payload)
    assert res.status_code == 401
    body = res.json()
    assert body["error"]["code"] == "UNAUTHORIZED"
    assert body["error"]["requestId"]

    bad_res = client.request(method, path, json=payload, headers={"Authorization": "Bearer wrong-token"})
    assert bad_res.status_code == 401
    assert bad_res.json()["error"]["code"] == "UNAUTHORIZED"


def test_public_endpoints_bypass_internal_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "super-secret-token-123")
    client = TestClient(create_app())

    assert client.get("/health").status_code == 200
    assert client.get("/metrics").status_code == 200


def test_valid_internal_token_allowed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "super-secret-token-123")
    client = TestClient(create_app())

    res = client.post(
        "/tag-capabilities",
        json={"tools": [{"name": "list_files", "description": "List files in folder"}]},
        headers={"Authorization": "Bearer super-secret-token-123", "X-Request-Id": "req-abc-123"},
    )
    assert res.status_code == 200
    assert res.headers["X-Request-Id"] == "req-abc-123"


def test_validation_error_uses_error_envelope(client: TestClient) -> None:
    res = client.post("/assistant", json={"question": "no"}, headers={"X-Request-Id": "val-test-1"})
    assert res.status_code == 422
    body = res.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["error"]["requestId"] == "val-test-1"
    assert isinstance(body["error"]["details"]["errors"], list)
