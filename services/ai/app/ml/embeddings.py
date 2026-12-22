"""Dense embeddings (sentence-transformers) and Qdrant vector search integration.

NEVER generates fake random vectors. When sentence-transformers or Qdrant is
unavailable, raises an explicit HTTP 503 AIServiceError.
"""

from __future__ import annotations

import logging
import threading
import uuid
from typing import Any

import httpx
from qdrant_client import QdrantClient
from qdrant_client.http import models as qmodels
from qdrant_client.http.exceptions import UnexpectedResponse

from app.config import Settings
from app.errors import AIServiceError
from app.schemas import EmbedItem, EmbedVector, SearchResultItem

logger = logging.getLogger(__name__)

_UUID_NAMESPACE = uuid.UUID("6ba7b810-9dad-11d1-80b4-00c04fd430c8")


def _to_point_id(raw_id: str) -> str:
    try:
        return str(uuid.UUID(raw_id))
    except ValueError:
        return str(uuid.uuid5(_UUID_NAMESPACE, raw_id))


def _build_qdrant_filter(raw_filter: dict[str, Any] | None) -> qmodels.Filter | None:
    if not raw_filter:
        return None
    conditions: list[qmodels.Condition] = []
    for key, value in raw_filter.items():
        if isinstance(value, list):
            conditions.append(
                qmodels.FieldCondition(
                    key=key,
                    match=qmodels.MatchAny(any=[v for v in value if isinstance(v, (str, int, bool))]),
                )
            )
        elif isinstance(value, (str, int, bool)):
            conditions.append(
                qmodels.FieldCondition(
                    key=key,
                    match=qmodels.MatchValue(value=value),
                )
            )
    return qmodels.Filter(must=conditions) if conditions else None


