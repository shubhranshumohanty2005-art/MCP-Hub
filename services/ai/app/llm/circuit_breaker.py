"""Per-model circuit breaker for transient LLM failures (429, timeouts, 5xx).

States:
- closed: healthy, calls proceed normally.
- open: temporarily skipped until `open_until` after consecutive transient failures.
- half_open: cooldown elapsed; allow a single probe call to recover back to closed.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from app.schemas import LlmCircuitState


@dataclass
class ModelCircuitBreaker:
    state: LlmCircuitState = "closed"
    consecutive_failures: int = 0
    open_until_ts: float | None = None

    def effective_state(self, now: float | None = None) -> LlmCircuitState:
        current = time.time() if now is None else now
        if self.state == "open" and self.open_until_ts is not None and current >= self.open_until_ts:
            self.state = "half_open"
        return self.state

    def can_attempt(self, now: float | None = None) -> bool:
        return self.effective_state(now) != "open"

    def record_success(self) -> bool:
        """Reset circuit to closed. Returns True if persisted state meaningfully changed."""
        changed = self.state != "closed" or self.consecutive_failures != 0 or self.open_until_ts is not None
        self.state = "closed"
        self.consecutive_failures = 0
        self.open_until_ts = None
        return changed

    def record_transient_failure(
        self,
        *,
        threshold: int,
        recovery_seconds: int,
        now: float | None = None,
    ) -> bool:
        """Record a transient failure (rate_limit, timeout, outage).

        Returns True if the circuit transitioned to `open`.
        """
        current = time.time() if now is None else now
        self.consecutive_failures += 1
        effective = self.effective_state(current)
        if effective == "half_open" or self.consecutive_failures >= max(1, threshold):
            self.state = "open"
            self.open_until_ts = current + max(1, recovery_seconds)
            return True
        return False

    def open_until_datetime(self, now: float | None = None) -> datetime | None:
        if self.effective_state(now) != "open" or self.open_until_ts is None:
            return None
        return datetime.fromtimestamp(self.open_until_ts, tz=UTC)

    def to_dict(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "consecutiveFailures": self.consecutive_failures,
            "openUntilTs": self.open_until_ts,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> ModelCircuitBreaker:
        if not isinstance(data, dict):
            return cls()
        raw_state = str(data.get("state") or "closed")
        state: LlmCircuitState = raw_state if raw_state in {"closed", "open", "half_open"} else "closed"  # type: ignore[assignment]
        raw_failures = data.get("consecutiveFailures", 0)
        failures = int(raw_failures) if isinstance(raw_failures, (int, float)) and raw_failures >= 0 else 0
        raw_open = data.get("openUntilTs")
        open_until = float(raw_open) if isinstance(raw_open, (int, float)) else None
        return cls(state=state, consecutive_failures=failures, open_until_ts=open_until)
