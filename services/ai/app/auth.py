"""Timing-safe INTERNAL_SERVICE_TOKEN Bearer authentication dependency."""

from __future__ import annotations

import hmac

from fastapi import Request

from app.config import get_settings
from app.errors import AIServiceError


async def require_internal_token(request: Request) -> None:
    """Enforce Bearer INTERNAL_SERVICE_TOKEN when configured in the environment."""
    expected = get_settings().internal_service_token
    if not expected:
        return

    auth_header = request.headers.get("Authorization", "")
    scheme, _, token = auth_header.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise AIServiceError(
            code="UNAUTHORIZED",
            message="Missing or malformed internal service bearer token",
            status_code=401,
        )

    if not hmac.compare_digest(token.strip().encode("utf-8"), expected.encode("utf-8")):
        raise AIServiceError(
            code="UNAUTHORIZED",
            message="Invalid internal service token",
            status_code=401,
        )
