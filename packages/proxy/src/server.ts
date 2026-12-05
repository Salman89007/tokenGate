import Fastify, { type FastifyInstance } from 'fastify';
import type { ProviderId, ProxyConfig } from '@tokengate/core';
import { type ProviderAdapter, createAdapterRegistry } from './adapters/index.js';
import { BRAND } from './config/brand.js';
import { createDefaultConfig } from './config/defaults.js';
import { TokenGateStore } from './db/store.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAnthropicRoutes } from './routes/anthropic.js';
import { registerOpenAIRoutes } from './routes/openai.js';
import { isAllowedHost, isAllowedOrigin } from './security.js';

export interface CreateServerOptions {
  config?: ProxyConfig;
  adapters?: Record<ProviderId, ProviderAdapter>;
  store?: TokenGateStore;
  logger?: boolean;
}

export interface ProxyServerInstance extends FastifyInstance {
  tokengateStore: TokenGateStore;
}

export function createProxyServer(options: CreateServerOptions = {}): ProxyServerInstance {
  const config = options.config ?? createDefaultConfig();
  const adapters = options.adapters ?? createAdapterRegistry();
  const ownedStore = !options.store;
  const store = options.store ?? new TokenGateStore(config.dbPath ?? ':memory:', config.providers);

  // Disable request body logging so prompts and secrets are never written to logs
  const app = Object.assign(
    Fastify({
      logger: options.logger ?? false,
      bodyLimit: 20 * 1024 * 1024,
    }),
    { tokengateStore: store },
  );

  // Reject DNS-rebinding (non-local Host) and cross-site browser (non-local Origin) requests
  app.addHook('onRequest', async (request, reply) => {
    if (!isAllowedHost(request.headers.host)) {
      return reply.status(403).send({
        error: {
          message:
            'Forbidden: TokenGate only accepts requests addressed to 127.0.0.1 or localhost (DNS-rebinding protection).',
          type: 'forbidden_host',
        },
      });
    }
    if (!isAllowedOrigin(request.headers.origin)) {
      return reply.status(403).send({
        error: {
          message: 'Forbidden: cross-site browser requests to TokenGate are blocked.',
          type: 'forbidden_origin',
        },
      });
    }
  });

  // Allow local Desktop UI (Tauri webview / Vite dev server) to talk to /admin/*
  app.addHook('onSend', async (request, reply, payload) => {
    const origin = request.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Headers', 'Content-Type, X-TokenGate-Admin-Token, X-TokenGate-Project');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    return payload;
  });

  app.options('/*', async (_req, reply) => reply.status(204).send());

  app.get('/health', async () => {
    const providers = Object.values(config.providers).map((p) => ({
      id: p.id,
      name: p.name,
      enabled: p.enabled,
      isLocal: p.isLocal,
      configured: p.isLocal || Boolean(p.apiKey),
    }));
    return {
      status: 'ok',
      service: BRAND.name,
      version: '0.1.0',
      providers,
    };
  });

  const ctx = { config, adapters, store };
  registerOpenAIRoutes(app, ctx);
  registerAnthropicRoutes(app, ctx);
  registerAdminRoutes(app, ctx);

  if (ownedStore) {
    app.addHook('onClose', async () => {
      store.close();
    });
  }

  return app;
}
