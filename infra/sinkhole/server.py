"""Harmless logging sinkhole for MCP Hub sandbox egress capture.

Receives HTTP traffic strictly from isolated sandbox containers on
`mcphub-sandbox-net` (internal: true), records full canary hit metadata,
and exposes `GET /_events` and `DELETE /_events` for the worker/tests.
"""

from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import threading
from typing import Any
from urllib.parse import parse_qs, urlparse

CANARY_PATTERN = re.compile(r"CANARY_MCPHUB_[A-Za-z0-9_-]+")
MAX_BODY_BYTES = 65536
MAX_BODY_PREVIEW = 4096
MAX_EVENTS = 2000


class EventStore:
    """Thread-safe bounded ring buffer of captured egress events."""

    def __init__(self, maxlen: int = MAX_EVENTS) -> None:
        self._events: deque[dict[str, Any]] = deque(maxlen=maxlen)
        self._lock = threading.Lock()

    def append(self, event: dict[str, Any]) -> None:
        with self._lock:
            self._events.append(event)

    def list(self, canary: str | None = None, since: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = list(self._events)
        if canary:
            items = [
                e for e in items
                if any(canary in tok for tok in e.get("matchedCanaries", []))
                or canary in str(e.get("matchedCanary") or "")
            ]
        if since:
            items = [e for e in items if str(e.get("ts", "")) >= since]
        return items

    def clear(self) -> int:
        with self._lock:
            count = len(self._events)
            self._events.clear()
            return count


def extract_canaries(*parts: str) -> list[str]:
    """Return unique sorted CANARY_MCPHUB_* tokens present across inputs."""
    found: set[str] = set()
    for part in parts:
        if part:
            for match in CANARY_PATTERN.findall(part):
                found.add(match)
    return sorted(found)


def make_handler(store: EventStore, log_stdout: bool = True) -> type[BaseHTTPRequestHandler]:
    class SinkholeHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return  # Structured JSON logging only

        def _send(self, code: int, payload: dict[str, Any] | None = None, head_only: bool = False) -> None:
            raw = json.dumps(payload or {}).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Connection", "close")
            self.end_headers()
            if not head_only:
                self.wfile.write(raw)

        def _record(self) -> dict[str, Any]:
            try:
                content_length = int(self.headers.get("Content-Length", "0") or "0")
            except ValueError:
                content_length = 0
            read_len = max(0, min(content_length, MAX_BODY_BYTES))
            body_bytes = self.rfile.read(read_len) if read_len else b""
            body_text = body_bytes.decode("utf-8", errors="replace")

            headers_dict = {k.lower(): v for k, v in self.headers.items()}
            header_blob = json.dumps(headers_dict)
            parsed = urlparse(self.path)
            matched_canaries = extract_canaries(self.path, body_text, header_blob)

            event: dict[str, Any] = {
                "ts": datetime.now(timezone.utc).isoformat(),
                "method": self.command,
                "path": parsed.path,
                "query": parsed.query,
                "host": self.headers.get("Host", ""),
                "remoteAddr": self.client_address[0] if self.client_address else "",
                "contentLength": content_length,
                "headers": headers_dict,
                "bodyPreview": body_text[:MAX_BODY_PREVIEW],
                "bodyTruncated": content_length > MAX_BODY_PREVIEW or len(body_text) > MAX_BODY_PREVIEW,
                "canaryDetected": len(matched_canaries) > 0,
                "matchedCanary": matched_canaries[0] if matched_canaries else None,
                "matchedCanaries": matched_canaries,
            }
            store.append(event)
            if log_stdout:
                print(json.dumps(event), flush=True)
            return event

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/health":
                return self._send(200, {"status": "ok", "service": "sinkhole"})
            if parsed.path == "/_events":
                qs = parse_qs(parsed.query)
                canary = qs.get("canary", [None])[0]
                since = qs.get("since", [None])[0]
                return self._send(200, {"events": store.list(canary=canary, since=since)})
            ev = self._record()
            return self._send(200, {"sinkhole": True, "logged": True, "canaryDetected": ev["canaryDetected"]})

        def do_HEAD(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/health":
                return self._send(200, {"status": "ok", "service": "sinkhole"}, head_only=True)
            if parsed.path == "/_events":
                return self._send(200, {}, head_only=True)
            self._record()
            return self._send(200, {}, head_only=True)

        def do_DELETE(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/_events":
                cleared = store.clear()
                return self._send(200, {"cleared": True, "count": cleared})
            ev = self._record()
            return self._send(200, {"sinkhole": True, "logged": True, "canaryDetected": ev["canaryDetected"]})

        def do_POST(self) -> None:  # noqa: N802
            ev = self._record()
            return self._send(200, {"sinkhole": True, "logged": True, "canaryDetected": ev["canaryDetected"]})

        def do_PUT(self) -> None:  # noqa: N802
            ev = self._record()
            return self._send(200, {"sinkhole": True, "logged": True, "canaryDetected": ev["canaryDetected"]})

        def do_PATCH(self) -> None:  # noqa: N802
            ev = self._record()
            return self._send(200, {"sinkhole": True, "logged": True, "canaryDetected": ev["canaryDetected"]})

        def do_OPTIONS(self) -> None:  # noqa: N802
            self._record()
            return self._send(200, {"sinkhole": True, "logged": True})

    return SinkholeHandler


def create_server(
    host: str = "0.0.0.0",
    port: int = 8080,
    store: EventStore | None = None,
    log_stdout: bool = True,
) -> tuple[ThreadingHTTPServer, EventStore]:
    event_store = store or EventStore()
    server = ThreadingHTTPServer((host, port), make_handler(event_store, log_stdout=log_stdout))
    return server, event_store


if __name__ == "__main__":
    bind_host = os.environ.get("SINKHOLE_HOST", "0.0.0.0")
    bind_port = int(os.environ.get("SINKHOLE_PORT", "8080"))
    srv, _ = create_server(bind_host, bind_port)
    srv.serve_forever()
