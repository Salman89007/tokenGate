import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProxyConfig } from '@tokengate/core';
import { createProxyServer } from '../src/server.js';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) controller.enqueue(encoder.encode(e));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function makeBaseConfig(): ProxyConfig {
  return {
    host: '127.0.0.1',
    port: 0,
    defaultProvider: 'ollama',
    modelMappings: [
      { alias: 'fast', target: { provider: 'openai', model: 'gpt-4o-mini' } },
    ],
    guardrails: {
      scrubberEnabled: true,
      scrubberApplyToLocal: false,
      trimmerEnabled: true,
      autoFailoverToOllama: true,
      defaultOllamaModel: 'qwen2.5-coder:7b',
    },
    providers: {
      ollama: { id: 'ollama', name: 'Ollama', baseUrl: 'http://mock.local/ollama', enabled: true, isLocal: true, timeoutMs: 5000, priority: 100 },
      openai: { id: 'openai', name: 'OpenAI', baseUrl: 'http://mock.local/openai', enabled: true, isLocal: false, apiKey: 'sk-test', timeoutMs: 5000, priority: 20 },
      anthropic: { id: 'anthropic', name: 'Anthropic', baseUrl: 'http://mock.local/anthropic', enabled: true, isLocal: false, apiKey: 'sk-ant-test', timeoutMs: 5000, priority: 10 },
      gemini: { id: 'gemini', name: 'Gemini', baseUrl: 'http://mock.local/gemini', enabled: true, isLocal: false, apiKey: 'AIza-test', timeoutMs: 5000, priority: 30 },
      openrouter: { id: 'openrouter', name: 'OpenRouter', baseUrl: 'http://mock.local/openrouter', enabled: true, isLocal: false, apiKey: 'sk-or-test', timeoutMs: 5000, priority: 40 },
    },
  };
}

