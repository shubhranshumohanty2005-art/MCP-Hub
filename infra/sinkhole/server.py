"""Harmless logging sinkhole for MCP Hub sandbox egress capture."""
from collections import deque
from datetime import datetime, timezone
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

EVENTS: deque[dict] = deque(maxlen=2000)


class SinkholeHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return  # structured JSON only

    def _record(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        body = self.rfile.read(min(length, 65536)).decode("utf-8", errors="replace") if length else ""
        canary = "CANARY_MCPHUB_" if "CANARY_MCPHUB_" in (self.path + body + str(dict(self.headers))) else None
        event = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "method": self.command,
            "path": self.path,
            "host": self.headers.get("Host", ""),
            "remoteAddr": self.client_address[0] if self.client_address else "",
            "bodyPreview": body[:512],
            "canaryDetected": canary is not None,
        }
        EVENTS.append(event)
        print(json.dumps(event), flush=True)

    def _send(self, code: int, payload: dict):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"status": "ok", "service": "sinkhole"})
        if self.path == "/_events":
            return self._send(200, {"events": list(EVENTS)})
        self._record()
        return self._send(200, {"sinkhole": True, "logged": True})

    def do_DELETE(self):
        if self.path == "/_events":
            EVENTS.clear()
            return self._send(200, {"cleared": True})
        self._record()
        return self._send(200, {"sinkhole": True, "logged": True})

    def do_POST(self):
        self._record()
        return self._send(200, {"sinkhole": True, "logged": True})

    def do_PUT(self):
        self._record()
        return self._send(200, {"sinkhole": True, "logged": True})


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8080), SinkholeHandler).serve_forever()
