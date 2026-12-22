import type { NextFunction, Request, Response } from "express";
import type { Role } from "@mcphub/shared";
import { ApiError } from "./errorHandler.js";

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new ApiError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        new ApiError(
          403,
          "FORBIDDEN",
          `Insufficient permissions. Required role: ${allowedRoles.join(" or ")}`,
        ),
      );
      return;
    }
    next();
  };
}
