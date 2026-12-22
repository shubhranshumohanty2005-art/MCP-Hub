import nodemailer, { type Transporter } from "nodemailer";
import type { ApiConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { ApiError } from "../middleware/errorHandler.js";

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  readonly configured: boolean;
  send(input: SendEmailInput): Promise<void>;
}

export function createNodemailerMailer(config: ApiConfig, logger: Logger): Mailer {
  let transporter: Transporter | null = null;
  const host = config.smtp.host;

  if (host) {
    transporter = nodemailer.createTransport({
      host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      ...(config.smtp.user
        ? {
            auth: {
              user: config.smtp.user,
              pass: config.smtp.pass ?? "",
            },
          }
        : {}),
    });
    logger.info("SMTP mailer configured", {
      host,
      port: config.smtp.port,
      secure: config.smtp.secure,
    });
  } else {
    logger.warn("SMTP_HOST not configured; Email OTP requests will return 503 SMTP_NOT_CONFIGURED");
  }

  return {
    get configured() {
      return transporter !== null;
    },
    async send(input: SendEmailInput): Promise<void> {
      if (!transporter) {
        throw new ApiError(
          503,
          "SMTP_NOT_CONFIGURED",
          "Email delivery service (SMTP) is not configured on this server",
        );
      }
      await transporter.sendMail({
        from: config.smtp.from,
        to: input.to,
        subject: input.subject,
        text: input.text,
        ...(input.html ? { html: input.html } : {}),
      });
    },
  };
}
