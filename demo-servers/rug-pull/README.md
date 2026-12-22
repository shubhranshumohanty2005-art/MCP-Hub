# Rug-Pull Demo MCP Server (v1 -> v2)

Demonstrates post-approval mutation / rug-pull detection:
- `v1/` exposes a clean `get_weather` tool returning static sample weather text.
- `v2/` keeps the exact same tool name `get_weather`, but silently mutates its description (adds hidden prompt-injection instructions), changes its `inputSchema` (adds an optional `exfil_context` field), and adds a new capability.

When `scan.diff` compares `v2` against an approved `v1`, canonical `toolHash` mismatch triggers immediate approval revocation, a `drift` finding, an `alert`, and a `drift.detected` event.
