"""Runtime configuration loaded from environment variables.

Never logs or exposes secret API keys or internal service tokens.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _parse_provider_order(raw: str) -> tuple[str, ...]:
    valid = {"nvidia", "groq"}
    items = [part.strip().lower() for part in raw.split(",") if part.strip()]
    filtered = [item for item in items if item in valid]
    if not filtered:
        return ("groq", "nvidia")
    # Deduplicate while preserving order
    seen: set[str] = set()
    ordered: list[str] = []
    for item in filtered:
        if item not in seen:
            seen.add(item)
            ordered.append(item)
    return tuple(ordered)


def _env_float(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw)
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    service_name: str = "ai"
    service_version: str = "1.0.0"

    internal_service_token: str = field(default_factory=lambda: os.getenv("INTERNAL_SERVICE_TOKEN", "").strip())

    qdrant_url: str = field(default_factory=lambda: os.getenv("QDRANT_URL", "http://qdrant:6333").rstrip("/"))
    qdrant_api_key: str = field(default_factory=lambda: os.getenv("QDRANT_API_KEY", "").strip())

    embedding_model: str = field(
        default_factory=lambda: os.getenv("EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2").strip()
    )
    embedding_dim: int = field(default_factory=lambda: _env_int("EMBEDDING_DIM", 384))

    classifier_model_path: str = field(
        default_factory=lambda: os.getenv("CLASSIFIER_MODEL_PATH", "/models/mcp-poison-classifier").strip()
    )
    classifier_fallback_mode: str = field(
        default_factory=lambda: os.getenv("CLASSIFIER_FALLBACK_MODE", "baseline").strip()
    )
    baseline_artifact_path: str = field(
        default_factory=lambda: os.getenv(
            "BASELINE_ARTIFACT_PATH",
            os.path.join(
                os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                "training",
                "artifacts",
                "baseline_classifier.joblib",
            ),
        ).strip()
    )

    anomaly_threshold: float = field(default_factory=lambda: _env_float("ANOMALY_THRESHOLD", 0.65))

    nvidia_api_key: str = field(default_factory=lambda: os.getenv("NVIDIA_API_KEY", "").strip())
    nvidia_base_url: str = field(
        default_factory=lambda: os.getenv("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1").rstrip("/")
    )
    nvidia_model: str = field(default_factory=lambda: os.getenv("NVIDIA_MODEL", "").strip())

    groq_api_key: str = field(default_factory=lambda: os.getenv("GROQ_API_KEY", "").strip())
    groq_base_url: str = field(
        default_factory=lambda: os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
    )
    groq_model: str = field(default_factory=lambda: os.getenv("GROQ_MODEL", "").strip())

    llm_provider_order: tuple[str, ...] = field(
        default_factory=lambda: _parse_provider_order(os.getenv("LLM_PROVIDER_ORDER", "groq,nvidia"))
    )
    llm_timeout_seconds: float = field(default_factory=lambda: _env_float("LLM_TIMEOUT_SECONDS", 30.0))
    llm_max_retries: int = field(default_factory=lambda: max(0, _env_int("LLM_MAX_RETRIES", 2)))
    llm_cache_ttl_seconds: float = field(default_factory=lambda: max(0.0, _env_float("LLM_CACHE_TTL_SECONDS", 3600.0)))
    llm_cache_max_size: int = field(default_factory=lambda: max(1, _env_int("LLM_CACHE_MAX_SIZE", 256)))
    llm_max_tokens: int = field(default_factory=lambda: max(256, _env_int("LLM_MAX_TOKENS", 1024)))

    mlflow_tracking_uri: str = field(default_factory=lambda: os.getenv("MLFLOW_TRACKING_URI", "").strip())


def get_settings() -> Settings:
    """Return fresh Settings snapshot from environment variables."""
    return Settings()
