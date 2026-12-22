import { Router } from "express";
import { z } from "zod";
import { UserModel } from "@mcphub/db";
import type { Role } from "@mcphub/shared";
import type { AppDeps } from "../../types/context.js";
import { asyncHandler, ApiError } from "../../middleware/errorHandler.js";
import { createAuthMiddleware } from "../../middleware/auth.js";
import { createRateLimiter } from "../../middleware/rateLimit.js";
import { validateBody } from "../../middleware/validate.js";
import { createOtpService } from "../../services/otp.js";
import { safeAppendAuditLog } from "../../services/audit.js";
import { serializeUser } from "../../services/serializers.js";

const OtpRequestSchema = z.object({
  email: z.string().trim().email().max(254),
});

const OtpVerifySchema = z.object({
  email: z.string().trim().email().max(254),
  code: z.string().regex(/^[0-9]{6}$/, "Code must be a 6-digit number"),
});

export function createAuthRouter(deps: AppDeps): Router {
  const router = Router();
  const otpService = createOtpService({
    config: deps.config,
    redis: deps.redis,
    mailer: deps.mailer,
    logger: deps.logger,
    metrics: deps.metrics,
  });

  const otpRequestIpLimiter = createRateLimiter(deps.redis, {
    keyPrefix: "otp_req_ip",
    limit: deps.config.otp.ipLimitPerWindow,
    windowSeconds: 900,
    failClosed: true,
  });

  const otpVerifyIpLimiter = createRateLimiter(deps.redis, {
    keyPrefix: "otp_verify_ip",
    limit: deps.config.otp.verifyIpLimitPerWindow,
    windowSeconds: 900,
    failClosed: true,
  });

  router.post(
    "/otp/request",
    otpRequestIpLimiter,
    validateBody(OtpRequestSchema),
    asyncHandler(async (req, res) => {
      const { email } = req.validatedBody as z.infer<typeof OtpRequestSchema>;
      const result = await otpService.requestOtp(email);
      res.status(200).json(result);
    }),
  );

  router.post(
    "/otp/verify",
    otpVerifyIpLimiter,
    validateBody(OtpVerifySchema),
    asyncHandler(async (req, res) => {
      const { email, code } = req.validatedBody as z.infer<typeof OtpVerifySchema>;
      const normalizedEmail = email.trim().toLowerCase();

      if (!deps.auth.configured) {
        throw new ApiError(
          503,
          "AUTH_NOT_CONFIGURED",
          "Firebase Admin authentication is not configured",
        );
      }

      // Verify & consume single-use OTP first
      await otpService.verifyOtp(normalizedEmail, code);

      // Find or create Firebase user and mark emailVerified: true
      let fbUser = await deps.auth.getUserByEmail(normalizedEmail);
      if (!fbUser) {
        fbUser = await deps.auth.createUser({
          email: normalizedEmail,
          emailVerified: true,
        });
      } else if (!fbUser.emailVerified) {
        fbUser = await deps.auth.updateUser(fbUser.uid, { emailVerified: true });
      }

      const shouldBeAdmin =
        Boolean(deps.config.adminEmail) &&
        normalizedEmail === deps.config.adminEmail.toLowerCase();

      let doc = await UserModel.findOne({ firebaseUid: fbUser.uid });
      if (!doc) {
        doc = await UserModel.findOne({ email: normalizedEmail });
      }

      if (!doc) {
        const role: Role = shouldBeAdmin ? "admin" : "developer";
        doc = await UserModel.create({
          firebaseUid: fbUser.uid,
          email: normalizedEmail,
          emailVerified: true,
          displayName: fbUser.displayName,
          photoUrl: fbUser.photoURL,
          role,
          authProviders: ["email_otp"],
          disabled: false,
          lastLoginAt: new Date(),
        });
      } else {
        doc.firebaseUid = fbUser.uid;
        doc.emailVerified = true;
        if (!doc.authProviders.includes("email_otp")) {
          doc.authProviders.push("email_otp");
        }
        if (shouldBeAdmin && doc.role !== "admin") {
          doc.role = "admin";
        }
        doc.lastLoginAt = new Date();
        await doc.save();
      }

      if (doc.disabled) {
        throw new ApiError(403, "USER_DISABLED", "This user account has been disabled");
      }

      const customToken = await deps.auth.createCustomToken(fbUser.uid);

      await safeAppendAuditLog(deps.logger, {
        actorType: "user",
        actorId: String(doc._id),
        actorLabel: doc.email,
        action: "auth.otp_verified",
        resourceType: "user",
        resourceId: String(doc._id),
        traceId: req.requestId,
        metadata: { email: doc.email, role: doc.role },
      });

      deps.metrics.authAttemptsTotal.inc({ provider: "email_otp", outcome: "success" });

      res.status(200).json({
        customToken,
        user: serializeUser(doc.toObject() as unknown as Record<string, unknown>),
      });
    }),
  );

  const authMiddleware = createAuthMiddleware(deps);
  router.get(
    "/me",
    authMiddleware,
    asyncHandler(async (req, res) => {
      if (!req.user) {
        throw new ApiError(401, "UNAUTHORIZED", "Authentication required");
      }
      res.status(200).json({
        id: req.user.id,
        firebaseUid: req.user.firebaseUid,
        email: req.user.email,
        emailVerified: req.user.emailVerified,
        displayName: req.user.displayName,
        photoUrl: req.user.photoUrl,
        role: req.user.role,
        authProviders: req.user.authProviders,
        lastLoginAt: req.user.lastLoginAt?.toISOString() ?? null,
        createdAt: req.user.createdAt.toISOString(),
      });
    }),
  );

  return router;
}
