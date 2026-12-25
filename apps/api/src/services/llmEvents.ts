import { AlertModel, LlmModelEventModel } from "@mcphub/db";
import type {
  LlmEventType,
  LlmModelChangedPayload,
  LlmSwitchEvent,
  LlmTestResult,
  Severity,
} from "@mcphub/shared";
import { redactValue } from "../config/logger.js";
import type { AppDeps } from "../types/context.js";
import { safeAppendAuditLog } from "./audit.js";

export interface IngestLlmEventsResult {
  ingested: number;
  duplicates: number;
}

const AUDIT_ACTION_BY_EVENT: Record<LlmEventType, string> = {
  model_switched: "llm.model_switched",
  model_switch_failed: "llm.model_switch_failed",
  pinned_model_retired: "llm.pinned_model_retired",
  model_pinned: "llm.model_pinned",
  model_unpinned: "llm.model_unpinned",
  model_rolled_back: "llm.model_rolled_back",
  auto_switch_toggled: "llm.auto_switch_toggled",
  model_tested: "llm.model_tested",
};

const ALERT_SEVERITY_BY_EVENT: Partial<Record<LlmEventType, Severity>> = {
  model_switch_failed: "high",
  pinned_model_retired: "high",
  model_switched: "medium",
  model_pinned: "info",
  model_unpinned: "info",
  model_rolled_back: "info",
  auto_switch_toggled: "info",
};

const EVENT_TITLE: Record<LlmEventType, string> = {
  model_switched: "LLM model switched",
  model_switch_failed: "LLM model switch failed",
  pinned_model_retired: "Pinned LLM model retired",
  model_pinned: "LLM model pinned",
  model_unpinned: "LLM model unpinned",
  model_rolled_back: "LLM model rolled back",
  auto_switch_toggled: "LLM auto-switching toggled",
  model_tested: "LLM model tested",
};

const EMAIL_REQUIRED_EVENTS = new Set<LlmEventType>([
  "model_switched",
  "model_switch_failed",
  "pinned_model_retired",
]);

const SECRET_SCRUB_PATTERNS: RegExp[] = [
  /gsk_[A-Za-z0-9_-]+/g,
  /nvapi-[A-Za-z0-9_-]+/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
];

