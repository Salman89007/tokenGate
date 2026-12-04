#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import type { ModelMappingConfig, ProxyConfig } from '@tokengate/core';
import { BRAND } from './config/brand.js';
import { createDefaultConfig } from './config/defaults.js';
import { getDefaultDbPath } from './db/store.js';
import { createProxyServer } from './server.js';

interface CliOverrides {
  port?: number;
  configPath?: string;
  dbPath?: string;
}

function parseArgs(argv: string[]): CliOverrides {
  const out: CliOverrides = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      out.port = Number(argv[++i]);
    } else if ((arg === '--config' || arg === '-c') && argv[i + 1]) {
      out.configPath = argv[++i];
    } else if (arg === '--db' && argv[i + 1]) {
      out.dbPath = argv[++i];
    }
  }
  return out;
}

function loadConfigFile(base: ProxyConfig, configPath: string): ProxyConfig {
  const abs = path.resolve(configPath);
  const raw = JSON.parse(fs.readFileSync(abs, 'utf-8')) as {
    port?: number;
    defaultProvider?: ProxyConfig['defaultProvider'];
    modelMappings?: ModelMappingConfig[];
    routingRules?: ProxyConfig['routingRules'];
    budgets?: ProxyConfig['budgets'];
    guardrails?: ProxyConfig['guardrails'];
  };
  return {
    ...base,
    port: raw.port ?? base.port,
    defaultProvider: raw.defaultProvider ?? base.defaultProvider,
    modelMappings: raw.modelMappings ?? base.modelMappings,
    routingRules: raw.routingRules ?? base.routingRules,
    budgets: raw.budgets ?? base.budgets,
    guardrails: raw.guardrails ?? base.guardrails,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let config = createDefaultConfig(process.env);
  if (args.configPath) {
    config = loadConfigFile(config, args.configPath);
  }
  if (args.port && Number.isFinite(args.port)) {
    config.port = args.port;
  }

  config.host = BRAND.defaultHost; // Strictly 127.0.0.1
  config.dbPath = args.dbPath || process.env.TOKENGATE_DB_PATH || getDefaultDbPath();
  config.adminToken = process.env.TOKENGATE_ADMIN_TOKEN || undefined;

  const app = createProxyServer({ config, logger: false });
  await app.listen({ host: config.host, port: config.port });

  const configuredProviders = Object.values(config.providers)
    .filter((p) => p.isLocal || Boolean(p.apiKey))
    .map((p) => p.id);

  console.log(`[${BRAND.name}] Proxy listening on http://${config.host}:${config.port}`);
  console.log(`[${BRAND.name}] SQLite database:    ${config.dbPath}`);
  console.log(`[${BRAND.name}] Ready providers:    ${configuredProviders.join(', ')}`);
  console.log(`[${BRAND.name}] OpenAI endpoint:    http://${config.host}:${config.port}/v1/chat/completions`);
  console.log(`[${BRAND.name}] Anthropic endpoint: http://${config.host}:${config.port}/v1/messages`);
  console.log(`[${BRAND.name}] Claude Code setup:  ANTHROPIC_BASE_URL=http://${config.host}:${config.port}`);

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(`[${BRAND.name}] Failed to start:`, err instanceof Error ? err.message : err);
  process.exit(1);
});
