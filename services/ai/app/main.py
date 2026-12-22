import os
from datetime import UTC, datetime

import httpx
from fastapi import FastAPI
from fastapi.responses import JSONResponse, PlainTextResponse
from prometheus_client import CONTENT_TYPE_LATEST, Counter, generate_latest

app = FastAPI(title="MCP Hub AI & ML Service", version="0.1.0")
REQUEST_COUNT = Counter("mcphub_ai_requests_total", "Total HTTP requests", ["path"])


@app.get("/health")
async def health() -> dict[str, str]:
    REQUEST_COUNT.labels("/health").inc()
    return {
        "status": "ok",
        "service": "ai",
        "version": "0.1.0",
        "timestamp": datetime.now(UTC).isoformat(),
    }


@app.get("/ready")
async def ready() -> JSONResponse:
    REQUEST_COUNT.labels("/ready").inc()
    qdrant_url = os.getenv("QDRANT_URL", "http://qdrant:6333").rstrip("/")
    checks: dict[str, str] = {}
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            r = await client.get(f"{qdrant_url}/readyz")
            checks["qdrant"] = "ok" if r.status_code == 200 else f"http_{r.status_code}"
    except httpx.HTTPError:
        checks["qdrant"] = "down"

    ok = all(v == "ok" for v in checks.values())
    return JSONResponse(
        status_code=200 if ok else 503,
        content={
            "status": "ok" if ok else "error",
            "service": "ai",
            "checks": checks,
            "timestamp": datetime.now(UTC).isoformat(),
        },
    )


@app.get("/metrics", response_class=PlainTextResponse)
async def metrics() -> PlainTextResponse:
    return PlainTextResponse(generate_latest().decode("utf-8"), media_type=CONTENT_TYPE_LATEST)
