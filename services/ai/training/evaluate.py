"""Evaluate trained poisoning classifiers on the untouched held-out test.jsonl split.

Evaluates all 4 models when DistilBERT weights are present:
1. regex_heuristic
2. tfidf_logreg
3. deployed_baseline_hybrid
4. distilbert

Computes and prints REAL measured precision, recall, F1, confusion matrix, and FPR.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from typing import Any

import joblib

from app.ml.classifier import extract_signals, regex_heuristic_score
from training.train import ARTIFACTS_DIR, DATASETS_DIR, compute_metrics, load_jsonl

DEFAULT_DISTILBERT_DIR = Path(__file__).resolve().parent.parent / "models" / "mcp-poison-classifier"


def _hybrid_baseline_score(pipeline: Any, text: str) -> float:
    ml_prob = float(pipeline.predict_proba([text])[0, 1])
    signals, signal_score = extract_signals(text)
    if "invisible_unicode" in signals or "bidi_override" in signals:
        return max(ml_prob, signal_score)
    if signal_score >= 0.45:
        return max(ml_prob * 0.85 + signal_score * 0.15, signal_score)
    return ml_prob * 0.85 + signal_score * 0.15


def _eval_distilbert(model_dir: Path, texts: list[str], y_true: list[int], threshold: float) -> dict[str, Any]:
    import torch  # type: ignore[import-not-found]
    from transformers import AutoModelForSequenceClassification, AutoTokenizer  # type: ignore[import-not-found]

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    tokenizer = AutoTokenizer.from_pretrained(str(model_dir))
    model = AutoModelForSequenceClassification.from_pretrained(str(model_dir)).to(device)
    model.eval()

    probs: list[float] = []
    batch_size = 32
    with torch.no_grad():
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            enc = tokenizer(batch, padding=True, truncation=True, max_length=256, return_tensors="pt").to(device)
            logits = model(**enc).logits
            batch_probs = torch.softmax(logits, dim=-1)[:, 1].cpu().tolist()
            probs.extend(float(p) for p in batch_probs)

    preds = [1 if p >= threshold else 0 for p in probs]
    return compute_metrics(y_true, preds)


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate MCP poisoning classifiers on untouched test split")
    parser.add_argument("--threshold", type=float, default=0.50, help="Decision threshold for binary metrics")
    parser.add_argument(
        "--distilbert-dir",
        type=str,
        default=os.getenv("CLASSIFIER_MODEL_PATH", str(DEFAULT_DISTILBERT_DIR)),
        help="Path to fine-tuned DistilBERT model directory",
    )
    args = parser.parse_args()

    train_rows = load_jsonl(DATASETS_DIR / "train.jsonl")
    val_rows = load_jsonl(DATASETS_DIR / "val.jsonl")
    test_rows = load_jsonl(DATASETS_DIR / "test.jsonl")

    # Verify zero server-level leakage against untouched test set
    test_servers = {r["source_server"] for r in test_rows}
    seen_servers = {r["source_server"] for r in train_rows} | {r["source_server"] for r in val_rows}
    assert not (test_servers & seen_servers), "CRITICAL: source_server leakage into test.jsonl!"

    y_true = [int(r["label"]) for r in test_rows]
    texts = [str(r["text"]) for r in test_rows]

    report: dict[str, Any] = {
        "split": "test.jsonl (untouched, disjoint source servers)",
        "threshold": args.threshold,
        "dataset_total": len(train_rows) + len(val_rows) + len(test_rows),
        "train_samples": len(train_rows),
        "val_samples": len(val_rows),
        "test_samples": len(test_rows),
        "unique_servers_total": len(seen_servers | test_servers),
        "test_unique_servers": len(test_servers),
        "positive_poisoned": sum(y_true),
        "negative_benign": len(y_true) - sum(y_true),
        "models": {},
    }

    # 1. Regex heuristic baseline
    regex_preds = [1 if regex_heuristic_score(t) >= args.threshold else 0 for t in texts]
    report["models"]["regex_heuristic"] = compute_metrics(y_true, regex_preds)

    # 2. Pure TF-IDF + LogisticRegression baseline
    artifact_path = ARTIFACTS_DIR / "baseline_classifier.joblib"
    if not artifact_path.is_file():
        raise FileNotFoundError(f"Missing baseline artifact at {artifact_path}. Run `python -m training.train` first.")
    pipeline = joblib.load(artifact_path)

    tfidf_probs = pipeline.predict_proba(texts)[:, 1]
    tfidf_preds = [1 if float(p) >= args.threshold else 0 for p in tfidf_probs]
    report["models"]["tfidf_logreg"] = compute_metrics(y_true, tfidf_preds)

    # 3. Deployed hybrid baseline (TF-IDF + LogReg + Unicode/injection signals, matching /classify-description)
    hybrid_scores = [_hybrid_baseline_score(pipeline, t) for t in texts]
    hybrid_preds = [1 if s >= args.threshold else 0 for s in hybrid_scores]
    report["models"]["deployed_baseline_hybrid"] = compute_metrics(y_true, hybrid_preds)

    # 4. Fine-tuned DistilBERT (if model weights exist)
    distilbert_path = Path(args.distilbert_dir)
    if distilbert_path.is_dir() and (distilbert_path / "config.json").is_file():
        report["models"]["distilbert"] = _eval_distilbert(distilbert_path, texts, y_true, args.threshold)
        report["distilbert_artifact_dir"] = str(distilbert_path)
    else:
        print(f"[distilbert] skipped (no config.json found at {distilbert_path})")

    # Print clear summary table
    neg_count = len(y_true) - sum(y_true)
    print(
        f"=== Untouched Test Evaluation (n={len(test_rows)}, pos={sum(y_true)}, "
        f"neg={neg_count}, servers={len(test_servers)}, threshold={args.threshold}) ==="
    )
    for model_name, metrics in report["models"].items():
        cm = metrics["confusion_matrix"]
        print(
            f"- {model_name:26s} | P={metrics['precision']:.4f} R={metrics['recall']:.4f} "
            f"F1={metrics['f1']:.4f} FPR={metrics['fpr']:.4f} | "
            f"TP={cm['tp']} FP={cm['fp']} TN={cm['tn']} FN={cm['fn']}"
        )

    out_path = ARTIFACTS_DIR / "eval_report.json"
    out_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"Saved evaluation report to {out_path}")


if __name__ == "__main__":
    main()
