import type {
  CanonicalContentPart,
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStopReason,
  CanonicalStreamEvent,
  CanonicalUsage,
  OpenAIChatCompletionChunk,
  OpenAIChatCompletionResponse,
  ProviderConfig,
  ProviderId,
} from '@tokengate/core';
import {
  canonicalToOpenAIRequest,
  mapOpenAIFinishReason,
  safeJsonParse,
} from '../translators/openai-wire.js';
import { parseSSEStream } from '../utils/sse.js';

export class ProviderHttpError extends Error {
  readonly statusCode: number;
  readonly provider: ProviderId;
  readonly retryable: boolean;
  readonly upstreamBody?: string;

  constructor(
    provider: ProviderId,
    statusCode: number,
    message: string,
    upstreamBody?: string,
  ) {
    super(message);
    this.name = 'ProviderHttpError';
    this.provider = provider;
    this.statusCode = statusCode;
    this.upstreamBody = upstreamBody;
    this.retryable = statusCode === 429 || statusCode >= 500 || statusCode === 408;
  }
}

export interface AdapterModelInfo {
  id: string;
  provider: ProviderId;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  complete(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): Promise<CanonicalResponse>;
  stream(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): AsyncGenerator<CanonicalStreamEvent, void, unknown>;
  listModels(config: ProviderConfig, signal?: AbortSignal): Promise<AdapterModelInfo[]>;
}

/**
 * Combines an optional caller AbortSignal with a per-provider timeout.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw externalSignal.reason ?? new Error('Aborted');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function assertOk(res: Response, provider: ProviderId): Promise<void> {
  if (res.ok) return;
  let bodyText = '';
  try {
    bodyText = await res.text();
  } catch {
    bodyText = res.statusText;
  }
  // Never include auth headers in error messages
  throw new ProviderHttpError(
    provider,
    res.status,
    `Upstream ${provider} returned HTTP ${res.status}: ${bodyText.slice(0, 500)}`,
    bodyText,
  );
}

/**
 * Shared non-streaming implementation for OpenAI-compatible providers (OpenAI, Ollama, OpenRouter).
 */
export async function openaiCompatibleComplete(
  provider: ProviderId,
  endpointUrl: string,
  headers: Record<string, string>,
  req: CanonicalRequest,
  targetModel: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<CanonicalResponse> {
  const body = canonicalToOpenAIRequest({ ...req, stream: false }, targetModel, {
    includeStreamUsage: false,
  });

  const res = await fetchWithTimeout(
    endpointUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    timeoutMs,
    signal,
  );

  await assertOk(res, provider);
  const data = (await res.json()) as OpenAIChatCompletionResponse;
  const choice = data.choices?.[0];

  const content: CanonicalContentPart[] = [];
  if (choice?.message?.content) {
    content.push({ type: 'text', text: choice.message.content });
  }
  if (choice?.message?.tool_calls) {
    for (const tc of choice.message.tool_calls) {
      content.push({
        type: 'tool_use',
        id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
        name: tc.function.name,
        input: safeJsonParse(tc.function.arguments),
      });
    }
  }

  return {
    id: data.id || req.id,
    model: data.model || targetModel,
    provider,
    content,
    stopReason: mapOpenAIFinishReason(choice?.finish_reason),
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    },
  };
}

/**
 * Shared streaming implementation for OpenAI-compatible providers (OpenAI, Ollama, OpenRouter).
 */
export async function* openaiCompatibleStream(
  provider: ProviderId,
  endpointUrl: string,
  headers: Record<string, string>,
  req: CanonicalRequest,
  targetModel: string,
  timeoutMs: number,
  options: { includeStreamUsage?: boolean } = {},
  signal?: AbortSignal,
): AsyncGenerator<CanonicalStreamEvent, void, unknown> {
  const body = canonicalToOpenAIRequest({ ...req, stream: true }, targetModel, options);

  const res = await fetchWithTimeout(
    endpointUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    timeoutMs,
    signal,
  );

  await assertOk(res, provider);
  if (!res.body) {
    throw new ProviderHttpError(provider, 502, `Upstream ${provider} returned an empty stream body`);
  }

  let started = false;
  let stopReason: CanonicalStopReason = 'end_turn';
  let latestUsage: CanonicalUsage | undefined;
  const startedToolIndices = new Set<number>();

  for await (const sse of parseSSEStream(res.body)) {
    const raw = sse.data.trim();
    if (!raw || raw === '[DONE]') continue;

    let chunk: OpenAIChatCompletionChunk;
    try {
      chunk = JSON.parse(raw) as OpenAIChatCompletionChunk;
    } catch {
      continue;
    }

    if (!started) {
      started = true;
      yield {
        type: 'message_start',
        id: chunk.id || req.id,
        model: chunk.model || targetModel,
        provider,
      };
    }

    if (chunk.usage) {
      latestUsage = {
        inputTokens: chunk.usage.prompt_tokens ?? 0,
        outputTokens: chunk.usage.completion_tokens ?? 0,
      };
      yield { type: 'usage', usage: latestUsage };
    }

    const choice = chunk.choices?.[0];
    if (!choice) continue;

    const delta = choice.delta;
    if (delta?.content) {
      yield { type: 'text_delta', index: 0, text: delta.content };
    }

    if (delta?.tool_calls) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        if (!startedToolIndices.has(idx) && (tc.id || tc.function?.name)) {
          startedToolIndices.add(idx);
          yield {
            type: 'tool_call_start',
            index: idx,
            id: tc.id || `call_${idx}_${Date.now()}`,
            name: tc.function?.name || '',
          };
        }
        if (tc.function?.arguments) {
          yield {
            type: 'tool_call_delta',
            index: idx,
            id: tc.id,
            argumentsDelta: tc.function.arguments,
          };
        }
      }
    }

    if (choice.finish_reason) {
      stopReason = mapOpenAIFinishReason(choice.finish_reason);
    }
  }

  if (!started) {
    yield {
      type: 'message_start',
      id: req.id,
      model: targetModel,
      provider,
    };
  }

  yield {
    type: 'message_stop',
    stopReason,
    usage: latestUsage,
  };
}
