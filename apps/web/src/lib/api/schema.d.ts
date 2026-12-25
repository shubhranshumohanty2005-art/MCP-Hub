/**
 * AUTO-GENERATED FILE — DO NOT EDIT MANUALLY.
 * Generated from docs/contracts/openapi.yaml via `pnpm --filter @mcphub/web generate:api`.
 */
export type paths = {
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Liveness probe */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Service alive */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HealthResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Readiness probe (MongoDB & Redis) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Ready */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HealthResponse"];
                    };
                };
                /** @description Dependency unavailable */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["HealthResponse"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/metrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Prometheus metrics scrape endpoint */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Prometheus text exposition format */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/plain": string;
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/otp/request": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Request a 6-digit Email OTP (identical response whether account exists or not) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: email */
                        email: string;
                    };
                };
            };
            responses: {
                /** @description Generic success message (rate-limit cooldown enforced) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            message: string;
                            /** @example 60 */
                            cooldownSeconds: number;
                        };
                    };
                };
                400: components["responses"]["BadRequest"];
                429: components["responses"]["RateLimited"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/otp/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Verify 6-digit Email OTP and receive a Firebase custom token */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: email */
                        email: string;
                        code: string;
                    };
                };
            };
            responses: {
                /** @description OTP verified; exchange customToken with Firebase Client SDK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            customToken: string;
                            user: components["schemas"]["User"];
                        };
                    };
                };
                401: components["responses"]["Unauthorized"];
                429: components["responses"]["RateLimited"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get current authenticated user profile & role (required role: developer+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Current user */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                401: components["responses"]["Unauthorized"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List users (required role: admin) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    role?: components["schemas"]["Role"];
                    search?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated users */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            items: components["schemas"]["User"][];
                        };
                    };
                };
                403: components["responses"]["Forbidden"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/users/{userId}/role": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Update a user's RBAC role (required role: admin) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    userId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        role: components["schemas"]["Role"];
                    };
                };
            };
            responses: {
                /** @description Updated user */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                403: components["responses"]["Forbidden"];
                404: components["responses"]["NotFound"];
            };
        };
        trace?: never;
    };
    "/api/v1/dashboard/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Aggregated metrics for security dashboard (required role: developer+) */
        get: {
            parameters: {
                query?: {
                    windowHours?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Dashboard summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DashboardSummary"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/servers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List or semantically search MCP servers (required role: developer+) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    /** @description Search query (keyword or semantic when mode=semantic) */
                    q?: string;
                    mode?: "keyword" | "semantic";
                    status?: components["schemas"]["ServerStatus"];
                    riskTier?: components["schemas"]["RiskTier"];
                    capability?: components["schemas"]["Capability"];
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated servers */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            /** @enum {string} */
                            searchModeUsed: "keyword" | "semantic";
                            items: components["schemas"]["Server"][];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Register/import a server from Git URL or manifest (SSRF-protected, no code exec; developer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ServerImportRequest"];
                };
            };
            responses: {
                /** @description Server created and initial scan queued */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            server: components["schemas"]["Server"];
                            version: components["schemas"]["ServerVersion"];
                            scan: components["schemas"]["Scan"];
                        };
                    };
                };
                400: components["responses"]["BadRequest"];
                422: components["responses"]["BadRequest"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/servers/graph": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Permission graph nodes and edges from Agents -> Servers -> Tools (developer+) */
        get: {
            parameters: {
                query?: {
                    agentId?: string;
                    serverId?: string;
                    decision?: components["schemas"]["Decision"];
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description React Flow compatible graph payload */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PermissionGraph"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/servers/{serverId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get server details (developer+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    serverId: components["parameters"]["ServerId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Server details */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Server"];
                    };
                };
                404: components["responses"]["NotFound"];
            };
        };
        put?: never;
        post?: never;
        /** Archive server (admin only) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    serverId: components["parameters"]["ServerId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Archived */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        /** Update server metadata/tags (reviewer+) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    serverId: components["parameters"]["ServerId"];
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        description?: string;
                        tags?: string[];
                        transport?: components["schemas"]["TransportType"];
                        /** Format: uri */
                        upstreamUrl?: string;
                    };
                };
            };
            responses: {
                /** @description Updated server */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Server"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/servers/{serverId}/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Approve, reject, or revoke a server version with reason (reviewer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    serverId: components["parameters"]["ServerId"];
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        versionId: string;
                        /** @enum {string} */
                        action: "approve" | "reject" | "revoke";
                        reason: string;
                    };
                };
            };
            responses: {
                /** @description Updated server & version */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            server: components["schemas"]["Server"];
                            version: components["schemas"]["ServerVersion"];
                        };
                    };
                };
                403: components["responses"]["Forbidden"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/servers/{serverId}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List versions for a server (developer+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    serverId: components["parameters"]["ServerId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Versions list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            items: components["schemas"]["ServerVersion"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/servers/{serverId}/versions/{versionId}/diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Side-by-side diff against another version (developer+) */
        get: {
            parameters: {
                query?: {
                    baseVersionId?: string;
                };
                header?: never;
                path: {
                    serverId: components["parameters"]["ServerId"];
                    versionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Diff payload */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["VersionDiff"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/servers/{serverId}/tools": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List tools for a server version (developer+) */
        get: {
            parameters: {
                query?: {
                    versionId?: string;
                };
                header?: never;
                path: {
                    serverId: components["parameters"]["ServerId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Tools list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            items: components["schemas"]["ToolDefinition"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/scans": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List scans (developer+) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    serverId?: string;
                    status?: components["schemas"]["ScanStatus"];
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated scans */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            items: components["schemas"]["Scan"][];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Trigger scan for a server version (developer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        serverId: string;
                        versionId: string;
                        /**
                         * @default full
                         * @enum {string}
                         */
                        scanType?: "static" | "sandbox" | "diff" | "full";
                    };
                };
            };
            responses: {
                /** @description Scan queued */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Scan"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/scans/{scanId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get scan details & sandbox timeline (developer+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    scanId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Scan details */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Scan"];
                    };
                };
                404: components["responses"]["NotFound"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/findings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List findings with filters (developer+) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    serverId?: string;
                    versionId?: string;
                    scanId?: string;
                    severity?: components["schemas"]["Severity"];
                    category?: components["schemas"]["FindingCategory"];
                    owaspLlm?: components["schemas"]["OwaspLlmCategory"];
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated findings */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            items: components["schemas"]["Finding"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/findings/{findingId}/explain": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Request plain-language AI explanation for a finding (developer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    findingId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Explanation returned from AI service */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            findingId: string;
                            explanation: string;
                            remediation?: string;
                            citations: string[];
                            modelUsed: string;
                        };
                    };
                };
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/policies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List policies (developer+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Policies sorted by priority */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            items: components["schemas"]["Policy"][];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Create policy rule (reviewer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["PolicyInput"];
                };
            };
            responses: {
                /** @description Policy created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Policy"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/policies/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Simulate policy evaluation on a sample tool call (developer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["PolicyTestRequest"];
                };
            };
            responses: {
                /** @description Evaluation result with deciding rule */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PolicyDecision"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/policies/{policyId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete non-system policy rule (admin only) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    policyId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        /** Update policy rule (reviewer+) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    policyId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["PolicyInput"];
                };
            };
            responses: {
                /** @description Updated policy */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Policy"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/approvals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List tool-call approval requests (developer+) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    status?: components["schemas"]["ApprovalStatus"];
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated approvals */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            items: components["schemas"]["ApprovalRequest"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/approvals/{approvalId}/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Approve or deny a pending tool call (reviewer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    approvalId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        decision: "approved" | "denied";
                        note?: string;
                    };
                };
            };
            responses: {
                /** @description Resolved approval */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApprovalRequest"];
                    };
                };
                409: components["responses"]["Conflict"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/alerts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List security alerts (developer+) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    status?: "open" | "acknowledged" | "resolved";
                    severity?: components["schemas"]["Severity"];
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated alerts */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            items: components["schemas"]["Alert"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/alerts/{alertId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Acknowledge or resolve an alert (reviewer+) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    alertId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        status: "acknowledged" | "resolved";
                    };
                };
            };
            responses: {
                /** @description Updated alert */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Alert"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Query append-only hash-chained audit log (developer+) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    action?: string;
                    resourceType?: string;
                    traceId?: string;
                    from?: string;
                    to?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated audit entries */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            items: components["schemas"]["AuditEntry"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/audit/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Verify SHA-256 hash-chain integrity across audit_log (reviewer+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Verification report */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            valid: boolean;
                            totalEntries: number;
                            brokenAtSequence?: number | null;
                            reason?: string | null;
                            /** Format: date-time */
                            checkedAt: string;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/audit/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Export audit log as JSON or CSV (reviewer+) */
        get: {
            parameters: {
                query?: {
                    format?: "json" | "csv";
                    from?: string;
                    to?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Exported file stream */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": string;
                        "text/csv": string;
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/traces": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List tool call traces (developer+) */
        get: {
            parameters: {
                query?: {
                    page?: components["parameters"]["Page"];
                    limit?: components["parameters"]["Limit"];
                    agentId?: string;
                    serverId?: string;
                    decision?: components["schemas"]["Decision"];
                    traceId?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Paginated tool call traces */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PaginatedMeta"] & {
                            items: components["schemas"]["ToolCallTrace"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/agents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List registered agents without secret key hashes (developer+) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Agents list */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            items: components["schemas"]["Agent"][];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Register a new AI agent (admin only) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name: string;
                        description?: string;
                        tags?: string[];
                        /** @default 60 */
                        rateLimitPerMin?: number;
                    };
                };
            };
            responses: {
                /** @description Agent created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Agent"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/agents/{agentId}/keys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create an agent API key — raw key shown ONCE (admin only) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    agentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        label: string;
                        expiresInDays?: number;
                    };
                };
            };
            responses: {
                /** @description Key created (rawKey returned ONCE) */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            keyId: string;
                            keyPrefix: string;
                            /** @description Shown once; never stored in plaintext. */
                            rawKey: string;
                            label: string;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            expiresAt?: string | null;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/agents/{agentId}/keys/{keyId}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Revoke an agent API key immediately (admin only) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    agentId: string;
                    keyId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Key revoked */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Agent"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/chat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Ask RAG security assistant with cited findings (developer+) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        question: string;
                        serverId?: string;
                        conversationId?: string;
                    };
                };
            };
            responses: {
                /** @description Grounded answer with clickable citations */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AssistantResponse"];
                    };
                };
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/llm/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get LLM model registry, health, circuit breakers, locked models, and switch history (admin only) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Current LLM registry state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LlmRegistryState"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                403: components["responses"]["Forbidden"];
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/llm/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Run catalog check and/or live task verification test suite (admin only) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        task?: "explain" | "assistant";
                        model?: string;
                        /** @default false */
                        runCatalogCheck?: boolean;
                    };
                };
            };
            responses: {
                /** @description Test results and updated registry state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LlmTestResponse"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                403: components["responses"]["Forbidden"];
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/llm/pin": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Pin or unpin a model for a task (admin only) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        task: "explain" | "assistant";
                        model: string | null;
                        reason?: string;
                    };
                };
            };
            responses: {
                /** @description Updated registry state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LlmRegistryState"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                403: components["responses"]["Forbidden"];
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/llm/rollback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Roll back a task to its previous or specified model (admin only) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        task: "explain" | "assistant";
                        targetModel?: string;
                        reason?: string;
                    };
                };
            };
            responses: {
                /** @description Updated registry state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LlmRegistryState"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                403: components["responses"]["Forbidden"];
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/llm/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Toggle automatic LLM model switching (admin only) */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        autoSwitchEnabled: boolean;
                    };
                };
            };
            responses: {
                /** @description Updated registry state */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LlmRegistryState"];
                    };
                };
                401: components["responses"]["Unauthorized"];
                403: components["responses"]["Forbidden"];
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        trace?: never;
    };
    "/api/v1/internal/llm/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Ingest LLM switch/health events from services/ai (INTERNAL_SERVICE_TOKEN bearer auth) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        events: components["schemas"]["LlmSwitchEvent"][];
                    };
                };
            };
            responses: {
                /** @description Ingestion summary */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            ingested: number;
                            duplicates: number;
                        };
                    };
                };
                401: components["responses"]["Unauthorized"];
                503: components["responses"]["ServiceUnavailable"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
};
export type webhooks = Record<string, never>;
export type components = {
    schemas: {
        /** @enum {string} */
        Role: "admin" | "reviewer" | "developer";
        /** @enum {string} */
        ServerStatus: "pending_scan" | "scanning" | "quarantined" | "pending_review" | "approved" | "rejected" | "revoked" | "drift_detected" | "archived";
        /** @enum {string} */
        Severity: "info" | "low" | "medium" | "high" | "critical";
        /** @enum {string} */
        Capability: "read" | "write" | "network" | "destructive";
        /** @enum {string} */
        RiskTier: "safe" | "low" | "medium" | "high" | "critical";
        /** @enum {string} */
        Decision: "allow" | "block" | "needs_approval";
        /** @enum {string} */
        ApprovalStatus: "pending" | "approved" | "denied" | "expired";
        /** @enum {string} */
        ScanStatus: "queued" | "running" | "completed" | "failed" | "cancelled";
        /** @enum {string} */
        TransportType: "stdio" | "streamable_http";
        /** @enum {string} */
        OwaspLlmCategory: "LLM01:2025" | "LLM02:2025" | "LLM03:2025" | "LLM04:2025" | "LLM05:2025" | "LLM06:2025" | "LLM07:2025" | "LLM08:2025" | "LLM09:2025" | "LLM10:2025";
        /** @enum {string} */
        FindingCategory: "sast" | "dependency_vuln" | "container_vuln" | "secret" | "capability" | "poisoning" | "typosquat" | "shadowing" | "sandbox_behavior" | "drift" | "injection";
        ErrorResponse: {
            error: {
                code: string;
                message: string;
                details?: {
                    [key: string]: unknown;
                };
                requestId: string;
            };
        };
        PaginatedMeta: {
            page: number;
            limit: number;
            total: number;
            totalPages: number;
        };
        HealthResponse: {
            /** @enum {string} */
            status: "ok" | "degraded" | "error";
            service: string;
            version?: string;
            checks?: {
                [key: string]: string;
            };
            /** Format: date-time */
            timestamp: string;
        };
        User: {
            id: string;
            firebaseUid: string;
            /** Format: email */
            email: string;
            emailVerified: boolean;
            displayName?: string | null;
            photoUrl?: string | null;
            role: components["schemas"]["Role"];
            authProviders?: string[];
            /** Format: date-time */
            lastLoginAt?: string | null;
            /** Format: date-time */
            createdAt?: string;
        };
        Server: {
            id: string;
            slug: string;
            name: string;
            description: string;
            /** @enum {string} */
            sourceType: "git" | "manifest" | "demo" | "local_registry";
            sourceUrl?: string | null;
            transport: components["schemas"]["TransportType"];
            upstreamUrl?: string | null;
            status: components["schemas"]["ServerStatus"];
            currentVersionId?: string | null;
            approvedVersionId?: string | null;
            approvedBundleHash?: string | null;
            riskScore: number;
            riskTier: components["schemas"]["RiskTier"];
            capabilities: components["schemas"]["Capability"][];
            tags: string[];
            clusterId?: string | null;
            revokedReason?: string | null;
            similarityScore?: number | null;
            /** Format: date-time */
            lastScannedAt?: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            updatedAt?: string;
        };
        ServerImportRequest: {
            name: string;
            slug?: string;
            description?: string;
            /** @enum {string} */
            sourceType: "git" | "manifest";
            /** Format: uri */
            sourceUrl?: string;
            /** @default 1.0.0 */
            version: string;
            transport: components["schemas"]["TransportType"];
            /** Format: uri */
            upstreamUrl?: string;
            tags?: string[];
            manifest?: {
                [key: string]: unknown;
            };
        };
        RiskBreakdownItem: {
            findingId: string;
            title: string;
            category: components["schemas"]["FindingCategory"];
            severity: components["schemas"]["Severity"];
            points: number;
            owaspLlm?: components["schemas"]["OwaspLlmCategory"];
        };
        ServerVersion: {
            id: string;
            serverId: string;
            version: string;
            gitCommit?: string | null;
            bundleHash?: string | null;
            status: components["schemas"]["ServerStatus"];
            riskScore: number;
            riskTier: components["schemas"]["RiskTier"];
            riskBreakdown?: components["schemas"]["RiskBreakdownItem"][];
            permissionManifest?: {
                shellExec?: boolean;
                fileAccess?: string[];
                networkEgress?: string[];
                secretAccess?: string[];
                capabilities?: components["schemas"]["Capability"][];
            };
            reviewNote?: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        VersionDiff: {
            serverId: string;
            baseVersionId: string | null;
            targetVersionId: string;
            addedTools: components["schemas"]["ToolDefinition"][];
            removedTools: components["schemas"]["ToolDefinition"][];
            modifiedTools: {
                name: string;
                oldHash: string;
                newHash: string;
                oldDescription?: string;
                newDescription?: string;
                changedFields: string[];
            }[];
            capabilitiesChanged?: boolean;
            approvalRevoked: boolean;
        };
        ToolDefinition: {
            id: string;
            serverId: string;
            versionId: string;
            name: string;
            description: string;
            inputSchema: {
                [key: string]: unknown;
            };
            outputSchema?: {
                [key: string]: unknown;
            } | null;
            toolHash: string;
            capabilities: components["schemas"]["Capability"][];
            poisonScore?: number | null;
            /** @enum {string|null} */
            poisonLabel?: "benign" | "suspicious" | "malicious" | null;
            hasHiddenChars: boolean;
            hiddenCharCount?: number;
        };
        Scan: {
            id: string;
            serverId: string;
            versionId: string;
            /** @enum {string} */
            scanType: "static" | "sandbox" | "diff" | "full";
            status: components["schemas"]["ScanStatus"];
            progress: number;
            stage?: string | null;
            scannerResults?: {
                scanner: string;
                /** @enum {string} */
                status: "ok" | "skipped" | "error";
                durationMs: number;
                findingCount: number;
                version?: string | null;
                error?: string | null;
            }[];
            sandboxTimeline?: {
                /** Format: date-time */
                ts: string;
                event: string;
                detail: string;
                blocked?: boolean;
            }[];
            sinkholeHits?: {
                /** Format: date-time */
                ts?: string;
                method?: string;
                url?: string;
                matchedCanary?: string | null;
            }[];
            riskScore?: number | null;
            riskTier?: components["schemas"]["RiskTier"];
            error?: string | null;
            /** Format: date-time */
            startedAt?: string | null;
            /** Format: date-time */
            completedAt?: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        Finding: {
            id: string;
            scanId?: string | null;
            serverId: string;
            versionId?: string | null;
            toolName?: string | null;
            scanner: string;
            ruleId: string;
            category: components["schemas"]["FindingCategory"];
            severity: components["schemas"]["Severity"];
            title: string;
            description: string;
            file?: string | null;
            line?: number | null;
            evidence?: string | null;
            hiddenChars?: {
                codePoint: string;
                name: string;
                index: number;
            }[];
            owaspLlm: components["schemas"]["OwaspLlmCategory"][];
            cveIds?: string[];
            riskPoints: number;
            aiExplanation?: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        PolicyConditions: {
            agentIds?: string[];
            agentTags?: string[];
            agentNamePattern?: string;
            serverIds?: string[];
            serverSlugs?: string[];
            toolNamePattern?: string;
            capabilitiesAny?: components["schemas"]["Capability"][];
            capabilitiesAll?: components["schemas"]["Capability"][];
            capabilitiesMax?: components["schemas"]["Capability"][];
            riskTiers?: components["schemas"]["RiskTier"][];
            argumentPatterns?: {
                path?: string;
                regex: string;
                negate?: boolean;
            }[];
        };
        PolicyInput: {
            ruleId?: string;
            name: string;
            description: string;
            /** @default true */
            enabled: boolean;
            priority: number;
            effect: components["schemas"]["Decision"];
            conditions: components["schemas"]["PolicyConditions"];
        };
        Policy: components["schemas"]["PolicyInput"] & {
            id: string;
            isSystem: boolean;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            updatedAt?: string;
        };
        PolicyTestRequest: {
            agentId?: string;
            agentName: string;
            agentTags?: string[];
            serverId?: string;
            serverSlug: string;
            toolName: string;
            capabilities: components["schemas"]["Capability"][];
            riskTier: components["schemas"]["RiskTier"];
            arguments?: {
                [key: string]: unknown;
            };
        };
        PolicyDecision: {
            decision: components["schemas"]["Decision"];
            ruleId: string;
            ruleName: string;
            reason: string;
            matchedRules?: {
                ruleId?: string;
                effect?: components["schemas"]["Decision"];
                priority?: number;
            }[];
        };
        ApprovalRequest: {
            id: string;
            traceId: string;
            agentId: string;
            serverId: string;
            versionId?: string;
            toolName: string;
            toolHash?: string;
            sanitizedArgs?: {
                [key: string]: unknown;
            };
            ruleId: string;
            reason: string;
            riskTier: components["schemas"]["RiskTier"];
            capabilities: components["schemas"]["Capability"][];
            anomalyScore?: number | null;
            status: components["schemas"]["ApprovalStatus"];
            /** Format: date-time */
            requestedAt: string;
            /** Format: date-time */
            expiresAt: string;
            resolvedBy?: string | null;
            /** Format: date-time */
            resolvedAt?: string | null;
            resolutionNote?: string | null;
        };
        Alert: {
            id: string;
            type: string;
            severity: components["schemas"]["Severity"];
            title: string;
            message: string;
            serverId?: string | null;
            agentId?: string | null;
            traceId?: string | null;
            /** @enum {string} */
            status: "open" | "acknowledged" | "resolved";
            /** Format: date-time */
            createdAt: string;
        };
        AuditEntry: {
            id: string;
            sequence: number;
            /** Format: date-time */
            timestamp: string;
            /** @enum {string} */
            actorType: "user" | "agent" | "system" | "proxy" | "worker";
            actorId: string;
            actorLabel?: string | null;
            action: string;
            resourceType: string;
            resourceId: string;
            traceId?: string | null;
            metadata?: {
                [key: string]: unknown;
            };
            prevHash: string;
            entryHash: string;
        };
        ToolCallTrace: {
            id: string;
            traceId: string;
            agentId: string;
            agentName: string;
            serverId?: string | null;
            serverSlug?: string | null;
            toolName: string;
            hashMatched: boolean;
            decision: components["schemas"]["Decision"];
            ruleId: string;
            ruleName: string;
            reason: string;
            capabilities?: components["schemas"]["Capability"][];
            riskTier?: components["schemas"]["RiskTier"];
            anomalyScore?: number | null;
            injectionDetected?: boolean;
            secretsRedacted?: boolean;
            sanitizedArgs?: {
                [key: string]: unknown;
            };
            resultSummary?: string | null;
            latencyMs: number;
            /** @enum {string} */
            status: "ok" | "blocked" | "error" | "timeout";
            /** Format: date-time */
            createdAt: string;
        };
        Agent: {
            id: string;
            name: string;
            description?: string | null;
            tags: string[];
            rateLimitPerMin: number;
            enabled: boolean;
            apiKeys: {
                keyId: string;
                label: string;
                keyPrefix: string;
                revoked: boolean;
                /** Format: date-time */
                lastUsedAt?: string | null;
                /** Format: date-time */
                expiresAt?: string | null;
                /** Format: date-time */
                createdAt: string;
            }[];
            /** Format: date-time */
            createdAt: string;
        };
        DashboardSummary: {
            serversByRiskTier: {
                [key: string]: number;
            };
            totalServers?: number;
            approvedServers?: number;
            pendingApprovals: number;
            openDriftAlerts: number;
            blockedCallsTotal?: number;
            blockedCallsSeries: {
                bucket: string;
                allowed: number;
                blocked: number;
                needsApproval: number;
            }[];
            owaspDistribution: {
                category: components["schemas"]["OwaspLlmCategory"];
                count: number;
            }[];
        };
        PermissionGraph: {
            nodes: {
                id: string;
                /** @enum {string} */
                type: "agent" | "server" | "tool";
                label: string;
                data: {
                    [key: string]: unknown;
                };
            }[];
            edges: {
                id: string;
                source: string;
                target: string;
                decision: components["schemas"]["Decision"];
                ruleId: string;
                reason?: string;
            }[];
        };
        AssistantResponse: {
            answer: string;
            citations: {
                id: string;
                /** @enum {string} */
                type: "finding" | "cve" | "server" | "doc";
                label: string;
                url?: string | null;
            }[];
            evidenceComplete: boolean;
            missingEvidenceNote?: string | null;
            modelUsed: string;
        };
        LlmTestCheck: {
            /** @enum {string} */
            name: "json_validity" | "citation_grounding" | "prompt_injection_resistance" | "latency";
            passed: boolean;
            latencyMs: number;
            detail: string;
        };
        LlmTestResult: {
            model: string;
            /** @enum {string} */
            task?: "explain" | "assistant";
            passed: boolean;
            /** Format: date-time */
            checkedAt: string;
            latencyMs: number;
            error?: string | null;
            /** @enum {string|null} */
            errorKind?: "retired" | "rate_limit" | "timeout" | "outage" | "auth_error" | "invalid_output" | "non_chat" | "unknown" | null;
            checks: components["schemas"]["LlmTestCheck"][];
        };
        LlmTaskState: {
            /** @enum {string} */
            task: "explain" | "assistant";
            displayName: string;
            requirements: {
                minContext: number;
                requireJson: boolean;
                requireChat: boolean;
                latencyLimitMs: number;
            };
            allowlist: string[];
            activeModel: string | null;
            effectiveModel: string | null;
            preferredModel: string | null;
            previousModel: string | null;
            pinnedModel: string | null;
            fallbackActive: boolean;
            /** @enum {string} */
            status: "healthy" | "fallback" | "degraded" | "unavailable";
            lastError: string | null;
            /** Format: date-time */
            lastCheckedAt: string | null;
            /** Format: date-time */
            lastSwitchedAt: string | null;
        };
        LlmProviderHealth: {
            /** @enum {string} */
            provider: "nvidia" | "groq";
            configured: boolean;
            /** @enum {string} */
            catalogStatus: "ok" | "auth_error" | "error" | "unconfigured";
            modelCount: number;
            /** Format: date-time */
            lastCheckedAt: string | null;
            lastError: string | null;
        };
        LlmModelRecord: {
            id: string;
            /** @enum {string} */
            provider: "nvidia" | "groq";
            model: string;
            /** @enum {string} */
            source: "allowlist" | "discovered";
            chatCapable: boolean;
            skipReason?: string | null;
            contextLength?: number | null;
            inCatalog: boolean;
            /** @enum {string} */
            lifecycleStatus: "active" | "deprecated" | "retired" | "unknown";
            /** @enum {string} */
            circuitState: "closed" | "open" | "half_open";
            consecutiveFailures: number;
            /** @enum {string|null} */
            lastErrorKind?: "retired" | "rate_limit" | "timeout" | "outage" | "auth_error" | "invalid_output" | "non_chat" | "unknown" | null;
            lastError?: string | null;
            /** Format: date-time */
            lastCheckedAt?: string | null;
            lastLatencyMs?: number | null;
            /** Format: date-time */
            openUntil?: string | null;
            lastTestResult?: components["schemas"]["LlmTestResult"];
        };
        LlmSwitchEvent: {
            eventId: string;
            /** Format: date-time */
            timestamp: string;
            /** @enum {string} */
            task: "explain" | "assistant" | "system";
            /** @enum {string} */
            trigger: "startup_check" | "daily_check" | "runtime_detected" | "admin_pin" | "admin_unpin" | "admin_rollback" | "admin_test" | "admin_settings";
            /** @enum {string} */
            eventType: "model_switched" | "model_switch_failed" | "pinned_model_retired" | "model_pinned" | "model_unpinned" | "model_rolled_back" | "auto_switch_toggled" | "model_tested";
            oldModel?: string | null;
            newModel?: string | null;
            reason: string;
            actorLabel?: string | null;
            testResults?: components["schemas"]["LlmTestResult"];
        };
        LlmRegistryState: {
            autoSwitchEnabled: boolean;
            allowDiscovery: boolean;
            checkIntervalSeconds: number;
            /** Format: date-time */
            lastCatalogCheckAt: string | null;
            /** Format: date-time */
            nextCatalogCheckAt: string | null;
            lockedModels: {
                embedding: {
                    model: string;
                    dim: number;
                    autoSwitchAllowed: boolean;
                    reason: string;
                };
                classifier: {
                    modelPath: string;
                    /** @enum {string} */
                    mode: "distilbert" | "baseline";
                    autoSwitchAllowed: boolean;
                    reason: string;
                };
            };
            providers: components["schemas"]["LlmProviderHealth"][];
            tasks: components["schemas"]["LlmTaskState"][];
            models: components["schemas"]["LlmModelRecord"][];
            history: components["schemas"]["LlmSwitchEvent"][];
            emailConfigured?: boolean;
            adminEmailConfigured?: boolean;
        };
        LlmTestResponse: {
            registry: components["schemas"]["LlmRegistryState"];
            testResults: components["schemas"]["LlmTestResult"][];
        };
    };
    responses: {
        /** @description Validation or SSRF rejection error */
        BadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Missing or invalid credentials */
        Unauthorized: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Insufficient RBAC role */
        Forbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Resource state conflict (e.g. already resolved or expired) */
        Conflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Resource not found */
        NotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Rate limit or cooldown exceeded */
        RateLimited: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Dependent service unavailable */
        ServiceUnavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
    };
    parameters: {
        Page: number;
        Limit: number;
        ServerId: string;
    };
    requestBodies: never;
    headers: never;
    pathItems: never;
};
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
