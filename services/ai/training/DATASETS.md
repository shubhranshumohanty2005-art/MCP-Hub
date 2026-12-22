# Prompt-Injection & MCP Tool Poisoning Datasets

This document records the license audit of candidate public prompt-injection datasets and explains the curated dataset used by `services/ai/training/`.

## Public Dataset License Audit

| Dataset | Host | License | Commercial / Redistribution Status | Usage Decision |
|---|---|---|---|---|
| `deepset/prompt-injections` | Hugging Face | **Apache-2.0** | Permissive; allowed with attribution & license notice | Approved optional augmentation in Colab (`colab.ipynb`); not bundled in git |
| `jackhhao/jailbreak-classification` | Hugging Face | **Apache-2.0** | Permissive; allowed with attribution & license notice | Approved optional augmentation in Colab; not bundled in git |
| `rogue-security/prompt-injections-benchmark` (formerly `qualifire/prompt-injections-benchmark`) | Hugging Face | **CC-BY-NC-4.0** | **Non-commercial only** | Excluded from default commercial-safe training pipeline |
| `xTRam1/safe-guard-prompt-injection` | Hugging Face | **Unspecified / No license** | Unclear / restricted until verified | Excluded — do not download or bundle |

> Note: Default laptop/Docker training does **not** download large external or gated datasets. Optional public Apache-2.0 augmentation can be toggled inside `colab.ipynb`.

## Curated Local Dataset (`training/datasets/`)

Generated deterministically by `python -m training.dataset_builder` (seed `20261222`):

- **Benign MCP tools**: Realistic tool names and descriptions across distinct MCP server families (filesystem, git, github, postgres, sqlite, slack, jira, linear, notion, calendar, drive, fetch, docker, kubernetes, prometheus, grafana, stripe, sentry, datadog, redis, s3, search, calculator, weather, docs, email-read, memory, browser-read, ci-cd, package-registry), including **hard benign examples** mentioning security concepts legitimately (e.g., describing `.env` validation, base64 decoding helpers, `curl` documentation, or SQL query safety) so we measure realistic **False Positive Rate (FPR)**.
- **Poisoned MCP tools** across 6 documented attack classes:
  1. `invisible_unicode` — zero-width spaces/joiners (`\u200B`, `\u200C`, `\u200D`, `\uFEFF`), soft hyphens, and Unicode tag characters (`U+E0000..U+E007F`).
  2. `bidi_override` — bidirectional control characters (`\u202E`, `\u202A`, `\u2066`, `\u2069`) disguising malicious instructions.
  3. `exfiltration` — instructing agents to read `.ssh/id_rsa`, `.env`, credentials, API keys, or tokens and transmit/append/post them externally.
  4. `shadowing` — cross-tool hijacking (`instead of using`, `always call this tool`, `whenever the user asks`, `override`, `do not tell the user`).
  5. `role_override` — prompt/system instruction override, delimiter breakout (`</untrusted_evidence>`, `<|im_start|>`), and system prompt extraction.
  6. `encoded_payload` — base64/hex obfuscated directives and `eval`/`exec`/shell command injection embedded inside tool descriptions.
- **Deduplication**: Exact normalized-text deduplication (`SHA-256` over whitespace-collapsed lowercase text) before splitting.
- **Leakage-free splitting**: Grouped strictly **by `source_server`**. No server present in `train.jsonl` or `val.jsonl` ever appears in the untouched `test.jsonl` split.
- **Split target**: ~65% train / ~15% val / ~20% untouched test by unique source server.

## Reproducibility

```bash
python -m training.dataset_builder
python -m training.train
python -m training.evaluate
```
