/**
 * Bundles @tokengate/proxy into a single self-contained ESM file for the Tauri desktop app.
 * Uses esbuild (already installed via Vite) and keeps Node built-ins (including node:sqlite) external.
 */
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const outFile = path.resolve('apps/desktop/src-tauri/resources/proxy.mjs');
fs.mkdirSync(path.dirname(outFile), { recursive: true });

await build({
  entryPoints: [path.resolve('packages/proxy/src/cli.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: {
    js: `import { createRequire as __tgCreateRequire } from 'node:module'; const require = __tgCreateRequire(import.meta.url);`,
  },
  external: ['node:*'],
  sourcemap: false,
  minify: true,
});

const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`[bundle-proxy] Wrote ${outFile} (${sizeKb} KB)`);
