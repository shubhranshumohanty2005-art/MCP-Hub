# MCP Hub v1.0.0 Release Notes Appendix

## Known Gaps (NOT TESTED / NOT DONE)

- **NOT TESTED — Interactive Google Sign-In (browser):** Automated tests cover Firebase Admin token verification, RBAC, and `/login` rendering, but live Google OAuth sign-in in a real browser is left for manual verification.
- **NOT TESTED — Interactive Email OTP login (browser):** Automated tests verify CSPRNG generation, HMAC-SHA256 Redis storage, 5-minute TTL, 5-attempt lockout, 60-second cooldown, replay blocking, and live SMTP acceptance (`nodemailer@10.6.10` returned `250 2.0.0 OK` for `mohantyshubhranshu2005@gmail.com`). Completing the browser sign-in flow is left for manual verification.
- **NOT DONE — Firebase Console provider verification & authorized domains:** Remote Chrome debugging was unavailable during automation; confirm Google and Email/Password providers are enabled and `localhost` is authorized in your Firebase project.
- **NOT DONE — Credential rotation:** Previous developer credentials pasted in chat should be rotated in their respective consoles (API keys, SMTP app password, database user password, and Firebase service account key). Zero secret values or identifiers are included in this release.

## Notes on Runtime Artifacts & Demo Previews

- Console screenshots in `README.md` and the `/` landing page gallery are explicitly labeled as **demo data** (captured from Playwright E2E test fixtures rendered in the compiled React console).
- Pre-trained DistilBERT weights (`model-v1.0.0`) are published as a separate GitHub Release asset (`mcp-poison-classifier-v1.0.0.tar.gz`, SHA-256: `2c808ef47d313cc8ebe7d7279ae8f0e03b3f470af1f0ab74e91357aeb43c9780`) and verified automatically by `services/ai/Dockerfile` and `run.bat` / `scripts/fetch-model.ps1`.
- Classifier benchmark honesty note (`n=163` untouched test descriptions, `19` disjoint unseen source servers): `deployed_baseline_hybrid` (`F1 0.9825`, `FPR 0.0000`) currently outperforms raw fine-tuned `distilbert` alone (`F1 0.9565`, `FPR 0.0190`); at runtime `services/ai` loads DistilBERT and blends its probability with deterministic Unicode/bidi/injection detectors.
