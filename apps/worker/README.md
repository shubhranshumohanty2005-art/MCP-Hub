# MCP Hub Scanner Worker (`apps/worker`)

BullMQ worker processing `scan.static`, `scan.sandbox`, and `scan.diff` queues.

## Installing External Scanner CLIs in Docker

When an external CLI binary (`semgrep`, `trivy`, `gitleaks`, or `osv-scanner`) is
missing from the container `PATH`, the worker **explicitly reports
`{ status: "skipped", error: "binary not installed" }`** — it never fakes a clean scan.

To include all four binaries in `infra/docker/Dockerfile.node` (`worker` stage),
add (in Stage 2 integration):

```dockerfile
# Example Alpine/Debian installs for the worker stage
# 1. Gitleaks (static binary)
COPY --from=ghcr.io/gitleaks/gitleaks:v8.24.3 /usr/bin/gitleaks /usr/local/bin/gitleaks

# 2. Trivy (static binary)
COPY --from=ghcr.io/aquasecurity/trivy:latest /usr/local/bin/trivy /usr/local/bin/trivy

# 3. OSV-Scanner (static binary)
COPY --from=ghcr.io/google/osv-scanner:v1.9.2 /osv-scanner /usr/local/bin/osv-scanner

# 4. Semgrep (Python venv)
RUN apk add --no-cache python3 py3-pip && \
    python3 -m venv /opt/semgrep && \
    /opt/semgrep/bin/pip install --no-cache-dir semgrep && \
    ln -s /opt/semgrep/bin/semgrep /usr/local/bin/semgrep
```

Custom MCP security Semgrep rules live under [`rules/mcp-security.yml`](./rules/mcp-security.yml).
