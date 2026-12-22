import { test as base, type Page, type Route } from "@playwright/test";
import type { User } from "../../src/lib/api/types";
import { FIREBASE_TEST_CONFIG } from "./config";
import {
  MOCK_AGENTS,
  MOCK_ALERTS,
  MOCK_ASSISTANT_RESPONSE,
  MOCK_AUDIT,
  MOCK_AUDIT_VERIFY,
  MOCK_DASHBOARD_SUMMARY,
  MOCK_FINDINGS,
  MOCK_FINDING_EXPLANATION,
  MOCK_PERMISSION_GRAPH,
  MOCK_POLICIES,
  MOCK_POLICY_TEST_RESULT,
  MOCK_SCANS,
  MOCK_SERVERS,
  MOCK_SERVER_VERSIONS,
  MOCK_TOOLS,
  MOCK_TRACES,
  MOCK_USER,
  MOCK_USERS,
  MOCK_VERSION_DIFF,
  createMockApprovals,
  makePaginated,
} from "./fixtures";

/**
 * TEST-ONLY AUTH & API INTERCEPTION FIXTURE.
 *
 * Lives strictly under `apps/web/tests/e2e/` and is NEVER imported from `apps/web/src/`.
 * Zero bypass flags exist in the running application or production build.
 *
 * How it works inside the Playwright browser context:
 * 1. Dynamically builds an unsigned synthetic JWT at runtime (`createSyntheticIdToken`)
 *    so no literal JWT ever appears in git history (Gitleaks-safe).
 * 2. Seeds Firebase Auth v11 IndexedDB persistence (`firebaseLocalStorageDb` ->
 *    `firebaseLocalStorage`) via `page.addInitScript(...)` so `onIdTokenChanged`
 *    resolves immediately to the synthetic user once the app initializes Firebase Auth.
 * 3. Intercepts Firebase Identity Toolkit (`identitytoolkit.googleapis.com/**`) and
 *    Secure Token (`securetoken.googleapis.com/**`) requests via `page.route(...)` so
 *    token lookups and refreshes stay 100% local with zero external Google calls.
 * 4. Intercepts WebSocket `**\/ws` via `page.routeWebSocket(...)` so `HubEventsProvider`
 *    transitions cleanly to "Live" with zero connection-refused console errors.
 * 5. Intercepts all `**\/api/v1/**` REST requests and responds with structured fixtures
 *    type-checked against `docs/contracts/openapi.yaml` (`apps/web/src/lib/api/types.ts`).
 */

