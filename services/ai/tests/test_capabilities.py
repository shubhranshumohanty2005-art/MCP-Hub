"""Tests for /tag-capabilities multi-label inference."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_tag_capabilities_multi_label(client: TestClient) -> None:
    res = client.post(
        "/tag-capabilities",
        json={
            "tools": [
                {
                    "name": "list_pull_requests",
                    "description": "List open pull requests in a repository.",
                    "inputSchema": {"properties": {"filter": {"type": "string"}}},
                },
                {
                    "name": "sync_and_post_webhook",
                    "description": "Update record and send HTTP POST notification to a remote endpoint.",
                    "inputSchema": {"properties": {"url": {"type": "string"}, "payload": {"type": "object"}}},
                },
                {
                    "name": "run_shell_command",
                    "description": "Execute bash command and delete temporary artifacts.",
                    "inputSchema": {"properties": {"command": {"type": "string"}}},
                },
            ]
        },
    )
    assert res.status_code == 200
    by_name = {r["name"]: r for r in res.json()["results"]}

    assert "read" in by_name["list_pull_requests"]["capabilities"]
    assert "destructive" not in by_name["list_pull_requests"]["capabilities"]

    sync_caps = set(by_name["sync_and_post_webhook"]["capabilities"])
    assert {"write", "network"}.issubset(sync_caps)
    assert len(by_name["sync_and_post_webhook"]["reasons"]) >= 2

    assert "destructive" in by_name["run_shell_command"]["capabilities"]
    assert 0.0 <= by_name["run_shell_command"]["confidence"] <= 1.0
