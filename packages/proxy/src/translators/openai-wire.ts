import type {
  CanonicalContentPart,
  CanonicalMessage,
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStopReason,
  CanonicalStreamEvent,
  CanonicalToolChoice,
  OpenAIChatCompletionChunk,
  OpenAIChatCompletionRequest,
  OpenAIChatCompletionResponse,
  OpenAIContentPart,
  OpenAIFinishReason,
  OpenAIMessage,
  OpenAIToolCall,
} from '@tokengate/core';
import { formatSSE } from '../utils/sse.js';

export function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { _raw: raw };
  }
}

export function mapOpenAIFinishReason(reason: OpenAIFinishReason | string | undefined): CanonicalStopReason {
  switch (reason) {
    case 'tool_calls':
      return 'tool_use';
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'content_filter';
    case 'stop':
    default:
      return 'end_turn';
  }
}

export function mapCanonicalToOpenAIFinishReason(reason: CanonicalStopReason): OpenAIFinishReason {
  switch (reason) {
    case 'tool_use':
      return 'tool_calls';
    case 'max_tokens':
      return 'length';
    case 'content_filter':
      return 'content_filter';
    case 'end_turn':
    case 'stop_sequence':
    case 'error':
    default:
      return 'stop';
  }
}

/**
 * Inbound: OpenAI Chat Completions request -> CanonicalRequest.
 */
export function openaiRequestToCanonical(
  req: OpenAIChatCompletionRequest,
  requestId: string,
  headers?: Record<string, string>,
): CanonicalRequest {
  const systemParts: string[] = [];
  const messages: CanonicalMessage[] = [];

  for (const msg of req.messages) {
    if (msg.role === 'system' || msg.role === 'developer') {
      const text = extractOpenAIText(msg.content);
      if (text) systemParts.push(text);
      continue;
    }

    if (msg.role === 'tool') {
      messages.push({
        role: 'tool',
        content: [
          {
            type: 'tool_result',
            toolUseId: msg.tool_call_id || 'unknown_tool_call',
            content: extractOpenAIText(msg.content),
          },
        ],
      });
      continue;
    }

    const parts: CanonicalContentPart[] = [];
    if (typeof msg.content === 'string') {
      if (msg.content.length > 0) {
        parts.push({ type: 'text', text: msg.content });
      }
    } else if (Array.isArray(msg.content)) {
      for (const p of msg.content) {
        if (p.type === 'text') {
          parts.push({ type: 'text', text: p.text });
        } else if (p.type === 'image_url') {
          parts.push(parseImageUrl(p.image_url.url));
        }
      }
    }

    if (msg.role === 'assistant' && msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        parts.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.function.name,
          input: safeJsonParse(tc.function.arguments),
        });
      }
    }

    messages.push({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: parts,
    });
  }

  let toolChoice: CanonicalToolChoice | undefined;
  if (req.tool_choice === 'auto') toolChoice = { type: 'auto' };
  else if (req.tool_choice === 'none') toolChoice = { type: 'none' };
  else if (req.tool_choice === 'required') toolChoice = { type: 'required' };
  else if (req.tool_choice && typeof req.tool_choice === 'object') {
    toolChoice = { type: 'tool', name: req.tool_choice.function.name };
  }

  const stopSequences =
    typeof req.stop === 'string' ? [req.stop] : Array.isArray(req.stop) ? req.stop : undefined;

  return {
    id: requestId,
    clientFormat: 'openai',
    model: req.model,
    system: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
    messages,
    tools: req.tools?.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      inputSchema: t.function.parameters ?? { type: 'object', properties: {} },
    })),
    toolChoice,
    stream: Boolean(req.stream),
    maxTokens: req.max_completion_tokens ?? req.max_tokens,
    temperature: req.temperature,
    topP: req.top_p,
    stopSequences,
    headers,
    projectTag: headers?.['x-tokengate-project'] || 'default',
  };
}

/**
 * Outbound: CanonicalRequest -> OpenAI Chat Completions payload.
 * Used by OpenAI, Ollama, and OpenRouter adapters.
 */
export function canonicalToOpenAIRequest(
  req: CanonicalRequest,
  targetModel: string,
  options: { includeStreamUsage?: boolean } = {},
): OpenAIChatCompletionRequest {
  const messages: OpenAIMessage[] = [];

  if (req.system) {
    messages.push({ role: 'system', content: req.system });
  }

  for (const msg of req.messages) {
    // Anthropic clients place tool_result blocks inside role='user' messages;
    // OpenAI expects separate role='tool' messages for each tool_result.
    const toolResults = msg.content.filter((p) => p.type === 'tool_result');
    const nonToolParts = msg.content.filter((p) => p.type !== 'tool_result');

    if (toolResults.length > 0) {
      for (const tr of toolResults) {
        if (tr.type === 'tool_result') {
          messages.push({
            role: 'tool',
            tool_call_id: tr.toolUseId,
            content: tr.content,
          });
        }
      }
      if (nonToolParts.length === 0) continue;
    }

    if (msg.role === 'assistant') {
      const textParts = nonToolParts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('');

      const toolCalls: OpenAIToolCall[] = nonToolParts
        .filter((p): p is Extract<CanonicalContentPart, { type: 'tool_use' }> => p.type === 'tool_use')
        .map((p) => ({
          id: p.id,
          type: 'function',
          function: {
            name: p.name,
            arguments: JSON.stringify(p.input ?? {}),
          },
        }));

      const assistantMsg: OpenAIMessage = {
        role: 'assistant',
        content: textParts.length > 0 ? textParts : toolCalls.length > 0 ? null : '',
      };
      if (toolCalls.length > 0) {
        assistantMsg.tool_calls = toolCalls;
      }
      messages.push(assistantMsg);
      continue;
    }

    // User message
    const hasImages = nonToolParts.some((p) => p.type === 'image');
    if (!hasImages) {
      const text = nonToolParts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
      messages.push({ role: 'user', content: text });
    } else {
      const contentParts: OpenAIContentPart[] = [];
      for (const p of nonToolParts) {
        if (p.type === 'text') {
          contentParts.push({ type: 'text', text: p.text });
        } else if (p.type === 'image') {
          const url =
            p.source.kind === 'url'
              ? p.source.url
              : `data:${p.source.mediaType};base64,${p.source.data}`;
          contentParts.push({ type: 'image_url', image_url: { url } });
        }
      }
      messages.push({ role: 'user', content: contentParts });
    }
  }

  const payload: OpenAIChatCompletionRequest = {
    model: targetModel,
    messages,
    stream: req.stream,
  };

  if (req.stream && options.includeStreamUsage !== false) {
    payload.stream_options = { include_usage: true };
  }
  if (req.maxTokens !== undefined) payload.max_tokens = req.maxTokens;
  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.topP !== undefined) payload.top_p = req.topP;
  if (req.stopSequences && req.stopSequences.length > 0) payload.stop = req.stopSequences;

  if (req.tools && req.tools.length > 0) {
    payload.tools = req.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));
  }

  if (req.toolChoice) {
    if (req.toolChoice.type === 'auto') payload.tool_choice = 'auto';
    else if (req.toolChoice.type === 'none') payload.tool_choice = 'none';
    else if (req.toolChoice.type === 'required') payload.tool_choice = 'required';
    else if (req.toolChoice.type === 'tool') {
      payload.tool_choice = { type: 'function', function: { name: req.toolChoice.name } };
    }
  }

  return payload;
}

