"""Consistent ErrorResponse envelope and FastAPI exception handlers."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class AIServiceError(Exception):
    """Structured error rendered into the contract ErrorResponse envelope."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 500,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details


def get_request_id(request: Request) -> str:
    req_id = getattr(request.state, "request_id", None)
    if isinstance(req_id, str) and req_id:
        return req_id
    incoming = request.headers.get("X-Request-Id", "").strip()
    new_id = incoming[:128] if incoming else str(uuid.uuid4())
    request.state.request_id = new_id
    return new_id


def error_json_response(
    *,
    code: str,
    message: str,
    status_code: int,
    request_id: str,
    details: dict[str, Any] | None = None,
) -> JSONResponse:
    body: dict[str, Any] = {
        "error": {
            "code": code,
            "message": message,
            "details": details if details is not None else {},
            "requestId": request_id,
        }
    }
    return JSONResponse(status_code=status_code, content=body, headers={"X-Request-Id": request_id})


_STATUS_CODES = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMITED",
    503: "SERVICE_UNAVAILABLE",
}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AIServiceError)
    async def handle_ai_service_error(request: Request, exc: AIServiceError) -> JSONResponse:
        return error_json_response(
            code=exc.code,
            message=exc.message,
            status_code=exc.status_code,
            request_id=get_request_id(request),
            details=exc.details,
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _STATUS_CODES.get(exc.status_code, f"HTTP_{exc.status_code}")
        message = str(exc.detail) if exc.detail else code
        return error_json_response(
            code=code,
            message=message,
            status_code=exc.status_code,
            request_id=get_request_id(request),
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        sanitized = [
            {
                "loc": [str(part) for part in err.get("loc", ())],
                "msg": str(err.get("msg", "Invalid value")),
                "type": str(err.get("type", "value_error")),
            }
            for err in exc.errors()
        ]
        return error_json_response(
            code="VALIDATION_ERROR",
            message="Request payload failed schema validation",
            status_code=422,
            request_id=get_request_id(request),
            details={"errors": sanitized},
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, _exc: Exception) -> JSONResponse:
        # Never leak tracebacks, internal paths, or secrets in HTTP responses.
        return error_json_response(
            code="INTERNAL_ERROR",
            message="An internal error occurred while processing the request",
            status_code=500,
            request_id=get_request_id(request),
        )
