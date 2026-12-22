## Summary

<!-- Briefly describe what this PR changes and why. Link any related issue. -->

## Type of Change

- [ ] `feat`: New feature
- [ ] `fix`: Bug fix
- [ ] `docs`: Documentation only
- [ ] `test`: Tests only
- [ ] `refactor`: Code refactoring (no behavior change)
- [ ] `ci` / `chore`: Build, CI, dependencies, or maintenance

## Verification Run

Paste the **real commands run and their results** (exit status / summary). Never report unrun checks as passing.

```text
# Example:
# pnpm -r build && pnpm lint && pnpm typecheck && pnpm test
# pytest -v (services/ai)
```

## Security & Quality Checklist

- [ ] No secrets, `.env` files, private keys, or API keys are committed (Gitleaks pre-commit/pre-push passed).
- [ ] Backend secrets stay strictly server-side (never exposed via `VITE_*` or frontend bundles).
- [ ] Untrusted MCP server code, tool descriptions, and tool outputs are treated as hostile (never executed on host or rendered as raw HTML).
- [ ] Fail-closed defaults are preserved on auth, policy, database, and tool-hash checks.
- [ ] No fabricated metrics, hardcoded scan results, or silently skipped checks.
- [ ] If screenshots under `apps/web/public/screenshots/` changed, they use demo fixtures only and remain clearly labeled as demo data.
- [ ] Documentation (`README.md`, `CHANGELOG.md`, contracts) updated if user-facing behavior changed.
