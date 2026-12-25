FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14

WORKDIR /app
# Pin and upgrade the Python packaging toolchain (base image ships vulnerable pip/setuptools/wheel).
RUN pip install --no-cache-dir --upgrade "pip==26.2.0" "setuptools==84.1.0" "wheel==0.46.2"
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    HF_HOME=/opt/hf-cache \
    TOKENIZERS_PARALLELISM=false

# Install base dependencies, CPU-only PyTorch (so any laptop runs without NVIDIA runtime),
# and full ML stack (sentence-transformers, transformers, datasets, mlflow, accelerate).
COPY requirements.txt requirements-ml.txt pyproject.toml ./
RUN pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu "torch>=2.4.0,<3.0" \
    && grep -Ev '^[[:space:]]*torch([><=!~ ]|$)' requirements-ml.txt > /tmp/requirements-ml-no-torch.txt \
    && pip install --no-cache-dir -r /tmp/requirements-ml-no-torch.txt \
    && rm -f /tmp/requirements-ml-no-torch.txt \
    && python -c "import torch; print('torch:', torch.__version__, 'cuda:', torch.version.cuda); assert torch.version.cuda is None, 'Expected CPU-only torch wheel'"

# Download and SHA-256-verify the pinned DistilBERT poisoning classifier from GitHub Releases.
# Fails the build loudly if the asset is missing or its checksum does not match.
ARG MODEL_ASSET_URL=https://github.com/shubhranshumohanty2005-art/MCP-Hub/releases/download/model-v1.0.0/mcp-poison-classifier-v1.0.0.tar.gz
ARG MODEL_ASSET_SHA256=2c808ef47d313cc8ebe7d7279ae8f0e03b3f470af1f0ab74e91357aeb43c9780
ENV CLASSIFIER_MODEL_PATH=/models/mcp-poison-classifier

RUN useradd -m -u 10001 mcphub \
    && mkdir -p /opt/hf-cache /models \
    && MODEL_ASSET_URL="${MODEL_ASSET_URL}" MODEL_ASSET_SHA256="${MODEL_ASSET_SHA256}" python -c "import hashlib, os, tarfile, urllib.request; url=os.environ['MODEL_ASSET_URL']; want=os.environ['MODEL_ASSET_SHA256'].lower(); dst='/tmp/model.tar.gz'; print('Downloading', url); urllib.request.urlretrieve(url, dst); h=hashlib.sha256(); f=open(dst,'rb'); [h.update(c) for c in iter(lambda: f.read(1048576), b'')]; f.close(); got=h.hexdigest().lower(); print('SHA-256:', got); assert got==want, f'Checksum mismatch: expected {want}, got {got}'; tarfile.open(dst,'r:gz').extractall('/models', filter='data'); os.remove(dst)" \
    && test -f /models/mcp-poison-classifier/model.safetensors \
    && test -f /models/mcp-poison-classifier/config.json \
    && chmod 644 /models/mcp-poison-classifier/* \
    && chown -R mcphub:mcphub /opt/hf-cache /models /app

USER 10001:10001
RUN python -c "from sentence_transformers import SentenceTransformer; m = SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2'); v = m.encode(['warmup'], normalize_embeddings=True); print('Cached embedding shape:', v.shape)"

USER root
COPY --chown=mcphub:mcphub app ./app
COPY --chown=mcphub:mcphub training ./training
COPY --chown=mcphub:mcphub tests ./tests
# Nothing at runtime needs the packaging toolchain, and pip's vendored certifi
# carries CVE-2026-144304 with no fixed pip release available yet.
RUN mkdir -p /var/lib/mcphub-ai && chown -R mcphub:mcphub /var/lib/mcphub-ai \
    && python -m pip uninstall -y pip setuptools wheel
USER 10001:10001

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
