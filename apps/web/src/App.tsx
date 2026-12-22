import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider } from "./context/ToastContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { HubEventsProvider } from "./hooks/useHubEvents";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppShell } from "./components/AppShell";
import { ErrorState, LoadingSkeleton } from "./components/StatePanels";
import { LandingPage } from "./features/landing/LandingPage";

const LoginPage = lazy(() =>
  import("./features/login/LoginPage").then((m) => ({ default: m.LoginPage })),
);
const DashboardPage = lazy(() =>
  import("./features/dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);
const RegistryPage = lazy(() =>
  import("./features/registry/RegistryPage").then((m) => ({ default: m.RegistryPage })),
);
const ServerDetailPage = lazy(() =>
  import("./features/servers/ServerDetailPage").then((m) => ({ default: m.ServerDetailPage })),
);
const PermissionGraphPage = lazy(() =>
  import("./features/graph/PermissionGraphPage").then((m) => ({ default: m.PermissionGraphPage })),
);
const PoliciesPage = lazy(() =>
  import("./features/policies/PoliciesPage").then((m) => ({ default: m.PoliciesPage })),
);
const ApprovalsPage = lazy(() =>
  import("./features/approvals/ApprovalsPage").then((m) => ({ default: m.ApprovalsPage })),
);
const TracesAuditPage = lazy(() =>
  import("./features/traces/TracesAuditPage").then((m) => ({ default: m.TracesAuditPage })),
);
const AssistantPage = lazy(() =>
  import("./features/assistant/AssistantPage").then((m) => ({ default: m.AssistantPage })),
);
const SettingsPage = lazy(() =>
  import("./features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function LoginRoute() {
  const { firebaseUser } = useAuth();
  if (firebaseUser) {
    return <Navigate to="/app" replace />;
  }
  return (
    <Suspense
      fallback={
        <div style={{ padding: 32, maxWidth: 480, margin: "64px auto" }}>
          <LoadingSkeleton variant="cards" rows={1} />
        </div>
      }
    >
      <LoginPage />
    </Suspense>
  );
}

function ProtectedAppRoutes() {
  const { firebaseUser, profile, loading, profileError, refreshProfile, signOut } = useAuth();

  if (loading) {
    return (
      <div style={{ padding: 32, maxWidth: 1200, margin: "0 auto" }}>
        <LoadingSkeleton variant="dashboard" />
      </div>
    );
  }

  if (!firebaseUser) {
    return <Navigate to="/login" replace />;
  }

  if (profileError && !profile) {
    return (
      <div style={{ padding: 32, maxWidth: 640, margin: "64px auto" }} className="stack-4">
        <ErrorState
          title="Unable to verify session with MCP Hub API"
          error={profileError}
          onRetry={() => void refreshProfile()}
        />
        <div style={{ textAlign: "center" }}>
          <button type="button" className="btn" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <AppShell>
      <Suspense fallback={<LoadingSkeleton variant="dashboard" />}>
        <Routes>
          <Route index element={<DashboardPage />} />
          <Route path="registry" element={<RegistryPage />} />
          <Route path="servers/:serverId" element={<ServerDetailPage />} />
          <Route path="graph" element={<PermissionGraphPage />} />
          <Route path="policies" element={<PoliciesPage />} />
          <Route path="approvals" element={<ApprovalsPage />} />
          <Route path="traces" element={<TracesAuditPage />} />
          <Route path="assistant" element={<AssistantPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <AuthProvider>
              <HubEventsProvider>
                <BrowserRouter>
                  <Routes>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/login" element={<LoginRoute />} />
                    <Route path="/app/*" element={<ProtectedAppRoutes />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </BrowserRouter>
              </HubEventsProvider>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
