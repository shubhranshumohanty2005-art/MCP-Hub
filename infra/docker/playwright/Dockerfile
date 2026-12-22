# Playwright E2E runner image matching @playwright/test@1.66.1 in pnpm-lock.yaml.
# Pre-installs Chromium and all OS dependencies — zero browsers needed on the host.
FROM mcr.microsoft.com/playwright:v1.66.1-noble

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

RUN npm install -g pnpm@12.23.0

WORKDIR /app

# Copy workspace manifests for reproducible dependency resolution
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json eslint.config.mjs ./
COPY apps/web/package.json apps/web/

# Install @mcphub/web dependencies without re-downloading Playwright browsers
RUN pnpm install --filter @mcphub/web --no-frozen-lockfile

# Copy web source, tests, and OpenAPI contract used by typecheck/tests
COPY apps/web apps/web
COPY docs/contracts docs/contracts

WORKDIR /app/apps/web

# Verify bundled Chromium revision matches installed @playwright/test
RUN pnpm exec playwright --version

# Non-secret E2E Firebase placeholders default inside playwright.config.ts / tests/e2e/config.ts
ENV E2E_BASE_URL=http://127.0.0.1:35173 \
    E2E_CONSOLE_PREFIX=/app

CMD ["pnpm", "exec", "playwright", "test"]