class EmbeddingService:
    """Lazy-loading sentence-transformers embedder + Qdrant vector store wrapper."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._model: Any = None
        self._model_lock = threading.Lock()
        self._qdrant_client: QdrantClient | None = None

    def _load_model(self) -> Any:
        if self._model is not None:
            return self._model
        with self._model_lock:
            if self._model is not None:
                return self._model
            try:
                from sentence_transformers import SentenceTransformer  # type: ignore[import-not-found]
            except ImportError as exc:
                raise AIServiceError(
                    code="EMBEDDING_MODEL_UNAVAILABLE",
                    message=(
                        "sentence-transformers is not installed in this image. "
                        "Install optional ML dependencies via `pip install -r requirements-ml.txt` "
                        "to enable real dense embeddings."
                    ),
                    status_code=503,
                    details={"model": self.settings.embedding_model},
                ) from exc

            try:
                self._model = SentenceTransformer(self.settings.embedding_model)
                return self._model
            except Exception as exc:
                logger.warning(
                    "Failed to load embedding model %s: %s",
                    self.settings.embedding_model,
                    type(exc).__name__,
                )
                raise AIServiceError(
                    code="EMBEDDING_MODEL_UNAVAILABLE",
                    message=f"Could not load embedding model '{self.settings.embedding_model}'",
                    status_code=503,
                    details={"model": self.settings.embedding_model, "errorType": type(exc).__name__},
                ) from exc

    def embed_texts(self, texts: list[str]) -> tuple[str, int, list[list[float]]]:
        model = self._load_model()
        try:
            vectors = model.encode(texts, normalize_embeddings=True, convert_to_numpy=True)
            rows = [[float(x) for x in row] for row in vectors]
            dim = len(rows[0]) if rows else self.settings.embedding_dim
            return self.settings.embedding_model, dim, rows
        except AIServiceError:
            raise
        except Exception as exc:
            raise AIServiceError(
                code="EMBEDDING_FAILED",
                message="Failed to compute embeddings",
                status_code=503,
                details={"errorType": type(exc).__name__},
            ) from exc

    def _get_qdrant(self) -> QdrantClient:
        if self._qdrant_client is None:
            api_key = self.settings.qdrant_api_key or None
            self._qdrant_client = QdrantClient(
                url=self.settings.qdrant_url,
                api_key=api_key,
                timeout=5.0,
            )
        return self._qdrant_client

    async def check_qdrant_ready(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(f"{self.settings.qdrant_url}/readyz")
                return resp.status_code == 200
        except httpx.HTTPError:
            return False

    def check_model_ready(self) -> tuple[bool, str]:
        """Verify the configured sentence-transformers embedding model loads cleanly."""
        try:
            self._load_model()
            return True, f"ok:{self.settings.embedding_model}"
        except AIServiceError as exc:
            return False, f"down:{exc.code}"
        except Exception as exc:
            logger.warning("Unexpected embedding readiness failure: %s", type(exc).__name__)
            return False, f"down:{type(exc).__name__}"

    def _ensure_collection(self, client: QdrantClient, collection: str, dimension: int) -> None:
        try:
            exists = client.collection_exists(collection)
        except Exception as exc:
            raise AIServiceError(
                code="QDRANT_UNAVAILABLE",
                message="Could not reach Qdrant vector store",
                status_code=503,
                details={"collection": collection, "errorType": type(exc).__name__},
            ) from exc

        if not exists:
            client.create_collection(
                collection_name=collection,
                vectors_config=qmodels.VectorParams(size=dimension, distance=qmodels.Distance.COSINE),
            )

    def embed_and_maybe_upsert(
        self,
        *,
        collection: str,
        items: list[EmbedItem],
        upsert: bool,
    ) -> tuple[str, int, int, list[EmbedVector]]:
        texts = [item.text for item in items]
        model_name, dim, raw_vectors = self.embed_texts(texts)

        vectors = [
            EmbedVector(id=item.id, embedding=vec)
            for item, vec in zip(items, raw_vectors, strict=True)
        ]

        upserted_count = 0
        if upsert:
            client = self._get_qdrant()
            try:
                self._ensure_collection(client, collection, dim)
                points = [
                    qmodels.PointStruct(
                        id=_to_point_id(item.id),
                        vector=vec,
                        payload={**(item.payload or {}), "_original_id": item.id},
                    )
                    for item, vec in zip(items, raw_vectors, strict=True)
                ]
                client.upsert(collection_name=collection, points=points, wait=True)
                upserted_count = len(points)
            except AIServiceError:
                raise
            except (UnexpectedResponse, Exception) as exc:
                raise AIServiceError(
                    code="QDRANT_UPSERT_FAILED",
                    message="Failed to upsert embeddings into Qdrant",
                    status_code=503,
                    details={"collection": collection, "errorType": type(exc).__name__},
                ) from exc

        return model_name, dim, upserted_count, vectors

    def search(
        self,
        *,
        collection: str,
        query: str,
        limit: int,
        score_threshold: float | None,
        raw_filter: dict[str, Any] | None,
    ) -> tuple[str, list[SearchResultItem]]:
        model_name, _dim, raw_vectors = self.embed_texts([query])
        query_vec = raw_vectors[0]

        client = self._get_qdrant()
        q_filter = _build_qdrant_filter(raw_filter)
        try:
            if hasattr(client, "query_points"):
                response = client.query_points(
                    collection_name=collection,
                    query=query_vec,
                    limit=limit,
                    score_threshold=score_threshold,
                    query_filter=q_filter,
                    with_payload=True,
                )
                hits = response.points
            else:
                hits = client.search(
                    collection_name=collection,
                    query_vector=query_vec,
                    limit=limit,
                    score_threshold=score_threshold,
                    query_filter=q_filter,
                    with_payload=True,
                )
        except Exception as exc:
            raise AIServiceError(
                code="QDRANT_SEARCH_FAILED",
                message="Semantic search against Qdrant failed",
                status_code=503,
                details={"collection": collection, "errorType": type(exc).__name__},
            ) from exc

        results: list[SearchResultItem] = []
        for hit in hits:
            payload = dict(hit.payload or {})
            original_id = str(payload.pop("_original_id", hit.id))
            results.append(SearchResultItem(id=original_id, score=float(hit.score), payload=payload))
        return model_name, results
