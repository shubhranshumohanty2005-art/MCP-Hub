import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { env } from "../lib/env";
import { getFreshIdToken } from "../lib/firebase";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { upsertScanProgress } from "../lib/scanProgress";

export type HubEventType =
  | "scan.progress"
  | "finding.created"
  | "drift.detected"
  | "approval.requested"
  | "approval.resolved"
  | "call.blocked"
  | "call.logged"
  | "llm.model_changed";

export interface HubEvent<T extends HubEventType = HubEventType, P = Record<string, unknown>> {
  eventId: string;
  type: T;
  timestamp: string;
  source: "worker" | "proxy" | "api";
  traceId?: string;
  payload: P;
}

export interface ScanProgressEvent {
  scanId: string;
  serverId: string;
  versionId: string;
  scanType: "static" | "sandbox" | "diff" | "full";
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress: number;
  stage: string;
  message?: string;
  riskScore?: number;
  riskTier?: "safe" | "low" | "medium" | "high" | "critical";
}

export type WsConnectionState =
  "disconnected" | "connecting" | "connected" | "reconnecting" | "auth_error";

interface HubEventsContextValue {
  connectionState: WsConnectionState;
  scanProgressById: Map<string, ScanProgressEvent>;
  scanProgressByServerId: Map<string, ScanProgressEvent>;
  recentEvents: HubEvent[];
  lastEventAt: string | null;
}

const HubEventsContext = createContext<HubEventsContextValue>({
  connectionState: "disconnected",
  scanProgressById: new Map(),
  scanProgressByServerId: new Map(),
  recentEvents: [],
  lastEventAt: null,
});

function isHubEvent(data: unknown): data is HubEvent {
  if (!data || typeof data !== "object") return false;
  const obj = data as Record<string, unknown>;
  return (
    typeof obj.type === "string" && typeof obj.eventId === "string" && obj.payload !== undefined
  );
}

