import type { ModelMappingConfig, ProviderId, ProviderTarget } from '@tokengate/core';

const KNOWN_PROVIDERS = new Set<ProviderId>([
  'ollama',
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
]);

export interface ResolvedModelChain {
  requestedModel: string;
  matchedAlias?: string;
  targets: ProviderTarget[];
}

/**
 * Resolves a client's requested model name into an ordered list of provider targets.
 *
 * Resolution order:
 * 1. Exact or wildcard match in `modelMappings` (e.g. "sonnet", "haiku", "claude-3-5-*")
 * 2. Explicit `provider/model` prefix (e.g. "ollama/qwen2.5-coder:7b", "gemini/gemini-2.5-flash")
 * 3. Prefix inference (e.g. "claude-*" -> anthropic, "gpt-*" / "o1*" / "o3*" -> openai, "gemini-*" -> gemini)
 * 4. Fallback to `defaultProvider` (defaults to "ollama")
 */
export function resolveModelMapping(
  requestedModel: string,
  mappings: ModelMappingConfig[],
  defaultProvider: ProviderId = 'ollama',
): ResolvedModelChain {
  const normalized = requestedModel.trim();

  // 1. Check configured mappings (exact match first, then glob/wildcard)
  const activeMappings = mappings.filter((m) => m.enabled !== false);
  const exact = activeMappings.find((m) => m.alias.toLowerCase() === normalized.toLowerCase());
  const matched =
    exact ?? activeMappings.find((m) => matchGlob(m.alias.toLowerCase(), normalized.toLowerCase()));

  if (matched) {
    return {
      requestedModel: normalized,
      matchedAlias: matched.alias,
      targets: [matched.target, ...(matched.fallbacks ?? [])],
    };
  }

  // 2. Explicit `provider/model` prefix
  const slashIdx = normalized.indexOf('/');
  if (slashIdx > 0) {
    const maybeProvider = normalized.slice(0, slashIdx).toLowerCase() as ProviderId;
    const rest = normalized.slice(slashIdx + 1);
    if (KNOWN_PROVIDERS.has(maybeProvider) && rest.length > 0) {
      return {
        requestedModel: normalized,
        targets: [{ provider: maybeProvider, model: rest }],
      };
    }
  }

  // 3. Heuristic provider inference by model family
  const lower = normalized.toLowerCase();
  if (lower.startsWith('claude-') || lower.includes('sonnet') || lower.includes('haiku') || lower.includes('opus')) {
    return {
      requestedModel: normalized,
      targets: [{ provider: 'anthropic', model: normalized }],
    };
  }
  if (lower.startsWith('gpt-') || lower.startsWith('o1') || lower.startsWith('o3') || lower.startsWith('o4')) {
    return {
      requestedModel: normalized,
      targets: [{ provider: 'openai', model: normalized }],
    };
  }
  if (lower.startsWith('gemini-')) {
    return {
      requestedModel: normalized,
      targets: [{ provider: 'gemini', model: normalized }],
    };
  }

  // 4. Default provider (Ollama)
  return {
    requestedModel: normalized,
    targets: [{ provider: defaultProvider, model: normalized }],
  };
}

export function matchGlob(pattern: string, value: string): boolean {
  if (!pattern.includes('*')) return pattern === value;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(value);
}
