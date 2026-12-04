import type {
  AnthropicMessagesResponse,
  CanonicalContentPart,
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStopReason,
  CanonicalStreamEvent,
  CanonicalUsage,
  ProviderConfig,
} from '@tokengate/core';
import {
  canonicalToAnthropicRequest,
  mapAnthropicStopReason,
} from '../translators/anthropic-wire.js';
import { parseSSEStream } from '../utils/sse.js';
import {
  type AdapterModelInfo,
  type ProviderAdapter,
  ProviderHttpError,
  assertOk,
  fetchWithTimeout,
} from './base.js';

const ANTHROPIC_VERSION = '2023-06-01';

const KNOWN_ANTHROPIC_MODELS = [
  'claude-sonnet-4-20250514',
  'claude-3-7-sonnet-20250219',
  'claude-3-5-haiku-20241022',
];

export class AnthropicAdapter implements ProviderAdapter {
  readonly id = 'anthropic' as const;

  private getHeaders(config: ProviderConfig): Record<string, string> {
    if (!config.apiKey) {
      throw new ProviderHttpError(this.id, 401, 'Anthropic API key is not configured');
    }
    return {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    };
  }

  async complete(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): Promise<CanonicalResponse> {
    const url = `${config.baseUrl.replace(/\/+$/, '')}/v1/messages`;
    const body = canonicalToAnthropicRequest({ ...req, stream: false }, targetModel);

    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: this.getHeaders(config),
        body: JSON.stringify(body),
      },
      config.timeoutMs,
      signal,
    );

    await assertOk(res, this.id);
    const data = (await res.json()) as AnthropicMessagesResponse;

    const content: CanonicalContentPart[] = [];
    for (const block of data.content ?? []) {
      if (block.type === 'text') {
        content.push({ type: 'text', text: block.text });
      } else if (block.type === 'tool_use') {
        content.push({
          type: 'tool_use',
          id: block.id,
          name: block.name,
          input: block.input ?? {},
        });
      }
    }

    return {
      id: data.id || req.id,
      model: data.model || targetModel,
      provider: this.id,
      content,
      stopReason: mapAnthropicStopReason(data.stop_reason),
      usage: {
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0,
        cacheReadTokens: data.usage?.cache_read_input_tokens,
        cacheCreationTokens: data.usage?.cache_creation_input_tokens,
      },
    };
  }

  async *stream(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): AsyncGenerator<CanonicalStreamEvent, void, unknown> {
    const url = `${config.baseUrl.replace(/\/+$/, '')}/v1/messages`;
    const body = canonicalToAnthropicRequest({ ...req, stream: true }, targetModel);

    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: this.getHeaders(config),
        body: JSON.stringify(body),
      },
      config.timeoutMs,
      signal,
    );

    await assertOk(res, this.id);
    if (!res.body) {
      throw new ProviderHttpError(this.id, 502, 'Upstream Anthropic returned an empty stream body');
    }

    const usage: CanonicalUsage = { inputTokens: 0, outputTokens: 0 };
    let stopReason: CanonicalStopReason = 'end_turn';
    let toolCallCount = 0;
    const blockIdxToToolIdx = new Map<number, number>();

    for await (const sse of parseSSEStream(res.body)) {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(sse.data) as Record<string, unknown>;
      } catch {
        continue;
      }

      const eventType = sse.event || (payload.type as string | undefined);

      if (eventType === 'message_start') {
        const msg = payload.message as Record<string, unknown> | undefined;
        const msgUsage = msg?.usage as { input_tokens?: number; output_tokens?: number } | undefined;
        if (msgUsage?.input_tokens) usage.inputTokens = msgUsage.input_tokens;
        yield {
          type: 'message_start',
          id: (msg?.id as string) || req.id,
          model: (msg?.model as string) || targetModel,
          provider: this.id,
          usage: { inputTokens: usage.inputTokens },
        };
      } else if (eventType === 'content_block_start') {
        const idx = (payload.index as number) ?? 0;
        const block = payload.content_block as Record<string, unknown> | undefined;
        if (block?.type === 'tool_use') {
          const toolIdx = toolCallCount++;
          blockIdxToToolIdx.set(idx, toolIdx);
          yield {
            type: 'tool_call_start',
            index: toolIdx,
            id: (block.id as string) || `toolu_${toolIdx}`,
            name: (block.name as string) || '',
          };
        }
      } else if (eventType === 'content_block_delta') {
        const idx = (payload.index as number) ?? 0;
        const delta = payload.delta as Record<string, unknown> | undefined;
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          yield { type: 'text_delta', index: idx, text: delta.text };
        } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const toolIdx = blockIdxToToolIdx.get(idx) ?? 0;
          yield {
            type: 'tool_call_delta',
            index: toolIdx,
            argumentsDelta: delta.partial_json,
          };
        }
      } else if (eventType === 'message_delta') {
        const delta = payload.delta as { stop_reason?: string } | undefined;
        if (delta?.stop_reason) {
          stopReason = mapAnthropicStopReason(delta.stop_reason);
        }
        const deltaUsage = payload.usage as { output_tokens?: number } | undefined;
        if (deltaUsage?.output_tokens !== undefined) {
          usage.outputTokens = deltaUsage.output_tokens;
          yield { type: 'usage', usage: { ...usage } };
        }
      } else if (eventType === 'error') {
        const err = payload.error as { type?: string; message?: string } | undefined;
        yield {
          type: 'error',
          code: err?.type || 'anthropic_error',
          message: err?.message || 'Anthropic stream error',
        };
        return;
      }
    }

    yield {
      type: 'message_stop',
      stopReason,
      usage,
    };
  }

  async listModels(config: ProviderConfig): Promise<AdapterModelInfo[]> {
    if (!config.apiKey) return [];
    return KNOWN_ANTHROPIC_MODELS.map((id) => ({ id, provider: this.id }));
  }
}
