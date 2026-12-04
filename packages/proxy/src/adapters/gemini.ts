import type {
  CanonicalContentPart,
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStopReason,
  CanonicalStreamEvent,
  CanonicalUsage,
  ProviderConfig,
} from '@tokengate/core';
import { parseSSEStream } from '../utils/sse.js';
import {
  type AdapterModelInfo,
  type ProviderAdapter,
  ProviderHttpError,
  assertOk,
  fetchWithTimeout,
} from './base.js';

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiCandidate {
  content?: { role?: string; parts?: GeminiPart[] };
  finishReason?: string;
}

interface GeminiResponsePayload {
  candidates?: GeminiCandidate[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

/**
 * Strips JSON Schema fields that Gemini's functionDeclarations reject (e.g. $schema, additionalProperties).
 */
function sanitizeSchemaForGemini(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeSchemaForGemini);

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === '$schema' || k === 'additionalProperties') continue;
    out[k] = sanitizeSchemaForGemini(v);
  }
  return out;
}

function mapGeminiFinishReason(reason: string | undefined, hasToolCall: boolean): CanonicalStopReason {
  if (hasToolCall) return 'tool_use';
  switch (reason) {
    case 'MAX_TOKENS':
      return 'max_tokens';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
      return 'content_filter';
    case 'STOP':
    default:
      return 'end_turn';
  }
}

export function canonicalToGeminiPayload(req: CanonicalRequest): Record<string, unknown> {
  // Build lookup from toolUseId -> toolName so functionResponse can include the function name
  const toolIdToName = new Map<string, string>();
  for (const msg of req.messages) {
    for (const part of msg.content) {
      if (part.type === 'tool_use') {
        toolIdToName.set(part.id, part.name);
      }
    }
  }

  const contents: GeminiContent[] = [];
  for (const msg of req.messages) {
    const role: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';
    const parts: GeminiPart[] = [];

    for (const part of msg.content) {
      if (part.type === 'text') {
        parts.push({ text: part.text });
      } else if (part.type === 'image' && part.source.kind === 'base64') {
        parts.push({
          inlineData: { mimeType: part.source.mediaType, data: part.source.data },
        });
      } else if (part.type === 'tool_use') {
        parts.push({
          functionCall: { name: part.name, args: part.input },
        });
      } else if (part.type === 'tool_result') {
        const fnName = toolIdToName.get(part.toolUseId) || 'tool_result';
        let parsedResponse: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(part.content);
          parsedResponse =
            parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : { result: parsed };
        } catch {
          parsedResponse = { result: part.content };
        }
        parts.push({
          functionResponse: { name: fnName, response: parsedResponse },
        });
      }
    }

    if (parts.length === 0) continue;

    // Merge consecutive messages of the same role
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  }

  const payload: Record<string, unknown> = { contents };

  if (req.system) {
    payload.systemInstruction = { parts: [{ text: req.system }] };
  }

  const generationConfig: Record<string, unknown> = {};
  if (req.maxTokens !== undefined) generationConfig.maxOutputTokens = req.maxTokens;
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.topP !== undefined) generationConfig.topP = req.topP;
  if (req.stopSequences && req.stopSequences.length > 0) {
    generationConfig.stopSequences = req.stopSequences;
  }
  if (Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }

  if (req.tools && req.tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: req.tools.map((t) => ({
          name: t.name,
          description: t.description ?? '',
          parameters: sanitizeSchemaForGemini(t.inputSchema),
        })),
      },
    ];
  }

  if (req.toolChoice) {
    if (req.toolChoice.type === 'none') {
      payload.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
    } else if (req.toolChoice.type === 'required') {
      payload.toolConfig = { functionCallingConfig: { mode: 'ANY' } };
    } else if (req.toolChoice.type === 'tool') {
      payload.toolConfig = {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: [req.toolChoice.name],
        },
      };
    } else {
      payload.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
    }
  }

  return payload;
}

export class GeminiAdapter implements ProviderAdapter {
  readonly id = 'gemini' as const;