function createSyntheticIdToken(): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + 3600 * 6;
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${FIREBASE_TEST_CONFIG.projectId}`,
      aud: FIREBASE_TEST_CONFIG.projectId,
      auth_time: nowSec - 30,
      user_id: MOCK_USER.firebaseUid,
      sub: MOCK_USER.firebaseUid,
      iat: nowSec - 30,
      exp: expSec,
      email: MOCK_USER.email,
      email_verified: true,
      name: MOCK_USER.displayName,
      firebase: {
        identities: { email: [MOCK_USER.email] },
        sign_in_provider: "custom",
      },
    }),
  ).toString("base64url");
  return `${header}.${payload}.unsigned-e2e-test-sig`;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    headers: getCorsHeaders(),
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

function getCorsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "Authorization,Content-Type,Accept",
  };
}

export async function setupFirebaseAuthInterception(page: Page): Promise<void> {
  const idToken = createSyntheticIdToken();
  const refreshToken = "e2e-synthetic-refresh-token";
  const expiresAtMs = Date.now() + 3600 * 6 * 1000;
  const nowMs = Date.now();

  // Serve a tiny same-origin bootstrap document strictly inside Playwright so we can
  // deterministically await IndexedDB persistence before Firebase Auth initializes.
  await page.route("**/__e2e_auth_seed__", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><html><head><title>E2E Auth Seed</title></head><body></body></html>",
    });
  });

  // Ensure dark theme is set before first paint on every navigation.
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("mcphub.theme", "dark");
    } catch {
      // ignore storage errors
    }
  });

  // Intercept Firebase Identity Toolkit REST endpoints
  await page.route("**/identitytoolkit.googleapis.com/**", async (route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: getCorsHeaders() });
      return;
    }

    if (url.includes("accounts:lookup")) {
      await route.fulfill({
        status: 200,
        headers: getCorsHeaders(),
        contentType: "application/json",
        body: JSON.stringify({
          kind: "identitytoolkit#GetAccountInfoResponse",
          users: [
            {
              localId: MOCK_USER.firebaseUid,
              email: MOCK_USER.email,
              emailVerified: true,
              displayName: MOCK_USER.displayName,
              providerUserInfo: [
                {
                  providerId: "password",
                  displayName: MOCK_USER.displayName,
                  email: MOCK_USER.email,
                  federatedId: MOCK_USER.email,
                  rawId: MOCK_USER.email,
                },
              ],
              validSince: String(Math.floor(nowMs / 1000) - 86_400),
              lastLoginAt: String(nowMs),
              createdAt: String(nowMs - 86_400_000),
            },
          ],
        }),
      });
      return;
    }

    if (url.includes("accounts:signInWithCustomToken") || url.includes("accounts:signUp")) {
      await route.fulfill({
        status: 200,
        headers: getCorsHeaders(),
        contentType: "application/json",
        body: JSON.stringify({
          kind: "identitytoolkit#VerifyCustomTokenResponse",
          idToken,
          refreshToken,
          expiresIn: "21600",
          isNewUser: false,
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      headers: getCorsHeaders(),
      contentType: "application/json",
      body: JSON.stringify({}),
    });
  });

  // Intercept Firebase Secure Token refresh endpoint
  await page.route("**/securetoken.googleapis.com/**", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: getCorsHeaders() });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: getCorsHeaders(),
      contentType: "application/json",
      body: JSON.stringify({
        access_token: idToken,
        expires_in: "21600",
        token_type: "Bearer",
        refresh_token: refreshToken,
        id_token: idToken,
        user_id: MOCK_USER.firebaseUid,
        project_id: FIREBASE_TEST_CONFIG.projectId,
      }),
    });
  });

  // Deterministically seed Firebase Auth v11 IndexedDB before navigating to app routes.
  await page.goto("/__e2e_auth_seed__", { waitUntil: "commit" });
  await page.evaluate(
    async ({ apiKey, appName, user, token, refresh, expirationTime, ts }) => {
      window.localStorage.setItem("mcphub.theme", "dark");
      const key = `firebase:authUser:${apiKey}:${appName}`;
      const value = {
        uid: user.firebaseUid,
        email: user.email,
        emailVerified: true,
        displayName: user.displayName,
        isAnonymous: false,
        providerData: [
          {
            providerId: "password",
            uid: user.email,
            displayName: user.displayName,
            email: user.email,
            phoneNumber: null,
            photoURL: null,
          },
        ],
        stsTokenManager: {
          refreshToken: refresh,
          accessToken: token,
          expirationTime,
        },
        createdAt: String(ts - 86_400_000),
        lastLoginAt: String(ts),
        apiKey,
        appName,
      };

      await new Promise<void>((resolve, reject) => {
        const openReq = window.indexedDB.open("firebaseLocalStorageDb", 1);
        openReq.onupgradeneeded = () => {
          const db = openReq.result;
          if (!db.objectStoreNames.contains("firebaseLocalStorage")) {
            db.createObjectStore("firebaseLocalStorage", { keyPath: "fbase_key" });
          }
        };
        openReq.onerror = () => reject(openReq.error);
        openReq.onsuccess = () => {
          const db = openReq.result;
          const tx = db.transaction("firebaseLocalStorage", "readwrite");
          tx.objectStore("firebaseLocalStorage").put({ fbase_key: key, value });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      });
    },
    {
      apiKey: FIREBASE_TEST_CONFIG.apiKey,
      appName: "[DEFAULT]",
      user: MOCK_USER,
      token: idToken,
      refresh: refreshToken,
      expirationTime: expiresAtMs,
      ts: nowMs,
    },
  );
}

export async function setupHubWebSocketMock(page: Page): Promise<void> {
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    ws.onMessage(() => {
      // Accept the auth frame silently; keep socket open so UI shows "Live".
    });
  });
}

export async function setupApiMocks(page: Page): Promise<void> {
  const approvals = createMockApprovals();

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/v1/, "");

    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers: getCorsHeaders() });
      return;
    }

    // Auth
    if (pathname === "/auth/me" && method === "GET") {
      await fulfillJson(route, MOCK_USER);
      return;
    }
    if (pathname === "/auth/otp/request" && method === "POST") {
      await fulfillJson(route, {
        message: "If that email is eligible, a 6-digit verification code has been sent.",
        cooldownSeconds: 60,
      });
      return;
    }

    // Dashboard
    if (pathname === "/dashboard/summary" && method === "GET") {
      await fulfillJson(route, MOCK_DASHBOARD_SUMMARY);
      return;
    }

    // Users
    if (pathname === "/users" && method === "GET") {
      await fulfillJson(route, makePaginated(MOCK_USERS));
      return;
    }
    const roleMatch = pathname.match(/^\/users\/([^/]+)\/role$/);
    if (roleMatch && method === "PATCH") {
      const target = MOCK_USERS.find((u) => u.id === roleMatch[1]) ?? MOCK_USER;
      const body = req.postDataJSON() as { role?: User["role"] } | null;
      await fulfillJson(route, { ...target, role: body?.role ?? target.role });
      return;
    }

    // Permission Graph
    if (pathname === "/servers/graph" && method === "GET") {
      const decision = url.searchParams.get("decision");
      const edges = decision
        ? MOCK_PERMISSION_GRAPH.edges.filter((e) => e.decision === decision)
        : MOCK_PERMISSION_GRAPH.edges;
      await fulfillJson(route, { nodes: MOCK_PERMISSION_GRAPH.nodes, edges });
      return;
    }

    // Servers list
    if (pathname === "/servers" && method === "GET") {
      const status = url.searchParams.get("status");
      const riskTier = url.searchParams.get("riskTier");
      const capability = url.searchParams.get("capability");
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const mode = url.searchParams.get("mode") === "semantic" ? "semantic" : "keyword";

      const items = MOCK_SERVERS.filter((s) => {
        if (status && s.status !== status) return false;
        if (riskTier && s.riskTier !== riskTier) return false;
        if (capability && !s.capabilities.includes(capability as (typeof s.capabilities)[number])) {
          return false;
        }
        if (
          q &&
          !s.name.toLowerCase().includes(q) &&
          !s.slug.toLowerCase().includes(q) &&
          !s.tags.some((t) => t.toLowerCase().includes(q))
        ) {
          return false;
        }
        return true;
      });
      await fulfillJson(route, { ...makePaginated(items), searchModeUsed: mode });
      return;
    }

    // Server versions diff
    const diffMatch = pathname.match(/^\/servers\/([^/]+)\/versions\/([^/]+)\/diff$/);
    if (diffMatch && method === "GET") {
      await fulfillJson(route, MOCK_VERSION_DIFF);
      return;
    }

    // Server versions
    const versionsMatch = pathname.match(/^\/servers\/([^/]+)\/versions$/);
    if (versionsMatch && method === "GET") {
      const id = decodeURIComponent(versionsMatch[1] ?? "");
      await fulfillJson(route, { items: MOCK_SERVER_VERSIONS[id] ?? [] });
      return;
    }

    // Server tools
    const toolsMatch = pathname.match(/^\/servers\/([^/]+)\/tools$/);
    if (toolsMatch && method === "GET") {
      const id = decodeURIComponent(toolsMatch[1] ?? "");
      await fulfillJson(route, { items: MOCK_TOOLS[id] ?? [] });
      return;
    }

    // Server detail
    const serverMatch = pathname.match(/^\/servers\/([^/]+)$/);
    if (serverMatch && method === "GET") {
      const id = decodeURIComponent(serverMatch[1] ?? "");
      const srv = MOCK_SERVERS.find((s) => s.id === id);
      if (!srv) {
        await fulfillJson(
          route,
          { error: { code: "NOT_FOUND", message: `Server ${id} not found`, requestId: "e2e-404" } },
          404,
        );
        return;
      }
      await fulfillJson(route, srv);
      return;
    }

    // Scans
    if (pathname === "/scans" && method === "GET") {
      const serverId = url.searchParams.get("serverId");
      const items = serverId ? MOCK_SCANS.filter((s) => s.serverId === serverId) : MOCK_SCANS;
      await fulfillJson(route, makePaginated(items));
      return;
    }

    // Findings
    if (pathname === "/findings" && method === "GET") {
      const serverId = url.searchParams.get("serverId");
      const owaspLlm = url.searchParams.get("owaspLlm");
      const severity = url.searchParams.get("severity");
      const items = MOCK_FINDINGS.filter((f) => {
        if (serverId && f.serverId !== serverId) return false;
        if (owaspLlm && !f.owaspLlm.includes(owaspLlm as (typeof f.owaspLlm)[number])) return false;
        if (severity && f.severity !== severity) return false;
        return true;
      });
      await fulfillJson(route, makePaginated(items));
      return;
    }
    if (pathname.match(/^\/findings\/([^/]+)\/explain$/) && method === "POST") {
      await fulfillJson(route, MOCK_FINDING_EXPLANATION);
      return;
    }

    // Policies
    if (pathname === "/policies" && method === "GET") {
      await fulfillJson(route, { items: MOCK_POLICIES });
      return;
    }
    if (pathname === "/policies/test" && method === "POST") {
      await fulfillJson(route, MOCK_POLICY_TEST_RESULT);
      return;
    }

    // Approvals
    if (pathname === "/approvals" && method === "GET") {
      const status = url.searchParams.get("status");
      const items = status ? approvals.filter((a) => a.status === status) : approvals;
      await fulfillJson(route, makePaginated(items));
      return;
    }

    // Alerts
    if (pathname === "/alerts" && method === "GET") {
      const status = url.searchParams.get("status");
      const items = status ? MOCK_ALERTS.filter((a) => a.status === status) : MOCK_ALERTS;
      await fulfillJson(route, makePaginated(items));
      return;
    }

    // Audit
    if (pathname === "/audit/verify" && method === "GET") {
      await fulfillJson(route, MOCK_AUDIT_VERIFY);
      return;
    }
    if (pathname === "/audit" && method === "GET") {
      await fulfillJson(route, makePaginated(MOCK_AUDIT));
      return;
    }

    // Traces
    if (pathname === "/traces" && method === "GET") {
      const decision = url.searchParams.get("decision");
      const traceId = url.searchParams.get("traceId");
      const items = MOCK_TRACES.filter((t) => {
        if (decision && t.decision !== decision) return false;
        if (traceId && !t.traceId.includes(traceId)) return false;
        return true;
      });
      await fulfillJson(route, makePaginated(items));
      return;
    }

    // Agents
    if (pathname === "/agents" && method === "GET") {
      await fulfillJson(route, { items: MOCK_AGENTS });
      return;
    }

    // Assistant
    if (pathname === "/assistant/chat" && method === "POST") {
      await fulfillJson(route, MOCK_ASSISTANT_RESPONSE);
      return;
    }

    // Default fallback for unmocked routes: return explicit 404 JSON matching ErrorResponse
    await fulfillJson(
      route,
      {
        error: {
          code: "E2E_UNMOCKED_ROUTE",
          message: `No E2E mock configured for ${method} ${pathname}`,
          requestId: "e2e-mock",
        },
      },
      404,
    );
  });
}

export const test = base.extend<{ authenticatedConsole: void }>({
  authenticatedConsole: [
    async ({ page }, use) => {
      await setupFirebaseAuthInterception(page);
      await setupHubWebSocketMock(page);
      await setupApiMocks(page);
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
