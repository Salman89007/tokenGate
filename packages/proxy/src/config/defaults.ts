import type { ModelMappingConfig, ProviderConfig, ProviderId, ProxyConfig } from '@tokengate/core';
import { BRAND } from './brand.js';

export function createDefaultProviders(env: NodeJS.ProcessEnv = process.env): Record<ProviderId, ProviderConfig> {
  return {
    ollama: {
      id: 'ollama',
      name: 'Ollama (Local)',
      baseUrl: env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
      enabled: true,
      isLocal: true,
      timeoutMs: 120_000,
      priority: 100,
    },
    openai: {
      id: 'openai',
      name: 'OpenAI',
      baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      enabled: Boolean(env.OPENAI_API_KEY),
      isLocal: false,
      apiKey: env.OPENAI_API_KEY,
      timeoutMs: 60_000,
      priority: 20,
    },
    anthropic: {
      id: 'anthropic',
      name: 'Anthropic',
      baseUrl: env.ANTHROPIC_UPSTREAM_URL || 'https://api.anthropic.com',
      enabled: Boolean(env.ANTHROPIC_API_KEY),
      isLocal: false,
      apiKey: env.ANTHROPIC_API_KEY,
      timeoutMs: 60_000,
      priority: 10,
    },
    gemini: {
      id: 'gemini',
      name: 'Google Gemini',
      baseUrl: env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
      enabled: Boolean(env.GEMINI_API_KEY),
      isLocal: false,
      apiKey: env.GEMINI_API_KEY,
      timeoutMs: 60_000,
      priority: 30,
    },
    openrouter: {
      id: 'openrouter',
      name: 'OpenRouter',
      baseUrl: env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
      enabled: Boolean(env.OPENROUTER_API_KEY),
      isLocal: false,
      apiKey: env.OPENROUTER_API_KEY,
      timeoutMs: 60_000,
      priority: 40,
    },
  };
}

export const DEFAULT_MODEL_MAPPINGS: ModelMappingConfig[] = [
  {
    alias: 'sonnet',
    target: { provider: 'anthropic', model: 'claude-sonnet-4-20250514' },
    fallbacks: [{ provider: 'ollama', model: 'qwen2.5-coder:7b' }],
    enabled: true,
  },
  {
    alias: 'haiku',
    target: { provider: 'ollama', model: 'qwen2.5-coder:7b' },
    enabled: true,
  },
  {
    alias: 'local',
    target: { provider: 'ollama', model: 'qwen2.5-coder:7b' },
    enabled: true,
  },
];

export function createDefaultConfig(env: NodeJS.ProcessEnv = process.env): ProxyConfig {
  const port = env.TOKENGATE_PORT ? Number(env.TOKENGATE_PORT) : BRAND.defaultPort;
  return {
    host: BRAND.defaultHost, // Strictly 127.0.0.1
    port: Number.isFinite(port) && port > 0 ? port : BRAND.defaultPort,
    providers: createDefaultProviders(env),
    modelMappings: [...DEFAULT_MODEL_MAPPINGS],
    defaultProvider: 'ollama',
  };
}
