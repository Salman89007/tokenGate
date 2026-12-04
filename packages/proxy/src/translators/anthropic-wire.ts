import type {
  AnthropicContentBlock,
  AnthropicMessage,
  AnthropicMessagesRequest,
  AnthropicMessagesResponse,
  AnthropicStopReason,
  CanonicalContentPart,
  CanonicalMessage,
  CanonicalRequest,
  CanonicalResponse,
  CanonicalStopReason,
  CanonicalStreamEvent,
  CanonicalToolChoice,
} from '@tokengate/core';
import { formatSSE } from '../utils/sse.js';

export function mapAnthropicStopReason(reason: AnthropicStopReason | string | undefined): CanonicalStopReason {
  switch (reason) {
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'stop_sequence':
      return 'stop_sequence';
    case 'end_turn':
    default:
      return 'end_turn';
  }
}

export function mapCanonicalToAnthropicStopReason(reason: CanonicalStopReason): AnthropicStopReason {
  switch (reason) {
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'stop_sequence':
      return 'stop_sequence';
    case 'end_turn':
    case 'content_filter':
    case 'error':
    default:
      return 'end_turn';
  }
}

/**
 * Inbound: Anthropic Messages API request -> CanonicalRequest.
 */
export function anthropicRequestToCanonical(
  req: AnthropicMessagesRequest,
  requestId: string,
  headers?: Record<string, string>,
): CanonicalRequest {
  let system: string | undefined;
  if (typeof req.system === 'string') {
    system = req.system;
  } else if (Array.isArray(req.system)) {
    system = req.system.map((b) => b.text).join('\n\n');
  }

  const messages: CanonicalMessage[] = req.messages.map((msg) => {
    const parts: CanonicalContentPart[] = [];
    if (typeof msg.content === 'string') {
      parts.push({ type: 'text', text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text') {
          parts.push({ type: 'text', text: block.text });
        } else if (block.type === 'image') {
          if (block.source.type === 'base64') {
            parts.push({
              type: 'image',
              source: {
                kind: 'base64',
                mediaType: block.source.media_type,
                data: block.source.data,
              },
            });
          } else {
            parts.push({
              type: 'image',
              source: { kind: 'url', url: block.source.url },
            });
          }
        } else if (block.type === 'tool_use') {
          parts.push({
            type: 'tool_use',
            id: block.id,
            name: block.name,
            input: block.input ?? {},
          });
        } else if (block.type === 'tool_result') {
          const text =
            typeof block.content === 'string'
              ? block.content
              : Array.isArray(block.content)
                ? block.content.map((c) => c.text).join('\n')
                : '';
          parts.push({
            type: 'tool_result',
            toolUseId: block.tool_use_id,
            content: text,
            isError: block.is_error,
          });
        }
      }
    }

    return {
      role: msg.role,
      content: parts,
    };
  });

  let toolChoice: CanonicalToolChoice | undefined;
  if (req.tool_choice) {
    if (req.tool_choice.type === 'auto') toolChoice = { type: 'auto' };
    else if (req.tool_choice.type === 'any') toolChoice = { type: 'required' };
    else if (req.tool_choice.type === 'none') toolChoice = { type: 'none' };
    else if (req.tool_choice.type === 'tool') {
      toolChoice = { type: 'tool', name: req.tool_choice.name };
    }
  }

  return {
    id: requestId,
    clientFormat: 'anthropic',
    model: req.model,
    system,
    messages,
    tools: req.tools?.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.input_schema,
    })),
    toolChoice,
    stream: Boolean(req.stream),
    maxTokens: req.max_tokens,
    temperature: req.temperature,
    topP: req.top_p,
    stopSequences: req.stop_sequences,
    headers,
    projectTag: headers?.['x-tokengate-project'] || 'default',
  };
}

/**
 * Outbound: CanonicalRequest -> Anthropic Messages API payload.
 * Merges consecutive user/tool messages so Anthropic's alternating-role rule holds.
 */
