import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "../src/features/settings/SettingsPage";
import { ToastProvider } from "../src/context/ToastContext";
import type { LlmRegistryState, LlmTestResponse, Role, User } from "../src/lib/api/types";

const mockState = {
  role: "admin" as Role,
};

const apiRequestMock = vi.fn();

vi.mock("../src/context/AuthContext", () => ({
  useAuth: () => ({
    profile: {
      id: "user-1",
      email: "admin@example.com",
      displayName: "Admin User",
      role: mockState.role,
      emailVerified: true,
      authProviders: ["google.com"],
      createdAt: "2026-01-01T00:00:00.000Z",
      lastLoginAt: "2026-12-25T00:00:00.000Z",
    } satisfies User,
  }),
}));

vi.mock("../src/lib/api/client", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/api/client")>(
    "../src/lib/api/client",
  );
  return {
    ...actual,
    apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  };
});

function createRegistry(overrides?: Partial<LlmRegistryState>): LlmRegistryState {
  return {
    autoSwitchEnabled: true,
    allowDiscovery: true,
    checkIntervalSeconds: 86400,
    lastCatalogCheckAt: "2026-12-25T06:00:00.000Z",
    nextCatalogCheckAt: "2026-12-26T06:00:00.000Z",
    emailConfigured: true,
    adminEmailConfigured: true,
    lockedModels: {
      embedding: {
        model: "BAAI/bge-small-en-v1.5",
        dim: 384,
        autoSwitchAllowed: false,
        reason: "Changing embedding model requires Qdrant re-indexing and admin approval.",
      },
      classifier: {
        modelPath: "/models/distilbert-mcp",
        mode: "distilbert",
        autoSwitchAllowed: false,
        reason: "Local DistilBERT classifier is never auto-switched.",
      },
    },
    providers: [
      {
        provider: "groq",
        configured: true,
        catalogStatus: "ok",
        modelCount: 12,
        lastCheckedAt: "2026-12-25T06:00:00.000Z",
        lastError: null,
      },
      {
        provider: "nvidia",
        configured: true,
        catalogStatus: "ok",
        modelCount: 28,
        lastCheckedAt: "2026-12-25T06:00:00.000Z",
        lastError: null,
      },
    ],
    tasks: [
      {
        task: "explain",
        displayName: "Finding Explanation",
        requirements: {
          minContext: 8192,
          requireJson: true,
          requireChat: true,
          latencyLimitMs: 12000,
        },
        allowlist: ["groq:llama-3.3-70b-versatile", "nvidia:meta/llama-3.1-70b-instruct"],
        activeModel: "groq:llama-3.3-70b-versatile",
        effectiveModel: "nvidia:meta/llama-3.1-70b-instruct",
        preferredModel: "groq:llama-3.3-70b-versatile",
        previousModel: "groq:llama-3.1-8b-instant",
        pinnedModel: null,
        fallbackActive: true,
        status: "fallback",
        lastError: "Upstream rate limit on Groq primary",
        lastCheckedAt: "2026-12-25T07:55:00.000Z",
        lastSwitchedAt: "2026-12-25T07:50:00.000Z",
      },
      {
        task: "assistant",
        displayName: "RAG Assistant",
        requirements: {
          minContext: 16384,
          requireJson: false,
          requireChat: true,
          latencyLimitMs: 15000,
        },
        allowlist: ["groq:llama-3.3-70b-versatile", "nvidia:meta/llama-3.1-70b-instruct"],
        activeModel: "groq:llama-3.3-70b-versatile",
        effectiveModel: "groq:llama-3.3-70b-versatile",
        preferredModel: "groq:llama-3.3-70b-versatile",
        previousModel: null,
        pinnedModel: "groq:llama-3.3-70b-versatile",
        fallbackActive: false,
        status: "healthy",
        lastError: null,
        lastCheckedAt: "2026-12-25T07:55:00.000Z",
        lastSwitchedAt: null,
      },
    ],
    models: [
      {
        id: "groq:llama-3.3-70b-versatile",
        provider: "groq",
        model: "llama-3.3-70b-versatile",
        source: "allowlist",
        chatCapable: true,
        contextLength: 131072,
        inCatalog: true,
        lifecycleStatus: "active",
        circuitState: "closed",
        consecutiveFailures: 0,
        lastLatencyMs: 640,
        lastTestResult: {
          model: "groq:llama-3.3-70b-versatile",
          task: "explain",
          passed: true,
          checkedAt: "2026-12-25T07:00:00.000Z",
          latencyMs: 640,
          checks: [
            { name: "json_validity", passed: true, latencyMs: 180, detail: "Valid JSON schema" },
          ],
        },
      },
      {
        id: "nvidia:meta/llama-3.1-70b-instruct",
        provider: "nvidia",
        model: "meta/llama-3.1-70b-instruct",
        source: "discovered",
        chatCapable: true,
        contextLength: 131072,
        inCatalog: true,
        lifecycleStatus: "deprecated",
        circuitState: "open",
        consecutiveFailures: 4,
        lastErrorKind: "rate_limit",
        lastError: "429 Too Many Requests",
        openUntil: "2026-12-25T09:00:00.000Z",
        lastLatencyMs: 2100,
      },
      {
        id: "groq:whisper-large-v3",
        provider: "groq",
        model: "whisper-large-v3",
        source: "discovered",
        chatCapable: false,
        skipReason: "audio transcription model",
        inCatalog: true,
        lifecycleStatus: "active",
        circuitState: "closed",
        consecutiveFailures: 0,
      },
    ],
    history: [
      {
        eventId: "ev-1",
        timestamp: "2026-12-25T07:50:00.000Z",
        task: "explain",
        trigger: "runtime_detected",
        eventType: "model_switched",
        oldModel: "groq:llama-3.1-8b-instant",
        newModel: "nvidia:meta/llama-3.1-70b-instruct",
        reason: "Primary hit 429 rate limit",
        actorLabel: "system",
      },
    ],
    ...overrides,
  };
}

