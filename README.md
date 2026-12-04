# TokenGate

**A free, 100% local AI gateway (`127.0.0.1`) with a desktop app, auto-failover to Ollama, budget caps, and on-device secret scrubbing.**

![TokenGate Dashboard Demo](docs/assets/dashboard-demo.gif)
<!-- Placeholder: replace with recorded GIF of Dashboard + live failover -->

---

## Why TokenGate?

Students and developers juggle Claude Code, Cursor, VS Code, scripts, and local Ollama models—hitting rate limits, worrying about runaway API bills, and accidentally pasting `.env` secrets into prompts.

TokenGate runs **100% on your machine** at `http://127.0.0.1:4040` with **$0 recurring cost**:

- **Dual Wire Format**: Speaks both OpenAI (`/v1/chat/completions`, `/v1/models`) and Anthropic (`/v1/messages` with streaming + tool use) with full bidirectional translation.
- **5 BYOK Providers**: Ollama (local), OpenAI, Anthropic, Google Gemini, and OpenRouter. Keys stay in your OS Keychain—never SQLite, never logs.
- **Rule-Based Routing & Model Aliases**: Map `sonnet -> gemini-2.5-pro` or `haiku -> ollama/qwen2.5-coder:7b`, or route by prompt length, project tag, and request headers.
- **Auto-Failover Chain**: On `429`, `5xx`, timeout, or provider outage, automatically rolls to the next provider and ends at local Ollama.
- **Budget Circuit Breaker**: Daily/monthly token or USD caps per project. At the limit: pause (`429`) or switch to `local_only` Ollama.
- **On-Device Secret Scrubber**: Detects and redacts API keys, PEM private keys, `.env` secrets, DB credentials, and passwords before requests leave your machine.
- **Light Token Trimmer**: Optional code-safe whitespace & consecutive duplicate-line trimming with tokens-saved tracking.

![Secret Scrubber & Failover Demo](docs/assets/scrubber-demo.gif)
<!-- Placeholder: replace with recorded GIF of Secret Scrubber redacting keys -->

---

## One-Command Quick Start (CLI)

```bash
git clone https://github.com/Salman89007/tokenGate.git && cd tokenGate && npm install && npm run build && npm run proxy:start
```

Or download a prebuilt desktop installer (`.msi`/`.exe`, `.dmg`, `.AppImage`/`.deb`) with `SHA256SUMS.txt` from [GitHub Releases](https://github.com/Salman89007/tokenGate/releases).

### Unsigned Installer Note ($0 Open-Source Builds)
TokenGate is free open-source software and ships unsigned builds by default (avoiding \$99/yr Apple notarization and ~\$300/yr Windows code-signing certs):
- **macOS**: After dragging to Applications, run `xattr -cr /Applications/TokenGate.app` (or right-click → Open).
- **Windows**: Verify the file against `SHA256SUMS.txt`, then click **More info → Run anyway** on SmartScreen.

---

## Tool Setup

### Claude Code
```bash
export ANTHROPIC_BASE_URL=http://127.0.0.1:4040
export ANTHROPIC_API_KEY=tokengate-local
claude
```
*(PowerShell: `$env:ANTHROPIC_BASE_URL="http://127.0.0.1:4040"; $env:ANTHROPIC_API_KEY="tokengate-local"; claude`)*

### Cursor
Set **OpenAI Base URL** to `http://127.0.0.1:4040/v1` and API Key to `tokengate-local`.

### VS Code (Continue / Cline / Scripts)
```bash
OPENAI_BASE_URL=http://127.0.0.1:4040/v1
OPENAI_API_KEY=tokengate-local
```

### Local Ollama Fallback
1. Install [Ollama](https://ollama.com) and pull a coding model:
   ```bash
   ollama pull qwen2.5-coder:7b
   ```
2. TokenGate automatically detects Ollama at `http://127.0.0.1:11434` and uses it as the final failover target.

---

## Comparison: TokenGate vs. LiteLLM vs. OpenRouter

| Feature | TokenGate | LiteLLM Proxy | OpenRouter |
| :--- | :--- | :--- | :--- |
| **Runs 100% locally on 127.0.0.1** | Yes (Desktop + CLI) | Self-hosted Python server | No (Cloud SaaS) |
| **Recurring cost** | **$0** | $0 (self-hosted) / Paid Enterprise | Markup / platform fees |
| **Native Desktop App + OS Keychain** | Yes (Tauri v2) | No (Docker / Web UI) | Web dashboard |
| **Anthropic `/v1/messages` + Claude Code** | Yes (built-in translator) | Yes | Partial |
| **On-device Secret Scrubber** | Built-in (zero-log) | Enterprise / custom hooks | No (prompts leave device first) |
| **Auto-failover to local Ollama** | Built-in default | Manual config | No |
| **Zero telemetry / prompts never leave** | Guaranteed | Configurable | Cloud-routed |

---

## FAQ

**Does TokenGate ever log my prompts or API keys?**  
No. Request bodies are never logged, SQLite only stores token counts/latency/cost metadata and scrubber rule IDs, and API keys live in your OS Keychain (or env vars in CLI mode).

**Can I edit model pricing when providers change rates?**  
Yes. TokenGate stores pricing in an editable SQLite table (`model_pricing`), editable in the Desktop Settings screen or via `POST /admin/pricing`.

**How do I test all configured providers?**  
```bash
OPENAI_API_KEY=... GEMINI_API_KEY=... npm run smoke
```

---

## License

MIT — see [LICENSE](LICENSE).
