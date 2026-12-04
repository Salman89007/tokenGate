import type {
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStreamEvent,
  ProviderConfig,
} from '@tokengate/core';
import { BRAND } from '../config/brand.js';
import {
  type AdapterModelInfo,
  type ProviderAdapter,
  ProviderHttpError,
  fetchWithTimeout,
  openaiCompatibleComplete,
  openaiCompatibleStream,
} from './base.js';

export class OpenRouterAdapter implements ProviderAdapter {
  readonly id = 'openrouter' as const;

  private getHeaders(config: ProviderConfig): Record<string, string> {
    if (!config.apiKey) {
      throw new ProviderHttpError(this.id, 401, 'OpenRouter API key is not configured');
    }
    return {
      Authorization: `Bearer ${config.apiKey}`,
      'HTTP-Referer': 'https://tokengate.local',
      'X-Title': BRAND.name,
    };
  }

  async complete(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): Promise<CanonicalResponse> {
    const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    return openaiCompatibleComplete(
      this.id,
      url,
      this.getHeaders(config),
      req,
      targetModel,
      config.timeoutMs,
      signal,
    );
  }

  async *stream(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): AsyncGenerator<CanonicalStreamEvent, void, unknown> {
    const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    yield* openaiCompatibleStream(
      this.id,
      url,
      this.getHeaders(config),
      req,
      targetModel,
      config.timeoutMs,
      { includeStreamUsage: true },
      signal,
    );
  }

  async listModels(config: ProviderConfig, signal?: AbortSignal): Promise<AdapterModelInfo[]> {
    if (!config.apiKey) return [];
    const url = `${config.baseUrl.replace(/\/+$/, '')}/models`;
    try {
      const res = await fetchWithTimeout(
        url,
        { method: 'GET', headers: this.getHeaders(config) },
        5_000,
        signal,
      );
      if (!res.ok) return [];
      const data = (await res.json()) as { data?: Array<{ id: string }> };
      return (data.data ?? []).slice(0, 50).map((m) => ({ id: m.id, provider: this.id }));
    } catch {
      return [];
    }
  }
}
