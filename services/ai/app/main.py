"""MCP Hub AI & ML FastAPI Service implementing docs/contracts/ai-openapi.yaml."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from app.auth import require_internal_token
from app.config import get_settings
from app.errors import get_request_id, register_exception_handlers
from app.llm.client import LLMClient
from app.metrics import ANOMALY_SCORES, CLASSIFIER_PREDICTIONS, REQUEST_COUNT, REQUEST_ERRORS
from app.ml.anomaly import AnomalyScorer
from app.ml.capabilities import tag_capabilities
from app.ml.classifier import PoisonClassifier
from app.ml.clustering import cluster_servers
from app.ml.embeddings import EmbeddingService
from app.schemas import (
    AnomalyScoreRequest,
    AnomalyScoreResponse,
    AssistantRequest,
    AssistantResponse,
    ClassifyDescriptionRequest,
    ClassifyDescriptionResponse,
    ClusterRequest,
    ClusterResponse,
    EmbedRequest,
    EmbedResponse,
    ExplainRequest,
    ExplainResponse,
    HealthResponse,
    ModelsStatusResponse,
    SearchRequest,
    SearchResponse,
    TagCapabilitiesRequest,
    TagCapabilitiesResponse,
)
from app.services.assistant import ask_assistant
from app.services.explain import explain_finding


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="MCP Hub AI & ML Service",
        version=settings.service_version,
        description=(
            "Embeddings, semantic search, tool description poisoning classification, capability tagging, "
            "anomaly scoring, server clustering, finding explanations, and grounded RAG assistant."
        ),
    )

    register_exception_handlers(app)

    # Singletons wired on app.state for clean test overrides
    app.state.settings = settings
    app.state.embedding_service = EmbeddingService(settings)
    app.state.classifier = PoisonClassifier(settings)
    app.state.anomaly_scorer = AnomalyScorer(threshold=settings.anomaly_threshold)
    app.state.llm_client = LLMClient(settings)

    @app.middleware("http")
    async def request_context_middleware(request: Request, call_next):
        req_id = get_request_id(request)
        path = request.url.path
        REQUEST_COUNT.labels(path).inc()
        response = await call_next(request)
        response.headers["X-Request-Id"] = req_id
        if response.status_code >= 400:
            REQUEST_ERRORS.labels(path, str(response.status_code)).inc()
        return response

    @app.get("/health", response_model=HealthResponse)
    async def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            service=settings.service_name,
            version=settings.service_version,
            timestamp=datetime.now(UTC),
        )

    @app.get("/ready", response_model=HealthResponse)
    async def ready(request: Request) -> JSONResponse:
        emb_service: EmbeddingService = request.app.state.embedding_service
        classifier: PoisonClassifier = request.app.state.classifier
        qdrant_ok = await emb_service.check_qdrant_ready()
        embedding_ok, embedding_status = await asyncio.to_thread(emb_service.check_model_ready)
        checks: dict[str, str] = {
            "qdrant": "ok" if qdrant_ok else "down",
            "embeddings": embedding_status,
            "classifier": f"ok:{classifier.mode}",
        }
        all_ok = qdrant_ok and embedding_ok
        status = "ok" if all_ok else "error"
        payload = HealthResponse(
            status=status,
            service=settings.service_name,
            version=settings.service_version,
            checks=checks,
            timestamp=datetime.now(UTC),
        )
        return JSONResponse(status_code=200 if all_ok else 503, content=payload.model_dump(mode="json"))

    @app.get("/metrics", response_class=PlainTextResponse)
    async def metrics() -> PlainTextResponse:
        return PlainTextResponse(generate_latest().decode("utf-8"), media_type=CONTENT_TYPE_LATEST)

    @app.get("/models/status", response_model=ModelsStatusResponse, dependencies=[Depends(require_internal_token)])
    async def models_status(request: Request) -> ModelsStatusResponse:
        emb_service: EmbeddingService = request.app.state.embedding_service
        classifier: PoisonClassifier = request.app.state.classifier
        llm_client: LLMClient = request.app.state.llm_client
        runtime_settings = request.app.state.settings

        qdrant_ok = await emb_service.check_qdrant_ready()
        llm_statuses = await llm_client.verify_providers()
        return ModelsStatusResponse(
            embeddingModel=runtime_settings.embedding_model,
            embeddingDim=runtime_settings.embedding_dim,
            classifierMode=classifier.mode,
            qdrantConnected=qdrant_ok,
            llmProviders=llm_statuses,
        )

    @app.post("/embed", response_model=EmbedResponse, dependencies=[Depends(require_internal_token)])
    async def embed(payload: EmbedRequest, request: Request) -> EmbedResponse:
        emb_service: EmbeddingService = request.app.state.embedding_service
        model_name, dim, upserted_count, vectors = emb_service.embed_and_maybe_upsert(
            collection=payload.collection,
            items=payload.items,
            upsert=payload.upsert,
        )
        return EmbedResponse(
            model=model_name,
            dimension=dim,
            upsertedCount=upserted_count,
            vectors=vectors,
        )

    @app.post("/search", response_model=SearchResponse, dependencies=[Depends(require_internal_token)])
    async def search(payload: SearchRequest, request: Request) -> SearchResponse:
        emb_service: EmbeddingService = request.app.state.embedding_service
        model_name, results = emb_service.search(
            collection=payload.collection,
            query=payload.query,
            limit=payload.limit,
            score_threshold=payload.scoreThreshold,
            raw_filter=payload.filter,
        )
        return SearchResponse(model=model_name, results=results)

    @app.post(
        "/classify-description",
        response_model=ClassifyDescriptionResponse,
        dependencies=[Depends(require_internal_token)],
    )
    async def classify_description(
        payload: ClassifyDescriptionRequest,
        request: Request,
    ) -> ClassifyDescriptionResponse:
        classifier: PoisonClassifier = request.app.state.classifier
        batch = classifier.classify(payload.items)
        for item in batch.results:
            CLASSIFIER_PREDICTIONS.labels(item.label, batch.mode).inc()
        return ClassifyDescriptionResponse(modelUsed=batch.model_used, results=batch.results)

    @app.post(
        "/tag-capabilities",
        response_model=TagCapabilitiesResponse,
        dependencies=[Depends(require_internal_token)],
    )
    async def tag_capabilities_endpoint(payload: TagCapabilitiesRequest) -> TagCapabilitiesResponse:
        return TagCapabilitiesResponse(results=tag_capabilities(payload.tools))

    @app.post(
        "/anomaly/score",
        response_model=AnomalyScoreResponse,
        dependencies=[Depends(require_internal_token)],
    )
    async def score_anomaly(payload: AnomalyScoreRequest, request: Request) -> AnomalyScoreResponse:
        scorer: AnomalyScorer = request.app.state.anomaly_scorer
        result = scorer.score(payload)
        ANOMALY_SCORES.labels(str(result.isAnomalous).lower()).inc()
        return result

    @app.post("/cluster", response_model=ClusterResponse, dependencies=[Depends(require_internal_token)])
    async def cluster(payload: ClusterRequest) -> ClusterResponse:
        return cluster_servers(payload.servers, distance_threshold=payload.distanceThreshold)

    @app.post("/explain", response_model=ExplainResponse, dependencies=[Depends(require_internal_token)])
    async def explain(payload: ExplainRequest, request: Request) -> ExplainResponse:
        llm_client: LLMClient = request.app.state.llm_client
        return await explain_finding(payload, llm_client)

    @app.post("/assistant", response_model=AssistantResponse, dependencies=[Depends(require_internal_token)])
    async def assistant(payload: AssistantRequest, request: Request) -> AssistantResponse:
        llm_client: LLMClient = request.app.state.llm_client
        return await ask_assistant(payload, llm_client)

    return app


app = create_app()
