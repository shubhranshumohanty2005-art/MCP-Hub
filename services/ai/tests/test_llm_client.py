"""Tests for LLM client: fallback order, 429/5xx retries, caching, zero tools sent."""

from __future__ import annotations

import json

import httpx
import pytest

from app.config import Settings
from app.errors import AIServiceError
from app.llm.cache import BoundedTTLCache
from app.llm.client import LLMClient


@pytest.mark.asyncio
async def test_llm_fallback_retry_zero_tools_and_cache() -> None:
    calls: list[tuple[str, dict]] = []
    groq_attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal groq_attempts
        body = json.loads(request.content.decode("utf-8"))
        # Security invariant: ZERO tools/function schemas ever sent!
        assert "tools" not in body
        assert "tool_choice" not in body
        assert "functions" not in body

        url = str(request.url)
        calls.append((url, body))
        if "groq.com" in url:
            groq_attempts += 1
            return httpx.Response(429, headers={"Retry-After": "0.05"}, json={"error": "rate limited"})
        if "nvidia.com" in url:
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": '{"explanation":"ok","remediation":"fix","citations":[]}'}}]},
            )
        return httpx.Response(500)

    settings = Settings(
        groq_api_key="g-key",
        groq_model="openai/gpt-oss-120b",
        nvidia_api_key="n-key",
        nvidia_model="nvidia/nemotron-3.5-lightning-30b-a3b",
        llm_provider_order=("groq", "nvidia"),
        llm_max_retries=1,
        llm_cache_ttl_seconds=60.0,
        llm_max_tokens=1024,
    )
    client = LLMClient(settings, transport=httpx.MockTransport(handler))

    messages = [{"role": "user", "content": "test"}]
    first = await client.complete_json(namespace="explain", messages=messages)
    assert first.provider == "nvidia"
    assert first.cached is False
    assert groq_attempts == 2  # initial + 1 retry before falling back to nvidia
    assert calls[-1][1]["max_tokens"] == 1024

    # Second identical call hits cache without network call
    count_before = len(calls)
    second = await client.complete_json(namespace="explain", messages=messages)
    assert second.cached is True
    assert second.provider == "nvidia"
    assert len(calls) == count_before


@pytest.mark.asyncio
async def test_llm_handles_empty_reasoning_content_gracefully() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": None, "reasoning": "thinking..."}}]})

    settings = Settings(
        groq_api_key="g-key",
        groq_model="openai/gpt-oss-120b",
        llm_provider_order=("groq",),
        llm_max_retries=0,
    )
    client = LLMClient(settings, transport=httpx.MockTransport(handler))
    with pytest.raises(AIServiceError) as exc_info:
        await client.complete_json(namespace="explain", messages=[{"role": "user", "content": "hi"}])
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "LLM_UNAVAILABLE"


def test_bounded_ttl_cache_eviction() -> None:
    cache = BoundedTTLCache(max_size=2, ttl_seconds=60.0)
    cache.set("k1", "v1")
    cache.set("k2", "v2")
    cache.get("k1")  # refresh k1
    cache.set("k3", "v3")  # evicts k2
    assert cache.get("k1") == "v1"
    assert cache.get("k2") is None
    assert cache.get("k3") == "v3"