/**
 * Outbound to client: CanonicalResponse -> OpenAI non-streaming JSON response.
 */
export function canonicalResponseToOpenAI(res: CanonicalResponse): OpenAIChatCompletionResponse {
  const text = res.content
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('');

  const toolCalls: OpenAIToolCall[] = res.content
    .filter((p): p is Extract<CanonicalContentPart, { type: 'tool_use' }> => p.type === 'tool_use')
    .map((p) => ({
      id: p.id,
      type: 'function',
      function: {
        name: p.name,
        arguments: JSON.stringify(p.input ?? {}),
      },
    }));

  return {
    id: res.id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: res.model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: text.length > 0 ? text : toolCalls.length > 0 ? null : '',
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: mapCanonicalToOpenAIFinishReason(res.stopReason),
      },
    ],
    usage: {
      prompt_tokens: res.usage.inputTokens,
      completion_tokens: res.usage.outputTokens,
      total_tokens: res.usage.inputTokens + res.usage.outputTokens,
    },
  };
}

/**
 * Stateful serializer: CanonicalStreamEvent -> OpenAI SSE chunks (`data: {...}\n\n`).
 */
export function createOpenAIStreamSerializer(fallbackId: string, fallbackModel: string) {
  let id = fallbackId;
  let model = fallbackModel;
  const created = Math.floor(Date.now() / 1000);
  let sentRole = false;
  let latestUsage: { inputTokens: number; outputTokens: number } | undefined;

  return function serialize(event: CanonicalStreamEvent): string[] {
    const out: string[] = [];

    switch (event.type) {
      case 'message_start': {
        id = event.id || id;
        model = event.model || model;
        if (!sentRole) {
          sentRole = true;
          const chunk: OpenAIChatCompletionChunk = {
            id,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
          };
          out.push(formatSSE(chunk));
        }
        break;
      }

      case 'text_delta': {
        const chunk: OpenAIChatCompletionChunk = {
          id,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [{ index: 0, delta: { content: event.text }, finish_reason: null }],
        };
        out.push(formatSSE(chunk));
        break;
      }

      case 'tool_call_start': {
        const chunk: OpenAIChatCompletionChunk = {
          id,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: event.index,
                    id: event.id,
                    type: 'function',
                    function: { name: event.name, arguments: '' },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        };
        out.push(formatSSE(chunk));
        break;
      }

      case 'tool_call_delta': {
        const chunk: OpenAIChatCompletionChunk = {
          id,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: event.index,
                    function: { arguments: event.argumentsDelta },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        };
        out.push(formatSSE(chunk));
        break;
      }

      case 'usage': {
        latestUsage = event.usage;
        break;
      }

      case 'message_stop': {
        const usage = event.usage ?? latestUsage;
        const finishChunk: OpenAIChatCompletionChunk = {
          id,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [
            {
              index: 0,
              delta: {},
              finish_reason: mapCanonicalToOpenAIFinishReason(event.stopReason),
            },
          ],
          ...(usage
            ? {
                usage: {
                  prompt_tokens: usage.inputTokens,
                  completion_tokens: usage.outputTokens,
                  total_tokens: usage.inputTokens + usage.outputTokens,
                },
              }
            : {}),
        };
        out.push(formatSSE(finishChunk));
        out.push(formatSSE('[DONE]'));
        break;
      }

      case 'error': {
        out.push(
          formatSSE({
            error: {
              message: event.message,
              type: event.code,
              code: event.code,
            },
          }),
        );
        out.push(formatSSE('[DONE]'));
        break;
      }
    }

    return out;
  };
}

function extractOpenAIText(content: string | OpenAIContentPart[] | null | undefined): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  return content
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('\n');
}

function parseImageUrl(url: string): CanonicalContentPart {
  const dataUriMatch = /^data:([^;]+);base64,(.+)$/.exec(url);
  if (dataUriMatch) {
    return {
      type: 'image',
      source: { kind: 'base64', mediaType: dataUriMatch[1], data: dataUriMatch[2] },
    };
  }
  return { type: 'image', source: { kind: 'url', url } };
}
