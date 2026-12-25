"""Async OpenAI-compatible LLM client for NVIDIA NIM and Groq.

Features:
- Registry-backed dynamic failover, circuit breakers, and pin enforcement
- Configurable provider fallback order (LLM_PROVIDER_ORDER) when used standalone
- Exponential backoff retry on transient HTTP 429 / 408 / 5xx and network errors
- Bounded LRU + TTL response cache keyed by active model with per-task invalidation
- Reasoning-model-safe max_tokens budget (default 1024)
- ZERO tools / function-calling schemas ever sent
- Live /models verification without exposing API keys
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections import deque
from typing import Any

import httpx

from app.config import Settings
from app.errors import AIServiceError
from app.llm.cache import BoundedTTLCache
from app.llm.catalog import classify_exception, classify_http_error, format_model_id, parse_model_id
from app.llm.registry import LlmRegistry
from app.metrics import LLM_CACHE_HITS, LLM_CALLS, LLM_LATENCY
from app.schemas import LlmErrorKind, LlmProviderName, LlmProviderStatus, LlmTaskName

logger = logging.getLogger(__name__)

_RETRYABLE_ERROR_KINDS: frozenset[LlmErrorKind] = frozenset({"rate_limit", "timeout", "outage"})


class ProviderConfig:
    __slots__ = ("name", "base_url", "api_key", "model")

    def __init__(self, name: LlmProviderName, base_url: str, api_key: str, model: str) -> None:
        self.name = name
        self.base_url = base_url
        self.api_key = api_key
        self.model = model

    @property
    def configured(self) -> bool:
        return bool(self.api_key and self.model and self.base_url)


class LlmCompletion:
    __slots__ = ("content", "provider", "model", "model_used", "cached")

    def __init__(
        self,
        content: str,
        provider: LlmProviderName,
        model: str,
        model_used: str,
        cached: bool = False,
    ) -> None:
        self.content = content
        self.provider = provider
        self.model = model
        self.model_used = model_used
        self.cached = cached


class LLMClient:
    """OpenAI-compatible chat completions client with failover registry, retries, and caching."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        cache: BoundedTTLCache | None = None,
        registry: LlmRegistry | None = None,
    ) -> None:
        self.settings = settings
        self._transport = transport
        self._cache = cache or BoundedTTLCache(
            max_size=settings.llm_cache_max_size,
            ttl_seconds=settings.llm_cache_ttl_seconds,
        )
        self.registry = registry
        if self.registry is not None:
            self.registry.set_cache_invalidator(self._cache.invalidate_namespace)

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

    def _provider_credentials(self, name: LlmProviderName) -> tuple[str, str]:
        if name == "groq":
            return self.settings.groq_base_url, self.settings.groq_api_key
        return self.settings.nvidia_base_url, self.settings.nvidia_api_key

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
            parts = [part.get("text", "") for part in content if isinstance(part, dict) and part.get("type") == "text"]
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
        task: LlmTaskName | None = None,
    ) -> LlmCompletion:
        """Send a zero-tool chat completion request with failover, backoff, and caching."""
        resolved_task: LlmTaskName = task or ("assistant" if namespace == "assistant" else "explain")
        effective_max_tokens = max_tokens or self.settings.llm_max_tokens

        if self.registry is not None:
            return await self._complete_with_registry(
                task=resolved_task,
                namespace=namespace,
                messages=messages,
                temperature=temperature,
                effective_max_tokens=effective_max_tokens,
            )

        return await self._complete_standalone(
            namespace=namespace,
            messages=messages,
            temperature=temperature,
            effective_max_tokens=effective_max_tokens,
        )

    async def _complete_with_registry(
        self,
        *,
        task: LlmTaskName,
        namespace: str,
        messages: list[dict[str, str]],
        temperature: float,
        effective_max_tokens: int,
    ) -> LlmCompletion:
        assert self.registry is not None
        active_model_id = self.registry.get_active_model(task)
        cache_key = self._cache.make_key(
            namespace,
            {
                "task": task,
                "active_model": active_model_id,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": effective_max_tokens,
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

        candidates = self.registry.get_runtime_candidates(task)
        queue: deque[tuple[LlmProviderName, str, str]] = deque(candidates)
        tried: set[str] = set()
        errors: list[str] = []

        async with self._build_client() as client:
            while queue:
                provider, model, full_id = queue.popleft()
                if full_id in tried:
                    continue
                tried.add(full_id)

                base_url, api_key = self._provider_credentials(provider)
                if not base_url or not api_key:
                    errors.append(f"{full_id}: provider not configured")
                    continue

                # Security invariant: ZERO tools, tool_choice, or functions keys passed.
                payload: dict[str, Any] = {
                    "model": model,
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": effective_max_tokens,
                    "stream": False,
                }
                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                }
                url = f"{base_url}/chat/completions"

                for attempt in range(self.settings.llm_max_retries + 1):
                    start = time.monotonic()
                    try:
                        resp = await client.post(url, json=payload, headers=headers)
                        latency_s = time.monotonic() - start
                        LLM_LATENCY.labels(provider).observe(latency_s)
                    except httpx.HTTPError as exc:
                        latency_s = time.monotonic() - start
                        LLM_LATENCY.labels(provider).observe(latency_s)
                        kind, msg = classify_exception(exc)
                        LLM_CALLS.labels(provider, kind).inc()
                        if attempt < self.settings.llm_max_retries:
                            await asyncio.sleep(self._compute_backoff_seconds(attempt, None))
                            continue
                        errors.append(f"{full_id}: {msg}")
                        await self.registry.handle_model_error(
                            task=task,
                            model_id=full_id,
                            error_kind=kind,
                            error_message=msg,
                        )
                        break

                    if resp.status_code != 200:
                        json_body: dict[str, Any] | None = None
                        try:
                            parsed = resp.json()
                            if isinstance(parsed, dict):
                                json_body = parsed
                        except ValueError:
                            json_body = None
                        kind, msg = classify_http_error(
                            resp.status_code,
                            body_text=resp.text,
                            json_body=json_body,
                        )
                        LLM_CALLS.labels(provider, f"http_{resp.status_code}").inc()

                        if kind in _RETRYABLE_ERROR_KINDS and attempt < self.settings.llm_max_retries:
                            delay = self._compute_backoff_seconds(attempt, resp.headers.get("Retry-After"))
                            await asyncio.sleep(delay)
                            continue

                        errors.append(f"{full_id}: {kind} ({msg})")
                        promoted = await self.registry.handle_model_error(
                            task=task,
                            model_id=full_id,
                            error_kind=kind,
                            error_message=msg,
                        )
                        if promoted and promoted not in tried:
                            parsed_promo = parse_model_id(promoted)
                            if parsed_promo is not None:
                                queue.appendleft((parsed_promo[0], parsed_promo[1], promoted))
                        break

                    try:
                        data = resp.json()
                    except ValueError:
                        LLM_CALLS.labels(provider, "invalid_json").inc()
                        errors.append(f"{full_id}: invalid JSON response")
                        break

                    content = self._extract_content(data)
                    if not content:
                        LLM_CALLS.labels(provider, "empty_content").inc()
                        errors.append(f"{full_id}: empty content returned")
                        break

                    LLM_CALLS.labels(provider, "ok").inc()
                    await self.registry.handle_model_success(
                        task=task,
                        model_id=full_id,
                        latency_ms=latency_s * 1000.0,
                    )
                    result = LlmCompletion(
                        content=content,
                        provider=provider,
                        model=model,
                        model_used=format_model_id(provider, model),
                        cached=False,
                    )
                    current_active = self.registry.get_active_model(task)
                    if current_active == full_id:
                        store_key = self._cache.make_key(
                            namespace,
                            {
                                "task": task,
                                "active_model": current_active,
                                "messages": messages,
                                "temperature": temperature,
                                "max_tokens": effective_max_tokens,
                            },
                        )
                        self._cache.set(store_key, result, namespace=namespace)
                    return result

        logger.warning("No LLM model succeeded for task=%s: %s", task, "; ".join(errors))
        raise AIServiceError(
            code="LLM_NO_SUITABLE_MODEL",
            message=f"All candidate LLM models failed for task '{task}'",
            status_code=503,
            details={"task": task, "providersTried": errors},
        )

    async def _complete_standalone(
        self,
        *,
        namespace: str,
        messages: list[dict[str, str]],
        temperature: float,
        effective_max_tokens: int,
    ) -> LlmCompletion:
        providers = self._ordered_providers()
        if not providers:
            raise AIServiceError(
                code="LLM_NOT_CONFIGURED",
                message="No LLM provider is configured (set NVIDIA_API_KEY/NVIDIA_MODEL or GROQ_API_KEY/GROQ_MODEL)",
                status_code=503,
            )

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

                    if resp.status_code in (429, 408, 500, 502, 503, 504):
                        LLM_CALLS.labels(provider.name, f"http_{resp.status_code}").inc()
                        if attempt < self.settings.llm_max_retries:
                            delay = self._compute_backoff_seconds(attempt, resp.headers.get("Retry-After"))
                            await asyncio.sleep(delay)
                            continue
                        errors.append(f"{provider.name}: HTTP {resp.status_code}")
                        break

                    if resp.status_code != 200:
                        LLM_CALLS.labels(provider.name, f"http_{resp.status_code}").inc()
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
                        model_used=format_model_id(provider.name, provider.model),
                        cached=False,
                    )
                    self._cache.set(cache_key, result, namespace=namespace)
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
