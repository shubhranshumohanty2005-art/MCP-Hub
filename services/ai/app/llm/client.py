"""Async OpenAI-compatible LLM client for NVIDIA NIM and Groq.

Features:
- Strict model selection from environment variables (NVIDIA_MODEL, GROQ_MODEL)
- Configurable provider fallback order (LLM_PROVIDER_ORDER)
- Exponential backoff retry on HTTP 429 and 5xx
- Bounded LRU + TTL response cache
- Reasoning-model-safe max_tokens budget (default 1024)
- ZERO tools / function-calling schemas ever sent
- Live /models verification without exposing API keys
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Any

import httpx

from app.config import Settings
from app.errors import AIServiceError
from app.llm.cache import BoundedTTLCache
from app.metrics import LLM_CACHE_HITS, LLM_CALLS, LLM_LATENCY
from app.schemas import LlmProviderName, LlmProviderStatus

logger = logging.getLogger(__name__)

_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}


@dataclass(frozen=True)
class ProviderConfig:
    name: LlmProviderName
    base_url: str
    api_key: str
    model: str

    @property
    def configured(self) -> bool:
        return bool(self.api_key and self.model and self.base_url)


@dataclass(frozen=True)
class LlmCompletion:
    content: str
    provider: LlmProviderName
    model: str
    model_used: str
    cached: bool = False


class LLMClient:
    """OpenAI-compatible chat completions client with fallback, retries, and caching."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        cache: BoundedTTLCache | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._cache = cache or BoundedTTLCache(
            max_size=settings.llm_cache_max_size,
            ttl_seconds=settings.llm_cache_ttl_seconds,
        )

    def _get_provider_map(self) -> dict[LlmProviderName, ProviderConfig]:
        return {
            "nvidia": ProviderConfig(
                name="nvidia",
                base_url=self.settings.nvidia_base_url,
                api_key=self.settings.nvidia_api_key,
                model=self.settings.nvidia_model,
            ),
            "groq": ProviderConfig(
                name="groq",
                base_url=self.settings.groq_base_url,
                api_key=self.settings.groq_api_key,
                model=self.settings.groq_model,
            ),
        }

    def _ordered_providers(self) -> list[ProviderConfig]:
        providers = self._get_provider_map()
        ordered: list[ProviderConfig] = []
        for name in self.settings.llm_provider_order:
            cfg = providers.get(name)  # type: ignore[arg-type]
            if cfg and cfg.configured:
                ordered.append(cfg)
        return ordered

    def _build_client(self, timeout_seconds: float | None = None) -> httpx.AsyncClient:
        timeout = httpx.Timeout(timeout_seconds or self.settings.llm_timeout_seconds)
        return httpx.AsyncClient(timeout=timeout, transport=self._transport)

    @staticmethod
    def _extract_content(data: dict[str, Any]) -> str:
        choices = data.get("choices")
        if not isinstance(choices, list) or not choices:
            return ""
        message = choices[0].get("message") if isinstance(choices[0], dict) else None
        if not isinstance(message, dict):
            return ""
        # Security invariant: ignore any tool_calls if a provider unexpectedly returns them.
        content = message.get("content")
        if isinstance(content, str):
            return content.strip()
        if isinstance(content, list):
            parts = [
                part.get("text", "")
                for part in content
                if isinstance(part, dict) and part.get("type") == "text"
            ]
            return "\n".join(parts).strip()
        return ""

    @staticmethod
    def _compute_backoff_seconds(attempt: int, retry_after_header: str | None) -> float:
        if retry_after_header:
            try:
                parsed = float(retry_after_header.strip())
                return min(max(parsed, 0.05), 8.0)
            except ValueError:
                pass
        return min(0.25 * (2**attempt), 4.0)

    async def complete_json(
        self,
        *,
        namespace: str,
        messages: list[dict[str, str]],
        temperature: float = 0.1,
        max_tokens: int | None = None,
    ) -> LlmCompletion:
        """Send a zero-tool chat completion request with fallback, backoff, and caching."""
        providers = self._ordered_providers()
        if not providers:
            raise AIServiceError(
                code="LLM_NOT_CONFIGURED",
                message="No LLM provider is configured (set NVIDIA_API_KEY/NVIDIA_MODEL or GROQ_API_KEY/GROQ_MODEL)",
                status_code=503,
            )

        effective_max_tokens = max_tokens or self.settings.llm_max_tokens
        cache_key = self._cache.make_key(
            namespace,
            {
                "messages": messages,
                "temperature": temperature,
                "max_tokens": effective_max_tokens,
                "order": list(self.settings.llm_provider_order),
            },
        )
        cached = self._cache.get(cache_key)
        if isinstance(cached, LlmCompletion):
            LLM_CACHE_HITS.inc()
            return LlmCompletion(
                content=cached.content,
                provider=cached.provider,
                model=cached.model,
                model_used=cached.model_used,
                cached=True,
            )

        errors: list[str] = []
        async with self._build_client() as client:
            for provider in providers:
                # Security invariant: ZERO tools, tool_choice, or functions keys passed.
                payload: dict[str, Any] = {
                    "model": provider.model,
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": effective_max_tokens,
                    "stream": False,
                }
                headers = {
                    "Authorization": f"Bearer {provider.api_key}",
                    "Content-Type": "application/json",
                }
                url = f"{provider.base_url}/chat/completions"

                for attempt in range(self.settings.llm_max_retries + 1):
                    start = time.monotonic()
                    try:
                        resp = await client.post(url, json=payload, headers=headers)
                        LLM_LATENCY.labels(provider.name).observe(time.monotonic() - start)
                    except httpx.HTTPError as exc:
                        LLM_LATENCY.labels(provider.name).observe(time.monotonic() - start)
                        LLM_CALLS.labels(provider.name, "network_error").inc()
                        msg = f"{provider.name}: network error ({type(exc).__name__})"
                        if attempt < self.settings.llm_max_retries:
                            await asyncio.sleep(self._compute_backoff_seconds(attempt, None))
                            continue
                        errors.append(msg)
                        break

                    if resp.status_code in _RETRYABLE_STATUS_CODES:
                        LLM_CALLS.labels(provider.name, f"http_{resp.status_code}").inc()
                        if attempt < self.settings.llm_max_retries:
                            delay = self._compute_backoff_seconds(attempt, resp.headers.get("Retry-After"))
                            await asyncio.sleep(delay)
                            continue
                        errors.append(f"{provider.name}: HTTP {resp.status_code}")
                        break

                    if resp.status_code != 200:
                        LLM_CALLS.labels(provider.name, f"http_{resp.status_code}").inc()
                        # Never include Authorization header or raw secret-bearing body
                        errors.append(f"{provider.name}: HTTP {resp.status_code}")
                        break

                    try:
                        data = resp.json()
                    except ValueError:
                        LLM_CALLS.labels(provider.name, "invalid_json").inc()
                        errors.append(f"{provider.name}: invalid JSON response")
                        break

                    content = self._extract_content(data)
                    if not content:
                        LLM_CALLS.labels(provider.name, "empty_content").inc()
                        errors.append(f"{provider.name}: empty content returned (reasoning budget may be exhausted)")
                        break

                    LLM_CALLS.labels(provider.name, "ok").inc()
                    result = LlmCompletion(
                        content=content,
                        provider=provider.name,
                        model=provider.model,
                        model_used=f"{provider.name}:{provider.model}",
                        cached=False,
                    )
                    self._cache.set(cache_key, result)
                    return result

        logger.warning("All configured LLM providers failed: %s", "; ".join(errors))
        raise AIServiceError(
            code="LLM_UNAVAILABLE",
            message="All configured LLM providers failed to generate a response",
            status_code=503,
            details={"providersTried": errors},
        )

    async def verify_providers(self) -> list[LlmProviderStatus]:
        """Verify each configured provider's model ID against its live /models endpoint."""
        provider_map = self._get_provider_map()
        statuses: list[LlmProviderStatus] = []

        async with self._build_client(timeout_seconds=min(self.settings.llm_timeout_seconds, 8.0)) as client:
            for name in ("nvidia", "groq"):
                cfg = provider_map[name]  # type: ignore[index]
                if not cfg.configured:
                    statuses.append(
                        LlmProviderStatus(
                            provider=cfg.name,
                            configured=False,
                            model=cfg.model or None,
                            verified=False,
                            error=None if not cfg.api_key and not cfg.model else "missing_api_key_or_model",
                        )
                    )
                    continue

                url = f"{cfg.base_url}/models"
                headers = {"Authorization": f"Bearer {cfg.api_key}"}
                try:
                    resp = await client.get(url, headers=headers)
                    if resp.status_code != 200:
                        statuses.append(
                            LlmProviderStatus(
                                provider=cfg.name,
                                configured=True,
                                model=cfg.model,
                                verified=False,
                                error=f"http_{resp.status_code}",
                            )
                        )
                        continue
                    data = resp.json()
                    model_ids = {
                        str(entry.get("id"))
                        for entry in data.get("data", [])
                        if isinstance(entry, dict) and entry.get("id")
                    }
                    if cfg.model in model_ids:
                        statuses.append(
                            LlmProviderStatus(
                                provider=cfg.name,
                                configured=True,
                                model=cfg.model,
                                verified=True,
                                error=None,
                            )
                        )
                    else:
                        statuses.append(
                            LlmProviderStatus(
                                provider=cfg.name,
                                configured=True,
                                model=cfg.model,
                                verified=False,
                                error="model_not_found_in_provider_catalog",
                            )
                        )
                except httpx.HTTPError as exc:
                    statuses.append(
                        LlmProviderStatus(
                            provider=cfg.name,
                            configured=True,
                            model=cfg.model,
                            verified=False,
                            error=f"network_error:{type(exc).__name__}",
                        )
                    )
                except ValueError:
                    statuses.append(
                        LlmProviderStatus(
                            provider=cfg.name,
                            configured=True,
                            model=cfg.model,
                            verified=False,
                            error="invalid_models_response",
                        )
                    )

        return statuses
