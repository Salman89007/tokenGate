import { describe, expect, it } from 'vitest';
import type { AnthropicMessagesRequest, CanonicalStreamEvent, OpenAIChatCompletionRequest } from '@tokengate/core';
import {
  anthropicRequestToCanonical,
  canonicalResponseToAnthropic,
  canonicalToAnthropicRequest,
  createAnthropicStreamSerializer,
} from '../src/translators/anthropic-wire.js';
import {
  canonicalResponseToOpenAI,
  canonicalToOpenAIRequest,
  createOpenAIStreamSerializer,
  openaiRequestToCanonical,
} from '../src/translators/openai-wire.js';
import { canonicalToGeminiPayload } from '../src/adapters/gemini.js';

describe('Wire translators (OpenAI <-> Canonical <-> Anthropic <-> Gemini)', () => {
  it('translates OpenAI request with system, tools, and tool results into Anthropic format', () => {
    const openaiReq: OpenAIChatCompletionRequest = {
      model: 'claude-sonnet-4-20250514',
      messages: [
        { role: 'system', content: 'You are a concise assistant.' },
        { role: 'user', content: 'What is the weather in Tokyo?' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_123',
              type: 'function',
              function: { name: 'get_weather', arguments: '{"city":"Tokyo"}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call_123', content: '{"temp_c":22}' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_weather',
            description: 'Get current weather',
            parameters: {
              type: 'object',
              properties: { city: { type: 'string' } },
              required: ['city'],
            },
          },
        },
      ],
      tool_choice: 'auto',
      max_tokens: 512,
      stream: false,
    };

    const canonical = openaiRequestToCanonical(openaiReq, 'req_1');
    expect(canonical.system).toBe('You are a concise assistant.');
    expect(canonical.tools).toHaveLength(1);
    expect(canonical.messages).toHaveLength(3);

    const anthropicReq = canonicalToAnthropicRequest(canonical, 'claude-sonnet-4-20250514');
    expect(anthropicReq.system).toBe('You are a concise assistant.');
    expect(anthropicReq.max_tokens).toBe(512);
    expect(anthropicReq.tools?.[0].name).toBe('get_weather');
    expect(anthropicReq.messages).toHaveLength(3);
    expect(anthropicReq.messages[1].role).toBe('assistant');
    expect(anthropicReq.messages[2].role).toBe('user');
    expect(anthropicReq.messages[2].content).toEqual([
      { type: 'tool_result', tool_use_id: 'call_123', content: '{"temp_c":22}' },
    ]);
  });

  it('translates Anthropic request with array system and tool_result into OpenAI format', () => {
    const anthropicReq: AnthropicMessagesRequest = {
      model: 'gpt-4o-mini',
      max_tokens: 1024,
      system: [
        { type: 'text', text: 'Rule 1.' },
        { type: 'text', text: 'Rule 2.' },
      ],
      messages: [
        { role: 'user', content: 'Check disk space' },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Checking now.' },
            { type: 'tool_use', id: 'toolu_1', name: 'df', input: { path: '/' } },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_1', content: '50% free' },
            { type: 'text', text: 'Thanks, summarize it.' },
          ],
        },
      ],
      tools: [
        {
          name: 'df',
          description: 'Disk free',
          input_schema: { type: 'object', properties: { path: { type: 'string' } } },
        },
      ],
      tool_choice: { type: 'any' },
    };

    const canonical = anthropicRequestToCanonical(anthropicReq, 'req_2');
    expect(canonical.system).toBe('Rule 1.\n\nRule 2.');
    expect(canonical.toolChoice).toEqual({ type: 'required' });

    const openaiReq = canonicalToOpenAIRequest(canonical, 'gpt-4o-mini');
    expect(openaiReq.tool_choice).toBe('required');
    expect(openaiReq.messages[0]).toEqual({ role: 'system', content: 'Rule 1.\n\nRule 2.' });
    // tool_result is split out into its own role='tool' message before the follow-up user text
    expect(openaiReq.messages[3]).toEqual({
      role: 'tool',
      tool_call_id: 'toolu_1',
      content: '50% free',
    });
    expect(openaiReq.messages[4]).toEqual({
      role: 'user',
      content: 'Thanks, summarize it.',
    });
  });

  it('sanitizes JSON schema and maps tool_result to functionResponse for Gemini', () => {
    const canonical = anthropicRequestToCanonical(
      {
        model: 'gemini-2.5-flash',
        max_tokens: 256,
        system: 'Be helpful.',
        messages: [
          { role: 'user', content: 'Run tool' },
          {
            role: 'assistant',
            content: [{ type: 'tool_use', id: 't1', name: 'sum', input: { a: 2, b: 3 } }],
          },
          {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"total":5}' }],
          },
        ],
        tools: [
          {
            name: 'sum',
            description: 'Add two numbers',
            input_schema: {
              $schema: 'http://json-schema.org/draft-07/schema#',
              type: 'object',
              additionalProperties: false,
              properties: { a: { type: 'number' }, b: { type: 'number' } },
            },
          },
        ],
      },
      'req_3',
    );

    const geminiPayload = canonicalToGeminiPayload(canonical) as Record<string, unknown>;
    expect(geminiPayload.systemInstruction).toEqual({ parts: [{ text: 'Be helpful.' }] });
    const tools = geminiPayload.tools as Array<{
      functionDeclarations: Array<{ parameters: Record<string, unknown> }>;
    }>;
    expect(tools[0].functionDeclarations[0].parameters).not.toHaveProperty('$schema');
    expect(tools[0].functionDeclarations[0].parameters).not.toHaveProperty('additionalProperties');

    const contents = geminiPayload.contents as Array<{ role: string; parts: unknown[] }>;
    expect(contents[2]).toEqual({
      role: 'user',
      parts: [{ functionResponse: { name: 'sum', response: { total: 5 } } }],
    });
  });

  it('serializes canonical streaming events into valid Anthropic SSE (text + tool_use)', () => {
    const serialize = createAnthropicStreamSerializer('msg_test', 'claude-sonnet-4');
    const events: CanonicalStreamEvent[] = [
      { type: 'message_start', id: 'msg_test', model: 'claude-sonnet-4', provider: 'openai', usage: { inputTokens: 15 } },
      { type: 'text_delta', index: 0, text: 'Let me check.' },
      { type: 'tool_call_start', index: 0, id: 'call_1', name: 'get_weather' },
      { type: 'tool_call_delta', index: 0, argumentsDelta: '{"city":"Paris"}' },
      { type: 'message_stop', stopReason: 'tool_use', usage: { inputTokens: 15, outputTokens: 24 } },
    ];

    const sseOutput = events.flatMap((e) => serialize(e)).join('');
    expect(sseOutput).toContain('event: message_start');
    expect(sseOutput).toContain('event: content_block_start');
    expect(sseOutput).toContain('"type":"text_delta","text":"Let me check."');
    expect(sseOutput).toContain('"type":"tool_use","id":"call_1","name":"get_weather"');
    expect(sseOutput).toContain('"type":"input_json_delta","partial_json":"{\\"city\\":\\"Paris\\"}"');
    expect(sseOutput).toContain('"stop_reason":"tool_use"');
    expect(sseOutput).toContain('event: message_stop');
  });

  it('serializes canonical streaming events into valid OpenAI SSE with [DONE]', () => {
    const serialize = createOpenAIStreamSerializer('chatcmpl_1', 'qwen2.5-coder:7b');
    const events: CanonicalStreamEvent[] = [
      { type: 'message_start', id: 'chatcmpl_1', model: 'qwen2.5-coder:7b', provider: 'ollama' },
      { type: 'text_delta', index: 0, text: 'Hello ' },
      { type: 'text_delta', index: 0, text: 'world!' },
      { type: 'message_stop', stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 2 } },
    ];

    const sseOutput = events.flatMap((e) => serialize(e)).join('');
    expect(sseOutput).toContain('"role":"assistant"');
    expect(sseOutput).toContain('"content":"Hello "');
    expect(sseOutput).toContain('"finish_reason":"stop"');
    expect(sseOutput).toContain('"total_tokens":12');
    expect(sseOutput).toContain('data: [DONE]');
  });

  it('maps non-streaming canonical responses to both OpenAI and Anthropic formats', () => {
    const canonical = {
      id: 'res_1',
      model: 'test-model',
      provider: 'gemini' as const,
      content: [
        { type: 'text' as const, text: 'Calling tool.' },
        { type: 'tool_use' as const, id: 'call_9', name: 'lookup', input: { q: 'abc' } },
      ],
      stopReason: 'tool_use' as const,
      usage: { inputTokens: 12, outputTokens: 8 },
    };

    const openaiRes = canonicalResponseToOpenAI(canonical);
    expect(openaiRes.choices[0].finish_reason).toBe('tool_calls');
    expect(openaiRes.choices[0].message.tool_calls?.[0].function.name).toBe('lookup');
    expect(openaiRes.usage.total_tokens).toBe(20);

    const anthropicRes = canonicalResponseToAnthropic(canonical);
    expect(anthropicRes.stop_reason).toBe('tool_use');
    expect(anthropicRes.content).toHaveLength(2);
    expect(anthropicRes.usage.input_tokens).toBe(12);
  });
});
