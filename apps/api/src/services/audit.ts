import { appendAuditLog, type AppendAuditInput } from "@mcphub/db";
import type { Logger } from "../config/logger.js";
import { redactMetadata } from "../config/logger.js";

export async function safeAppendAuditLog(logger: Logger, input: AppendAuditInput): Promise<boolean> {
  try {
    await appendAuditLog({
      ...input,
      metadata: redactMetadata(input.metadata),
    });
    return true;
  } catch (err) {
    logger.error("audit_log_append_failed", {
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      error: err,
    });
    return false;
  }
}