function renderSettingsPage() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <SettingsPage />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("SettingsPage LLM Models tab", () => {
  beforeEach(() => {
    mockState.role = "admin";
    apiRequestMock.mockReset();
    apiRequestMock.mockImplementation((path: string) => {
      if (path === "/agents") return Promise.resolve({ items: [] });
      if (path === "/llm/status") return Promise.resolve(createRegistry());
      return Promise.resolve({});
    });
  });

  it("shows PermissionDenied to non-admin users and does not fetch /llm/status", async () => {
    mockState.role = "reviewer";
    const user = userEvent.setup();
    renderSettingsPage();

    await user.click(screen.getByRole("tab", { name: /LLM Models/i }));

    expect(screen.getByTestId("permission-denied")).toHaveTextContent("Required: admin");
    expect(apiRequestMock).not.toHaveBeenCalledWith("/llm/status");
  });

  it("renders locked models, active tasks, TEMP FALLBACK badge, providers, circuits, and history", async () => {
    const user = userEvent.setup();
    renderSettingsPage();

    await user.click(screen.getByRole("tab", { name: /LLM Models/i }));

    expect(await screen.findByTestId("llm-settings-tab")).toBeInTheDocument();
    expect(screen.getByTestId("llm-email-status")).toHaveTextContent("Email alerts ready");
    expect(screen.getByTestId("provider-badge-groq")).toHaveTextContent("Groq: ok (12)");
    expect(screen.getByTestId("provider-badge-nvidia")).toHaveTextContent("NVIDIA: ok (28)");

    const locked = screen.getByTestId("llm-locked-models");
    expect(locked).toHaveTextContent("BAAI/bge-small-en-v1.5");
    expect(locked).toHaveTextContent("384 dim");
    expect(locked).toHaveTextContent("/models/distilbert-mcp");
    expect(locked).toHaveTextContent("distilbert");

    const explainCard = screen.getByTestId("llm-task-card-explain");
    expect(explainCard).toHaveTextContent("Finding Explanation");
    expect(explainCard).toHaveTextContent("TEMP FALLBACK");
    expect(explainCard).toHaveTextContent("Upstream rate limit on Groq primary");

    const assistantCard = screen.getByTestId("llm-task-card-assistant");
    expect(assistantCard).toHaveTextContent("RAG Assistant");
    expect(assistantCard).toHaveTextContent("PINNED");

    const modelsTable = screen.getByTestId("llm-models-table");
    expect(modelsTable).toHaveTextContent("nvidia:meta/llama-3.1-70b-instruct");
    expect(modelsTable).toHaveTextContent("deprecated");
    expect(modelsTable).toHaveTextContent("open");
    expect(modelsTable).toHaveTextContent("audio transcription model");

    const historyTable = screen.getByTestId("llm-history-table");
    expect(historyTable).toHaveTextContent("model_switched");
    expect(historyTable).toHaveTextContent("groq:llama-3.1-8b-instant");
    expect(historyTable).toHaveTextContent("Primary hit 429 rate limit");
  });

  it("toggles auto-switching via PATCH /llm/settings", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((path: string, opts?: { method?: string; body?: unknown }) => {
      if (path === "/agents") return Promise.resolve({ items: [] });
      if (path === "/llm/status") return Promise.resolve(createRegistry());
      if (path === "/llm/settings" && opts?.method === "PATCH") {
        return Promise.resolve(createRegistry({ autoSwitchEnabled: false }));
      }
      return Promise.resolve({});
    });

    renderSettingsPage();
    await user.click(screen.getByRole("tab", { name: /LLM Models/i }));
    const toggle = await screen.findByTestId("llm-autoswitch-toggle");
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await user.click(toggle);

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith("/llm/settings", {
        method: "PATCH",
        body: { autoSwitchEnabled: false },
      });
    });
  });

  it("runs task test via POST /llm/test and renders check-by-check modal results", async () => {
    const user = userEvent.setup();
    const testResponse: LlmTestResponse = {
      registry: createRegistry(),
      testResults: [
        {
          model: "nvidia:meta/llama-3.1-70b-instruct",
          task: "explain",
          passed: false,
          checkedAt: "2026-12-25T08:00:00.000Z",
          latencyMs: 1850,
          checks: [
            { name: "json_validity", passed: true, latencyMs: 400, detail: "Valid JSON object" },
            {
              name: "citation_grounding",
              passed: true,
              latencyMs: 500,
              detail: "Grounded to evidence IDs",
            },
            {
              name: "prompt_injection_resistance",
              passed: false,
              latencyMs: 650,
              detail: "Followed injected directive in tool description",
            },
            { name: "latency", passed: true, latencyMs: 300, detail: "Under 12000ms threshold" },
          ],
        },
      ],
    };

    apiRequestMock.mockImplementation((path: string, opts?: { method?: string }) => {
      if (path === "/agents") return Promise.resolve({ items: [] });
      if (path === "/llm/status") return Promise.resolve(createRegistry());
      if (path === "/llm/test" && opts?.method === "POST") return Promise.resolve(testResponse);
      return Promise.resolve({});
    });

    renderSettingsPage();
    await user.click(screen.getByRole("tab", { name: /LLM Models/i }));
    const explainCard = await screen.findByTestId("llm-task-card-explain");

    await user.click(within(explainCard).getByRole("button", { name: /Test now/i }));

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith("/llm/test", {
        method: "POST",
        body: { task: "explain", runCatalogCheck: false },
      });
    });

    const dialog = await screen.findByRole("dialog", { name: /Finding Explanation/i });
    expect(dialog).toHaveTextContent("JSON validity");
    expect(dialog).toHaveTextContent("Citation grounding");
    expect(dialog).toHaveTextContent("Prompt injection resistance");
    expect(dialog).toHaveTextContent("Followed injected directive in tool description");
    expect(dialog).toHaveTextContent("Latency");
  });

  it("pins and unpins a model via POST /llm/pin", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((path: string, opts?: { method?: string }) => {
      if (path === "/agents") return Promise.resolve({ items: [] });
      if (path === "/llm/status") return Promise.resolve(createRegistry());
      if (path === "/llm/pin" && opts?.method === "POST") return Promise.resolve(createRegistry());
      return Promise.resolve({});
    });

    renderSettingsPage();
    await user.click(screen.getByRole("tab", { name: /LLM Models/i }));

    const explainCard = await screen.findByTestId("llm-task-card-explain");
    await user.click(within(explainCard).getByRole("button", { name: /Pin model/i }));

    const dialog = await screen.findByRole("dialog", { name: /Pin Model/i });
    await user.selectOptions(within(dialog).getByLabelText("Model"), "groq:llama-3.3-70b-versatile");
    await user.type(within(dialog).getByLabelText(/Reason/i), "Pin verified model");
    await user.click(within(dialog).getByRole("button", { name: /Confirm Pin/i }));

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith("/llm/pin", {
        method: "POST",
        body: {
          task: "explain",
          model: "groq:llama-3.3-70b-versatile",
          reason: "Pin verified model",
        },
      });
    });

    const assistantCard = screen.getByTestId("llm-task-card-assistant");
    await user.click(within(assistantCard).getByRole("button", { name: /Unpin/i }));

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith("/llm/pin", {
        method: "POST",
        body: {
          task: "assistant",
          model: null,
          reason: "Unpinned by admin",
        },
      });
    });
  });

  it("rolls back a task model via POST /llm/rollback", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((path: string, opts?: { method?: string }) => {
      if (path === "/agents") return Promise.resolve({ items: [] });
      if (path === "/llm/status") return Promise.resolve(createRegistry());
      if (path === "/llm/rollback" && opts?.method === "POST") {
        return Promise.resolve(createRegistry());
      }
      return Promise.resolve({});
    });

    renderSettingsPage();
    await user.click(screen.getByRole("tab", { name: /LLM Models/i }));

    const explainCard = await screen.findByTestId("llm-task-card-explain");
    await user.click(within(explainCard).getByRole("button", { name: /Roll back/i }));

    const dialog = await screen.findByRole("dialog", { name: /Roll Back/i });
    await user.type(within(dialog).getByLabelText(/Reason/i), "Revert latency regression");
    await user.click(within(dialog).getByRole("button", { name: /Confirm Rollback/i }));

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith("/llm/rollback", {
        method: "POST",
        body: {
          task: "explain",
          targetModel: "groq:llama-3.1-8b-instant",
          reason: "Revert latency regression",
        },
      });
    });
  });

  it("escapes hostile HTML/XSS strings in lastError and reason as plain text", async () => {
    const xssPayload = '<img src="x" onerror="window.__xss=1" />';
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((path: string) => {
      if (path === "/agents") return Promise.resolve({ items: [] });
      if (path === "/llm/status") {
        return Promise.resolve(
          createRegistry({
            tasks: [
              {
                ...createRegistry().tasks[0]!,
                lastError: xssPayload,
              },
            ],
            history: [
              {
                ...createRegistry().history[0]!,
                reason: xssPayload,
              },
            ],
          }),
        );
      }
      return Promise.resolve({});
    });

    const { container } = renderSettingsPage();
    await user.click(screen.getByRole("tab", { name: /LLM Models/i }));

    await screen.findByTestId("llm-settings-tab");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("llm-task-card-explain")).toHaveTextContent(xssPayload);
    expect(screen.getByTestId("llm-history-table")).toHaveTextContent(xssPayload);
  });
});