export function canonicalToAnthropicRequest(
  req: CanonicalRequest,
  targetModel: string,
): AnthropicMessagesRequest {
  const messages: AnthropicMessage[] = [];

  for (const msg of req.messages) {
    const targetRole: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user';
    const blocks: AnthropicContentBlock[] = [];

    for (const part of msg.content) {
      if (part.type === 'text') {
        blocks.push({ type: 'text', text: part.text });
      } else if (part.type === 'image') {
        if (part.source.kind === 'base64') {
          blocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: part.source.mediaType,
              data: part.source.data,
            },
          });
        } else {
          blocks.push({
            type: 'image',
            source: { type: 'url', url: part.source.url },
          });
        }
      } else if (part.type === 'tool_use') {
        blocks.push({
          type: 'tool_use',
          id: part.id,
          name: part.name,
          input: part.input,
        });
      } else if (part.type === 'tool_result') {
        blocks.push({
          type: 'tool_result',
          tool_use_id: part.toolUseId,
          content: part.content,
          ...(part.isError ? { is_error: true } : {}),
        });
      }
    }

    if (blocks.length === 0) continue;

    // Merge consecutive messages of the same role (e.g. multiple OpenAI `tool` messages)
    const prev = messages[messages.length - 1];
    if (prev && prev.role === targetRole && Array.isArray(prev.content)) {
      prev.content.push(...blocks);
    } else {
      messages.push({ role: targetRole, content: blocks });
    }
  }

  const payload: AnthropicMessagesRequest = {
    model: targetModel,
    messages,
    max_tokens: req.maxTokens ?? 4096,
    stream: req.stream,
  };

  if (req.system) payload.system = req.system;
  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.topP !== undefined) payload.top_p = req.topP;
  if (req.stopSequences && req.stopSequences.length > 0) {
    payload.stop_sequences = req.stopSequences;
  }

  if (req.tools && req.tools.length > 0) {
    payload.tools = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));
  }

  if (req.toolChoice) {
    if (req.toolChoice.type === 'auto') payload.tool_choice = { type: 'auto' };
    else if (req.toolChoice.type === 'required') payload.tool_choice = { type: 'any' };
    else if (req.toolChoice.type === 'none') payload.tool_choice = { type: 'none' };
    else if (req.toolChoice.type === 'tool') {
      payload.tool_choice = { type: 'tool', name: req.toolChoice.name };
    }
  }

  return payload;
}

/**
 * Outbound to client: CanonicalResponse -> Anthropic non-streaming JSON response.
 */
export function canonicalResponseToAnthropic(res: CanonicalResponse): AnthropicMessagesResponse {
  const content: AnthropicContentBlock[] = [];
  for (const part of res.content) {
    if (part.type === 'text') {
      content.push({ type: 'text', text: part.text });
    } else if (part.type === 'tool_use') {
      content.push({
        type: 'tool_use',
        id: part.id,
        name: part.name,
        input: part.input,
      });
    }
  }

  return {
    id: res.id,
    type: 'message',
    role: 'assistant',
    model: res.model,
    content,
    stop_reason: mapCanonicalToAnthropicStopReason(res.stopReason),
    stop_sequence: null,
    usage: {
      input_tokens: res.usage.inputTokens,
      output_tokens: res.usage.outputTokens,
    },
  };
}

/**
 * Stateful serializer: CanonicalStreamEvent -> Anthropic Messages SSE events.
 * Maintains strict block lifecycle (content_block_start -> delta* -> content_block_stop)
 * so Claude Code and official Anthropic SDKs parse every stream cleanly.
 */
