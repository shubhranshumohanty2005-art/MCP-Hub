/**
 * Minimal static server for the production web bundle.
 *
 * Vite inlines VITE_* values at build time, so a published image can never be
 * reconfigured without rebuilding. This server injects window.__MCPHUB_CONFIG__
 * into index.html at container start from environment variables, which
 * apps/web/src/lib/env.ts prefers over the baked values.
 *
 * Usage: node apps/web/runtime-server.mjs   (WEB_PORT / WEB_HOST env)
 */
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, "dist");
const PORT = Number(process.env.WEB_PORT ?? 5173);
const HOST = process.env.WEB_HOST ?? "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function runtimeConfigScript() {
  const config = {
    apiBaseUrl: process.env.VITE_API_BASE_URL ?? "",
    wsUrl: process.env.VITE_WS_URL ?? "",
    proxyUrl: process.env.VITE_PROXY_URL ?? "",
    firebaseApiKey: process.env.VITE_FIREBASE_API_KEY ?? "",
    firebaseAuthDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN ?? "",
    firebaseProjectId: process.env.VITE_FIREBASE_PROJECT_ID ?? "",
    firebaseAppId: process.env.VITE_FIREBASE_APP_ID ?? "",
    enableDevMocks: process.env.VITE_ENABLE_DEV_MOCKS ?? "",
  };
  // Escape "<" so the JSON can never close the script element.
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  return `<script>window.__MCPHUB_CONFIG__=${json};</script>`;
}

const rawIndex = readFileSync(path.join(DIST, "index.html"), "utf8");
const indexHtml = rawIndex.includes("</head>")
  ? rawIndex.replace("</head>", `${runtimeConfigScript()}</head>`)
  : `${runtimeConfigScript()}${rawIndex}`;

function send(res, status, contentType, body, extraHeaders = {}) {
  res.writeHead(status, { "content-type": contentType, "x-content-type-options": "nosniff", ...extraHeaders });
  res.end(body);
}

const server = createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "text/plain; charset=utf-8", "Method Not Allowed", { allow: "GET, HEAD" });
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  } catch {
    send(res, 400, "text/plain; charset=utf-8", "Bad Request");
    return;
  }

  if (pathname === "/healthz") {
    send(res, 200, "application/json; charset=utf-8", JSON.stringify({ status: "ok" }));
    return;
  }

  // Resolve inside DIST only (path traversal protection).
  const resolved = path.resolve(DIST, `.${pathname}`);
  if (resolved !== DIST && !resolved.startsWith(DIST + path.sep)) {
    send(res, 403, "text/plain; charset=utf-8", "Forbidden");
    return;
  }

  if (pathname !== "/") {
    // Open once and fstat/read through the same descriptor (no TOCTOU race).
    let fd;
    try {
      fd = openSync(resolved, "r");
      if (fstatSync(fd).isFile()) {
        const body = readFileSync(fd);
        send(res, 200, MIME[path.extname(resolved).toLowerCase()] ?? "application/octet-stream", body);
        return;
      }
    } catch {
      // Not a readable file: fall through to the SPA fallback.
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  // SPA fallback with runtime config injected.
  send(res, 200, "text/html; charset=utf-8", indexHtml);
});

server.listen(PORT, HOST, () => {
  console.log(`[web] serving ${DIST} on ${HOST}:${PORT} (runtime config injected)`);
});
