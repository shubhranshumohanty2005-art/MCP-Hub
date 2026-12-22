FROM python:3.12-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

COPY requirements.txt pyproject.toml ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY training ./training
COPY tests ./tests

# Optional heavy ML dependencies (torch, transformers, sentence-transformers, mlflow)
# live in requirements-ml.txt to keep the default laptop image small and fast.
# To build with full local embeddings / DistilBERT support:
#   pip install --no-cache-dir -r requirements-ml.txt

RUN useradd -m -u 10001 mcphub && chown -R mcphub:mcphub /app
USER 10001:10001

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
