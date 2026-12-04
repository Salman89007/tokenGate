import type { ProviderId } from '@tokengate/core';
import { AnthropicAdapter } from './anthropic.js';
import type { ProviderAdapter } from './base.js';
import { GeminiAdapter } from './gemini.js';
import { OllamaAdapter } from './ollama.js';
import { OpenAIAdapter } from './openai.js';
import { OpenRouterAdapter } from './openrouter.js';

export function createAdapterRegistry(): Record<ProviderId, ProviderAdapter> {
  return {
    ollama: new OllamaAdapter(),
    openai: new OpenAIAdapter(),
    anthropic: new AnthropicAdapter(),
    gemini: new GeminiAdapter(),
    openrouter: new OpenRouterAdapter(),
  };
}

export * from './base.js';
export { OllamaAdapter, OpenAIAdapter, AnthropicAdapter, GeminiAdapter, OpenRouterAdapter };
