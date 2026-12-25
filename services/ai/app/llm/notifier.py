"""Fire-and-forget notifier pushing LLM switch/lifecycle events to apps/api.

Never blocks model switching if apps/api is unreachable and never logs secrets.
"""

from __future__ import annotations

import logging

import httpx

from app.config import Settings
from app.schemas import LlmSwitchEvent

logger = logging.getLogger(__name__)


class LlmEventNotifier:
    """Posts batches of LlmSwitchEvent objects to the API internal event endpoint."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout_seconds: float = 20.0,
    ) -> None:
        self._settings = settings
        self._transport = transport
        self._timeout_seconds = timeout_seconds

    async def notify(self, events: list[LlmSwitchEvent]) -> bool:
        """Send events to `{API_INTERNAL_URL}/api/v1/internal/llm/events`.

        Returns True on HTTP 2xx, False otherwise. Never raises.
        """
        base_url = self._settings.api_internal_url
        if not base_url or not events:
            return False

        url = f"{base_url}/api/v1/internal/llm/events"
        headers = {"Content-Type": "application/json"}
        if self._settings.internal_service_token:
            headers["Authorization"] = f"Bearer {self._settings.internal_service_token}"

        payload = {"events": [event.model_dump(mode="json", exclude_none=True) for event in events]}
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(self._timeout_seconds),
                transport=self._transport,
            ) as client:
                resp = await client.post(url, json=payload, headers=headers)
                if 200 <= resp.status_code < 300:
                    return True
                logger.warning("Failed to deliver %d LLM event(s): HTTP %d", len(events), resp.status_code)
                return False
        except httpx.HTTPError as exc:
            logger.warning("Failed to deliver %d LLM event(s): %s", len(events), type(exc).__name__)
            return False
        except Exception as exc:  # pragma: no cover - defensive guard
            logger.warning("Unexpected error delivering LLM events: %s", type(exc).__name__)
            return False
