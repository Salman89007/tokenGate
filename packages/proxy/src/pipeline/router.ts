import type {
  CanonicalRequest,
  GuardrailSettings,
  ModelMappingConfig,
  ProviderId,
  ProviderTarget,
  RoutingRuleConfig,
} from '@tokengate/core';
import { matchGlob, resolveModelMapping } from './mapper.js';

export interface RouteDecision {
  matchedRuleName?: string;
  matchedAlias?: string;
  targets: ProviderTarget[];
  promptChars: number;
}

export function computePromptChars(req: CanonicalRequest): number {
  let chars = req.system?.length ?? 0;
  for (const msg of req.messages) {
    for (const part of msg.content) {
      if (part.type === 'text') chars += part.text.length;
      else if (part.type === 'tool_result') chars += part.content.length;
    }
  }
  return chars;
}

/**
 * Deterministic rule-based router.
 * Evaluates enabled rules in ascending priority order (first match wins).
 * Falls back to model mapping, then appends local Ollama if auto-failover is enabled.
 */
export function resolveRoute(
  req: CanonicalRequest,
  rules: RoutingRuleConfig[],
  mappings: ModelMappingConfig[],
  guardrails: GuardrailSettings,
  defaultProvider: ProviderId = 'ollama',
): RouteDecision {
  const promptChars = computePromptChars(req);
  const projectTag = req.projectTag || 'default';
  const headers = req.headers ?? {};

  const sortedRules = rules
    .filter((r) => r.enabled && r.targetChain.length > 0)
    .sort((a, b) => a.priority - b.priority);

  let matchedRuleName: string | undefined;
  let matchedAlias: string | undefined;
  let targets: ProviderTarget[] = [];

  for (const rule of sortedRules) {
    // Require at least one explicit match condition so an incomplete rule
    // cannot silently hijack every request (use matchModelGlob="*" for an intentional catch-all).
    const hasCondition = Boolean(
      rule.matchModelGlob ||
        rule.matchProjectTag ||
        rule.matchHeaderKey ||
        (rule.minPromptChars !== null && rule.minPromptChars !== undefined) ||
        (rule.maxPromptChars !== null && rule.maxPromptChars !== undefined),
    );
    if (!hasCondition) continue;

    if (rule.matchModelGlob && !matchGlob(rule.matchModelGlob.toLowerCase(), req.model.toLowerCase())) {
      continue;
    }
    if (rule.matchProjectTag && !matchGlob(rule.matchProjectTag.toLowerCase(), projectTag.toLowerCase())) {
      continue;
    }
    if (rule.matchHeaderKey) {
      const val = headers[rule.matchHeaderKey.toLowerCase()];
      if (val === undefined) continue;
      if (rule.matchHeaderValue && !matchGlob(rule.matchHeaderValue.toLowerCase(), val.toLowerCase())) {
        continue;
      }
    }
    if (rule.minPromptChars !== null && rule.minPromptChars !== undefined && promptChars < rule.minPromptChars) {
      continue;
    }
    if (rule.maxPromptChars !== null && rule.maxPromptChars !== undefined && promptChars > rule.maxPromptChars) {
      continue;
    }

    matchedRuleName = rule.name;
    targets = [...rule.targetChain];
    break;
  }

  if (targets.length === 0) {
    const mapped = resolveModelMapping(req.model, mappings, defaultProvider);
    matchedAlias = mapped.matchedAlias;
    targets = [...mapped.targets];
  }

  // Ensure local Ollama sits at the end of the failover chain when enabled
  if (guardrails.autoFailoverToOllama && !targets.some((t) => t.provider === 'ollama')) {
    targets.push({
      provider: 'ollama',
      model: guardrails.defaultOllamaModel,
    });
  }

  return {
    matchedRuleName,
    matchedAlias,
    targets,
    promptChars,
  };
}
