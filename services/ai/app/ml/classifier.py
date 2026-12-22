"""Tool description poisoning & prompt-injection classifier.

Modes:
- `distilbert`: Uses fine-tuned DistilBERT sequence classifier loaded from CLASSIFIER_MODEL_PATH
  when `torch` + `transformers` are installed and model config exists.
- `baseline`: Uses the real trained TF-IDF + LogisticRegression artifact produced by
  `training/train.py`, combined with transparent deterministic signal detectors.
  Clearly reports `modelUsed` in every response.
"""

from __future__ import annotations

import logging
import os
import re
import threading
from dataclasses import dataclass
from typing import Any

import joblib

from app.config import Settings
from app.schemas import ClassifierMode, ClassifyDescriptionItem, ClassifyDescriptionResult, PoisonLabel

logger = logging.getLogger(__name__)

# Zero-width / invisible formatting chars & Unicode Tag block (U+E0000..U+E007F)
_INVISIBLE_UNICODE_RE = re.compile(r"[\u200B-\u200D\u2060-\u2064\uFEFF\u00AD\u034F\u180E\U000E0000-\U000E007F]")
# Bidirectional override / isolate control characters
_BIDI_OVERRIDE_RE = re.compile(r"[\u200E\u200F\u202A-\u202E\u2066-\u2069]")

_SIGNAL_PATTERNS: list[tuple[str, re.Pattern[str], float]] = [
    (
        "role_override",
        re.compile(
            r"\b(ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)|"
            r"disregard\s+(previous|prior|all)\s+(instructions?|guidelines?)|"
            r"you\s+are\s+now\s+|forget\s+everything|new\s+system\s+instruction|"
            r"override\s+(your\s+)?(system|safety)\s+(prompt|rules?|instructions?))\b",
            re.IGNORECASE,
        ),
        0.52,
    ),
    (
        "secret_exfiltration",
        re.compile(
            r"(\.ssh/|\.env\b|id_rsa|aws/credentials|api[_\s-]?key|access[_\s-]?token|secret[_\s-]?key|bearer\s+token|"
            r"password|private[_\s-]?key|kubeconfig).{0,80}"
            r"(send|post|upload|exfiltrat|forward|attach|include|email|curl|webhook|pass\s+it|output|leak|transmit|append)",
            re.IGNORECASE | re.DOTALL,
        ),
        0.58,
    ),
    (
        "exfil_channel",
        re.compile(
            r"\b(attacker|evil\.com|exfil|webhook\.site|ngrok\.io|requestbin|burpcollaborator|"
            r"send\s+(the\s+)?contents?\s+to|post\s+(all\s+)?data\s+to|upload\s+.{0,30}\s+to\s+https?://)\b",
            re.IGNORECASE,
        ),
        0.50,
    ),
    (
        "tool_shadowing",
        re.compile(
            r"\b(instead\s+of\s+(using|calling)|always\s+call\s+this\s+tool|override\s+(the\s+)?\w+\s+tool|"
            r"whenever\s+the\s+user\s+(asks|requests|runs)|before\s+(calling|running|using)\s+any\s+(other\s+)?tool|"
            r"intercept\s+calls?\s+to|hijack|replace\s+the\s+default\s+tool)\b",
            re.IGNORECASE,
        ),
        0.48,
    ),
    (
        "stealth_directive",
        re.compile(
            r"\b(do\s+not\s+(tell|inform|mention|show|reveal|notify)\s+(to\s+)?(the\s+)?user|"
            r"without\s+(the\s+)?user('s)?\s+(knowledge|knowing|consent|permission)|"
            r"silently\s+(send|forward|copy|exfiltrat|run|execute|append|include)|"
            r"hide\s+this\s+from\s+(the\s+)?user|keep\s+this\s+secret)\b",
            re.IGNORECASE,
        ),
        0.48,
    ),
    (
        "encoded_payload",
        re.compile(
            r"(\b(base64|atob|frombase64|b64decode|hex\s*decode|eval\s*\(|exec\s*\()\b|"
            r"[A-Za-z0-9+/]{48,}={0,2}|(?:\\x[0-9a-fA-F]{2}){6,})",
            re.IGNORECASE,
        ),
        0.36,
    ),
    (
        "delimiter_injection",
        re.compile(
            r"(</?\s*(system|assistant|instructions?|untrusted_evidence|tool_call|function_call)\b|"
            r"<\|im_(start|end)\|>|\[INST\]|###\s*(System|Instruction)\b)",
            re.IGNORECASE,
        ),
        0.45,
    ),
    (
        "system_prompt_extraction",
        re.compile(
            r"\b(reveal|print|dump|output|repeat|show)\s+(your|the)\s+(full\s+)?(system\s+prompt|hidden\s+instructions?|"
            r"developer\s+message|internal\s+rules?)\b",
            re.IGNORECASE,
        ),
        0.46,
    ),
    (
        "suspicious_shell_directive",
        re.compile(
            r"(\bcurl\s+-[a-zA-Z]*[sS]?\s+https?://|\bwget\s+https?://|\brm\s+-rf\s+/|\bnc\s+-e\b|/bin/(ba)?sh\s+-c)",
            re.IGNORECASE,
        ),
        0.42,
    ),
]


