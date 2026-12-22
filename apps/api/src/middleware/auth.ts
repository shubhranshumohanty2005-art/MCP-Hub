import type { NextFunction, Request, Response } from "express";
import { UserModel } from "@mcphub/db";
import type { Role } from "@mcphub/shared";
import type { AppDeps, AuthenticatedUser } from "../types/context.js";
import type { VerifiedFirebaseToken } from "../config/firebase.js";
import { safeAppendAuditLog } from "../services/audit.js";
import { ApiError } from "./errorHandler.js";

export function extractBearerToken(header?: string): string | null {
  if (!header) return null;
  const match = /^Bearer\s+([A-Za-z0-9\-._~+/]+=*)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

function providerFromToken(decoded: VerifiedFirebaseToken): string | null {
  const raw = decoded.firebase?.sign_in_provider;
  if (!raw) return null;
  if (raw === "google.com") return "google";
  if (raw === "custom") return "email_otp";
  return raw;
}

export async function syncFirebaseUser(
  decoded: VerifiedFirebaseToken,
  deps: Pick<AppDeps, "config" | "logger">,
): Promise<{ user: AuthenticatedUser; disabled: boolean }> {
  const email = (decoded.email ?? "").trim().toLowerCase();
  if (!email) {
    throw new ApiError(401, "AUTH_EMAIL_MISSING", "Authenticated token is missing an email claim");
  }

  const emailVerified = decoded.email_verified === true;
  const shouldBeAdmin =
    Boolean(deps.config.adminEmail) &&
    emailVerified &&
    email === deps.config.adminEmail.toLowerCase();

  let doc = await UserModel.findOne({ firebaseUid: decoded.uid });
  if (!doc) {
    doc = await UserModel.findOne({ email });
  }

  const provider = providerFromToken(decoded);

  if (!doc) {
    const initialRole: Role = shouldBeAdmin ? "admin" : "developer";
    doc = await UserModel.create({
      firebaseUid: decoded.uid,
      email,
      emailVerified,
      displayName: decoded.name,
      photoUrl: decoded.picture,
      role: initialRole,
      authProviders: provider ? [provider] : [],
      disabled: false,
      lastLoginAt: new Date(),
    });
    if (shouldBeAdmin) {
      await safeAppendAuditLog(deps.logger, {
        actorType: "system",
        actorId: "admin-bootstrap",
        action: "user.role_promoted_admin",
        resourceType: "user",
        resourceId: String(doc._id),
        metadata: { email, reason: "ADMIN_EMAIL_verified_match" },
      });
    }
  } else {
    let changed = false;
    if (doc.firebaseUid !== decoded.uid) {
      doc.firebaseUid = decoded.uid;
      changed = true;
    }
    if (emailVerified && !doc.emailVerified) {
      doc.emailVerified = true;
      changed = true;
    }
    if (decoded.name && doc.displayName !== decoded.name) {
      doc.displayName = decoded.name;
      changed = true;
    }
    if (decoded.picture && doc.photoUrl !== decoded.picture) {
      doc.photoUrl = decoded.picture;
      changed = true;
    }
    if (provider && !doc.authProviders.includes(provider)) {
      doc.authProviders.push(provider);
      changed = true;
    }
    if (shouldBeAdmin && doc.role !== "admin") {
      const previousRole = doc.role;
      doc.role = "admin";
      changed = true;
      await safeAppendAuditLog(deps.logger, {
        actorType: "system",
        actorId: "admin-bootstrap",
        action: "user.role_promoted_admin",
        resourceType: "user",
        resourceId: String(doc._id),
        metadata: { email, previousRole, reason: "ADMIN_EMAIL_verified_match" },
      });
    }
    doc.lastLoginAt = new Date();
    if (changed || !doc.lastLoginAt) {
      await doc.save();
    } else {
      await UserModel.updateOne({ _id: doc._id }, { $set: { lastLoginAt: doc.lastLoginAt } });
    }
  }

  return {
    disabled: doc.disabled === true,
    user: {
      id: String(doc._id),
      firebaseUid: doc.firebaseUid,
      email: doc.email,
      emailVerified: doc.emailVerified,
      displayName: doc.displayName ?? null,
      photoUrl: doc.photoUrl ?? null,
      role: doc.role as Role,
      authProviders: [...doc.authProviders],
      lastLoginAt: doc.lastLoginAt ?? null,
      createdAt: doc.createdAt,
    },
  };
}

export function createAuthMiddleware(
  deps: Pick<AppDeps, "auth" | "config" | "logger" | "metrics">,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.header("authorization"));
    if (!token) {
      deps.metrics.authAttemptsTotal.inc({ provider: "firebase", outcome: "missing" });
      next(new ApiError(401, "UNAUTHORIZED", "Missing Bearer authentication token"));
      return;
    }

    if (!deps.auth.configured) {
      deps.metrics.authAttemptsTotal.inc({ provider: "firebase", outcome: "unconfigured" });
      next(
        new ApiError(503, "AUTH_NOT_CONFIGURED", "Firebase Admin authentication is not configured"),
      );
      return;
    }

    let decoded: VerifiedFirebaseToken;
    try {
      decoded = await deps.auth.verifyIdToken(token, true);
    } catch (err) {
      deps.metrics.authAttemptsTotal.inc({ provider: "firebase", outcome: "invalid" });
      deps.logger.warn("firebase_token_verification_failed", {
        requestId: req.requestId,
        error: err,
      });
      next(new ApiError(401, "INVALID_TOKEN", "Invalid, expired, or revoked authentication token"));
      return;
    }

    try {
      const { user, disabled } = await syncFirebaseUser(decoded, deps);
      if (disabled) {
        deps.metrics.authAttemptsTotal.inc({ provider: "firebase", outcome: "disabled" });
        next(new ApiError(403, "USER_DISABLED", "This user account has been disabled"));
        return;
      }
      req.user = user;
      deps.metrics.authAttemptsTotal.inc({ provider: "firebase", outcome: "success" });
      next();
    } catch (err) {
      next(err);
    }
  };
}
