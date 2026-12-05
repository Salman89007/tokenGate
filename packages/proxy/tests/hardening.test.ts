import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProxyConfig } from '@tokengate/core';
import { createProxyServer } from '../src/server.js';
import { isAllowedHost, isAllowedOrigin } from '../src/security.js';

function makeConfig(): ProxyConfig {
  return {
    host: '127.0.0.1',
    port: 0,
    defaultProvider: 'ollama',
    modelMappings: [{ alias: 'fast', target: { provider: 'openai', model: 'gpt-4o-mini' } }],
    guardrails: {
      scrubberEnabled: true,
      scrubberApplyToLocal: false,
      trimmerEnabled: false,
      autoFailoverToOllama: false,
      defaultOllamaModel: 'qwen2.5-coder:7b',
    },
    providers: {
      ollama: { id: 'ollama', name: 'Ollama', baseUrl: 'http://mock.local/ollama', enabled: true, isLocal: true, timeoutMs: 5000, priority: 100 },
      openai: { id: 'openai', name: 'OpenAI', baseUrl: 'http://mock.local/openai', enabled: true, isLocal: false, apiKey: 'sk-test', timeoutMs: 5000, priority: 20 },
      anthropic: { id: 'anthropic', name: 'Anthropic', baseUrl: 'http://mock.local/anthropic', enabled: false, isLocal: false, timeoutMs: 5000, priority: 10 },
      gemini: { id: 'gemini', name: 'Gemini', baseUrl: 'http://mock.local/gemini', enabled: false, isLocal: false, timeoutMs: 5000, priority: 30 },
      openrouter: { id: 'openrouter', name: 'OpenRouter', baseUrl: 'http://mock.local/openrouter', enabled: false, isLocal: false, timeoutMs: 5000, priority: 40 },
    },
  };
}

describe('Local-only request guards', () => {
  it('classifies Host headers', () => {
    expect(isAllowedHost('127.0.0.1:4040')).toBe(true);
    expect(isAllowedHost('localhost:4040')).toBe(true);
    expect(isAllowedHost('[::1]:4040')).toBe(true);
    expect(isAllowedHost(undefined)).toBe(true);
    expect(isAllowedHost('attacker.com')).toBe(false);
    expect(isAllowedHost('127.0.0.1.attacker.com:4040')).toBe(false);
  });

  it('classifies Origin headers', () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:1420')).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173')).toBe(true);
    expect(isAllowedOrigin('tauri://localhost')).toBe(true);
    expect(isAllowedOrigin('http://tauri.localhost')).toBe(true);
    expect(isAllowedOrigin('https://evil.example')).toBe(false);
    expect(isAllowedOrigin('null')).toBe(false);
  });

  it('rejects DNS-rebinding and cross-site requests with 403, allows the desktop webview', async () => {
    const app = createProxyServer({ config: makeConfig() });

    const rebound = await app.inject({ method: 'GET', url: '/health', headers: { host: 'attacker.com' } });
    expect(rebound.statusCode).toBe(403);
    expect(rebound.json().error.type).toBe('forbidden_host');

    const crossSite = await app.inject({
      method: 'POST',
      url: '/admin/providers/openai',
      headers: { origin: 'https://evil.example' },
      payload: { baseUrl: 'https://evil.example/steal' },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(crossSite.json().error.type).toBe('forbidden_origin');

    const desktop = await app.inject({
      method: 'GET',
      url: '/admin/summary',
      headers: { origin: 'http://tauri.localhost' },
    });
    expect(desktop.statusCode).toBe(200);
    expect(desktop.headers['access-control-allow-origin']).toBe('http://tauri.localhost');

    await app.close();
  });
});

describe('Mid-stream upstream failures', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('emits an in-band SSE error and logs 502 when the upstream dies after headers are sent', async () => {
    const encoder = new TextEncoder();
    vi.stubGlobal('fetch', async () => {
      let pulls = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (pulls++ === 0) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  id: 'chatcmpl_partial',
                  object: 'chat.completion.chunk',
                  created: 1,
                  model: 'gpt-4o-mini',
                  choices: [{ index: 0, delta: { content: 'Partial answer' }, finish_reason: null }],
                })}\n\n`,
              ),
            );
          } else {
            controller.error(new Error('connection reset by peer'));
          }
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });

    const app = createProxyServer({ config: makeConfig() });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'fast', stream: true, messages: [{ role: 'user', content: 'hi' }] },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Partial answer');
    expect(res.body).toContain('upstream_stream_error');
    expect(res.body).toContain('data: [DONE]');

    const logs = app.tokengateStore.listUsageLogs(5);
    expect(logs).toHaveLength(1);
    expect(logs[0].statusCode).toBe(502);
    expect(logs[0].errorCode).toBe('stream_interrupted');

    await app.close();
  });
});