export function createAnthropicStreamSerializer(fallbackId: string, fallbackModel: string) {
  let id = fallbackId;
  let model = fallbackModel;
  let started = false;
  let activeBlockIndex: number | null = null;
  let activeBlockKind: 'text' | 'tool_use' | null = null;
  let nextBlockIndex = 0;
  // Map canonical tool_call index -> Anthropic content block index
  const toolIndexToBlockIndex = new Map<number, number>();
  let latestUsage = { inputTokens: 0, outputTokens: 0 };

  function ensureMessageStart(out: string[]) {
    if (started) return;
    started = true;
    out.push(
      formatSSE(
        {
          type: 'message_start',
          message: {
            id,
            type: 'message',
            role: 'assistant',
            content: [],
            model,
            stop_reason: null,
            stop_sequence: null,
            usage: {
              input_tokens: latestUsage.inputTokens,
              output_tokens: 0,
            },
          },
        },
        'message_start',
      ),
    );
  }

  function closeActiveBlock(out: string[]) {
    if (activeBlockIndex !== null) {
      out.push(
        formatSSE(
          { type: 'content_block_stop', index: activeBlockIndex },
          'content_block_stop',
        ),
      );
      activeBlockIndex = null;
      activeBlockKind = null;
    }
  }

  return function serialize(event: CanonicalStreamEvent): string[] {
    const out: string[] = [];

    switch (event.type) {
      case 'message_start': {
        id = event.id || id;
        model = event.model || model;
        if (event.usage?.inputTokens !== undefined) {
          latestUsage.inputTokens = event.usage.inputTokens;
        }
        ensureMessageStart(out);
        break;
      }

      case 'text_delta': {
        ensureMessageStart(out);
        if (activeBlockKind !== 'text') {
          closeActiveBlock(out);
          activeBlockIndex = nextBlockIndex++;
          activeBlockKind = 'text';
          out.push(
            formatSSE(
              {
                type: 'content_block_start',
                index: activeBlockIndex,
                content_block: { type: 'text', text: '' },
              },
              'content_block_start',
            ),
          );
        }
        out.push(
          formatSSE(
            {
              type: 'content_block_delta',
              index: activeBlockIndex,
              delta: { type: 'text_delta', text: event.text },
            },
            'content_block_delta',
          ),
        );
        break;
      }

      case 'tool_call_start': {
        ensureMessageStart(out);
        closeActiveBlock(out);
        const blockIdx = nextBlockIndex++;
        toolIndexToBlockIndex.set(event.index, blockIdx);
        activeBlockIndex = blockIdx;
        activeBlockKind = 'tool_use';
        out.push(
          formatSSE(
            {
              type: 'content_block_start',
              index: blockIdx,
              content_block: {
                type: 'tool_use',
                id: event.id,
                name: event.name,
                input: {},
              },
            },
            'content_block_start',
          ),
        );
        break;
      }

      case 'tool_call_delta': {
        ensureMessageStart(out);
        const blockIdx = toolIndexToBlockIndex.get(event.index) ?? activeBlockIndex;
        if (blockIdx !== null && event.argumentsDelta) {
          out.push(
            formatSSE(
              {
                type: 'content_block_delta',
                index: blockIdx,
                delta: {
                  type: 'input_json_delta',
                  partial_json: event.argumentsDelta,
                },
              },
              'content_block_delta',
            ),
          );
        }
        break;
      }

      case 'usage': {
        latestUsage = {
          inputTokens: event.usage.inputTokens || latestUsage.inputTokens,
          outputTokens: event.usage.outputTokens || latestUsage.outputTokens,
        };
        break;
      }

      case 'message_stop': {
        ensureMessageStart(out);
        closeActiveBlock(out);
        const usage = event.usage ?? latestUsage;
        out.push(
          formatSSE(
            {
              type: 'message_delta',
              delta: {
                stop_reason: mapCanonicalToAnthropicStopReason(event.stopReason),
                stop_sequence: null,
              },
              usage: {
                output_tokens: usage.outputTokens,
              },
            },
            'message_delta',
          ),
        );
        out.push(formatSSE({ type: 'message_stop' }, 'message_stop'));
        break;
      }

      case 'error': {
        out.push(
          formatSSE(
            {
              type: 'error',
              error: {
                type: event.code,
                message: event.message,
              },
            },
            'error',
          ),
        );
        break;
      }
    }

    return out;
  };
}
