import type { NextFunction, Request, Response } from "express";
import type { Logger } from "../config/logger.js";
import type { ApiMetrics } from "../config/metrics.js";

function normalizeRouteLabel(req: Request): string {
  const routePath = (req.route as { path?: string } | undefined)?.path;
  if (typeof routePath === "string") {
    return `${req.baseUrl || ""}${routePath}`;
  }
  const path = req.path || "/";
  return path.replace(/[0-9a-f]{24}/gi, ":id").replace(/[0-9a-f-]{36}/gi, ":uuid");
}

export function httpLoggingMiddleware(logger: Logger, metrics: ApiMetrics) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
      const route = normalizeRouteLabel(req);
      const statusCode = String(res.statusCode);
      metrics.httpRequestsTotal.inc({ method: req.method, route, status_code: statusCode });
      metrics.httpRequestDurationSeconds.observe(
        { method: req.method, route, status_code: statusCode },
        durationSec,
      );
      logger.info("http_request", {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationSec * 1000 * 100) / 100,
        userId: req.user?.id,
      });
    });
    next();
  };
}
