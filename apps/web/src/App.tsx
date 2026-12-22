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
import { LoginPage } from "./features/login/LoginPage";
import { DashboardPage } from "./features/dashboard/DashboardPage";
import { RegistryPage } from "./features/registry/RegistryPage";
import { ServerDetailPage } from "./features/servers/ServerDetailPage";
import { PermissionGraphPage } from "./features/graph/PermissionGraphPage";
import { PoliciesPage } from "./features/policies/PoliciesPage";
import { ApprovalsPage } from "./features/approvals/ApprovalsPage";
import { TracesAuditPage } from "./features/traces/TracesAuditPage";
import { AssistantPage } from "./features/assistant/AssistantPage";
import { SettingsPage } from "./features/settings/SettingsPage";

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
  return <LoginPage />;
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