describe('Phase 2: Routing, Failover, Budget Caps, Secret Scrubber, Trimmer & SQLite Usage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('auto-fails over from OpenAI (429) -> Gemini (503) -> local Ollama (200) for streaming SSE', async () => {
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/openai/')) return jsonResponse({ error: { message: 'rate limit' } }, 429);
      if (url.includes('/gemini/')) return jsonResponse({ error: { message: 'overloaded' } }, 503);
      if (url.includes('/ollama/')) {
        return sseResponse([
          `data: ${JSON.stringify({
            id: 'chatcmpl_local',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'qwen2.5-coder:7b',
            choices: [{ index: 0, delta: { content: 'Saved by Ollama!' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
          })}\n\n`,
          'data: [DONE]\n\n',
        ]);
      }
      return jsonResponse({}, 404);
    });

    const config = makeBaseConfig();
    config.routingRules = [
      {
        name: 'Cloud chain with local fallback',
        priority: 1,
        enabled: true,
        matchModelGlob: 'fast',
        targetChain: [
          { provider: 'openai', model: 'gpt-4o-mini' },
          { provider: 'gemini', model: 'gemini-2.5-flash' },
        ],
      },
    ];

    const app = createProxyServer({ config });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: {
        model: 'fast',
        stream: true,
        messages: [{ role: 'user', content: 'Hello!' }],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-tokengate-provider']).toBe('ollama');
    expect(res.headers['x-tokengate-failovers']).toBe('2');
    expect(res.body).toContain('Saved by Ollama!');

    const logs = app.tokengateStore.listUsageLogs(5);
    expect(logs).toHaveLength(1);
    expect(logs[0].resolvedProviderId).toBe('ollama');
    expect(logs[0].failoverCount).toBe(2);
    expect(logs[0].wasLocalFallback).toBe(true);
    expect(logs[0].estimatedCostUsd).toBe(0);

    await app.close();
  });

  it('routes by prompt length, project tag, and request header', async () => {
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/gemini/')) {
        return jsonResponse({
          candidates: [{ content: { role: 'model', parts: [{ text: 'from-gemini' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 5 },
        });
      }
      return jsonResponse({
        id: 'ok',
        object: 'chat.completion',
        created: 1,
        model: 'qwen2.5-coder:7b',
        choices: [{ index: 0, message: { role: 'assistant', content: 'from-ollama' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      });
    });

    const config = makeBaseConfig();
    config.routingRules = [
      {
        name: 'Long prompts go to Gemini',
        priority: 10,
        enabled: true,
        minPromptChars: 100,
        matchProjectTag: 'research',
        matchHeaderKey: 'x-priority',
        matchHeaderValue: 'high',
        targetChain: [{ provider: 'gemini', model: 'gemini-2.5-pro' }],
      },
    ];

    const app = createProxyServer({ config });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { 'x-tokengate-project': 'research', 'x-priority': 'high' },
      payload: {
        model: 'any-model',
        messages: [{ role: 'user', content: 'A'.repeat(150) }],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-tokengate-provider']).toBe('gemini');
    await app.close();
  });

  it('scrubs secrets before outbound cloud request and logs metadata only (never the secret)', async () => {
    let outboundBody = '';
    vi.stubGlobal('fetch', async (_input: string | URL | Request, init?: RequestInit) => {
      outboundBody = String(init?.body || '');
      return jsonResponse({
        id: 'ok',
        object: 'chat.completion',
        created: 1,
        model: 'gpt-4o-mini',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Received' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 20, completion_tokens: 2, total_tokens: 22 },
      });
    });

    const app = createProxyServer({ config: makeBaseConfig() });
    const secretKey = 'AKIAIOSFODNN7EXAMPLE';
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: {
        model: 'fast',
        messages: [
          {
            role: 'user',
            content: `Please check my key ${secretKey}\n\n\n\nRepeat line for trimming test 123456\nRepeat line for trimming test 123456`,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-tokengate-redactions']).toBe('1');
    expect(Number(res.headers['x-tokengate-tokens-saved'])).toBeGreaterThan(0);

    // Outbound body sent to OpenAI must NOT contain the secret
    expect(outboundBody).not.toContain(secretKey);
    expect(outboundBody).toContain('[REDACTED:AWS_KEY]');

    // SQLite scrubber_events must log rule metadata and NEVER the secret
    const events = app.tokengateStore.listScrubberEvents(10);
    expect(events).toHaveLength(1);
    expect(events[0].ruleId).toBe('aws_access_key');
    expect(events[0].redactionCount).toBe(1);
    expect(JSON.stringify(events)).not.toContain(secretKey);

    await app.close();
  });

  it('enforces budget circuit breaker in both pause and local_only modes', async () => {
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input);
      return jsonResponse({
        id: 'ok',
        object: 'chat.completion',
        created: 1,
        model: url.includes('/ollama/') ? 'qwen2.5-coder:7b' : 'gpt-4o-mini',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 600, completion_tokens: 500, total_tokens: 1100 },
      });
    });

    const app = createProxyServer({ config: makeBaseConfig() });

    // 1. Seed a budget for project "proj-pause" with 1000 daily tokens -> pause
    app.tokengateStore.upsertBudget({
      projectTag: 'proj-pause',
      dailyTokenLimit: 1000,
      onLimitAction: 'pause',
      enabled: true,
    });

    // First call uses 1100 tokens -> succeeds and pushes spend over 1000
    const first = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { 'x-tokengate-project': 'proj-pause' },
      payload: { model: 'fast', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(first.statusCode).toBe(200);

    // Second call is paused (HTTP 429)
    const second = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { 'x-tokengate-project': 'proj-pause' },
      payload: { model: 'fast', messages: [{ role: 'user', content: 'hi again' }] },
    });
    expect(second.statusCode).toBe(429);
    expect(second.json().error.code).toBe('budget_exceeded');

    // 2. Switch action to local_only -> routes directly to Ollama instead of pausing
    app.tokengateStore.upsertBudget({
      projectTag: 'proj-pause',
      dailyTokenLimit: 1000,
      onLimitAction: 'local_only',
      enabled: true,
    });

    const third = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { 'x-tokengate-project': 'proj-pause' },
      payload: { model: 'fast', messages: [{ role: 'user', content: 'local fallback please' }] },
    });
    expect(third.statusCode).toBe(200);
    expect(third.headers['x-tokengate-provider']).toBe('ollama');

    await app.close();
  });

  it('supports editable model pricing and admin token authentication', async () => {
    vi.stubGlobal('fetch', async () =>
      jsonResponse({
        id: 'ok',
        object: 'chat.completion',
        created: 1,
        model: 'gpt-4o-mini',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 0, total_tokens: 1_000_000 },
      }),
    );

    const config = makeBaseConfig();
    config.adminToken = 'secret-session-token';
    const app = createProxyServer({ config });

    // Unauthorized admin request rejected
    const unauth = await app.inject({ method: 'GET', url: '/admin/pricing' });
    expect(unauth.statusCode).toBe(401);

    // Update pricing for openai/gpt-4o-mini* to $1.23 per 1M input tokens
    const update = await app.inject({
      method: 'POST',
      url: '/admin/pricing',
      headers: { 'x-tokengate-admin-token': 'secret-session-token' },
      payload: {
        providerId: 'openai',
        modelPattern: 'gpt-4o-mini*',
        inputCostPer1mUsd: 1.23,
        outputCostPer1mUsd: 4.56,
      },
    });
    expect(update.statusCode).toBe(200);

    await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'fast', messages: [{ role: 'user', content: 'test cost' }] },
    });

    const summary = await app.inject({
      method: 'GET',
      url: '/admin/summary',
      headers: { 'x-tokengate-admin-token': 'secret-session-token' },
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().totalCostUsd).toBeCloseTo(1.23, 4);

    // Daily timeseries endpoint
    const ts = await app.inject({
      method: 'GET',
      url: '/admin/timeseries?days=7',
      headers: { 'x-tokengate-admin-token': 'secret-session-token' },
    });
    expect(ts.statusCode).toBe(200);
    expect(ts.json().items).toHaveLength(1);
    expect(ts.json().items[0].requests).toBe(1);

    // Anthropic count_tokens compatibility endpoint
    const countRes = await app.inject({
      method: 'POST',
      url: '/v1/messages/count_tokens',
      payload: {
        model: 'claude-sonnet-4',
        system: 'Be concise.',
        messages: [{ role: 'user', content: 'Hello world from Claude Code!' }],
      },
    });
    expect(countRes.statusCode).toBe(200);
    expect(countRes.json().input_tokens).toBeGreaterThan(0);

    // CSV usage export endpoint (metadata only, no secrets/prompts)
    const csvRes = await app.inject({
      method: 'GET',
      url: '/admin/usage.csv',
      headers: { 'x-tokengate-admin-token': 'secret-session-token' },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('timestamp,request_id,project_tag');
    expect(csvRes.body).toContain('gpt-4o-mini');

    // Toggle routing rule & model mapping via PATCH
    const ruleCreate = await app.inject({
      method: 'POST',
      url: '/admin/rules',
      headers: { 'x-tokengate-admin-token': 'secret-session-token' },
      payload: {
        name: 'Toggleable rule',
        priority: 5,
        enabled: true,
        matchModelGlob: 'local-*',
        targetChain: [{ provider: 'ollama', model: 'qwen2.5-coder:7b' }],
      },
    });
    const ruleId = ruleCreate.json().id as number;
    const ruleToggle = await app.inject({
      method: 'PATCH',
      url: `/admin/rules/${ruleId}`,
      headers: { 'x-tokengate-admin-token': 'secret-session-token' },
      payload: { enabled: false },
    });
    expect(ruleToggle.statusCode).toBe(200);
    expect(app.tokengateStore.listRoutingRules().find((r) => r.id === ruleId)?.enabled).toBe(false);

    await app.close();
  });

  it('passes gemini/gemini-3.5-flash-lite through unchanged even when an empty-condition routing rule exists', async () => {
    let requestedUrl = '';
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      requestedUrl = String(input);
      return jsonResponse({
        candidates: [
          { content: { role: 'model', parts: [{ text: 'ok from 3.5-flash-lite' }] }, finishReason: 'STOP' },
        ],
        usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4 },
      });
    });

    const config = makeBaseConfig();
    config.routingRules = [
      {
        name: 'Incomplete rule without match conditions',
        priority: 1,
        enabled: true,
        matchModelGlob: null,
        matchProjectTag: null,
        matchHeaderKey: null,
        minPromptChars: null,
        maxPromptChars: null,
        targetChain: [{ provider: 'gemini', model: 'gemini-4' }],
      },
    ];

    const app = createProxyServer({ config });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: {
        model: 'gemini/gemini-3.5-flash-lite',
        messages: [{ role: 'user', content: 'Hello!' }],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-tokengate-provider']).toBe('gemini');
    expect(res.headers['x-tokengate-model']).toBe('gemini-3.5-flash-lite');
    expect(requestedUrl).toContain('/models/gemini-3.5-flash-lite:generateContent');
    expect(requestedUrl).not.toContain('gemini-4');

    await app.close();
  });
});
