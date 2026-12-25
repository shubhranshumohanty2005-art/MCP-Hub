import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDownload, apiRequest } from "./client";
import type {
  Agent,
  Alert,
  ApprovalRequest,
  ApprovalStatus,
  AssistantResponse,
  AuditEntry,
  AuditVerifyReport,
  Capability,
  CreatedAgentKey,
  DashboardSummary,
  Decision,
  Finding,
  FindingCategory,
  FindingExplanation,
  LlmRegistryState,
  LlmTestResponse,
  OwaspLlmCategory,
  Paginated,
  PermissionGraph,
  Policy,
  PolicyDecision,
  PolicyInput,
  PolicyTestRequest,
  RiskTier,
  Role,
  Scan,
  ScanStatus,
  Server,
  ServerImportRequest,
  ServerStatus,
  ServerVersion,
  Severity,
  ToolCallTrace,
  ToolDefinition,
  User,
  VersionDiff,
} from "./types";

export const queryKeys = {
  me: ["auth", "me"] as const,
  dashboard: (windowHours: number) => ["dashboard", windowHours] as const,
  servers: (params: Record<string, unknown>) => ["servers", params] as const,
  server: (serverId: string) => ["servers", "detail", serverId] as const,
  serverVersions: (serverId: string) => ["servers", "versions", serverId] as const,
  serverTools: (serverId: string, versionId?: string) =>
    ["servers", "tools", serverId, versionId ?? "latest"] as const,
  versionDiff: (serverId: string, versionId: string, baseVersionId?: string) =>
    ["servers", "diff", serverId, versionId, baseVersionId ?? "prev"] as const,
  scans: (params: Record<string, unknown>) => ["scans", params] as const,
  scan: (scanId: string) => ["scans", "detail", scanId] as const,
  findings: (params: Record<string, unknown>) => ["findings", params] as const,
  graph: (params: Record<string, unknown>) => ["graph", params] as const,
  policies: ["policies"] as const,
  approvals: (params: Record<string, unknown>) => ["approvals", params] as const,
  alerts: (params: Record<string, unknown>) => ["alerts", params] as const,
  traces: (params: Record<string, unknown>) => ["traces", params] as const,
  audit: (params: Record<string, unknown>) => ["audit", params] as const,
  agents: ["agents"] as const,
  users: (params: Record<string, unknown>) => ["users", params] as const,
  llmStatus: ["llm", "status"] as const,
};

export function useDashboardSummary(windowHours = 24) {
  return useQuery({
    queryKey: queryKeys.dashboard(windowHours),
    queryFn: () => apiRequest<DashboardSummary>("/dashboard/summary", { query: { windowHours } }),
    refetchInterval: 30_000,
  });
}

export interface ServersQuery {
  page?: number;
  limit?: number;
  q?: string;
  mode?: "keyword" | "semantic";
  status?: ServerStatus;
  riskTier?: RiskTier;
  capability?: Capability;
}

export function useServers(params: ServersQuery) {
  return useQuery({
    queryKey: queryKeys.servers({ ...params }),
    queryFn: () =>
      apiRequest<Paginated<Server> & { searchModeUsed: "keyword" | "semantic" }>("/servers", {
        query: { ...params },
      }),
  });
}

export function useServer(serverId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.server(serverId ?? ""),
    queryFn: () => apiRequest<Server>(`/servers/${encodeURIComponent(serverId ?? "")}`),
    enabled: Boolean(serverId),
  });
}

export function useServerVersions(serverId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.serverVersions(serverId ?? ""),
    queryFn: () =>
      apiRequest<{ items: ServerVersion[] }>(
        `/servers/${encodeURIComponent(serverId ?? "")}/versions`,
      ),
    enabled: Boolean(serverId),
  });
}

export function useVersionDiff(
  serverId: string | undefined,
  versionId: string | undefined,
  baseVersionId?: string,
) {
  return useQuery({
    queryKey: queryKeys.versionDiff(serverId ?? "", versionId ?? "", baseVersionId),
    queryFn: () =>
      apiRequest<VersionDiff>(
        `/servers/${encodeURIComponent(serverId ?? "")}/versions/${encodeURIComponent(versionId ?? "")}/diff`,
        { query: { baseVersionId } },
      ),
    enabled: Boolean(serverId && versionId),
  });
}

export function useServerTools(serverId: string | undefined, versionId?: string) {
  return useQuery({
    queryKey: queryKeys.serverTools(serverId ?? "", versionId),
    queryFn: () =>
      apiRequest<{ items: ToolDefinition[] }>(
        `/servers/${encodeURIComponent(serverId ?? "")}/tools`,
        {
          query: { versionId },
        },
      ),
    enabled: Boolean(serverId),
  });
}

