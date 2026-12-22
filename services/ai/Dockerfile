FROM python:3.12-slim

WORKDIR /app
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

# Create non-root user and pre-download sentence-transformers/all-MiniLM-L6-v2 into HF_HOME
# so /embed, /search, and /ready work immediately on boot with zero runtime downloads.
RUN useradd -m -u 10001 mcphub \
    && mkdir -p /opt/hf-cache /models \
    && chown -R mcphub:mcphub /opt/hf-cache /models /app

USER 10001:10001
RUN python -c "from sentence_transformers import SentenceTransformer; m = SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2'); v = m.encode(['warmup'], normalize_embeddings=True); print('Cached embedding shape:', v.shape)"

USER root
COPY --chown=mcphub:mcphub app ./app
COPY --chown=mcphub:mcphub training ./training
COPY --chown=mcphub:mcphub tests ./tests
USER 10001:10001

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
