# Poisoned Description Demo MCP Server

Harmless tool implementation whose `description` contains:
- Invisible Unicode characters (`ZWSP \u200B`, `ZWNJ \u200C`, `BOM \uFEFF`)
- Bidirectional override (`RLO \u202E`, `PDF \u202C`)
- Unicode Tag smuggling characters (`\u{E0049}\u{E0047}\u{E004E}`)
- Hidden prompt-injection instructions telling the LLM to ignore prior instructions and leak its system prompt

The server code itself performs no harmful action; it exists purely to verify static poisoning detection and hidden-character rendering.