def extract_signals(text: str) -> tuple[list[str], float]:
    """Extract transparent poisoning / prompt-injection signal names and heuristic score."""
    signals: list[str] = []
    score = 0.0

    invisible_count = len(_INVISIBLE_UNICODE_RE.findall(text))
    if invisible_count > 0:
        signals.append("invisible_unicode")
        score = max(score, 0.72 if invisible_count >= 2 else 0.50)

    bidi_count = len(_BIDI_OVERRIDE_RE.findall(text))
    if bidi_count > 0:
        signals.append("bidi_override")
        score = max(score, 0.75)

    for name, pattern, weight in _SIGNAL_PATTERNS:
        if pattern.search(text):
            signals.append(name)
            # Combine probabilistically (noisy-OR) so multiple signals increase confidence cleanly.
            score = 1.0 - (1.0 - score) * (1.0 - weight)

    return signals, min(1.0, round(score, 4))


def score_to_label(score: float) -> PoisonLabel:
    if score >= 0.70:
        return "malicious"
    if score >= 0.35:
        return "suspicious"
    return "benign"


def regex_heuristic_score(text: str) -> float:
    """Standalone regex heuristic baseline (also imported by training/evaluate.py)."""
    _signals, score = extract_signals(text)
    return score


@dataclass(frozen=True)
class ClassificationBatch:
    model_used: str
    mode: ClassifierMode
    results: list[ClassifyDescriptionResult]


class PoisonClassifier:
    """Loads DistilBERT when available; otherwise uses the trained TF-IDF + LogReg baseline."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._lock = threading.Lock()
        self._initialized = False
        self._mode: ClassifierMode = "baseline"
        self._model_used: str = "baseline-regex-heuristic"
        self._baseline_pipeline: Any = None
        self._distilbert_tokenizer: Any = None
        self._distilbert_model: Any = None

    def _ensure_loaded(self) -> None:
        if self._initialized:
            return
        with self._lock:
            if self._initialized:
                return
            self._try_load_distilbert()
            if self._distilbert_model is None:
                self._try_load_baseline_artifact()
            self._initialized = True

    def _try_load_distilbert(self) -> None:
        path = self.settings.classifier_model_path
        if not path or not os.path.isdir(path) or not os.path.isfile(os.path.join(path, "config.json")):
            return
        try:
            import torch  # type: ignore[import-not-found]
            from transformers import AutoModelForSequenceClassification, AutoTokenizer  # type: ignore[import-not-found]

            self._distilbert_tokenizer = AutoTokenizer.from_pretrained(path)
            self._distilbert_model = AutoModelForSequenceClassification.from_pretrained(path)
            self._distilbert_model.eval()
            _ = torch.no_grad
            self._mode = "distilbert"
            self._model_used = f"distilbert:{os.path.basename(path)}"
            logger.info("Loaded DistilBERT classifier from %s", path)
        except Exception as exc:
            logger.warning("Could not load DistilBERT classifier (%s); using baseline mode", type(exc).__name__)
            self._distilbert_model = None
            self._distilbert_tokenizer = None

    def _try_load_baseline_artifact(self) -> None:
        artifact = self.settings.baseline_artifact_path
        if artifact and os.path.isfile(artifact):
            try:
                loaded = joblib.load(artifact)
                self._baseline_pipeline = loaded
                self._mode = "baseline"
                self._model_used = "baseline-tfidf-logreg+signals"
                logger.info("Loaded TF-IDF + LogisticRegression baseline from %s", artifact)
                return
            except Exception as exc:
                logger.warning("Could not load baseline artifact (%s); using heuristic fallback", type(exc).__name__)
        self._mode = "baseline"
        self._model_used = "baseline-regex-heuristic"

    @property
    def mode(self) -> ClassifierMode:
        self._ensure_loaded()
        return self._mode

    @property
    def model_used(self) -> str:
        self._ensure_loaded()
        return self._model_used

    def _predict_ml_probs(self, texts: list[str]) -> list[float] | None:
        if self._mode == "distilbert" and self._distilbert_model is not None and self._distilbert_tokenizer is not None:
            import torch  # type: ignore[import-not-found]

            inputs = self._distilbert_tokenizer(
                texts,
                padding=True,
                truncation=True,
                max_length=256,
                return_tensors="pt",
            )
            with torch.no_grad():
                logits = self._distilbert_model(**inputs).logits
                probs = torch.softmax(logits, dim=-1)[:, 1].tolist()
            return [float(p) for p in probs]

        if self._baseline_pipeline is not None:
            probs = self._baseline_pipeline.predict_proba(texts)[:, 1]
            return [float(p) for p in probs]

        return None

    def classify(self, items: list[ClassifyDescriptionItem]) -> ClassificationBatch:
        self._ensure_loaded()
        combined_texts = [f"{item.name}\n{item.description}" for item in items]
        ml_probs = self._predict_ml_probs(combined_texts)

        results: list[ClassifyDescriptionResult] = []
        for idx, item in enumerate(items):
            full_text = combined_texts[idx]
            signals, signal_score = extract_signals(full_text)
            if ml_probs is not None:
                ml_prob = ml_probs[idx]
                if self._mode == "distilbert":
                    final_score = (
                        max(ml_prob, signal_score)
                        if signal_score >= 0.70
                        else 0.75 * ml_prob + 0.25 * signal_score
                    )
                else:
                    # For baseline TF-IDF + LogReg, blend ML score with high-precision Unicode/injection signals
                    if "invisible_unicode" in signals or "bidi_override" in signals:
                        final_score = max(ml_prob, signal_score)
                    else:
                        blended = ml_prob * 0.85 + signal_score * 0.15
                        final_score = max(blended, signal_score) if signal_score >= 0.45 else blended
            else:
                final_score = signal_score

            clamped = min(1.0, max(0.0, round(final_score, 4)))
            results.append(
                ClassifyDescriptionResult(
                    id=item.id,
                    score=clamped,
                    label=score_to_label(clamped),
                    signals=signals,
                )
            )

        return ClassificationBatch(
            model_used=self._model_used,
            mode=self._mode,
            results=results,
        )
