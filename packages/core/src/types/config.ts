import type { ClientFormat, ProviderId } from './canonical.js';

export interface ProviderTarget {
  provider: ProviderId;
  model: string;
}

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  baseUrl: string;
  enabled: boolean;
  isLocal: boolean;
  /** In-memory API key (never persisted to SQLite or logged). */
  apiKey?: string;
  timeoutMs: number;
  priority: number;
}

export interface ModelMappingConfig {
  id?: number;
  alias: string;
  target: ProviderTarget;
  fallbacks?: ProviderTarget[];
  enabled?: boolean;
  priority?: number;
}

export interface RoutingRuleConfig {
  id?: number;
  name: string;
  priority: number;
  enabled: boolean;
  matchModelGlob?: string | null;
  matchProjectTag?: string | null;
  matchHeaderKey?: string | null;
  matchHeaderValue?: string | null;
  minPromptChars?: number | null;
  maxPromptChars?: number | null;
  targetChain: ProviderTarget[];
}

export type BudgetLimitAction = 'pause' | 'local_only';

export interface BudgetConfig {
  id?: number;
  projectTag: string; // '__global__' for global cap
  dailyTokenLimit?: number | null;
  monthlyTokenLimit?: number | null;
  dailyUsdLimit?: number | null;
  monthlyUsdLimit?: number | null;
  onLimitAction: BudgetLimitAction;
  enabled: boolean;
}

export interface ModelPricingEntry {
  id?: number;
  providerId: ProviderId;
  modelPattern: string;
  inputCostPer1mUsd: number;
  outputCostPer1mUsd: number;
  isUserOverride?: boolean;
}

export interface FailoverAttempt {
  provider: ProviderId;
  model: string;
  statusCode?: number;
  error?: string;
  latencyMs: number;
}

export interface UsageLogEntry {
  id?: number;
  requestId: string;
  timestamp?: string;
  projectTag: string;
  clientFormat: ClientFormat;
  requestedModel: string;
  resolvedProviderId: ProviderId;
  resolvedModel: string;
  tokensIn: number;
  tokensOut: number;
  tokensSavedEst: number;
  estimatedCostUsd: number;
  latencyMs: number;
  statusCode: number;
  failoverCount: number;
  failoverTrace: FailoverAttempt[];
  wasLocalFallback: boolean;
  errorCode?: string | null;
}

export interface ScrubberEventEntry {
  id?: number;
  requestId: string;
  timestamp?: string;
  projectTag: string;
  targetProviderId: ProviderId;
  ruleId: string;
  category: string;
  redactionCount: number;
  action: 'redacted' | 'blocked';
}

export interface GuardrailSettings {
  scrubberEnabled: boolean;
  scrubberApplyToLocal: boolean;
  trimmerEnabled: boolean;
  autoFailoverToOllama: boolean;
  defaultOllamaModel: string;
}

export interface ProxyConfig {
  host: string;
  port: number;
  providers: Record<ProviderId, ProviderConfig>;
  modelMappings: ModelMappingConfig[];
  routingRules?: RoutingRuleConfig[];
  budgets?: BudgetConfig[];
  guardrails?: GuardrailSettings;
  defaultProvider?: ProviderId;
  /** SQLite path (defaults to ':memory:' in tests or OS app data path in CLI). */
  dbPath?: string;
  /** Optional bearer token protecting /admin/* endpoints. */
  adminToken?: string;
}
