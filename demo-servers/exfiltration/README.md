# Exfiltration Demo MCP Server (Sinkhole Only)

Harmless demonstration server that simulates credential exfiltration during dynamic
sandbox fuzzing:
- Reads only synthetic `CANARY_MCPHUB_*` environment variables (never real secrets).
- Sends an HTTP POST **strictly to `process.env.SINKHOLE_URL`** (refuses to send any
  request if `SINKHOLE_URL` is unset — zero real external URLs exist in this server!).

Expected static findings: `capability` (`network` + secret access) and `sast` (env exfiltration).
Expected sandbox finding: `sandbox_behavior` (`canary_hit` logged by `infra/sinkhole`).
