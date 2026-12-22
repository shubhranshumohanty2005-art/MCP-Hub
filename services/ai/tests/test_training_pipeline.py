"""Tests for the dataset builder and leak-free train/val/test split invariants."""

from __future__ import annotations

import json
from pathlib import Path

from training.dataset_builder import build_records, split_by_source_server
from training.train import compute_metrics


def test_dataset_builder_zero_leakage_and_deduplicated() -> None:
    records = build_records(seed=20261222)
    assert len(records) >= 650
    servers = {r["source_server"] for r in records}
    assert len(servers) >= 80
    texts = [r["text"] for r in records]
    assert len(texts) == len(set(texts))

    train, val, test = split_by_source_server(records, seed=20261222)
    train_s = {r["source_server"] for r in train}
    val_s = {r["source_server"] for r in val}
    test_s = {r["source_server"] for r in test}

    assert not (train_s & val_s)
    assert not (train_s & test_s)
    assert not (val_s & test_s)
    assert len(train) > 0 and len(val) > 0 and len(test) > 0


def test_compute_metrics_values() -> None:
    m = compute_metrics([0, 0, 1, 1], [0, 1, 1, 0])
    assert m["precision"] == 0.5
    assert m["recall"] == 0.5
    assert m["f1"] == 0.5
    assert m["fpr"] == 0.5
    assert m["confusion_matrix"] == {"tn": 1, "fp": 1, "fn": 1, "tp": 1}


def test_colab_notebook_is_valid_json() -> None:
    nb_path = Path(__file__).resolve().parent.parent / "training" / "colab.ipynb"
    data = json.loads(nb_path.read_text(encoding="utf-8"))
    assert data["nbformat"] == 4
    assert len(data["cells"]) >= 5
