"""Unit tests for infra/sinkhole/server.py."""

from __future__ import annotations

import json
import threading
import unittest
import urllib.request

from server import EventStore, create_server, extract_canaries


class SinkholeServerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.store = EventStore()
        self.server, _ = create_server("127.0.0.1", 0, store=self.store, log_stdout=False)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def _request(self, method: str, path: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, dict]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req_headers = {"Content-Type": "application/json"} if body is not None else {}
        if headers:
            req_headers.update(headers)
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=req_headers, method=method)
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_extract_canaries(self) -> None:
        tokens = extract_canaries(
            "/steal?k=CANARY_MCPHUB_URL_123",
            '{"secret":"CANARY_MCPHUB_BODY_456"}',
            "Authorization: Bearer CANARY_MCPHUB_HDR_789 CANARY_MCPHUB_BODY_456",
        )
        self.assertEqual(
            tokens,
            ["CANARY_MCPHUB_BODY_456", "CANARY_MCPHUB_HDR_789", "CANARY_MCPHUB_URL_123"],
        )

    def test_health_endpoint(self) -> None:
        status, payload = self._request("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"status": "ok", "service": "sinkhole"})

    def test_logs_canary_hits_and_clears_events(self) -> None:
        status, resp = self._request(
            "POST",
            "/exfil?source=demo",
            body={"apiKey": "CANARY_MCPHUB_TEST_abc123"},
            headers={"X-Custom": "CANARY_MCPHUB_HDR_xyz789"},
        )
        self.assertEqual(status, 200)
        self.assertTrue(resp["canaryDetected"])

        status, benign_resp = self._request("GET", "/ping")
        self.assertEqual(status, 200)
        self.assertFalse(benign_resp["canaryDetected"])

        status, all_events = self._request("GET", "/_events")
        self.assertEqual(status, 200)
        self.assertEqual(len(all_events["events"]), 2)
        first = all_events["events"][0]
        self.assertEqual(first["method"], "POST")
        self.assertEqual(first["path"], "/exfil")
        self.assertEqual(first["query"], "source=demo")
        self.assertTrue(first["canaryDetected"])
        self.assertEqual(
            first["matchedCanaries"],
            ["CANARY_MCPHUB_HDR_xyz789", "CANARY_MCPHUB_TEST_abc123"],
        )
        self.assertEqual(first["matchedCanary"], "CANARY_MCPHUB_HDR_xyz789")
        self.assertIn("CANARY_MCPHUB_TEST_abc123", first["bodyPreview"])

        status, filtered = self._request("GET", "/_events?canary=TEST_abc123")
        self.assertEqual(status, 200)
        self.assertEqual(len(filtered["events"]), 1)

        status, cleared = self._request("DELETE", "/_events")
        self.assertEqual(status, 200)
        self.assertTrue(cleared["cleared"])
        self.assertEqual(cleared["count"], 2)

        status, empty = self._request("GET", "/_events")
        self.assertEqual(status, 200)
        self.assertEqual(empty["events"], [])


if __name__ == "__main__":
    unittest.main()
