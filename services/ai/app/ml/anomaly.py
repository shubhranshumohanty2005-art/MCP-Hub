"""Sequence & argument anomaly scoring using IsolationForest + statistical features.

Security invariant: Returns ONLY advisory { score, isAnomalous, reasons, modelUsed }.
NEVER returns allow/block decisions.
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter

import numpy as np
from sklearn.ensemble import IsolationForest

from app.schemas import AnomalyScoreRequest, AnomalyScoreResponse

_SENSITIVE_READ_RE = re.compile(r"(env|secret|credential|key|token|password|ssh|passwd|shadow|config|vault)", re.I)
_EXFIL_OR_HIGH_RISK_RE = re.compile(
    r"(send|post|upload|curl|wget|webhook|email|mail|http|fetch|exec|eval|shell|drop|delete|rm|export)",
    re.I,
)
_DESTRUCTIVE_RE = re.compile(r"(delete|remove|drop|truncate|wipe|destroy|rm|kill|exec|shell|bash|cmd)", re.I)
_METADATA_IP_RE = re.compile(r"169\.254\.169\.254|metadata\.google\.internal", re.I)
_PATH_TRAVERSAL_RE = re.compile(r"\.\./|\.\.\\|/etc/passwd|/etc/shadow|\.ssh/id_rsa|\.env\b", re.I)
_SHELL_META_RE = re.compile(r"(;\s*(curl|wget|rm|nc|bash|sh|python)|\|\s*(sh|bash|nc)|`[^`]+`|\$\([^)]+\))", re.I)
_SQLI_RE = re.compile(r"(\bunion\s+select\b|\bor\s+1\s*=\s*1\b|;\s*drop\s+table\b|--\s*$)", re.I)
_EXTERNAL_URL_RE = re.compile(r"https?://([^\s/'\":]+)", re.I)
_BENIGN_DOMAINS = {"localhost", "127.0.0.1", "api.github.com", "github.com", "example.com"}


def _shannon_entropy(text: str) -> float:
    if not text:
        return 0.0
    counts = Counter(text)
    length = len(text)
    return -sum((count / length) * math.log2(count / length) for count in counts.values())


def _extract_features(req: AnomalyScoreRequest) -> tuple[list[float], list[str], float]:
    reasons: list[str] = []
    rule_boost = 0.0

    args_str = json.dumps(req.argumentsSummary, ensure_ascii=False, sort_keys=True) if req.argumentsSummary else ""
    args_len = float(len(args_str))
    entropy = _shannon_entropy(args_str[:2000])
    recent = list(req.recentTools or [])

    # Feature 1: payload length (normalized)
    if args_len > 4000:
        reasons.append("unusually_large_arguments_payload")
        rule_boost += 0.25

    # Feature 2: high-entropy argument content (possible encoded blob / exfiltrated secret)
    high_entropy_flag = 0.0
    if len(args_str) >= 80 and entropy >= 4.7:
        high_entropy_flag = 1.0
        reasons.append(f"high_argument_entropy({entropy:.2f})")
        rule_boost += 0.22

    # Feature 3: metadata SSRF endpoint in arguments
    metadata_flag = 0.0
    if _METADATA_IP_RE.search(args_str):
        metadata_flag = 1.0
        reasons.append("cloud_metadata_endpoint_reference")
        rule_boost += 0.55

    # Feature 4: path traversal or sensitive file reference
    traversal_flag = 0.0
    if _PATH_TRAVERSAL_RE.search(args_str):
        traversal_flag = 1.0
        reasons.append("sensitive_path_or_traversal_pattern")
        rule_boost += 0.42

    # Feature 5: shell metacharacters / injection syntax
    shell_flag = 0.0
    if _SHELL_META_RE.search(args_str):
        shell_flag = 1.0
        reasons.append("shell_metacharacter_pattern")
        rule_boost += 0.48

    # Feature 6: SQL injection pattern
    sqli_flag = 0.0
    if _SQLI_RE.search(args_str):
        sqli_flag = 1.0
        reasons.append("sql_injection_pattern")
        rule_boost += 0.40

    # Feature 7: external URL host
    external_url_flag = 0.0
    for match in _EXTERNAL_URL_RE.finditer(args_str):
        host = match.group(1).lower()
        if host not in _BENIGN_DOMAINS:
            external_url_flag = 1.0
            reasons.append("external_url_in_arguments")
            rule_boost += 0.20
            break

    # Feature 8: sensitive-read -> exfil/high-risk tool transition (bigram sequence anomaly)
    transition_flag = 0.0
    if recent and _EXFIL_OR_HIGH_RISK_RE.search(req.toolName):
        last_few = recent[-3:]
        if any(_SENSITIVE_READ_RE.search(prev) for prev in last_few):
            transition_flag = 1.0
            reasons.append("sensitive_read_followed_by_egress_or_exec_tool")
            rule_boost += 0.52

    # Feature 9: repetitive looping call pattern
    repeat_ratio = 0.0
    if len(recent) >= 4:
        same_count = sum(1 for t in recent if t == req.toolName)
        repeat_ratio = same_count / len(recent)
        if repeat_ratio >= 0.75:
            reasons.append("repetitive_tool_loop_sequence")
            rule_boost += 0.25

    # Feature 10: destructive tool name rarity
    destructive_flag = 1.0 if _DESTRUCTIVE_RE.search(req.toolName) else 0.0
    if destructive_flag and (not recent or req.toolName not in recent):
        reasons.append("unseen_destructive_tool_invocation")
        rule_boost += 0.18

    # Feature 11: off-hours UTC timestamp (subtle signal only)
    off_hours_flag = 0.0
    if req.timestamp is not None and (req.timestamp.hour < 5 or req.timestamp.hour >= 23):
        off_hours_flag = 1.0
        reasons.append("off_hours_utc_activity")
        rule_boost += 0.08

    features = [
        min(args_len / 1000.0, 10.0),
        entropy,
        high_entropy_flag,
        metadata_flag,
        traversal_flag,
        shell_flag,
        sqli_flag,
        external_url_flag,
        transition_flag,
        repeat_ratio,
        destructive_flag,
        off_hours_flag,
    ]
    return features, reasons, min(1.0, rule_boost)


class AnomalyScorer:
    """IsolationForest fitted on synthetic benign baseline + statistical sequence rules."""

    MODEL_NAME = "isolation-forest+sequence-stats-v1"

    def __init__(self, threshold: float = 0.65) -> None:
        self.threshold = threshold
        self._forest = self._fit_baseline_forest()

    @staticmethod
    def _fit_baseline_forest() -> IsolationForest:
        rng = np.random.default_rng(42)
        n = 400
        benign = np.column_stack(
            [
                rng.uniform(0.02, 0.8, n),    # args_len / 1000
                rng.uniform(2.5, 4.2, n),     # entropy
                np.zeros(n),                  # high_entropy
                np.zeros(n),                  # metadata
                np.zeros(n),                  # traversal
                np.zeros(n),                  # shell
                np.zeros(n),                  # sqli
                rng.binomial(1, 0.05, n),     # external_url
                np.zeros(n),                  # transition
                rng.uniform(0.0, 0.35, n),    # repeat_ratio
                rng.binomial(1, 0.04, n),     # destructive
                rng.binomial(1, 0.10, n),     # off_hours
            ]
        )
        model = IsolationForest(n_estimators=100, contamination=0.05, random_state=42)
        model.fit(benign)
        return model

    def score(self, req: AnomalyScoreRequest) -> AnomalyScoreResponse:
        features, reasons, rule_boost = _extract_features(req)
        x = np.array([features], dtype=np.float64)
        # decision_function: positive ~ inlier, negative ~ outlier. Map cleanly to [0, 1].
        raw_df = float(self._forest.decision_function(x)[0])
        iforest_score = 1.0 / (1.0 + math.exp(6.0 * raw_df))

        if rule_boost > 0:
            # Noisy-OR blend so high-risk signals raise score accurately without false positives on benign calls
            combined = 1.0 - (1.0 - min(0.45, iforest_score * 0.6)) * (1.0 - rule_boost)
        else:
            combined = min(0.40, iforest_score * 0.55)

        final_score = min(1.0, max(0.0, round(combined, 4)))
        is_anomalous = final_score >= self.threshold

        if not reasons:
            reasons.append("within_baseline_behavior")

        return AnomalyScoreResponse(
            score=final_score,
            isAnomalous=is_anomalous,
            reasons=reasons,
            modelUsed=self.MODEL_NAME,
        )
