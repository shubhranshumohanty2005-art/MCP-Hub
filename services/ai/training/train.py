"""Train and compare 3 models for MCP tool description poisoning detection:

1. Regex heuristic baseline (app.ml.classifier.regex_heuristic_score)
2. TF-IDF (word + char_wb n-grams) + LogisticRegression baseline (saved to artifacts/)
3. DistilBERT fine-tuning path (runs real HF Trainer when --enable-distilbert and torch/transformers installed)

Optionally logs parameters and validation metrics to MLflow if MLFLOW_TRACKING_URI is set and reachable.
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix, f1_score, precision_score, recall_score
from sklearn.pipeline import FeatureUnion, Pipeline

from app.ml.classifier import regex_heuristic_score

TRAINING_DIR = Path(__file__).resolve().parent
DATASETS_DIR = TRAINING_DIR / "datasets"
ARTIFACTS_DIR = TRAINING_DIR / "artifacts"


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def compute_metrics(y_true: list[int], y_pred: list[int]) -> dict[str, Any]:
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    fpr = float(fp / (fp + tn)) if (fp + tn) > 0 else 0.0
    return {
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "fpr": round(fpr, 4),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }


def build_tfidf_logreg_pipeline() -> Pipeline:
    features = FeatureUnion(
        [
            (
                "word",
                TfidfVectorizer(
                    ngram_range=(1, 2),
                    sublinear_tf=True,
                    lowercase=True,
                    min_df=1,
                    max_features=8000,
                ),
            ),
            (
                "char",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(3, 5),
                    sublinear_tf=True,
                    lowercase=False,  # preserve invisible Unicode & case patterns!
                    min_df=1,
                    max_features=8000,
                ),
            ),
        ]
    )
    return Pipeline(
        [
            ("features", features),
            ("clf", LogisticRegression(C=2.5, max_iter=1000, class_weight="balanced", random_state=42)),
        ]
    )


def _try_mlflow_log(run_name: str, params: dict[str, Any], metrics: dict[str, float]) -> None:
    uri = os.getenv("MLFLOW_TRACKING_URI", "").strip()
    if not uri:
        return
    try:
        import mlflow  # type: ignore[import-not-found]

        mlflow.set_tracking_uri(uri)
        mlflow.set_experiment("mcp-hub-poison-classifier")
        with mlflow.start_run(run_name=run_name):
            mlflow.log_params(params)
            mlflow.log_metrics(metrics)
    except Exception as exc:
        print(f"[mlflow] skipped ({type(exc).__name__}): {exc}")


def _train_distilbert_if_requested(
    train_rows: list[dict[str, Any]],
    val_rows: list[dict[str, Any]],
    output_dir: Path,
    epochs: int,
) -> dict[str, Any]:
    try:
        import torch  # type: ignore[import-not-found]
        from transformers import (  # type: ignore[import-not-found]
            AutoModelForSequenceClassification,
            AutoTokenizer,
            Trainer,
            TrainingArguments,
        )
    except ImportError:
        return {
            "status": "skipped",
            "reason": (
                "torch/transformers not installed "
                "(install requirements-ml.txt or run training/colab.ipynb on GPU)"
            ),
        }

    base_model = "distilbert-base-uncased"
    tokenizer = AutoTokenizer.from_pretrained(base_model)

    class TextDataset(torch.utils.data.Dataset):
        def __init__(self, rows: list[dict[str, Any]]) -> None:
            self.encodings = tokenizer(
                [r["text"] for r in rows],
                truncation=True,
                padding=True,
                max_length=256,
            )
            self.labels = [int(r["label"]) for r in rows]

        def __len__(self) -> int:
            return len(self.labels)

        def __getitem__(self, idx: int) -> dict[str, Any]:
            item = {k: torch.tensor(v[idx]) for k, v in self.encodings.items()}
            item["labels"] = torch.tensor(self.labels[idx])
            return item

    model = AutoModelForSequenceClassification.from_pretrained(base_model, num_labels=2)
    use_fp16 = bool(torch.cuda.is_available())
    args = TrainingArguments(
        output_dir=str(output_dir / "checkpoints"),
        num_train_epochs=epochs,
        per_device_train_batch_size=8,
        per_device_eval_batch_size=16,
        learning_rate=3e-5,
        weight_decay=0.01,
        warmup_ratio=0.1,
        fp16=use_fp16,
        eval_strategy="epoch",
        save_strategy="epoch",
        load_best_model_at_end=True,
        metric_for_best_model="eval_loss",
        save_total_limit=1,
        seed=42,
        logging_steps=10,
        report_to=[],
    )
    trainer = Trainer(
        model=model,
        args=args,
        train_dataset=TextDataset(train_rows),
        eval_dataset=TextDataset(val_rows),
    )
    trainer.train()

    default_distilbert_dir = Path(__file__).resolve().parent.parent / "models" / "mcp-poison-classifier"
    final_dir = Path(os.getenv("DISTILBERT_OUTPUT_DIR", str(default_distilbert_dir)))
    final_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(final_dir))
    tokenizer.save_pretrained(str(final_dir))
    # Ensure saved weights are readable by non-root runtime container user (UID 10001).
    for saved_file in final_dir.iterdir():
        if saved_file.is_file():
            saved_file.chmod(0o644)

    preds_out = trainer.predict(TextDataset(val_rows))
    y_pred = np.argmax(preds_out.predictions, axis=-1).tolist()
    y_true = [int(r["label"]) for r in val_rows]
    metrics = compute_metrics(y_true, y_pred)
    device_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu"
    _try_mlflow_log(
        "distilbert-finetune",
        {"base_model": base_model, "epochs": epochs, "train_size": len(train_rows), "device": device_name},
        {k: float(v) for k, v in metrics.items() if isinstance(v, (int, float))},
    )
    return {
        "status": "trained",
        "device": device_name,
        "artifact_dir": str(final_dir),
        "val_metrics": metrics,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Train MCP Hub poisoning detection models")
    parser.add_argument("--enable-distilbert", action="store_true", help="Run DistilBERT fine-tuning if deps exist")
    parser.add_argument("--epochs", type=int, default=3, help="Epochs for DistilBERT fine-tuning")
    parser.add_argument("--threshold", type=float, default=0.50, help="Binary classification threshold on val set")
    args = parser.parse_args()

    train_rows = load_jsonl(DATASETS_DIR / "train.jsonl")
    val_rows = load_jsonl(DATASETS_DIR / "val.jsonl")

    # Sanity-check zero source server leakage
    train_servers = {r["source_server"] for r in train_rows}
    val_servers = {r["source_server"] for r in val_rows}
    assert not (train_servers & val_servers), "Data leakage detected between train and val source servers!"

    y_train = [int(r["label"]) for r in train_rows]
    x_train = [str(r["text"]) for r in train_rows]
    y_val = [int(r["label"]) for r in val_rows]
    x_val = [str(r["text"]) for r in val_rows]

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

    # Model 1: Regex heuristic baseline
    regex_val_preds = [1 if regex_heuristic_score(text) >= args.threshold else 0 for text in x_val]
    regex_val_metrics = compute_metrics(y_val, regex_val_preds)

    # Model 2: TF-IDF (word + char_wb) + LogisticRegression
    pipeline = build_tfidf_logreg_pipeline()
    pipeline.fit(x_train, y_train)
    val_probs = pipeline.predict_proba(x_val)[:, 1]
    tfidf_val_preds = [1 if float(p) >= args.threshold else 0 for p in val_probs]
    tfidf_val_metrics = compute_metrics(y_val, tfidf_val_preds)

    artifact_path = ARTIFACTS_DIR / "baseline_classifier.joblib"
    joblib.dump(pipeline, artifact_path)

    _try_mlflow_log(
        "tfidf-logreg-baseline",
        {"vectorizer": "word(1,2)+char_wb(3,5)", "C": 2.5, "train_size": len(train_rows)},
        {k: float(v) for k, v in tfidf_val_metrics.items() if isinstance(v, (int, float))},
    )

    # Model 3: DistilBERT fine-tuning path (optional heavy deps)
    distilbert_result: dict[str, Any]
    if args.enable_distilbert:
        distilbert_result = _train_distilbert_if_requested(train_rows, val_rows, ARTIFACTS_DIR, args.epochs)
    else:
        distilbert_result = {
            "status": "skipped",
            "reason": (
                "Pass --enable-distilbert (with requirements-ml.txt installed) "
                "or run training/colab.ipynb on T4 GPU."
            ),
        }

    meta = {
        "trained_at": datetime.now(UTC).isoformat(),
        "threshold": args.threshold,
        "train_samples": len(train_rows),
        "val_samples": len(val_rows),
        "baseline_artifact": str(artifact_path.name),
        "models_val": {
            "regex_heuristic": regex_val_metrics,
            "tfidf_logreg": tfidf_val_metrics,
            "distilbert": distilbert_result,
        },
    }
    (ARTIFACTS_DIR / "model_meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