export function useImportServer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ServerImportRequest) =>
      apiRequest<{ server: Server; version: ServerVersion; scan: Scan }>("/servers", {
        method: "POST",
        body: payload,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["servers"] });
      void qc.invalidateQueries({ queryKey: ["scans"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useReviewServer(serverId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      versionId: string;
      action: "approve" | "reject" | "revoke";
      reason: string;
    }) =>
      apiRequest<{ server: Server; version: ServerVersion }>(
        `/servers/${encodeURIComponent(serverId)}/review`,
        { method: "POST", body: payload },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.server(serverId) });
      void qc.invalidateQueries({ queryKey: queryKeys.serverVersions(serverId) });
      void qc.invalidateQueries({ queryKey: ["servers"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      void qc.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

export function useScans(params: {
  page?: number;
  limit?: number;
  serverId?: string;
  status?: ScanStatus;
}) {
  return useQuery({
    queryKey: queryKeys.scans({ ...params }),
    queryFn: () => apiRequest<Paginated<Scan>>("/scans", { query: { ...params } }),
  });
}

export function useTriggerScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      serverId: string;
      versionId: string;
      scanType?: "static" | "sandbox" | "diff" | "full";
    }) => apiRequest<Scan>("/scans", { method: "POST", body: payload }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["scans"] });
      void qc.invalidateQueries({ queryKey: ["servers"] });
    },
  });
}

export function useFindings(params: {
  page?: number;
  limit?: number;
  serverId?: string;
  versionId?: string;
  scanId?: string;
  severity?: Severity;
  category?: FindingCategory;
  owaspLlm?: OwaspLlmCategory;
}) {
  return useQuery({
    queryKey: queryKeys.findings({ ...params }),
    queryFn: () => apiRequest<Paginated<Finding>>("/findings", { query: { ...params } }),
  });
}

export function useExplainFinding() {
  return useMutation({
    mutationFn: (findingId: string) =>
      apiRequest<FindingExplanation>(`/findings/${encodeURIComponent(findingId)}/explain`, {
        method: "POST",
      }),
  });
}

export function usePermissionGraph(params: {
  agentId?: string;
  serverId?: string;
  decision?: Decision;
}) {
  return useQuery({
    queryKey: queryKeys.graph({ ...params }),
    queryFn: () => apiRequest<PermissionGraph>("/servers/graph", { query: { ...params } }),
  });
}

export function usePolicies() {
  return useQuery({
    queryKey: queryKeys.policies,
    queryFn: () => apiRequest<{ items: Policy[] }>("/policies"),
  });
}

export function useCreatePolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: PolicyInput) =>
      apiRequest<Policy>("/policies", { method: "POST", body: payload }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.policies });
      void qc.invalidateQueries({ queryKey: ["graph"] });
    },
  });
}

export function useUpdatePolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ policyId, payload }: { policyId: string; payload: PolicyInput }) =>
      apiRequest<Policy>(`/policies/${encodeURIComponent(policyId)}`, {
        method: "PATCH",
        body: payload,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.policies });
      void qc.invalidateQueries({ queryKey: ["graph"] });
    },
  });
}

