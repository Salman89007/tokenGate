import type {
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStreamEvent,
  ProviderConfig,
} from '@tokengate/core';
import {
  type AdapterModelInfo,
  type ProviderAdapter,
  fetchWithTimeout,
  openaiCompatibleComplete,
  openaiCompatibleStream,
} from './base.js';

export class OllamaAdapter implements ProviderAdapter {
  readonly id = 'ollama' as const;

  async complete(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): Promise<CanonicalResponse> {
    const url = `${stripTrailingSlash(config.baseUrl)}/v1/chat/completions`;
    return openaiCompatibleComplete(this.id, url, {}, req, targetModel, config.timeoutMs, signal);
  }

  async *stream(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): AsyncGenerator<CanonicalStreamEvent, void, unknown> {
    const url = `${stripTrailingSlash(config.baseUrl)}/v1/chat/completions`;
    yield* openaiCompatibleStream(
      this.id,
      url,
      {},
      req,
      targetModel,
      config.timeoutMs,
      { includeStreamUsage: true },
      signal,
    );
  }

  async listModels(config: ProviderConfig, signal?: AbortSignal): Promise<AdapterModelInfo[]> {
    const url = `${stripTrailingSlash(config.baseUrl)}/api/tags`;
    try {
      const res = await fetchWithTimeout(url, { method: 'GET' }, 3_000, signal);
      if (!res.ok) return [];
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      return (data.models ?? []).map((m) => ({ id: m.name, provider: this.id }));
    } catch {
      return [];
    }
  }
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}
