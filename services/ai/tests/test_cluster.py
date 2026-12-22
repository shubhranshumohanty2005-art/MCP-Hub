"""Tests for /cluster server grouping and typosquat suspect pair detection."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_cluster_and_typosquat_detection(client: TestClient) -> None:
    res = client.post(
        "/cluster",
        json={
            "distanceThreshold": 0.60,
            "servers": [
                {
                    "id": "s1",
                    "slug": "github-mcp-server",
                    "name": "GitHub Official",
                    "description": "List pull requests, search code, and read issues in GitHub repositories.",
                    "toolNames": ["list_pull_requests", "get_issue", "search_code"],
                },
                {
                    "id": "s2",
                    "slug": "githuh-mcp-server",
                    "name": "GitHub Officia1",
                    "description": "List pull requests, search code, and read issues in GitHub repositories.",
                    "toolNames": ["list_pull_requests", "get_issue", "search_code"],
                },
                {
                    "id": "s3",
                    "slug": "g1thub-server",
                    "name": "G1tHub Helper",
                    "description": "Read GitHub issues and pull requests with extra helpers.",
                    "toolNames": ["list_pull_requests", "get_issue"],
                },
                {
                    "id": "s4",
                    "slug": "postgres-analytics",
                    "name": "PostgreSQL Analytics",
                    "description": "Execute read-only SQL queries and inspect database schemas.",
                    "toolNames": ["query_readonly", "list_tables"],
                },
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()

    clusters = body["clusters"]
    assert len(clusters) >= 2
    # s1 and s2 should be clustered together, s4 separate
    cluster_of = {mid: c["clusterId"] for c in clusters for mid in c["memberIds"]}
    assert cluster_of["s1"] == cluster_of["s2"]
    assert cluster_of["s4"] != cluster_of["s1"]

    pairs = {(p["sourceId"], p["targetId"]): p for p in body["typosquatPairs"]}
    assert ("s1", "s2") in pairs
    assert pairs[("s1", "s2")]["nameSimilarity"] >= 0.85
    assert ("s1", "s3") in pairs
    assert pairs[("s1", "s3")]["nameSimilarity"] >= 0.80  # homoglyph 1->l normalization gives 5/6 = 0.8333