export function useDeletePolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (policyId: string) =>
      apiRequest<void>(`/policies/${encodeURIComponent(policyId)}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.policies });
      void qc.invalidateQueries({ queryKey: ["graph"] });
    },
  });
}

export function useTestPolicy() {
  return useMutation({
    mutationFn: (payload: PolicyTestRequest) =>
      apiRequest<PolicyDecision>("/policies/test", { method: "POST", body: payload }),
  });
}

export function useApprovals(params: { page?: number; limit?: number; status?: ApprovalStatus }) {
  return useQuery({
    queryKey: queryKeys.approvals({ ...params }),
    queryFn: () => apiRequest<Paginated<ApprovalRequest>>("/approvals", { query: { ...params } }),
    refetchInterval: 15_000,
  });
}

export function useResolveApproval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      approvalId,
      decision,
      note,
    }: {
      approvalId: string;
      decision: "approved" | "denied";
      note?: string;
    }) =>
      apiRequest<ApprovalRequest>(`/approvals/${encodeURIComponent(approvalId)}/resolve`, {
        method: "POST",
        body: { decision, note },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["approvals"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      void qc.invalidateQueries({ queryKey: ["audit"] });
      void qc.invalidateQueries({ queryKey: ["traces"] });
    },
  });
}

export function useAlerts(params: {
  page?: number;
  limit?: number;
  status?: "open" | "acknowledged" | "resolved";
  severity?: Severity;
}) {
  return useQuery({
    queryKey: queryKeys.alerts({ ...params }),
    queryFn: () => apiRequest<Paginated<Alert>>("/alerts", { query: { ...params } }),
  });
}

export function useUpdateAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ alertId, status }: { alertId: string; status: "acknowledged" | "resolved" }) =>
      apiRequest<Alert>(`/alerts/${encodeURIComponent(alertId)}`, {
        method: "PATCH",
        body: { status },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["alerts"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useTraces(params: {
  page?: number;
  limit?: number;
  agentId?: string;
  serverId?: string;
  decision?: Decision;
  traceId?: string;
}) {
  return useQuery({
    queryKey: queryKeys.traces({ ...params }),
    queryFn: () => apiRequest<Paginated<ToolCallTrace>>("/traces", { query: { ...params } }),
  });
}

export function useAudit(params: {
  page?: number;
  limit?: number;
  action?: string;
  resourceType?: string;
  traceId?: string;
  from?: string;
  to?: string;
}) {
  return useQuery({
    queryKey: queryKeys.audit({ ...params }),
    queryFn: () => apiRequest<Paginated<AuditEntry>>("/audit", { query: { ...params } }),
  });
}

export function useVerifyAuditChain() {
  return useMutation({
    mutationFn: () => apiRequest<AuditVerifyReport>("/audit/verify"),
  });
}

export function useExportAudit() {
  return useMutation({
    mutationFn: async (params: { format: "json" | "csv"; from?: string; to?: string }) => {
      const { blob, filename } = await apiDownload("/audit/export", { ...params });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return filename;
    },
  });
}

export function useAgents() {
  return useQuery({
    queryKey: queryKeys.agents,
    queryFn: () => apiRequest<{ items: Agent[] }>("/agents"),
  });
}

export function useCreateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      name: string;
      description?: string;
      tags?: string[];
      rateLimitPerMin?: number;
    }) => apiRequest<Agent>("/agents", { method: "POST", body: payload }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.agents });
      void qc.invalidateQueries({ queryKey: ["graph"] });
    },
  });
}

export function useCreateAgentKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      label,
      expiresInDays,
    }: {
      agentId: string;
      label: string;
      expiresInDays?: number;
    }) =>
      apiRequest<CreatedAgentKey>(`/agents/${encodeURIComponent(agentId)}/keys`, {
        method: "POST",
        body: { label, expiresInDays },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.agents });
    },
  });
}

export function useRevokeAgentKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, keyId }: { agentId: string; keyId: string }) =>
      apiRequest<Agent>(
        `/agents/${encodeURIComponent(agentId)}/keys/${encodeURIComponent(keyId)}/revoke`,
        {
          method: "POST",
        },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.agents });
    },
  });
}

export function useUsers(
  params: { page?: number; limit?: number; role?: Role; search?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.users({ ...params }),
    queryFn: () => apiRequest<Paginated<User>>("/users", { query: { ...params } }),
    enabled,
  });
}

export function useUpdateUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      apiRequest<User>(`/users/${encodeURIComponent(userId)}/role`, {
        method: "PATCH",
        body: { role },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["users"] });
    },
  });
}

export function useAssistantChat() {
  return useMutation({
    mutationFn: (payload: { question: string; serverId?: string; conversationId?: string }) =>
      apiRequest<AssistantResponse>("/assistant/chat", { method: "POST", body: payload }),
  });
}

function invalidateLlmRelated(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ["llm"] });
  void qc.invalidateQueries({ queryKey: ["alerts"] });
  void qc.invalidateQueries({ queryKey: ["audit"] });
  void qc.invalidateQueries({ queryKey: ["dashboard"] });
}

export function useLlmStatus(enabled = true) {
  return useQuery({
    queryKey: queryKeys.llmStatus,
    queryFn: () => apiRequest<LlmRegistryState>("/llm/status"),
    enabled,
  });
}

export function useTestLlmModels() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      task?: "explain" | "assistant";
      model?: string;
      runCatalogCheck?: boolean;
    }) => apiRequest<LlmTestResponse>("/llm/test", { method: "POST", body: payload }),
    onSuccess: (data) => {
      if (data?.registry) {
        qc.setQueryData(queryKeys.llmStatus, data.registry);
      }
      invalidateLlmRelated(qc);
    },
  });
}

export function usePinLlmModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      task: "explain" | "assistant";
      model: string | null;
      reason?: string;
    }) => apiRequest<LlmRegistryState>("/llm/pin", { method: "POST", body: payload }),
    onSuccess: (data) => {
      if (data) {
        qc.setQueryData(queryKeys.llmStatus, data);
      }
      invalidateLlmRelated(qc);
    },
  });
}

export function useRollbackLlmModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      task: "explain" | "assistant";
      targetModel?: string;
      reason?: string;
    }) => apiRequest<LlmRegistryState>("/llm/rollback", { method: "POST", body: payload }),
    onSuccess: (data) => {
      if (data) {
        qc.setQueryData(queryKeys.llmStatus, data);
      }
      invalidateLlmRelated(qc);
    },
  });
}

export function useUpdateLlmSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { autoSwitchEnabled: boolean }) =>
      apiRequest<LlmRegistryState>("/llm/settings", { method: "PATCH", body: payload }),
    onSuccess: (data) => {
      if (data) {
        qc.setQueryData(queryKeys.llmStatus, data);
      }
      invalidateLlmRelated(qc);
    },
  });
}
