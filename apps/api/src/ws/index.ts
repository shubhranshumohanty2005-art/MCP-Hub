import type { Server as HttpServer, IncomingMessage } from "node:http";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { Redis } from "ioredis";
import { REDIS_EVENTS_CHANNEL } from "@mcphub/shared";
import type { AppDeps } from "../types/context.js";
import { syncFirebaseUser } from "../middleware/auth.js";

const WS_CLOSE_UNAUTHORIZED = 4401;
const AUTH_FRAME_TIMEOUT_MS = 5000;

interface AuthenticatedSocket extends WebSocket {
  isAlive: boolean;
  missedPongs: number;
  authenticated: boolean;
  userId?: string;
}

function extractTokenFromRequest(req: IncomingMessage): string | null {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const queryToken = url.searchParams.get("token");
    if (queryToken && queryToken.length > 0) return queryToken;
  } catch {
    // ignore malformed URL
  }
  const protocols = req.headers["sec-websocket-protocol"];
  if (typeof protocols === "string") {
    const parts = protocols.split(",").map((p) => p.trim());
    for (const part of parts) {
      if (part.startsWith("bearer.")) {
        return part.slice("bearer.".length);
      }
      if (part.length > 20 && part !== "mcphub") {
        return part;
      }
    }
  }
  return null;
}

function rawDataToString(data: RawData): string {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data).toString("utf8");
}

export interface WsServerHandle {
  wss: WebSocketServer;
  broadcast(message: string): void;
  close(): Promise<void>;
}

export function attachWebSocketServer(
  httpServer: HttpServer,
  deps: Pick<AppDeps, "config" | "logger" | "metrics" | "auth">,
  subscriberRedisUrl?: string,
): WsServerHandle {
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
  });

  const clients = new Set<AuthenticatedSocket>();
  let subscriber: Redis | null = null;

  const broadcast = (message: string) => {
    for (const client of clients) {
      if (client.authenticated && client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  };

  const authenticateSocket = async (ws: AuthenticatedSocket, token: string): Promise<boolean> => {
    if (!deps.auth.configured) {
      ws.close(WS_CLOSE_UNAUTHORIZED, "Auth not configured");
      return false;
    }
    try {
      const decoded = await deps.auth.verifyIdToken(token, true);
      const { user, disabled } = await syncFirebaseUser(decoded, deps);
      if (disabled) {
        ws.close(WS_CLOSE_UNAUTHORIZED, "User disabled");
        return false;
      }
      ws.authenticated = true;
      ws.userId = user.id;
      clients.add(ws);
      deps.metrics.wsConnectionsGauge.set(clients.size);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "auth.ok", userId: user.id, role: user.role }));
      }
      return true;
    } catch (err) {
      deps.logger.warn("ws_auth_failed", { error: err });
      ws.close(WS_CLOSE_UNAUTHORIZED, "Unauthorized");
      return false;
    }
  };

  wss.on("connection", (rawWs, req) => {
    const ws = rawWs as AuthenticatedSocket;
    ws.isAlive = true;
    ws.missedPongs = 0;
    ws.authenticated = false;

    let authTimer: NodeJS.Timeout | null = setTimeout(() => {
      if (!ws.authenticated) {
        ws.close(WS_CLOSE_UNAUTHORIZED, "Authentication timeout");
      }
    }, AUTH_FRAME_TIMEOUT_MS);

    const clearAuthTimer = () => {
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
    };

    const initialToken = extractTokenFromRequest(req);
    if (initialToken) {
      clearAuthTimer();
      void authenticateSocket(ws, initialToken);
    }

    ws.on("pong", () => {
      ws.isAlive = true;
      ws.missedPongs = 0;
    });

    ws.on("message", (data) => {
      if (ws.authenticated) return;
      let parsed: { type?: string; token?: string };
      try {
        parsed = JSON.parse(rawDataToString(data)) as { type?: string; token?: string };
      } catch {
        clearAuthTimer();
        ws.close(WS_CLOSE_UNAUTHORIZED, "Invalid auth frame");
        return;
      }
      if (parsed.type === "auth" && typeof parsed.token === "string" && parsed.token.length > 0) {
        clearAuthTimer();
        void authenticateSocket(ws, parsed.token);
      } else {
        clearAuthTimer();
        ws.close(WS_CLOSE_UNAUTHORIZED, "Authentication required");
      }
    });

    ws.on("close", () => {
      clearAuthTimer();
      clients.delete(ws);
      deps.metrics.wsConnectionsGauge.set(clients.size);
    });

    ws.on("error", (err) => {
      deps.logger.warn("ws_socket_error", { error: err });
    });
  });

  // Heartbeat: ping every 25s (configurable); disconnect after 2 missed pongs
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const sock = ws as AuthenticatedSocket;
      if (!sock.isAlive) {
        sock.missedPongs += 1;
        if (sock.missedPongs >= 2) {
          sock.terminate();
          clients.delete(sock);
          deps.metrics.wsConnectionsGauge.set(clients.size);
          continue;
        }
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, deps.config.wsHeartbeatMs);
  heartbeat.unref();

  if (subscriberRedisUrl) {
    subscriber = new Redis(subscriberRedisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
    });
    subscriber.on("error", (err) => {
      deps.logger.error("ws_redis_sub_error", { error: err });
    });
    subscriber.on("message", (channel, message) => {
      if (channel === REDIS_EVENTS_CHANNEL) {
        broadcast(message);
      }
    });
    subscriber
      .connect()
      .then(() => subscriber?.subscribe(REDIS_EVENTS_CHANNEL))
      .then(() => {
        deps.logger.info("WebSocket relay subscribed to Redis events", {
          channel: REDIS_EVENTS_CHANNEL,
        });
      })
      .catch((err) => {
        deps.logger.error("ws_redis_subscribe_failed", { error: err });
      });
  }

  return {
    wss,
    broadcast,
    async close() {
      clearInterval(heartbeat);
      for (const client of wss.clients) {
        client.terminate();
      }
      clients.clear();
      deps.metrics.wsConnectionsGauge.set(0);
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      if (subscriber) {
        await subscriber.quit().catch(() => {});
      }
    },
  };
}
