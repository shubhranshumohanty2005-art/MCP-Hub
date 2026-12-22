# Firebase Setup Guide for MCP Hub API (`apps/api`)

MCP Hub uses **Firebase Authentication** for all human dashboard/API/WebSocket sessions, with two sign-in methods:
1. **Google Sign-In** (Firebase Client SDK popup/redirect → ID token)
2. **Custom Email OTP** (backend verifies a 6-digit code via Nodemailer/Redis and mints a Firebase custom token via `admin.auth().createCustomToken(uid)`)

Every authenticated REST request (`/api/v1/**`) and WebSocket connection (`/ws`) verifies the resulting Firebase ID token with revocation checking enabled (`verifyIdToken(token, true)`).

---

## Step 1: Create a Firebase Project
1. Go to the [Firebase Console](https://console.firebase.google.com/).
2. Click **Add project** and give it a name (e.g., `mcp-hub-dev`).
3. Google Analytics is optional (can be disabled).

## Step 2: Enable Authentication Providers
1. In the left sidebar, go to **Build → Authentication → Get started**.
2. Open the **Sign-in method** tab.
3. Enable **Google**:
   - Toggle **Enable**.
   - Select a **Project support email**.
   - Click **Save**.
4. Enable **Email/Password** (recommended so Firebase Console manages email users cleanly; our backend uses custom tokens + `emailVerified: true` for Email OTP):
   - Toggle **Enable** on **Email/Password**.
   - (Email link passwordless sign-in is **not** required because MCP Hub implements its own SMTP OTP flow.)
   - Click **Save**.
5. Note: Firebase Custom Tokens (`createCustomToken`) are enabled automatically for any project with a valid Admin SDK service account.

## Step 3: Configure Authorized Domains
1. Go to **Authentication → Settings → Authorized domains**.
2. Confirm `localhost` is listed (default).
3. Add `127.0.0.1` if you access the dashboard via `http://127.0.0.1:5173`.
4. Add your production domain when deploying.

## Step 4: Register a Web App (Frontend Public Config)
1. Go to **Project settings → General → Your apps → Web (`</>`)**.
2. Register an app (e.g., `mcp-hub-web`).
3. Copy the public config values into your local `.env` (never commit `.env`):
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_APP_ID`

## Step 5: Generate Service Account Key (Backend Admin SDK ONLY)
1. Go to **Project settings → Service accounts**.
2. Under **Firebase Admin SDK**, choose **Node.js** and click **Generate new private key**.
3. **NEVER commit this JSON file to git!**
4. Configure the API backend using either:
   - **Option A (Recommended for `.env` / Docker Compose):** Copy the fields from the downloaded JSON into `.env`:
     ```env
     FIREBASE_PROJECT_ID=your-project-id
     FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxxxx@your-project-id.iam.gserviceaccount.com
     FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
     ```
     (Keep the literal `\n` escapes; `apps/api/src/config/env.ts` automatically converts them back to newlines.)
   - **Option B (ADC file mount):** Mount the JSON read-only into the container and set:
     ```env
     GOOGLE_APPLICATION_CREDENTIALS=/secrets/firebase-sa.json
     ```

## Step 6: First Admin Bootstrap
1. Set `ADMIN_EMAIL` in `.env` to your email address (case-insensitive).
2. Sign in once using **Google Sign-In** or **Email OTP**.
3. The API automatically promotes that account to `admin` **only when `decodedToken.email_verified === true`**. Unverified emails are never promoted.

## Step 7: SMTP Setup for Email OTP
Set these variables in `.env` (for local testing, Mailpit or Ethereal works out of the box):
```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-user
SMTP_PASS=your-smtp-password
SMTP_FROM="MCP Hub <no-reply@yourdomain.com>"
OTP_HMAC_SECRET=<output of: openssl rand -hex 32>
AGENT_KEY_PEPPER=<output of: openssl rand -hex 32>
```
If `SMTP_HOST` is omitted, `POST /api/v1/auth/otp/request` explicitly returns `503 SMTP_NOT_CONFIGURED` instead of faking success.

## Verification Checklist
- `GET /health` → `200 OK`
- `GET /ready` → `200 OK` (`mongo: "ok"`, `redis: "ok"`)
- `GET /api/v1/auth/me` without token → `401 UNAUTHORIZED`
- `POST /api/v1/auth/otp/request` → `200 OK` (and 60s cooldown `429` on immediate resend)
- `GET /api/v1/auth/me` with valid Firebase ID token → `200 OK` with role `admin` (if `ADMIN_EMAIL` matches and verified)
