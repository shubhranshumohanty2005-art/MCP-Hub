import type { SandboxRunner, SandboxSpec, SandboxStdioSession } from "@mcphub/sandbox-runner";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

/**
 * MCP Client Transport that runs an untrusted upstream `stdio` MCP server
 * strictly inside a hardened Docker container via `SandboxRunner.spawnStdio`.
 *
 * NEVER spawns child processes directly on the proxy host.
 */
export class SandboxStdioClientTransport implements Transport {
  private readonly runner: SandboxRunner;
  private readonly spec: SandboxSpec;
  private readonly readBuffer = new ReadBuffer();
  private session: SandboxStdioSession | null = null;
  private started = false;
  private closed = false;

  public onclose?: (() => void) | undefined;
  public onerror?: ((error: Error) => void) | undefined;
  public onmessage?: (<T extends JSONRPCMessage>(message: T) => void) | undefined;

  constructor(runner: SandboxRunner, spec: SandboxSpec) {
    this.runner = runner;
    this.spec = spec;
  }

  public async start(): Promise<void> {
    if (this.started) {
      throw new Error("SandboxStdioClientTransport already started");
    }
    this.started = true;

    const session = await this.runner.spawnStdio(this.spec);
    this.session = session;

    session.stdout.on("data", (chunk: Buffer | string) => {
      try {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        this.readBuffer.append(buf);
        let message: JSONRPCMessage | null;
        while ((message = this.readBuffer.readMessage()) !== null) {
          this.onmessage?.(message);
        }
      } catch (err: unknown) {
        this.onerror?.(err instanceof Error ? err : new Error(String(err)));
      }
    });

    session.stdout.on("error", (err: Error) => {
      this.onerror?.(err);
    });

    session.stdout.on("end", () => {
      if (!this.closed) {
        void this.close();
      }
    });

    session.stderr.on("data", () => {
      // Drained to prevent pipe backpressure; untrusted stderr is not forwarded directly.
    });
  }

  public async send(message: JSONRPCMessage): Promise<void> {
    if (!this.session || this.closed) {
      throw new Error("SandboxStdioClientTransport is not connected");
    }
    const serialized = serializeMessage(message);
    await new Promise<void>((resolve, reject) => {
      this.session!.stdin.write(serialized, "utf8", (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.readBuffer.clear();
    const session = this.session;
    this.session = null;
    if (session) {
      try {
        await session.close();
      } finally {
        await this.runner.destroy(session.handle).catch(() => {});
      }
    }
    this.onclose?.();
  }
}
