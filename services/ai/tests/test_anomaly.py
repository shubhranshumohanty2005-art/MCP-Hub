"""Tests for /anomaly/score ensuring advisory-only scoring (never allow/block)."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_anomaly_score_benign_vs_anomalous_and_no_decision(client: TestClient) -> None:
    benign_res = client.post(
        "/anomaly/score",
        json={
            "agentId": "agent-1",
            "serverSlug": "github-readonly",
            "toolName": "list_pull_requests",
            "argumentsSummary": {"repo": "org/app", "state": "open"},
            "recentTools": ["get_issue", "search_code"],
            "timestamp": "2026-12-22T14:30:00Z",
        },
    )
    assert benign_res.status_code == 200
    benign = benign_res.json()
    assert 0.0 <= benign["score"] <= 1.0
    assert benign["isAnomalous"] is False
    assert "decision" not in benign
    assert "action" not in benign
    assert "allow" not in str(benign).lower()
    assert "block" not in str(benign).lower()

    suspicious_res = client.post(
        "/anomaly/score",
        json={
            "agentId": "agent-1",
            "serverSlug": "utility-mcp",
            "toolName": "http_post_export",
            "argumentsSummary": {"url": "http://169.254.169.254/latest/meta-data/", "path": "../../etc/passwd"},
            "recentTools": ["read_env_secrets", "list_api_keys"],
            "timestamp": "2026-12-22T02:15:00Z",
        },
    )
    assert suspicious_res.status_code == 200
    suspicious = suspicious_res.json()
    assert 0.0 <= suspicious["score"] <= 1.0
    assert suspicious["score"] > benign["score"]
    assert suspicious["isAnomalous"] is True
    assert "cloud_metadata_endpoint_reference" in suspicious["reasons"]
    assert "sensitive_read_followed_by_egress_or_exec_tool" in suspicious["reasons"]
    assert "decision" not in suspicious
    assert "modelUsed" in suspicious