  private getHeaders(config: ProviderConfig): Record<string, string> {
    if (!config.apiKey) {
      throw new ProviderHttpError(this.id, 401, 'Gemini API key is not configured');
    }
    // Pass key via header instead of query string so it never appears in URLs or logs
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey,
    };
  }

  async complete(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): Promise<CanonicalResponse> {
    const modelPath = encodeURIComponent(targetModel.replace(/^models\//, ''));
    const url = `${config.baseUrl.replace(/\/+$/, '')}/models/${modelPath}:generateContent`;
    const body = canonicalToGeminiPayload(req);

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
    const data = (await res.json()) as GeminiResponsePayload;
    const candidate = data.candidates?.[0];

    const content: CanonicalContentPart[] = [];
    let toolIdx = 0;
    for (const part of candidate?.content?.parts ?? []) {
      if (part.text) {
        content.push({ type: 'text', text: part.text });
      }
      if (part.functionCall) {
        content.push({
          type: 'tool_use',
          id: `call_gemini_${toolIdx++}_${Date.now()}`,
          name: part.functionCall.name,
          input: part.functionCall.args ?? {},
        });
      }
    }

    const hasToolCall = content.some((c) => c.type === 'tool_use');
    return {
      id: req.id,
      model: targetModel,
      provider: this.id,
      content,
      stopReason: mapGeminiFinishReason(candidate?.finishReason, hasToolCall),
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  }

  async *stream(
    req: CanonicalRequest,
    targetModel: string,
    config: ProviderConfig,
    signal?: AbortSignal,
  ): AsyncGenerator<CanonicalStreamEvent, void, unknown> {
    const modelPath = encodeURIComponent(targetModel.replace(/^models\//, ''));
    const url = `${config.baseUrl.replace(/\/+$/, '')}/models/${modelPath}:streamGenerateContent?alt=sse`;
    const body = canonicalToGeminiPayload(req);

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
      throw new ProviderHttpError(this.id, 502, 'Upstream Gemini returned an empty stream body');
    }

    yield {
      type: 'message_start',
      id: req.id,
      model: targetModel,
      provider: this.id,
    };

    let toolIndex = 0;
    let sawToolCall = false;
    let finishReason: string | undefined;
    let latestUsage: CanonicalUsage = { inputTokens: 0, outputTokens: 0 };

    for await (const sse of parseSSEStream(res.body)) {
      let chunk: GeminiResponsePayload;
      try {
        chunk = JSON.parse(sse.data) as GeminiResponsePayload;
      } catch {
        continue;
      }

      if (chunk.usageMetadata) {
        latestUsage = {
          inputTokens: chunk.usageMetadata.promptTokenCount ?? latestUsage.inputTokens,
          outputTokens: chunk.usageMetadata.candidatesTokenCount ?? latestUsage.outputTokens,
        };
        yield { type: 'usage', usage: latestUsage };
      }

      const candidate = chunk.candidates?.[0];
      if (!candidate) continue;

      for (const part of candidate.content?.parts ?? []) {
        if (part.text) {
          yield { type: 'text_delta', index: 0, text: part.text };
        }
        if (part.functionCall) {
          sawToolCall = true;
          const idx = toolIndex++;
          const callId = `call_gemini_${idx}_${Date.now()}`;
          yield {
            type: 'tool_call_start',
            index: idx,
            id: callId,
            name: part.functionCall.name,
          };
          yield {
            type: 'tool_call_delta',
            index: idx,
            id: callId,
            argumentsDelta: JSON.stringify(part.functionCall.args ?? {}),
          };
        }
      }

      if (candidate.finishReason) {
        finishReason = candidate.finishReason;
      }
    }

    yield {
      type: 'message_stop',
      stopReason: mapGeminiFinishReason(finishReason, sawToolCall),
      usage: latestUsage,
    };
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
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      return (data.models ?? []).map((m) => ({
        id: m.name.replace(/^models\//, ''),
        provider: this.id,
      }));
    } catch {
      return [];
    }
  }
}
