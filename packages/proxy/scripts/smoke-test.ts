/**
 * Live adapter smoke-test script.
 *
 * Spins up TokenGate on an ephemeral 127.0.0.1 port and sends real streaming +
 * tool-call requests through every configured provider (Ollama if running locally,
 * plus OpenAI, Anthropic, Gemini, and OpenRouter if their API keys are in env).
 *
 * Usage:
 *   npm run smoke
 *   OPENAI_API_KEY=... GEMINI_API_KEY=... npm run smoke
 */

import type { ProviderId } from '@tokengate/core';
import { createDefaultConfig } from '../src/config/defaults.js';
import { createProxyServer } from '../src/server.js';

interface TargetSpec {
  provider: ProviderId;
  model: string;
  envVar?: string;
}

const TARGETS: TargetSpec[] = [
  { provider: 'ollama', model: process.env.OLLAMA_TEST_MODEL || 'qwen2.5-coder:7b' },
  { provider: 'openai', model: process.env.OPENAI_TEST_MODEL || 'gpt-4o-mini', envVar: 'OPENAI_API_KEY' },
  { provider: 'anthropic', model: process.env.ANTHROPIC_TEST_MODEL || 'claude-3-5-haiku-20241022', envVar: 'ANTHROPIC_API_KEY' },
  { provider: 'gemini', model: process.env.GEMINI_TEST_MODEL || 'gemini-2.5-flash', envVar: 'GEMINI_API_KEY' },
  { provider: 'openrouter', model: process.env.OPENROUTER_TEST_MODEL || 'openai/gpt-4o-mini', envVar: 'OPENROUTER_API_KEY' },
];

async function isOllamaReachable(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function runOpenAIStreamToolTest(proxyUrl: string, model: string): Promise<string> {
  const res = await fetch(`${proxyUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      max_tokens: 128,
      messages: [
        { role: 'system', content: 'Always call the get_weather tool when asked about weather.' },
        { role: 'user', content: 'What is the weather in Tokyo?' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_weather',
            description: 'Return current weather for a city',
            parameters: {
              type: 'object',
              properties: { city: { type: 'string' } },
              required: ['city'],
            },
          },
        },
      ],
    }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
  const hasDone = body.includes('[DONE]');
  const hasTool = body.includes('get_weather');
  return `status=200 sseDone=${hasDone} toolCall=${hasTool} bytes=${body.length}`;
}

async function runAnthropicStreamToolTest(proxyUrl: string, model: string): Promise<string> {
  const res = await fetch(`${proxyUrl}/v1/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      stream: true,
      max_tokens: 128,
      system: 'Always call the get_weather tool when asked about weather.',
      messages: [{ role: 'user', content: 'What is the weather in Paris?' }],
      tools: [
        {
          name: 'get_weather',
          description: 'Return current weather for a city',
          input_schema: {
            type: 'object',
            properties: { city: { type: 'string' } },
            required: ['city'],
          },
        },
      ],
    }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
  const hasStop = body.includes('event: message_stop');
  const hasTool = body.includes('get_weather');
  return `status=200 messageStop=${hasStop} toolUse=${hasTool} bytes=${body.length}`;
}

async function main() {
  const config = createDefaultConfig(process.env);
  config.port = 0; // Ephemeral port
  const app = createProxyServer({ config });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });

  console.log(`[SmokeTest] TokenGate running at ${address}\n`);

  const ollamaUp = await isOllamaReachable(config.providers.ollama.baseUrl);
  let passed = 0;
  let skipped = 0;
  let failed = 0;

  for (const target of TARGETS) {
    if (target.provider === 'ollama' && !ollamaUp) {
      console.log(`- [SKIP] ollama (not reachable at ${config.providers.ollama.baseUrl})`);
      skipped++;
      continue;
    }
    if (target.envVar && !process.env[target.envVar]) {
      console.log(`- [SKIP] ${target.provider} (${target.envVar} not set)`);
      skipped++;
      continue;
    }

    const qualified = `${target.provider}/${target.model}`;
    try {
      const openaiSummary = await runOpenAIStreamToolTest(address, qualified);
      const anthropicSummary = await runAnthropicStreamToolTest(address, qualified);
      console.log(`- [PASS] ${qualified}`);
      console.log(`    OpenAI /v1/chat/completions : ${openaiSummary}`);
      console.log(`    Anthropic /v1/messages      : ${anthropicSummary}`);
      passed++;
    } catch (err) {
      console.error(`- [FAIL] ${qualified}: ${err instanceof Error ? err.message : err}`);
      failed++;
    }
  }

  await app.close();
  console.log(`\nSummary: ${passed} passed, ${skipped} skipped, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
