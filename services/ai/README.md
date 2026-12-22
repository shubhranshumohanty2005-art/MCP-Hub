# MCP Hub — AI & ML Service (`services/ai`)

FastAPI service implementing all endpoints defined in `docs/contracts/ai-openapi.yaml`.

## Security Invariants
- **Untrusted evidence is strictly delimited** inside `<untrusted_evidence>` XML tags (with embedded tag breakout escaping).
- **ZERO tools / function-calling schemas** are ever passed to LLMs.
- **Strict output & citation validation**: All LLM JSON responses are validated with Pydantic; fabricated citations not present in supplied evidence are dropped and counted via `mcphub_ai_rejected_citations_total`.
- **Advisory only**: Neither the LLM layer nor `/anomaly/score` ever returns `allow` / `block` enforcement decisions.
- **Fail closed internal auth**: When `INTERNAL_SERVICE_TOKEN` is set, every endpoint except `/health`, `/ready`, and `/metrics` enforces timing-safe Bearer authentication.
- **Never fakes embeddings**: If `sentence-transformers` or Qdrant is unavailable, `/embed` and `/search` return an explicit `503` `ErrorResponse` — never random vectors.

## Default Image vs Full ML Mode
To keep default laptop `docker compose up` builds fast and lightweight:
- `requirements.txt` installs FastAPI, `httpx`, `qdrant-client`, `prometheus-client`, `numpy`, `scipy`, `scikit-learn`, `joblib`, `pytest`, and `ruff`.
- `requirements-ml.txt` contains optional heavy ML packages (`sentence-transformers`, `torch`, `transformers`, `datasets`, `mlflow`, `accelerate`).

| Capability | Default Image (`requirements.txt`) | Full ML Image (`+ requirements-ml.txt`) |
|---|---|---|
| `/classify-description` | Real trained `TF-IDF (word+char_wb) + LogisticRegression` baseline + Unicode/injection signal flags (`modelUsed: "baseline-tfidf-logreg+signals"`) | Fine-tuned DistilBERT when mounted at `CLASSIFIER_MODEL_PATH` (`classifierMode: "distilbert"`) |
| `/embed` & `/search` | Explicit HTTP `503 EMBEDDING_MODEL_UNAVAILABLE` | Real `sentence-transformers/all-MiniLM-L6-v2` (384-dim) + Qdrant cosine search |
| `/tag-capabilities` | Multi-label rule + `inputSchema` inference | Same |
| `/anomaly/score` | Fitted `IsolationForest` + sequence/argument features | Same |
| `/cluster` | TF-IDF cosine + tool Jaccard clustering + edit-distance/confusable typosquat detection | Same |
| `/explain` & `/assistant` | Live NVIDIA NIM / Groq OpenAI-compatible clients with fallback, retry backoff, LRU+TTL cache | Same |

## Training & Evaluation Pipeline (`training/`)
See [`training/DATASETS.md`](training/DATASETS.md) for the public dataset license audit and leak-free split design.

```bash
python -m training.dataset_builder   # Builds deduped train/val/test splits (disjoint source servers)
python -m training.train             # Trains Regex baseline + TF-IDF+LogReg (+ optional DistilBERT with --enable-distilbert)
python -m training.evaluate          # Evaluates on untouched test.jsonl -> prints P/R/F1/FPR + confusion matrix
```

For GPU DistilBERT fine-tuning on a free Colab T4, open `training/colab.ipynb`.

## Running Checks in Docker

```bash
docker build -t mcphub-ai-test .
docker run --rm mcphub-ai-test ruff check app tests training
docker run --rm mcphub-ai-test pytest -v
```
