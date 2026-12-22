import { randomUUID } from "node:crypto";
import type { SandboxRunner } from "@mcphub/sandbox-runner";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ProxyConfig } from "../config.js";
import type { ApprovedServerRecord, ApprovedVersionRecord } from "../store.js";
import { SandboxStdioClientTransport } from "./sandbox-transport.js";

export interface UpstreamMcpClient {
  listTools(): Promise<Tool[]>;
  callTool(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<CallToolResult>;
  close(): Promise<void>;
}

export type UpstreamClientFactory = (
  server: ApprovedServerRecord,
  version: ApprovedVersionRecord,
) => Promise<UpstreamMcpClient>;

export class UpstreamUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpstreamUnavailableError";
  }
}

function getSandboxImage(version: ApprovedVersionRecord, config: ProxyConfig): string | null {
  const manifestImage = version.manifest?.sandboxImage;
  if (typeof manifestImage === "string" && manifestImage.trim().length > 0) {
    return manifestImage.trim();
  }
  return config.sandboxDefaultImage ?? null;
}

/**
 * Connects to an approved upstream MCP server using the official MCP SDK.
 * - `streamable_http`: uses StreamableHTTPClientTransport.
 * - `stdio`: executes ONLY inside a hardened SandboxRunner container.
 */
export function createDefaultUpstreamClientFactory(
  config: ProxyConfig,
  sandboxRunner?: SandboxRunner,
): UpstreamClientFactory {
  return async (
    server: ApprovedServerRecord,
    version: ApprovedVersionRecord,
  ): Promise<UpstreamMcpClient> => {
    const client = new Client(
      { name: "mcphub-proxy", version: "0.1.0" },
      { capabilities: {} },
    );

    if (server.transport === "streamable_http") {
      if (!server.upstreamUrl) {
        throw new UpstreamUnavailableError(
          `Approved HTTP server "${server.slug}" has no upstreamUrl configured.`,
        );
      }
      const url = new URL(server.upstreamUrl);
      const transport = new StreamableHTTPClientTransport(url);
      await client.connect(transport);
    } else if (server.transport === "stdio") {
      if (!sandboxRunner) {
        throw new UpstreamUnavailableError(
          `Refusing to execute stdio server "${server.slug}" directly on host: SandboxRunner is not configured.`,
        );
      }
      const image = getSandboxImage(version, config);
      if (!image) {
        throw new UpstreamUnavailableError(
          `No sandbox OCI image configured for stdio server "${server.slug}"; failing closed.`,
        );
      }
      if (!version.command) {
        throw new UpstreamUnavailableError(
          `No entrypoint command configured for stdio server "${server.slug}"; failing closed.`,
        );
      }

      const transport = new SandboxStdioClientTransport(sandboxRunner, {
        runId: `proxy-${server.slug}-${randomUUID().slice(0, 8)}`,
        purpose: "proxy",
        image,
        command: [version.command, ...(version.args ?? [])],
        envKeys: version.envKeys ?? [],
        networkMode: config.sinkholeUrl ? "sinkhole_only" : "none",
        sinkholeUrl: config.sinkholeUrl,
        labels: {
          "mcphub.purpose": "proxy",
          "mcphub.serverSlug": server.slug,
          "mcphub.versionId": version.id,
        },
      });
      await client.connect(transport);
    } else {
      throw new UpstreamUnavailableError(`Unsupported server transport: ${String(server.transport)}`);
    }

    return {
      async listTools(): Promise<Tool[]> {
        const res = await client.listTools();
        return res.tools ?? [];
      },
      async callTool(
        name: string,
        args: Record<string, unknown>,
        timeoutMs: number,
      ): Promise<CallToolResult> {
        const res = await client.callTool(
          { name, arguments: args },
          undefined,
          { timeout: timeoutMs },
        );
        return res as CallToolResult;
      },
      async close(): Promise<void> {
        await client.close().catch(() => {});
      },
    };
  };
}