export function HubEventsProvider({ children }: { children: ReactNode }) {
  const { firebaseUser } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [connectionState, setConnectionState] = useState<WsConnectionState>("disconnected");
  const [scanProgressById, setScanProgressById] = useState<Map<string, ScanProgressEvent>>(
    new Map(),
  );
  const [scanProgressByServerId, setScanProgressByServerId] = useState<
    Map<string, ScanProgressEvent>
  >(new Map());
  const [recentEvents, setRecentEvents] = useState<HubEvent[]>([]);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);

  const attemptRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!firebaseUser) {
      setConnectionState("disconnected");
      return;
    }

    let cancelled = false;

    const connect = async () => {
      if (cancelled) return;
      setConnectionState(attemptRef.current === 0 ? "connecting" : "reconnecting");

      let token: string | null = null;
      try {
        token = await getFreshIdToken(false);
      } catch {
        token = null;
      }

      if (!token || cancelled) {
        if (!cancelled) setConnectionState("auth_error");
        return;
      }

      const ws = new WebSocket(env.wsUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        // Authenticate via first frame per docs/contracts/events.md (no token in URL query string)
        ws.send(JSON.stringify({ type: "auth", token }));
        attemptRef.current = 0;
        setConnectionState("connected");
      };

      ws.onmessage = (evt) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(evt.data));
        } catch {
          return;
        }
        if (!isHubEvent(parsed)) return;

        setLastEventAt(parsed.timestamp);
        setRecentEvents((prev) => [parsed, ...prev].slice(0, 40));

        const p = parsed.payload;

        switch (parsed.type) {
          case "scan.progress": {
            const sp = p as unknown as ScanProgressEvent;
            // Remote payload ids are stored as Map keys, never as object properties.
            if (typeof sp.scanId === "string") {
              const scanId = sp.scanId;
              setScanProgressById((prev) => upsertScanProgress(prev, scanId, sp));
            }
            if (typeof sp.serverId === "string") {
              const serverId = sp.serverId;
              setScanProgressByServerId((prev) => upsertScanProgress(prev, serverId, sp));
            }
            if (sp.status === "completed" || sp.status === "failed" || sp.status === "cancelled") {
              void qc.invalidateQueries({ queryKey: ["scans"] });
              void qc.invalidateQueries({ queryKey: ["servers"] });
              void qc.invalidateQueries({ queryKey: ["dashboard"] });
              void qc.invalidateQueries({ queryKey: ["findings"] });
              pushToast({
                tone: sp.status === "completed" ? "success" : "error",
                title: sp.status === "completed" ? "Scan completed" : `Scan ${sp.status}`,
                description: sp.riskTier
                  ? `Stage: ${sp.stage} · Risk tier: ${sp.riskTier.toUpperCase()}`
                  : sp.message,
              });
            }
            break;
          }
          case "finding.created": {
            void qc.invalidateQueries({ queryKey: ["findings"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
            const severity = String(p.severity ?? "info");
            if (severity === "critical" || severity === "high") {
              pushToast({
                tone: severity === "critical" ? "error" : "warning",
                title: `${severity.toUpperCase()} finding detected`,
                description: String(p.title ?? ""),
              });
            }
            break;
          }
          case "drift.detected": {
            void qc.invalidateQueries({ queryKey: ["servers"] });
            void qc.invalidateQueries({ queryKey: ["alerts"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
            void qc.invalidateQueries({ queryKey: ["audit"] });
            pushToast({
              tone: "error",
              title: "Tool drift detected & revoked",
              description: `${String(p.serverSlug ?? "server")} / ${String(p.toolName ?? "tool")}`,
            });
            break;
          }
          case "approval.requested": {
            void qc.invalidateQueries({ queryKey: ["approvals"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
            pushToast({
              tone: "warning",
              title: "Approval requested",
              description: `${String(p.agentName ?? "agent")} → ${String(p.serverSlug ?? "server")}.${String(p.toolName ?? "tool")}`,
            });
            break;
          }
          case "approval.resolved": {
            void qc.invalidateQueries({ queryKey: ["approvals"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
            void qc.invalidateQueries({ queryKey: ["traces"] });
            void qc.invalidateQueries({ queryKey: ["audit"] });
            break;
          }
          case "call.blocked": {
            void qc.invalidateQueries({ queryKey: ["traces"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
            pushToast({
              tone: "error",
              title: "Tool call blocked",
              description: `${String(p.agentName ?? "agent")} → ${String(p.toolName ?? "tool")} (${String(p.reason ?? "policy")})`,
            });
            break;
          }
          case "call.logged": {
            void qc.invalidateQueries({ queryKey: ["traces"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
            break;
          }
          case "llm.model_changed": {
            void qc.invalidateQueries({ queryKey: ["llm"] });
            void qc.invalidateQueries({ queryKey: ["alerts"] });
            void qc.invalidateQueries({ queryKey: ["audit"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
            const eventType = String(p.eventType ?? "model_changed");
            const task = String(p.task ?? "llm");
            const oldModel = p.oldModel ? String(p.oldModel) : null;
            const newModel = p.newModel ? String(p.newModel) : null;
            const tone =
              eventType === "model_switch_failed" || eventType === "pinned_model_retired"
                ? "error"
                : eventType === "model_switched" || eventType === "model_rolled_back"
                  ? "warning"
                  : "info";
            const title =
              eventType === "model_switch_failed"
                ? "LLM failover failed"
                : eventType === "pinned_model_retired"
                  ? "Pinned LLM model retired"
                  : eventType === "model_rolled_back"
                    ? "LLM model rolled back"
                    : eventType === "model_pinned"
                      ? "LLM model pinned"
                      : eventType === "model_unpinned"
                        ? "LLM model unpinned"
                        : eventType === "auto_switch_toggled"
                          ? "LLM auto-switch updated"
                          : "LLM model changed";
            const detail =
              oldModel && newModel
                ? `${oldModel} → ${newModel}`
                : newModel
                  ? newModel
                  : p.reason
                    ? String(p.reason)
                    : "";
            pushToast({
              tone,
              title,
              description: detail ? `${task} · ${detail}` : task,
            });
            break;
          }
        }
      };

      ws.onclose = (closeEvent) => {
        if (cancelled) return;
        if (closeEvent.code === 4401) {
          setConnectionState("auth_error");
          return;
        }
        setConnectionState("reconnecting");
        const delayMs = Math.min(30_000, 1000 * 2 ** attemptRef.current);
        attemptRef.current += 1;
        timerRef.current = window.setTimeout(() => {
          void connect();
        }, delayMs);
      };

      ws.onerror = () => {
        // Close event handles reconnection
      };
    };

    void connect();

    return () => {
      cancelled = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      if (socketRef.current) {
        socketRef.current.onclose = null;
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [firebaseUser, pushToast, qc]);

  return createElement(
    HubEventsContext.Provider,
    {
      value: {
        connectionState,
        scanProgressById,
        scanProgressByServerId,
        recentEvents,
        lastEventAt,
      },
    },
    children,
  );
}

export function useHubEvents(): HubEventsContextValue {
  return useContext(HubEventsContext);
}
