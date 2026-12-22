import { z } from "zod";

export const QUEUE_NAMES = {
  STATIC: "scan.static",
  SANDBOX: "scan.sandbox",
  DIFF: "scan.diff",
} as const;

export const StaticScanJobSchema = z.object({
  scanId: z.string().min(1),
  serverId: z.string().min(1),
  versionId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  sourceType: z.enum(["git", "manifest", "demo", "local_registry"]),
  sourceRef: z.string().min(1),
  gitCommit: z.string().optional(),
  chainSandbox: z.boolean(),
  chainDiff: z.boolean(),
  baseVersionId: z.string().optional(),
  triggeredBy: z.string().min(1),
});
export type StaticScanJob = z.infer<typeof StaticScanJobSchema>;

export const SandboxScanJobSchema = z.object({
  scanId: z.string().min(1),
  serverId: z.string().min(1),
  versionId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  imageRef: z.string().min(1),
  command: z.array(z.string().min(1)).min(1),
  envKeys: z.array(z.string()).default([]),
  tools: z
    .array(
      z.object({
        name: z.string().min(1),
        inputSchema: z.record(z.string(), z.unknown()),
      }),
    )
    .default([]),
  maxFuzzCalls: z.number().int().min(1).max(50).optional(),
  triggeredBy: z.string().min(1),
});
export type SandboxScanJob = z.infer<typeof SandboxScanJobSchema>;

export const DiffScanJobSchema = z.object({
  scanId: z.string().min(1),
  serverId: z.string().min(1),
  baseVersionId: z.string().min(1),
  targetVersionId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  triggeredBy: z.string().min(1),
});
export type DiffScanJob = z.infer<typeof DiffScanJobSchema>;