function scrubText(value: string): string {
  let out = String(redactValue(value));
  for (const pattern of SECRET_SCRUB_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatTestSummaryText(testResults?: LlmTestResult | null): string {
  if (!testResults) return "No verification test results attached.";
  const status = testResults.passed ? "PASSED" : "FAILED";
  const lines = [
    `Verification test: ${status} (${testResults.model}, ${Math.round(testResults.latencyMs)} ms)`,
  ];
  if (testResults.error) {
    lines.push(`Error: ${scrubText(testResults.error)}`);
  }
  for (const check of testResults.checks) {
    lines.push(
      `  - ${check.name}: ${check.passed ? "PASS" : "FAIL"} (${Math.round(check.latencyMs)} ms) ${scrubText(check.detail)}`,
    );
  }
  return lines.join("\n");
}

function formatTestSummaryHtml(testResults?: LlmTestResult | null): string {
  if (!testResults) {
    return "<p><em>No verification test results attached.</em></p>";
  }
  const status = testResults.passed ? "PASSED" : "FAILED";
  const items = testResults.checks
    .map((check) => {
      const resultLabel = check.passed ? "PASS" : "FAIL";
      return `<li><strong>${escapeHtml(check.name)}</strong>: ${resultLabel} (${Math.round(check.latencyMs)} ms) — ${escapeHtml(scrubText(check.detail))}</li>`;
    })
    .join("");
  const errorHtml = testResults.error
    ? `<p><strong>Test Error:</strong> ${escapeHtml(scrubText(testResults.error))}</p>`
    : "";
  return `<h3>Verification Test: ${status}</h3><p>Model: <code>${escapeHtml(scrubText(testResults.model))}</code> | Latency: ${Math.round(testResults.latencyMs)} ms</p>${errorHtml}${items ? `<ul>${items}</ul>` : ""}`;
}

function buildAlertMessage(event: LlmSwitchEvent): string {
  const parts: string[] = [`Task: ${event.task}`];
  if (event.oldModel || event.newModel) {
    parts.push(`${event.oldModel ?? "none"} -> ${event.newModel ?? "none"}`);
  }
  parts.push(`Reason: ${scrubText(event.reason)}`);
  return parts.join(" | ");
}

function buildEmailContent(event: LlmSwitchEvent): {
  subject: string;
  text: string;
  html: string;
} {
  const title = EVENT_TITLE[event.eventType];
  const oldModel = event.oldModel ? scrubText(event.oldModel) : "none";
  const newModel = event.newModel ? scrubText(event.newModel) : "none";
  const reason = scrubText(event.reason);
  const trigger = scrubText(event.trigger);
  const timestamp = scrubText(event.timestamp);
  const task = scrubText(event.task);
  const actor = event.actorLabel ? scrubText(event.actorLabel) : "system";

  const subject = `[MCP Hub] ${title} (${task})`;
  const text = [
    `${title}`,
    "",
    `Task: ${task}`,
    `Event Type: ${event.eventType}`,
    `Trigger: ${trigger}`,
    `Actor: ${actor}`,
    `Timestamp: ${timestamp}`,
    `Old Model: ${oldModel}`,
    `New Model: ${newModel}`,
    `Reason: ${reason}`,
    "",
    formatTestSummaryText(event.testResults),
  ].join("\n");

  const html = [
    `<h2>${escapeHtml(title)}</h2>`,
    "<table>",
    `<tr><td><strong>Task</strong></td><td>${escapeHtml(task)}</td></tr>`,
    `<tr><td><strong>Event Type</strong></td><td><code>${escapeHtml(event.eventType)}</code></td></tr>`,
    `<tr><td><strong>Trigger</strong></td><td>${escapeHtml(trigger)}</td></tr>`,
    `<tr><td><strong>Actor</strong></td><td>${escapeHtml(actor)}</td></tr>`,
    `<tr><td><strong>Timestamp</strong></td><td>${escapeHtml(timestamp)}</td></tr>`,
    `<tr><td><strong>Old Model</strong></td><td><code>${escapeHtml(oldModel)}</code></td></tr>`,
    `<tr><td><strong>New Model</strong></td><td><code>${escapeHtml(newModel)}</code></td></tr>`,
    `<tr><td><strong>Reason</strong></td><td>${escapeHtml(reason)}</td></tr>`,
    "</table>",
    formatTestSummaryHtml(event.testResults),
  ].join("\n");

  return { subject, text, html };
}

function isDuplicateKeyError(err: unknown): boolean {
  return (err as { code?: number })?.code === 11000;
}

function formatErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const clean = scrubText(message);
  return clean.length > 500 ? `${clean.slice(0, 500)}…` : clean;
}

/**
 * Idempotently persists LLM lifecycle events from services/ai, appending hash-chained
 * audit log entries, creating dashboard alerts, publishing live Redis events, and
 * sending best-effort admin email notifications on failover/retirement events.
 */
export async function ingestLlmEvents(
  deps: AppDeps,
  events: LlmSwitchEvent[],
): Promise<IngestLlmEventsResult> {
  if (events.length === 0) {
    return { ingested: 0, duplicates: 0 };
  }

  let ingested = 0;
  let duplicates = 0;

  for (const event of events) {
    const parsedTs = new Date(event.timestamp);
    const timestamp = Number.isNaN(parsedTs.getTime()) ? new Date() : parsedTs;
    const needsEmail = EMAIL_REQUIRED_EVENTS.has(event.eventType);

    const eventId = String(event.eventId);
    const existing = await LlmModelEventModel.exists({ eventId: { $eq: eventId } });
    if (existing) {
      duplicates += 1;
      continue;
    }

    let createdDoc;
    try {
      createdDoc = await LlmModelEventModel.create({
        eventId: event.eventId,
        timestamp,
        task: event.task,
        trigger: event.trigger,
        eventType: event.eventType,
        oldModel: event.oldModel ?? null,
        newModel: event.newModel ?? null,
        reason: scrubText(event.reason),
        actorLabel: event.actorLabel ?? null,
        testResults: event.testResults ?? null,
        auditRecorded: false,
        emailStatus: needsEmail ? "skipped" : "not_required",
        emailError: null,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        duplicates += 1;
        continue;
      }
      throw err;
    }

    ingested += 1;

    const isAdminActor = Boolean(event.actorLabel) && event.trigger.startsWith("admin_");
    const auditRecorded = await safeAppendAuditLog(deps.logger, {
      actorType: isAdminActor ? "user" : "system",
      actorId: isAdminActor ? event.actorLabel! : "ai-service",
      actorLabel: event.actorLabel ?? undefined,
      action: AUDIT_ACTION_BY_EVENT[event.eventType],
      resourceType: "llm_model",
      resourceId: event.task,
      metadata: {
        eventId: event.eventId,
        task: event.task,
        oldModel: event.oldModel ?? null,
        newModel: event.newModel ?? null,
        reason: scrubText(event.reason),
        trigger: event.trigger,
        testResults: event.testResults ?? null,
      },
    });

    let alertId: string | undefined;
    const severity = ALERT_SEVERITY_BY_EVENT[event.eventType];
    if (severity) {
      try {
        const alert = await AlertModel.create({
          type: "system",
          severity,
          title: `${EVENT_TITLE[event.eventType]} (${event.task})`,
          message: buildAlertMessage(event),
          status: "open",
        });
        alertId = String(alert._id);
      } catch (err) {
        deps.logger.error("llm_event_alert_create_failed", {
          eventId: event.eventId,
          eventType: event.eventType,
          error: err,
        });
      }

      const payload: LlmModelChangedPayload = {
        eventId: event.eventId,
        task: event.task,
        eventType: event.eventType,
        oldModel: event.oldModel ?? null,
        newModel: event.newModel ?? null,
        reason: scrubText(event.reason),
        ...(alertId ? { alertId } : {}),
      };
      await deps.events.publish("llm.model_changed", payload);
    }

    let emailStatus: "sent" | "skipped" | "failed" | "not_required" = "not_required";
    let emailError: string | null = null;
    if (needsEmail) {
      if (!deps.config.adminEmail) {
        emailStatus = "skipped";
        emailError = "ADMIN_EMAIL is not configured";
      } else if (!deps.mailer.configured) {
        emailStatus = "skipped";
        emailError = "SMTP is not configured";
      } else {
        try {
          const email = buildEmailContent(event);
          await deps.mailer.send({
            to: deps.config.adminEmail,
            subject: email.subject,
            text: email.text,
            html: email.html,
          });
          emailStatus = "sent";
        } catch (err) {
          emailStatus = "failed";
          emailError = formatErrorMessage(err);
          deps.logger.warn("llm_event_email_failed", {
            eventId: event.eventId,
            eventType: event.eventType,
            error: err,
          });
        }
      }
    }

    await LlmModelEventModel.updateOne(
      { _id: createdDoc._id },
      {
        $set: {
          auditRecorded,
          ...(alertId ? { alertId } : {}),
          emailStatus,
          emailError,
        },
      },
    ).catch((err) => {
      deps.logger.error("llm_event_status_update_failed", {
        eventId: event.eventId,
        error: err,
      });
    });
  }

  return { ingested, duplicates };
}

/**
 * Best-effort reconciliation pulling LLM registry history from services/ai
 * and ingesting any events missed by push callbacks.
 */
export async function syncLlmEventsFromAi(deps: AppDeps): Promise<IngestLlmEventsResult | null> {
  if (!deps.config.internalServiceToken) {
    return null;
  }
  try {
    const state = await deps.aiClient.getLlmRegistry();
    return await ingestLlmEvents(deps, state.history ?? []);
  } catch (err) {
    deps.logger.debug("llm_event_sync_skipped", { error: err });
    return null;
  }
}
