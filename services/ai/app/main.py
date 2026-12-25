"""MCP Hub AI & ML FastAPI Service implementing docs/contracts/ai-openapi.yaml."""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from app.auth import require_internal_token
from app.config import get_settings
from app.errors import get_request_id, register_exception_handlers
from app.llm.client import LLMClient
from app.llm.notifier import LlmEventNotifier
from app.llm.registry import LlmRegistry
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
    LlmPinRequest,
    LlmRegistryState,
    LlmRollbackRequest,
    LlmSettingsUpdateRequest,
    LlmTestRequest,
    LlmTestResponse,
    ModelsStatusResponse,
    SearchRequest,
    SearchResponse,
    TagCapabilitiesRequest,
    TagCapabilitiesResponse,
)
from app.services.assistant import ask_assistant
from app.services.explain import explain_finding


def _background_checks_disabled() -> bool:
    if os.getenv("PYTEST_CURRENT_TEST"):
        return True
    raw = os.getenv("LLM_DISABLE_BACKGROUND_CHECKS", "").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def create_app() -> FastAPI:
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(fastapi_app: FastAPI) -> AsyncIterator[None]:
        registry: LlmRegistry = fastapi_app.state.llm_registry
        if not _background_checks_disabled():
            await registry.start_scheduler()
        try:
            yield
        finally:
            await registry.stop_scheduler()

    app = FastAPI(
        title="MCP Hub AI & ML Service",
        version=settings.service_version,
        description=(
            "Embeddings, semantic search, tool description poisoning classification, capability tagging, "
            "anomaly scoring, server clustering, finding explanations, and grounded RAG assistant."
        ),
        lifespan=lifespan,
    )

    register_exception_handlers(app)

    # Singletons wired on app.state for clean test overrides
    classifier = PoisonClassifier(settings)
    llm_notifier = LlmEventNotifier(settings)
    llm_registry = LlmRegistry(
        settings,
        notifier=llm_notifier,
        classifier_mode_provider=lambda: classifier.mode,
    )
    llm_client = LLMClient(settings, registry=llm_registry)

    app.state.settings = settings
    app.state.embedding_service = EmbeddingService(settings)
    app.state.classifier = classifier
    app.state.anomaly_scorer = AnomalyScorer(threshold=settings.anomaly_threshold)
    app.state.llm_notifier = llm_notifier
    app.state.llm_registry = llm_registry
    app.state.llm_client = llm_client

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
        cls_service: PoisonClassifier = request.app.state.classifier
        qdrant_ok = await emb_service.check_qdrant_ready()
        embedding_ok, embedding_status = await asyncio.to_thread(emb_service.check_model_ready)
        checks: dict[str, str] = {
            "qdrant": "ok" if qdrant_ok else "down",
            "embeddings": embedding_status,
            "classifier": f"ok:{cls_service.mode}",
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
        cls_service: PoisonClassifier = request.app.state.classifier
        client_obj: LLMClient = request.app.state.llm_client
        runtime_settings = request.app.state.settings

        qdrant_ok = await emb_service.check_qdrant_ready()
        llm_statuses = await client_obj.verify_providers()
        return ModelsStatusResponse(
            embeddingModel=runtime_settings.embedding_model,
            embeddingDim=runtime_settings.embedding_dim,
            classifierMode=cls_service.mode,
            qdrantConnected=qdrant_ok,
            llmProviders=llm_statuses,
        )

    @app.get("/llm/registry", response_model=LlmRegistryState, dependencies=[Depends(require_internal_token)])
    async def get_llm_registry(request: Request) -> LlmRegistryState:
        registry: LlmRegistry = request.app.state.llm_registry
        return registry.get_state()

    @app.post("/llm/test", response_model=LlmTestResponse, dependencies=[Depends(require_internal_token)])
    async def test_llm_models(payload: LlmTestRequest, request: Request) -> LlmTestResponse:
        registry: LlmRegistry = request.app.state.llm_registry
        reg_state, results = await registry.run_manual_test(
            task=payload.task,
            model=payload.model,
            run_catalog_check=payload.runCatalogCheck,
            actor_label=payload.actorLabel,
        )
        return LlmTestResponse(registry=reg_state, testResults=results)

    @app.post("/llm/pin", response_model=LlmRegistryState, dependencies=[Depends(require_internal_token)])
    async def pin_llm_model(payload: LlmPinRequest, request: Request) -> LlmRegistryState:
        registry: LlmRegistry = request.app.state.llm_registry
        return await registry.pin_model(
            task=payload.task,
            model=payload.model,
            reason=payload.reason,
            actor_label=payload.actorLabel,
        )

    @app.post("/llm/rollback", response_model=LlmRegistryState, dependencies=[Depends(require_internal_token)])
    async def rollback_llm_model(payload: LlmRollbackRequest, request: Request) -> LlmRegistryState:
        registry: LlmRegistry = request.app.state.llm_registry
        return await registry.rollback_model(
            task=payload.task,
            target_model=payload.targetModel,
            reason=payload.reason,
            actor_label=payload.actorLabel,
        )

    @app.patch("/llm/settings", response_model=LlmRegistryState, dependencies=[Depends(require_internal_token)])
    async def update_llm_settings(payload: LlmSettingsUpdateRequest, request: Request) -> LlmRegistryState:
        registry: LlmRegistry = request.app.state.llm_registry
        return await registry.update_settings(
            auto_switch_enabled=payload.autoSwitchEnabled,
            actor_label=payload.actorLabel,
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
        cls_service: PoisonClassifier = request.app.state.classifier
        batch = cls_service.classify(payload.items)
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
        client_obj: LLMClient = request.app.state.llm_client
        return await explain_finding(payload, client_obj)

    @app.post("/assistant", response_model=AssistantResponse, dependencies=[Depends(require_internal_token)])
    async def assistant(payload: AssistantRequest, request: Request) -> AssistantResponse:
        client_obj: LLMClient = request.app.state.llm_client
        return await ask_assistant(payload, client_obj)

    return app


app = create_app()
