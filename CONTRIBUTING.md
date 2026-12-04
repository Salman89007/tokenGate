# Contributing to TokenGate

Thanks for helping make local AI routing free, private, and reliable!

## Local Development

Requirements:
- Node.js 22.5+ (uses built-in `node:sqlite`, zero native C++ build steps)
- npm 10+
- Optional: Rust (`rustup`) only if building the native Tauri desktop binary locally

```bash
git clone https://github.com/Salman89007/tokenGate.git
cd tokenGate
npm install
npm run build
npm test
```

Run the proxy and desktop UI in dev mode:
```bash
npm run proxy:dev      # http://127.0.0.1:4040
npm run desktop:dev    # http://127.0.0.1:1420
npm run web:dev        # Static landing page + live demo
```

## Security & Privacy Rules
1. Never log or persist API keys, raw prompts, or matched secrets.
2. Always bind the proxy strictly to `127.0.0.1`.
3. Keep `@tokengate/core` pure TypeScript (zero Node-only imports) so the secret scrubber and token trimmer work identically in both the proxy and the browser demo.

## Pull Requests
- Keep PRs focused and include unit tests (`vitest`) for any translator, routing, failover, budget, or scrubber change.
- Run `npm run build && npm run build:desktop && npm run build:web && npm test` before opening a PR.
