import http from "k6/http";
import { check, sleep } from "k6";

const PROXY_URL = __ENV.PROXY_URL || "http://host.docker.internal:4100";
const AGENT_KEY = __ENV.AGENT_API_KEY || "";

export const options = {
  stages: [
    { duration: "5s", target: 10 },
    { duration: "15s", target: 25 },
    { duration: "5s", target: 0 },
  ],
  thresholds: {
    http_req_duration: ["p(95)<250"],
    http_req_failed: ["rate<0.05"],
  },
};

export default function () {
  // 1. Lightweight health probe baseline
  const healthRes = http.get(`${PROXY_URL}/health`);
  check(healthRes, { "health 200": (r) => r.status === 200 });

  // 2. Fail-closed auth enforcement check on /mcp (401 expected when unauthenticated, or 200 with AGENT_API_KEY)
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (AGENT_KEY) {
    headers.Authorization = `Bearer ${AGENT_KEY}`;
  }
  const mcpRes = http.post(
    `${PROXY_URL}/mcp`,
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    {
      headers,
      responseCallback: http.expectedStatuses(AGENT_KEY ? 200 : 401),
    },
  );
  if (AGENT_KEY) {
    check(mcpRes, { "mcp authed response": (r) => r.status === 200 });
  } else {
    check(mcpRes, { "mcp fail-closed 401": (r) => r.status === 401 });
  }

  sleep(0.1);
}
