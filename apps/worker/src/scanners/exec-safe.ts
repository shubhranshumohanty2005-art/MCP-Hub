import { spawn } from "node:child_process";

export interface SafeExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  notFound: boolean;
  errorMessage?: string;
}

/**
 * Executes an external scanner CLI binary safely using argv arrays only (`shell: false`).
 * Never passes user-controlled shell strings.
 */
export function execFileSafe(
  binary: string,
  args: string[],
  options?: { cwd?: string; timeoutMs?: number; maxBufferBytes?: number },
): Promise<SafeExecResult> {
  const timeoutMs = options?.timeoutMs ?? 90_000;
  const maxBuffer = options?.maxBufferBytes ?? 16 * 1024 * 1024;

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;

    const finish = (result: SafeExecResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let child;
    try {
      child = spawn(binary, args, {
        cwd: options?.cwd,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      finish({
        exitCode: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        notFound: e.code === "ENOENT",
        errorMessage: e.message,
      });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdoutBytes < maxBuffer) {
        stdout += chunk.toString("utf8");
        stdoutBytes += chunk.length;
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBytes < maxBuffer) {
        stderr += chunk.toString("utf8");
        stderrBytes += chunk.length;
      }
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      finish({
        exitCode: null,
        stdout,
        stderr,
        timedOut: false,
        notFound: err.code === "ENOENT",
        errorMessage: err.message,
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      finish({
        exitCode: code,
        stdout,
        stderr,
        timedOut,
        notFound: false,
      });
    });
  });
}
