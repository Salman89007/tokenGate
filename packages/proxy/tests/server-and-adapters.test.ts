import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ProxyConfig } from '@tokengate/core';
import { createProxyServer } from '../src/server.js';

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of events) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * In-memory mock fetch that speaks Ollama, OpenAI, OpenRouter, Anthropic, and
 * Gemini wire protocols (both JSON and SSE streaming + tool calls).
 */
async function mockUpstreamFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const rawBody = typeof init?.body === 'string' ? init.body : '';
  const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
  const headers = (init?.headers ?? {}) as Record<string, string>;

  // Ollama /api/tags
  if (url.endsWith('/ollama/api/tags')) {
    return jsonResponse({ models: [{ name: 'qwen2.5-coder:7b' }] });
  }

  // OpenAI / OpenRouter /models
  if (url.endsWith('/openai/models') || url.endsWith('/openrouter/models')) {
    return jsonResponse({ data: [] });
  }

  // Gemini /models
  if (url.endsWith('/gemini/models')) {
    return jsonResponse({ models: [] });
  }

  // OpenAI / Ollama / OpenRouter /chat/completions
  if (url.endsWith('/chat/completions')) {
    if (body.model === 'trigger-429') {
      return jsonResponse({ error: { message: 'Rate limited' } }, 429);
    }
    const wantsTool = Array.isArray(body.tools) && body.tools.length > 0;
    if (body.stream) {
      if (wantsTool) {
        return sseResponse([
          `data: ${JSON.stringify({
            id: 'chatcmpl_mock',
            object: 'chat.completion.chunk',
            created: 1,
            model: body.model,
            choices: [
              {
                index: 0,
                delta: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_mock_1',
                      type: 'function',
                      function: { name: 'get_time', arguments: '' },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          })}\n\n`,
          `data: ${JSON.stringify({
            id: 'chatcmpl_mock',
            object: 'chat.completion.chunk',
            created: 1,
            model: body.model,
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: '{"tz":"UTC"}' } }],
                },
                finish_reason: 'tool_calls',
              },
            ],
            usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
          })}\n\n`,
          'data: [DONE]\n\n',
        ]);
      }

      return sseResponse([
        `data: ${JSON.stringify({
          id: 'chatcmpl_mock',
          object: 'chat.completion.chunk',
          created: 1,
          model: body.model,
          choices: [{ index: 0, delta: { content: 'Hi from mock!' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
        })}\n\n`,
        'data: [DONE]\n\n',
      ]);
    }

    return jsonResponse({
      id: 'chatcmpl_mock',
      object: 'chat.completion',
      created: 1,
      model: body.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'Hello non-stream' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 },
    });
  }

  // Anthropic /v1/messages
  if (url.endsWith('/anthropic/v1/messages')) {
    if (!headers['x-api-key']) return jsonResponse({ error: { message: 'Missing key' } }, 401);
    if (body.stream) {
      return sseResponse([
        `event: message_start\ndata: ${JSON.stringify({
          type: 'message_start',
          message: { id: 'msg_anth', model: body.model, usage: { input_tokens: 9, output_tokens: 0 } },
        })}\n\n`,
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        })}\n\n`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'Anthropic stream OK' },
        })}\n\n`,
        `event: message_delta\ndata: ${JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: 'end_turn' },
          usage: { output_tokens: 5 },
        })}\n\n`,
        `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
      ]);
    }

    return jsonResponse({
      id: 'msg_anth',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: 'Anthropic JSON OK' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 9, output_tokens: 4 },
    });
  }

  // Gemini :streamGenerateContent and :generateContent
  if (url.includes('/gemini/models/')) {
    if (!headers['x-goog-api-key']) return jsonResponse({ error: { message: 'Missing key' } }, 401);
    if (url.includes(':streamGenerateContent')) {
      return sseResponse([
        `data: ${JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'get_time', args: { tz: 'UTC' } } }],
              },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 14, candidatesTokenCount: 6 },
        })}\n\n`,
      ]);
    }
    return jsonResponse({
      candidates: [
        {
          content: { role: 'model', parts: [{ text: 'Gemini JSON OK' }] },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 },
    });
  }

  return jsonResponse({ error: `Unhandled mock URL: ${url}` }, 404);
}

describe('Proxy server + all 5 adapters end-to-end (mock upstream)', () => {
  let proxy: FastifyInstance;

  beforeAll(() => {
    vi.stubGlobal('fetch', mockUpstreamFetch);

    const config: ProxyConfig = {
      host: '127.0.0.1',
      port: 0,
      defaultProvider: 'ollama',
      guardrails: {
        scrubberEnabled: true,
        scrubberApplyToLocal: false,
        trimmerEnabled: false,
        autoFailoverToOllama: false,
        defaultOllamaModel: 'qwen2.5-coder:7b',
      },
      modelMappings: [
        { alias: 'haiku', target: { provider: 'ollama', model: 'qwen2.5-coder:7b' } },
        { alias: 'sonnet', target: { provider: 'gemini', model: 'gemini-2.5-flash' } },
      ],
      providers: {
        ollama: { id: 'ollama', name: 'Ollama', baseUrl: 'http://mock.local/ollama', enabled: true, isLocal: true, timeoutMs: 5000, priority: 100 },
        openai: { id: 'openai', name: 'OpenAI', baseUrl: 'http://mock.local/openai', enabled: true, isLocal: false, apiKey: 'sk-test', timeoutMs: 5000, priority: 20 },
        anthropic: { id: 'anthropic', name: 'Anthropic', baseUrl: 'http://mock.local/anthropic', enabled: true, isLocal: false, apiKey: 'sk-ant-test', timeoutMs: 5000, priority: 10 },
        gemini: { id: 'gemini', name: 'Gemini', baseUrl: 'http://mock.local/gemini', enabled: true, isLocal: false, apiKey: 'AIza-test', timeoutMs: 5000, priority: 30 },
        openrouter: { id: 'openrouter', name: 'OpenRouter', baseUrl: 'http://mock.local/openrouter', enabled: true, isLocal: false, apiKey: 'sk-or-test', timeoutMs: 5000, priority: 40 },
      },
    };

    proxy = createProxyServer({ config });
  });

  afterAll(async () => {
    await proxy.close();
    vi.unstubAllGlobals();
  });

  it('serves /health without leaking any API keys', async () => {
    const res = await proxy.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('sk-test');
    expect(res.body).not.toContain('AIza-test');
    const json = res.json();
    expect(json.status).toBe('ok');
    expect(json.providers).toHaveLength(5);
  });

  it('lists configured aliases and Ollama models on GET /v1/models', async () => {
    const res = await proxy.inject({ method: 'GET', url: '/v1/models' });
    expect(res.statusCode).toBe(200);
    const ids = (res.json().data as Array<{ id: string }>).map((m) => m.id);
    expect(ids).toContain('haiku');
    expect(ids).toContain('sonnet');
    expect(ids).toContain('ollama/qwen2.5-coder:7b');
  });

  it('translates Anthropic /v1/messages streaming + tool_use -> Ollama OpenAI-compat and back', async () => {
    const res = await proxy.inject({
      method: 'POST',
      url: '/v1/messages',
      payload: {
        model: 'haiku',
        max_tokens: 128,
        stream: true,
        messages: [{ role: 'user', content: 'What time is it?' }],
        tools: [{ name: 'get_time', input_schema: { type: 'object', properties: { tz: { type: 'string' } } } }],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-tokengate-provider']).toBe('ollama');
    expect(res.body).toContain('event: message_start');
    expect(res.body).toContain('"type":"tool_use","id":"call_mock_1","name":"get_time"');
    expect(res.body).toContain('"partial_json":"{\\"tz\\":\\"UTC\\"}"');
    expect(res.body).toContain('"stop_reason":"tool_use"');
    expect(res.body).toContain('event: message_stop');
  });

  it('translates Anthropic /v1/messages streaming + tool_use -> Gemini native SSE and back', async () => {
    const res = await proxy.inject({
      method: 'POST',
      url: '/v1/messages',
      payload: {
        model: 'sonnet',
        max_tokens: 128,
        stream: true,
        messages: [{ role: 'user', content: 'What time is it?' }],
        tools: [{ name: 'get_time', input_schema: { type: 'object', properties: { tz: { type: 'string' } } } }],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-tokengate-provider']).toBe('gemini');
    expect(res.body).toContain('"type":"tool_use"');
    expect(res.body).toContain('"name":"get_time"');
    expect(res.body).toContain('"stop_reason":"tool_use"');
  });

  it('translates OpenAI /v1/chat/completions streaming -> Anthropic native SSE and back', async () => {
    const res = await proxy.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: {
        model: 'anthropic/claude-sonnet-4-20250514',
        stream: true,
        messages: [{ role: 'user', content: 'Say hi' }],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-tokengate-provider']).toBe('anthropic');
    expect(res.body).toContain('Anthropic stream OK');
    expect(res.body).toContain('data: [DONE]');
  });

  it('routes OpenAI and OpenRouter non-streaming requests cleanly', async () => {
    const openaiRes = await proxy.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'openai/gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(openaiRes.statusCode).toBe(200);
    expect(openaiRes.json().choices[0].message.content).toBe('Hello non-stream');

    const orRes = await proxy.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'openrouter/meta-llama/llama-3.1-8b-instruct', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(orRes.statusCode).toBe(200);
    expect(orRes.headers['x-tokengate-provider']).toBe('openrouter');
  });

  it('propagates upstream 429 before committing SSE 200 headers', async () => {
    const res = await proxy.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: {
        model: 'openai/trigger-429',
        stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('openai_429');
  });
});
