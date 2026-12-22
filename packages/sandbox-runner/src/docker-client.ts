import http from "node:http";
import https from "node:https";
import type { Duplex } from "node:stream";
import { PassThrough } from "node:stream";

export type DockerConnectionConfig =
  | { kind: "socket"; socketPath: string }
  | { kind: "http"; protocol: "http:" | "https:"; hostname: string; port: number };

export interface DockerHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface DockerAttachResult {
  socket: Duplex;
  stdout: PassThrough;
  stderr: PassThrough;
  close(): void;
}

/**
 * Parses DOCKER_HOST or selects the platform default Docker Engine endpoint.
 * Supports unix://, npipe://, tcp://, http://, https://, and raw socket paths.
 */
export function resolveDockerConnection(dockerHost?: string): DockerConnectionConfig {
  const raw = (dockerHost ?? process.env.DOCKER_HOST ?? "").trim();
  if (!raw) {
    if (process.platform === "win32") {
      return { kind: "socket", socketPath: "\\\\.\\pipe\\docker_engine" };
    }
    return { kind: "socket", socketPath: "/var/run/docker.sock" };
  }

  if (raw.startsWith("unix://")) {
    return { kind: "socket", socketPath: raw.slice("unix://".length) };
  }
  if (raw.startsWith("npipe://")) {
    const stripped = raw.slice("npipe://".length).replaceAll("/", "\\");
    return {
      kind: "socket",
      socketPath: stripped.startsWith("\\\\.\\")
        ? stripped
        : `\\\\.\\${stripped.replace(/^\\+/, "")}`,
    };
  }
  if (raw.startsWith("tcp://") || raw.startsWith("http://") || raw.startsWith("https://")) {
    const normalized = raw.startsWith("tcp://") ? `http://${raw.slice("tcp://".length)}` : raw;
    const url = new URL(normalized);
    const protocol = url.protocol === "https:" ? "https:" : "http:";
    const defaultPort = protocol === "https:" ? 2376 : 2375;
    return {
      kind: "http",
      protocol,
      hostname: url.hostname,
      port: url.port ? Number(url.port) : defaultPort,
    };
  }
  return { kind: "socket", socketPath: raw };
}

/**
 * Demultiplexes Docker's non-TTY multiplexed stream format:
 *   header = [streamType (1B), 0, 0, 0, payloadSize (4B big-endian)]
 *   streamType: 0 = stdin, 1 = stdout, 2 = stderr
 */
export function createDockerDemuxer(
  stdout: PassThrough,
  stderr: PassThrough,
): {
  push(chunk: Buffer): void;
  end(): void;
} {
  let buffer: Buffer = Buffer.alloc(0);

  return {
    push(chunk: Buffer): void {
      if (chunk.length === 0) return;
      buffer = buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([buffer, chunk]);

      while (buffer.length >= 8) {
        const streamType = buffer[0];
        const size = buffer.readUInt32BE(4);
        if (buffer.length < 8 + size) {
          break;
        }
        const payload = buffer.subarray(8, 8 + size);
        buffer = buffer.subarray(8 + size);
        if (streamType === 1) {
          stdout.write(payload);
        } else if (streamType === 2) {
          stderr.write(payload);
        }
      }
    },
    end(): void {
      if (buffer.length > 0) {
        // Unexpected trailing bytes (e.g. daemon error message); emit on stderr.
        stderr.write(buffer);
        buffer = Buffer.alloc(0);
      }
      stdout.end();
      stderr.end();
    },
  };
}

export class DockerApiError extends Error {
  public readonly statusCode: number;
  public readonly responseBody: string;

  constructor(message: string, statusCode: number, responseBody: string) {
    super(message);
    this.name = "DockerApiError";
    this.statusCode = statusCode;
    this.responseBody = responseBody;
  }
}

/**
 * Minimal zero-dependency Docker Engine HTTP API client.
 * Never spawns a shell or interpolates untrusted strings into command lines.
 */
