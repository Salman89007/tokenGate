import Fastify, { type FastifyInstance } from 'fastify';
import type { ProviderId, ProxyConfig } from '@tokengate/core';
import { type ProviderAdapter, createAdapterRegistry } from './adapters/index.js';
import { BRAND } from './config/brand.js';
import { createDefaultConfig } from './config/defaults.js';
import { registerAnthropicRoutes } from './routes/anthropic.js';
import { registerOpenAIRoutes } from './routes/openai.js';

export interface CreateServerOptions {
  config?: ProxyConfig;
  adapters?: Record<ProviderId, ProviderAdapter>;
  logger?: boolean;
}

export function createProxyServer(options: CreateServerOptions = {}): FastifyInstance {
  const config = options.config ?? createDefaultConfig();
  const adapters = options.adapters ?? createAdapterRegistry();

  // Disable request body logging so prompts and secrets are never written to logs
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 20 * 1024 * 1024, // 20 MB for large context / base64 images
  });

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

  const ctx = { config, adapters };
  registerOpenAIRoutes(app, ctx);
  registerAnthropicRoutes(app, ctx);

  return app;
}
