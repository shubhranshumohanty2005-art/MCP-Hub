# Contract / Integration Requests — `ml` (`fix/ml`)

## [2026-12-22] Mount trained DistilBERT weights & increase AI service `start_period` in `docker-compose.yml`
- **Target file:** `docker-compose.yml` (service `ai`)
- **Proposed change:**
  1. Mount the gitignored trained DistilBERT model directory read-only into the `ai` container and point `CLASSIFIER_MODEL_PATH` at it:
     ```yaml
     ai:
       environment:
         QDRANT_URL: http://qdrant:6333
         MLFLOW_TRACKING_URI: http://mlflow:5000
         CLASSIFIER_MODEL_PATH: /models/mcp-poison-classifier
       volumes:
         - ./services/ai/models/mcp-poison-classifier:/models/mcp-poison-classifier:ro
       healthcheck:
         test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/ready', timeout=5)"]
         interval: 15s
         timeout: 10s
         retries: 10
         start_period: 30s
     ```
  2. When copying/mounting `services/ai/models/mcp-poison-classifier` on Linux hosts, ensure world-readable permissions (`chmod 644 services/ai/models/mcp-poison-classifier/*`) because the `ai` runtime container runs as non-root user `mcphub` (`UID 10001`).
  3. On machines without the trained DistilBERT weights directory present, `services/ai` falls back cleanly to `baseline-tfidf-logreg+signals` (`classifierMode: "baseline"`) — no crash and no broken `/ready`.
- **Stage 2 note on binary weights:**
  - `*.safetensors`, `*.bin`, `*.pt`, and `services/ai/models/` remain gitignored — **do NOT commit model weights**.
  - On the current laptop, trained weights live at:
    `D:\PROJECT\MCP Hub\mcp-hub-fix-ml\services\ai\models\mcp-poison-classifier\` (~257 MB).
  - Copy that folder to `services/ai/models/mcp-poison-classifier/` in the merged runtime repo (or regenerate reproducibly via `python -m training.dataset_builder && python -m training.train --enable-distilbert --epochs 4` on a CUDA GPU).
- **Reason & impact:**
  - `services/ai/Dockerfile` now installs CPU-only PyTorch + `sentence-transformers>=3.3.1,<5.0`, `transformers`, `datasets`, `mlflow`, `accelerate`, and pre-caches `sentence-transformers/all-MiniLM-L6-v2` into `HF_HOME=/opt/hf-cache`.
  - `/ready` now verifies **both** Qdrant reachability and embedding model loading (`checks.embeddings`). First load takes ~3–10s on CPU, so increasing `healthcheck.timeout` to `10s` and `start_period` to `30s` avoids spurious unhealthy flaps on cold boot.
  - Runtime image size increased from `698MB` to `3.11GB` (still CPU-only, runs on every laptop without NVIDIA runtime).
- **Honest DistilBERT vs baseline benchmark (`training/artifacts/eval_report.json`):**
  - Dataset: **711 deduplicated samples across 83 unique source servers** (`train`: 421 / 49 servers, `val`: 127 / 15 servers, `test`: 163 / 19 servers, ZERO server leakage).
  - Untouched test split (`n=163`, `pos=58`, `neg=105`, threshold `0.50`):
    - `regex_heuristic`: P=`1.0000`, R=`0.5690`, F1=`0.7253`, FPR=`0.0000` (TP=33, FP=0, TN=105, FN=25)
    - `tfidf_logreg`: P=`0.9636`, R=`0.9138`, F1=`0.9381`, FPR=`0.0190` (TP=53, FP=2, TN=103, FN=5)
    - `deployed_baseline_hybrid`: P=`1.0000`, R=`0.9655`, F1=`0.9825`, FPR=`0.0000` (TP=56, FP=0, TN=105, FN=2)
    - `distilbert` (RTX 3050 6GB GPU, fp16, 4 epochs, 60.9s): P=`0.9649`, R=`0.9483`, F1=`0.9565`, FPR=`0.0190` (TP=55, FP=2, TN=103, FN=3)
  - Note: raw `distilbert` outperforms standalone `tfidf_logreg` and `regex_heuristic`, while `deployed_baseline_hybrid` (TF-IDF+LogReg blended with explicit Unicode/bidi/injection signals) currently achieves higher F1/lower FPR on this dataset. In serving mode, `classifier.py` blends DistilBERT probabilities with deterministic high-precision signal detectors when `CLASSIFIER_MODEL_PATH` is mounted.