export class DockerEngineClient {
  private readonly config: DockerConnectionConfig;
  private readonly apiVersion: string;

  constructor(options?: { dockerHost?: string; apiVersion?: string }) {
    this.config = resolveDockerConnection(options?.dockerHost);
    this.apiVersion = options?.apiVersion ?? "v1.43";
  }

  public get connection(): DockerConnectionConfig {
    return this.config;
  }

  private requestOptions(
    method: string,
    apiPath: string,
    headers?: Record<string, string>,
  ): http.RequestOptions {
    const fullPath = apiPath.startsWith("/v") ? apiPath : `/${this.apiVersion}${apiPath}`;
    const baseHeaders: Record<string, string> = {
      Host: "docker",
      ...headers,
    };
    if (this.config.kind === "socket") {
      return {
        socketPath: this.config.socketPath,
        method,
        path: fullPath,
        headers: baseHeaders,
      };
    }
    return {
      hostname: this.config.hostname,
      port: this.config.port,
      method,
      path: fullPath,
      headers: baseHeaders,
    };
  }

  public request(
    method: string,
    apiPath: string,
    body?: unknown,
    timeoutMs = 15_000,
  ): Promise<DockerHttpResponse> {
    return new Promise((resolve, reject) => {
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const headers: Record<string, string> = {};
      if (payload !== undefined) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = String(Buffer.byteLength(payload, "utf8"));
      }

      const opts = this.requestOptions(method, apiPath, headers);
      const transport =
        this.config.kind === "http" && this.config.protocol === "https:" ? https : http;
      const req = transport.request(opts, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(
          new Error(`Docker API request timed out after ${timeoutMs}ms: ${method} ${apiPath}`),
        );
      });
      req.on("error", reject);

      if (payload !== undefined) {
        req.write(payload);
      }
      req.end();
    });
  }

  public async json<T>(
    method: string,
    apiPath: string,
    body?: unknown,
    timeoutMs = 15_000,
  ): Promise<T> {
    const res = await this.request(method, apiPath, body, timeoutMs);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new DockerApiError(
        `Docker API ${method} ${apiPath} failed with HTTP ${res.statusCode}: ${res.body.slice(0, 500)}`,
        res.statusCode,
        res.body,
      );
    }
    return (res.body ? JSON.parse(res.body) : {}) as T;
  }

  public attachContainer(containerId: string): Promise<DockerAttachResult> {
    return new Promise((resolve, reject) => {
      const apiPath = `/containers/${encodeURIComponent(containerId)}/attach?stream=1&stdin=1&stdout=1&stderr=1`;
      const opts = this.requestOptions("POST", apiPath, {
        Connection: "Upgrade",
        Upgrade: "tcp",
      });
      const transport =
        this.config.kind === "http" && this.config.protocol === "https:" ? https : http;
      const req = transport.request(opts);

      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const demux = createDockerDemuxer(stdout, stderr);
      let settled = false;

      req.on("upgrade", (_res, socket, head) => {
        settled = true;
        if (head.length > 0) {
          demux.push(head);
        }
        socket.on("data", (chunk: Buffer) => demux.push(chunk));
        socket.on("end", () => demux.end());
        socket.on("error", (err) => {
          stdout.destroy(err);
          stderr.destroy(err);
        });
        resolve({
          socket,
          stdout,
          stderr,
          close: () => {
            if (!socket.destroyed) {
              socket.end();
              socket.destroy();
            }
          },
        });
      });

      req.on("response", (res) => {
        if (settled) return;
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          settled = true;
          const body = Buffer.concat(chunks).toString("utf8");
          reject(
            new DockerApiError(
              `Docker attach failed with HTTP ${res.statusCode}: ${body.slice(0, 500)}`,
              res.statusCode ?? 0,
              body,
            ),
          );
        });
      });

      req.on("error", (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      req.end();
    });
  }
}
