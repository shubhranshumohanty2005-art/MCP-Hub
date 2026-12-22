"""Shared pytest fixtures for AI service tests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def clean_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Ensure tests run without leaking host secrets or requiring auth unless set."""
    for var in (
        "INTERNAL_SERVICE_TOKEN",
        "NVIDIA_API_KEY",
        "NVIDIA_MODEL",
        "GROQ_API_KEY",
        "GROQ_MODEL",
    ):
        monkeypatch.delenv(var, raising=False)


@pytest.fixture
def client(clean_env: None) -> TestClient:
    app = create_app()
    return TestClient(app)
