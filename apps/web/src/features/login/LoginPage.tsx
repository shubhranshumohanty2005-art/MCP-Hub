import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Loader2, Mail, Shield } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { ApiError } from "../../lib/api/client";
import { OtpInput } from "../../components/OtpInput";

type Step = "choose" | "otp-email" | "otp-code";

export function LoginPage() {
  const navigate = useNavigate();
  const { signInWithGoogle, requestEmailOtp, verifyEmailOtp, firebaseReady } = useAuth();
  const [step, setStep] = useState<Step>("choose");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [cooldown]);

  const handleGoogle = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      navigate("/app", { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Google Sign-In failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await requestEmailOtp(trimmed);
      setStep("otp-code");
      setCode("");
      setCooldown(res.cooldownSeconds || 60);
      setInfo(
        res.message || "If that email is eligible, a 6-digit verification code has been sent.",
      );
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(`${err.message} (requestId: ${err.requestId})`);
      } else {
        setError(err instanceof Error ? err.message : "Failed to request verification code.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (submittedCode?: string) => {
    const targetCode = (submittedCode ?? code).trim();
    if (!/^\d{6}$/.test(targetCode)) {
      setError("Enter the full 6-digit numeric code.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await verifyEmailOtp(email.trim(), targetCode);
      navigate("/app", { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(`${err.message} (requestId: ${err.requestId})`);
      } else {
        setError(err instanceof Error ? err.message : "Verification code could not be validated.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-layout">
      <div className="login-card">
        <div className="row-between">
          <div className="row" style={{ gap: 12 }}>
            <span
              className="sidebar-brand-mark"
              style={{ width: 32, height: 32 }}
              aria-hidden="true"
            >
              <Shield size={18} />
            </span>
            <div>
              <h1 className="page-title">MCP Hub</h1>
              <p className="text-xs text-muted">Security Registry, Scanner &amp; Policy Proxy</p>
            </div>
          </div>
          <Link to="/" className="text-xs text-muted row" style={{ gap: 4 }}>
            <ArrowLeft size={12} aria-hidden="true" />
            Home
          </Link>
        </div>

        {!firebaseReady ? (
          <div className="callout warning" role="alert">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <div>
              <strong>Firebase client configuration missing.</strong> Set{" "}
              <code className="mono">VITE_FIREBASE_API_KEY</code>,{" "}
              <code className="mono">VITE_FIREBASE_AUTH_DOMAIN</code>,{" "}
              <code className="mono">VITE_FIREBASE_PROJECT_ID</code>, and{" "}
              <code className="mono">VITE_FIREBASE_APP_ID</code> in{" "}
              <code className="mono">.env</code>.
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="callout danger" role="alert" data-testid="login-error">
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        {info ? (
          <div className="callout success" role="status">
            <span>{info}</span>
          </div>
        ) : null}

        {step === "choose" ? (
          <div className="stack-3">
            <p className="text-muted">
              Sign in to inspect MCP server findings, manage policies, and approve runtime tool
              calls.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 38 }}
              disabled={busy || !firebaseReady}
              onClick={() => void handleGoogle()}
            >
              {busy ? (
                <Loader2 size={15} className="spin" aria-hidden="true" />
              ) : (
                <Shield size={15} aria-hidden="true" />
              )}
              Continue with Google
            </button>

            <div className="row" style={{ gap: 8 }}>
              <div style={{ flex: 1, height: 1, background: "var(--border-default)" }} />
              <span className="text-xs text-muted">OR</span>
              <div style={{ flex: 1, height: 1, background: "var(--border-default)" }} />
            </div>

            <button
              type="button"
              className="btn"
              style={{ height: 38 }}
              disabled={busy}
              onClick={() => {
                setError(null);
                setStep("otp-email");
              }}
            >
              <Mail size={15} aria-hidden="true" />
              Email OTP
            </button>
          </div>
        ) : null}

        {step === "otp-email" ? (
          <form className="stack-4" onSubmit={(e) => void handleRequestOtp(e)}>
            <div className="field">
              <label className="field-label" htmlFor="otp-email-input">
                Work email address
              </label>
              <input
                id="otp-email-input"
                type="email"
                autoComplete="email"
                required
                className="input"
                placeholder="engineer@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <span className="field-hint">
                We will send a single-use 6-digit code valid for 5 minutes.
              </span>
            </div>

            <div className="stack-2">
              <button
                type="submit"
                className="btn btn-primary"
                style={{ height: 38 }}
                disabled={busy}
              >
                {busy ? "Sending code…" : "Send verification code"}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setError(null);
                  setStep("choose");
                }}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                Back to sign-in options
              </button>
            </div>
          </form>
        ) : null}

        {step === "otp-code" ? (
          <form
            className="stack-4"
            onSubmit={(e) => {
              e.preventDefault();
              void handleVerifyOtp();
            }}
          >
            <div className="field">
              <label className="field-label">Verification code</label>
              <p className="text-xs text-muted">
                Enter the 6-digit code sent to <strong>{email}</strong>. Paste is supported.
              </p>
              <OtpInput
                value={code}
                onChange={setCode}
                disabled={busy}
                invalid={Boolean(error)}
                onComplete={(completed) => void handleVerifyOtp(completed)}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ height: 38 }}
              disabled={busy || code.length !== 6}
            >
              {busy ? "Verifying…" : "Verify & Sign in"}
            </button>

            <div className="row-between">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setError(null);
                  setInfo(null);
                  setStep("otp-email");
                }}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                Change email
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={cooldown > 0 || busy}
                onClick={() => void handleRequestOtp()}
              >
                {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
              </button>
            </div>
          </form>
        ) : null}

        <div
          className="text-xs text-muted"
          style={{ borderTop: "1px solid var(--border-default)", paddingTop: 12 }}
        >
          All REST and WebSocket sessions verify short-lived Firebase ID tokens server-side with
          fail-closed RBAC.
        </div>
      </div>
    </main>
  );
}
