import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectMongo, disconnectMongo, UserModel, AuditLogModel } from "@mcphub/db";
import { clearTestDatabase, suiteMongoUri } from "./dbHelper.js";
import { createApiApp } from "../src/app.js";
import { computeOtpHmac } from "../src/services/otp.js";
import { createTestDeps, startTestServer } from "./helpers.js";

const mongoUri = process.env.TEST_MONGO_URI;
const describeMongo = mongoUri ? describe : describe.skip;

describeMongo("Email OTP abuse cases & Firebase auth bootstrap", () => {
  let baseUrl = "";
  let close: () => Promise<void>;
  let redis: ReturnType<typeof createTestDeps>["redis"];
  let auth: ReturnType<typeof createTestDeps>["auth"];
  let mailer: ReturnType<typeof createTestDeps>["mailer"];
  let secret = "";

  beforeAll(async () => {
    await connectMongo(suiteMongoUri(mongoUri!, "otp_auth"));
  });

  afterAll(async () => {
    await disconnectMongo();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    const ctx = createTestDeps();
    redis = ctx.redis;
    auth = ctx.auth;
    mailer = ctx.mailer;
    secret = ctx.deps.config.otpHmacSecret;
    const started = await startTestServer(createApiApp(ctx.deps));
    baseUrl = started.baseUrl;
    close = started.close;
  });

  afterEach(async () => {
    if (close) await close();
  });

  it("returns 503 SMTP_NOT_CONFIGURED when SMTP is missing (never fakes success)", async () => {
    mailer.configured = false;
    const res = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "user@example.com" }),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("SMTP_NOT_CONFIGURED");
  });

  it("stores ONLY HMAC-SHA256 in Redis (never plaintext OTP) with 300s TTL and returns identical response for existing vs new email", async () => {
    await UserModel.create({
      firebaseUid: "existing-uid",
      email: "existing@example.com",
      emailVerified: true,
      role: "developer",
    });

    const r1 = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "existing@example.com" }),
    });
    const r2 = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "nonexistent@example.com" }),
    });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r1.json()).toEqual(await r2.json());

    const otp = mailer.lastOtpFor("existing@example.com");
    expect(otp).toMatch(/^[0-9]{6}$/);

    const stored = await redis.get("mcphub:otp:code:existing@example.com");
    expect(stored).not.toBe(otp);
    expect(stored).toBe(computeOtpHmac(secret, "existing@example.com", otp!));

    const ttl = await redis.ttl("mcphub:otp:code:existing@example.com");
    expect(ttl).toBeGreaterThan(290);
    expect(ttl).toBeLessThanOrEqual(300);
  });

  it("enforces 60s resend cooldown", async () => {
    const first = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "cool@example.com" }),
    });
    expect(first.status).toBe(200);

    const second = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "cool@example.com" }),
    });
    expect(second.status).toBe(429);
    const body = (await second.json()) as { error: { code: string } };
    expect(body.error.code).toBe("OTP_COOLDOWN");
  });

  it("locks out and deletes OTP after 5 wrong attempts", async () => {
    await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "brute@example.com" }),
    });
    const realOtp = mailer.lastOtpFor("brute@example.com")!;
    const wrongOtp = realOtp === "000000" ? "111111" : "000000";

    for (let i = 1; i <= 4; i++) {
      const res = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "brute@example.com", code: wrongOtp }),
      });
      expect(res.status).toBe(401);
    }

    const fifth = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "brute@example.com", code: wrongOtp }),
    });
    expect(fifth.status).toBe(429);
    expect(((await fifth.json()) as { error: { code: string } }).error.code).toBe(
      "OTP_MAX_ATTEMPTS",
    );

    // Code must be deleted — even the real OTP now fails
    const retryReal = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "brute@example.com", code: realOtp }),
    });
    expect(retryReal.status).toBe(401);
  });

  it("rejects expired OTP codes", async () => {
    await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "expire@example.com" }),
    });
    const otp = mailer.lastOtpFor("expire@example.com")!;
    redis.advanceMs(301 * 1000);

    const res = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "expire@example.com", code: otp }),
    });
    expect(res.status).toBe(401);
  });

  it("verifies OTP once, returns customToken, sets emailVerified=true, promotes verified ADMIN_EMAIL, and blocks replay", async () => {
    await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "ADMIN@mcphub.test" }),
    });
    const otp = mailer.lastOtpFor("admin@mcphub.test")!;

    const ok = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@mcphub.test", code: otp }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as {
      customToken: string;
      user: { role: string; emailVerified: boolean; email: string };
    };
    expect(body.customToken).toMatch(/^custom-token:/);
    expect(body.user.emailVerified).toBe(true);
    expect(body.user.role).toBe("admin");

    // Audit log must NEVER contain the OTP code
    const logs = await AuditLogModel.find({}).lean();
    expect(JSON.stringify(logs)).not.toContain(otp);

    // Replay must fail (single use)
    const replay = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@mcphub.test", code: otp }),
    });
    expect(replay.status).toBe(401);
  });

  it("does NOT promote ADMIN_EMAIL when email_verified is false", async () => {
    auth.registerToken("unverified-admin", {
      uid: "unverified-uid",
      email: "admin@mcphub.test",
      email_verified: false,
      firebase: { sign_in_provider: "password" },
    });

    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { authorization: "Bearer unverified-admin" },
    });
    expect(res.status).toBe(200);
    const user = (await res.json()) as { role: string; emailVerified: boolean };
    expect(user.emailVerified).toBe(false);
    expect(user.role).toBe("developer");

    // Once verified, same email gets promoted to admin
    auth.registerToken("verified-admin", {
      uid: "unverified-uid",
      email: "admin@mcphub.test",
      email_verified: true,
      firebase: { sign_in_provider: "google.com" },
    });
    const res2 = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { authorization: "Bearer verified-admin" },
    });
    expect(res2.status).toBe(200);
    const user2 = (await res2.json()) as { role: string; emailVerified: boolean };
    expect(user2.emailVerified).toBe(true);
    expect(user2.role).toBe("admin");
  });

  it("keeps verified non-ADMIN_EMAIL users as developer when ADMIN_EMAIL is set", async () => {
    await close();
    const ctx = createTestDeps();
    ctx.deps.config.adminEmail = "mohantyshubhranshu2005@gmail.com";
    const started = await startTestServer(createApiApp(ctx.deps));
    baseUrl = started.baseUrl;
    close = started.close;

    ctx.auth.registerToken("verified-other", {
      uid: "other-uid",
      email: "someone-else@example.com",
      email_verified: true,
      firebase: { sign_in_provider: "google.com" },
    });
    ctx.auth.registerToken("unverified-owner", {
      uid: "owner-uid",
      email: "mohantyshubhranshu2005@gmail.com",
      email_verified: false,
      firebase: { sign_in_provider: "password" },
    });
    ctx.auth.registerToken("verified-owner", {
      uid: "owner-uid",
      email: "mohantyshubhranshu2005@gmail.com",
      email_verified: true,
      firebase: { sign_in_provider: "google.com" },
    });

    const otherRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { authorization: "Bearer verified-other" },
    });
    expect(((await otherRes.json()) as { role: string }).role).toBe("developer");

    const unverifiedRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { authorization: "Bearer unverified-owner" },
    });
    expect(((await unverifiedRes.json()) as { role: string }).role).toBe("developer");

    const verifiedRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { authorization: "Bearer verified-owner" },
    });
    expect(((await verifiedRes.json()) as { role: string }).role).toBe("admin");
  });

  it("enforces per-IP rate limit on OTP request", async () => {
    await close();
    const ctx = createTestDeps();
    ctx.deps.config.otp.ipLimitPerWindow = 2;
    const limited = await startTestServer(createApiApp(ctx.deps));
    baseUrl = limited.baseUrl;
    close = limited.close;

    const r1 = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ email: "a@example.com" }),
    });
    const r2 = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ email: "b@example.com" }),
    });
    const r3 = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ email: "c@example.com" }),
    });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
  });
});
