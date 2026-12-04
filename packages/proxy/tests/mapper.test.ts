import { describe, expect, it } from 'vitest';
import type { ModelMappingConfig } from '@tokengate/core';
import { resolveModelMapping } from '../src/pipeline/mapper.js';

const mappings: ModelMappingConfig[] = [
  {
    alias: 'sonnet',
    target: { provider: 'gemini', model: 'gemini-2.5-pro' },
    fallbacks: [{ provider: 'ollama', model: 'qwen2.5-coder:7b' }],
    enabled: true,
  },
  {
    alias: 'haiku',
    target: { provider: 'ollama', model: 'qwen2.5-coder:7b' },
    enabled: true,
  },
  {
    alias: 'claude-3-5-*',
    target: { provider: 'openrouter', model: 'anthropic/claude-3.5-sonnet' },
    enabled: true,
  },
  {
    alias: 'disabled-alias',
    target: { provider: 'openai', model: 'gpt-4o' },
    enabled: false,
  },
];

describe('Model mapping resolver', () => {
  it('resolves exact aliases with fallbacks', () => {
    const res = resolveModelMapping('sonnet', mappings);
    expect(res.matchedAlias).toBe('sonnet');
    expect(res.targets).toEqual([
      { provider: 'gemini', model: 'gemini-2.5-pro' },
      { provider: 'ollama', model: 'qwen2.5-coder:7b' },
    ]);
  });

  it('resolves glob patterns', () => {
    const res = resolveModelMapping('claude-3-5-sonnet-20241022', mappings);
    expect(res.matchedAlias).toBe('claude-3-5-*');
    expect(res.targets[0]).toEqual({
      provider: 'openrouter',
      model: 'anthropic/claude-3.5-sonnet',
    });
  });

  it('parses explicit provider/model syntax', () => {
    const res = resolveModelMapping('ollama/llama3.2:3b', mappings);
    expect(res.targets).toEqual([{ provider: 'ollama', model: 'llama3.2:3b' }]);
  });

  it('infers provider from model family prefixes', () => {
    expect(resolveModelMapping('gpt-4o-mini', []).targets[0].provider).toBe('openai');
    expect(resolveModelMapping('gemini-2.5-flash', []).targets[0].provider).toBe('gemini');
    expect(resolveModelMapping('claude-sonnet-4-20250514', []).targets[0].provider).toBe('anthropic');
  });

  it('skips disabled mappings and falls back to defaultProvider', () => {
    const res = resolveModelMapping('disabled-alias', mappings, 'ollama');
    expect(res.matchedAlias).toBeUndefined();
    expect(res.targets).toEqual([{ provider: 'ollama', model: 'disabled-alias' }]);
  });
});
