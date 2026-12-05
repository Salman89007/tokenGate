import {
  type CanonicalRequest,
  type CanonicalResponse,
  type CanonicalStreamEvent,
  type CanonicalUsage,
  type FailoverAttempt,
  type GuardrailSettings,
  type ProviderId,
  type ProviderTarget,
  type ProxyConfig,
  scrubCanonicalRequest,
  trimCanonicalRequest,
} from '@tokengate/core';
import { type ProviderAdapter, ProviderHttpError } from '../adapters/index.js';
import type { TokenGateStore } from '../db/store.js';
import { BudgetExceededError, evaluateBudgets } from './budget.js';
import { resolveRoute } from './router.js';

export const DEFAULT_GUARDRAILS: GuardrailSettings = {
  scrubberEnabled: true,
  scrubberApplyToLocal: false,
  trimmerEnabled: false,
  autoFailoverToOllama: true,
  defaultOllamaModel: 'qwen2.5-coder:7b',
};

export interface PipelineContext {
  config: ProxyConfig;
  adapters: Record<ProviderId, ProviderAdapter>;
  store: TokenGateStore;
}

export interface PreparedExecution {
  request: CanonicalRequest;
  targets: ProviderTarget[];
  tokensSavedEst: number;
  wasLocalOnlyBudget: boolean;
  scrubberRedactions: number;
}

export interface NonStreamingExecutionResult {
  response: CanonicalResponse;
  provider: ProviderId;
  model: string;
  failoverTrace: FailoverAttempt[];
  wasLocalFallback: boolean;
  tokensSavedEst: number;
  scrubberRedactions: number;
}

export interface StreamingExecutionResult {
  provider: ProviderId;
  model: string;
  firstEvent: IteratorResult<CanonicalStreamEvent, void>;
  stream: AsyncGenerator<CanonicalStreamEvent, void, unknown>;
  failoverTrace: FailoverAttempt[];
  wasLocalFallback: boolean;
  tokensSavedEst: number;
  scrubberRedactions: number;
  finishLogging: (usage: CanonicalUsage, statusCode: number, errorCode?: string) => void;
}

function getEffectiveGuardrails(ctx: PipelineContext): GuardrailSettings {
  const fromDb = ctx.store.getSetting<Partial<GuardrailSettings>>('guardrails', {});
  return {
    ...DEFAULT_GUARDRAILS,
    ...ctx.config.guardrails,
    ...fromDb,
  };
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof ProviderHttpError) return err.retryable;
  // Network errors, DNS errors, timeouts, connection refused -> retryable
  return true;
}

/**
 * Runs routing, budget enforcement, optional token trimming, and secret scrubbing.
 */
export function prepareExecution(req: CanonicalRequest, ctx: PipelineContext): PreparedExecution {
  const guardrails = getEffectiveGuardrails(ctx);
  const projectTag = req.projectTag || 'default';

  const dbRules = ctx.store.listRoutingRules();
  const rules = dbRules.length > 0 ? dbRules : (ctx.config.routingRules ?? []);

  const dbMappings = ctx.store.listModelMappings();
  const mappings = dbMappings.length > 0 ? dbMappings : ctx.config.modelMappings;

  const route = resolveRoute(req, rules, mappings, guardrails, ctx.config.defaultProvider ?? 'ollama');
  let targets = route.targets;

  // Budget circuit breaker
  const dbBudgets = ctx.store.listBudgets();
  const budgets = dbBudgets.length > 0 ? dbBudgets : (ctx.config.budgets ?? []);
  const budgetEval = evaluateBudgets(projectTag, budgets, ctx.store);

  let wasLocalOnlyBudget = false;
  if (budgetEval.exceeded) {
    if (budgetEval.action === 'pause') {
      throw new BudgetExceededError(projectTag, budgetEval.reason || 'Budget limit exceeded');
    }
    // local_only: strip all cloud providers and force local Ollama
    wasLocalOnlyBudget = true;
    const localTargets = targets.filter((t) => t.provider === 'ollama');
    targets =
      localTargets.length > 0
        ? localTargets
        : [{ provider: 'ollama', model: guardrails.defaultOllamaModel }];
  }

  let processedReq = req;
  let tokensSavedEst = 0;

  // Optional light token trimming (whitespace + consecutive duplicate lines only)
  if (guardrails.trimmerEnabled) {
    const trimmed = trimCanonicalRequest(processedReq);
    processedReq = trimmed.request;
    tokensSavedEst = trimmed.tokensSavedEst;
  }

  // Secret scrubber: always run before any request could leave the machine to a cloud provider
  const hasCloudTarget = targets.some((t) => !ctx.config.providers[t.provider]?.isLocal);
  let scrubberRedactions = 0;

  if (guardrails.scrubberEnabled && (hasCloudTarget || guardrails.scrubberApplyToLocal)) {
    const scrubbed = scrubCanonicalRequest(processedReq);
    processedReq = scrubbed.request;
    scrubberRedactions = scrubbed.totalRedactions;

    // Log metadata ONLY — never log the matched secret or prompt text
    const primaryProvider = targets[0]?.provider ?? 'ollama';
    for (const finding of scrubbed.findings) {
      ctx.store.insertScrubberEvent({
        requestId: req.id,
        projectTag,
        targetProviderId: primaryProvider,
        ruleId: finding.ruleId,
        category: finding.category,
        redactionCount: finding.count,
        action: 'redacted',
      });
    }
  }

  return {
    request: processedReq,
    targets,
    tokensSavedEst,
    wasLocalOnlyBudget,
    scrubberRedactions,
  };
}

function logRouteDecision(
  req: CanonicalRequest,
  target: ProviderTarget,
  attemptIndex: number,
): void {
  const suffix = attemptIndex > 0 ? ` (failover #${attemptIndex})` : '';
  console.log(
    `[TokenGate] route: requested="${req.model}" -> upstream="${target.provider}/${target.model}"${suffix}`,
  );
}

/**
 * Executes a non-streaming request through the failover chain and logs usage to SQLite.
 */
export async function executeNonStreaming(
  req: CanonicalRequest,
  ctx: PipelineContext,
  signal?: AbortSignal,
): Promise<NonStreamingExecutionResult> {
  const startedAt = Date.now();
  const prepared = prepareExecution(req, ctx);
  const failoverTrace: FailoverAttempt[] = [];
  let lastError: unknown;

  for (let i = 0; i < prepared.targets.length; i++) {
    const target = prepared.targets[i];
    const providerCfg = ctx.config.providers[target.provider];
    const adapter = ctx.adapters[target.provider];
    if (!providerCfg || !adapter) continue;

    // Skip unconfigured cloud providers if another target remains in the chain
    if (!providerCfg.isLocal && !providerCfg.apiKey && i < prepared.targets.length - 1) {
      failoverTrace.push({
        provider: target.provider,
        model: target.model,
        statusCode: 401,
        error: 'missing_api_key',
        latencyMs: 0,
      });
      continue;
    }

    const attemptStart = Date.now();
    logRouteDecision(req, target, i);
    try {
      const response = await adapter.complete(prepared.request, target.model, providerCfg, signal);
      const totalLatency = Date.now() - startedAt;
      const wasLocalFallback =
        prepared.wasLocalOnlyBudget || (i > 0 && target.provider === 'ollama');
      const costUsd = ctx.store.estimateCostUsd(
        target.provider,
        target.model,
        response.usage.inputTokens,
        response.usage.outputTokens,
      );

      ctx.store.insertUsageLog({
        requestId: req.id,
        projectTag: req.projectTag || 'default',
        clientFormat: req.clientFormat,
        requestedModel: req.model,
        resolvedProviderId: target.provider,
        resolvedModel: target.model,
        tokensIn: response.usage.inputTokens,
        tokensOut: response.usage.outputTokens,
        tokensSavedEst: prepared.tokensSavedEst,
        estimatedCostUsd: costUsd,
        latencyMs: totalLatency,
        statusCode: 200,
        failoverCount: failoverTrace.length,
        failoverTrace,
        wasLocalFallback,
      });

      return {
        response,
        provider: target.provider,
        model: target.model,
        failoverTrace,
        wasLocalFallback,
        tokensSavedEst: prepared.tokensSavedEst,
        scrubberRedactions: prepared.scrubberRedactions,
      };
    } catch (err) {
      lastError = err;
      const attemptMs = Date.now() - attemptStart;
      const statusCode = err instanceof ProviderHttpError ? err.statusCode : 502;
      failoverTrace.push({
        provider: target.provider,
        model: target.model,
        statusCode,
        error: err instanceof Error ? err.message.slice(0, 120) : 'upstream_error',
        latencyMs: attemptMs,
      });

      if (!isRetryableError(err) || i === prepared.targets.length - 1) {
        break;
      }
    }
  }

  // Record failed request against the target that actually ran
  const lastAttempt = failoverTrace[failoverTrace.length - 1];
  const lastTarget = lastAttempt ?? prepared.targets[0];
  const statusCode = lastError instanceof ProviderHttpError ? lastError.statusCode : 502;
  ctx.store.insertUsageLog({
    requestId: req.id,
    projectTag: req.projectTag || 'default',
    clientFormat: req.clientFormat,
    requestedModel: req.model,
    resolvedProviderId: lastTarget?.provider ?? 'ollama',
    resolvedModel: lastTarget?.model ?? req.model,
    tokensIn: 0,
    tokensOut: 0,
    tokensSavedEst: prepared.tokensSavedEst,
    estimatedCostUsd: 0,
    latencyMs: Date.now() - startedAt,
    statusCode,
    failoverCount: Math.max(0, failoverTrace.length - 1),
    failoverTrace,
    wasLocalFallback: false,
    errorCode: String(statusCode),
  });

  throw lastError ?? new Error('No available provider in failover chain');
}

/**
 * Executes a streaming request through the failover chain.
 * Peeks the first SSE event from each candidate before committing HTTP 200 headers,
 * so 429 / 5xx / timeout / connection errors seamlessly fail over to the next provider.
 */
export async function executeStreaming(
  req: CanonicalRequest,
  ctx: PipelineContext,
  signal?: AbortSignal,
): Promise<StreamingExecutionResult> {
  const startedAt = Date.now();
  const prepared = prepareExecution(req, ctx);
  const failoverTrace: FailoverAttempt[] = [];
  let lastError: unknown;

  for (let i = 0; i < prepared.targets.length; i++) {
    const target = prepared.targets[i];
    const providerCfg = ctx.config.providers[target.provider];
    const adapter = ctx.adapters[target.provider];
    if (!providerCfg || !adapter) continue;

    if (!providerCfg.isLocal && !providerCfg.apiKey && i < prepared.targets.length - 1) {
      failoverTrace.push({
        provider: target.provider,
        model: target.model,
        statusCode: 401,
        error: 'missing_api_key',
        latencyMs: 0,
      });
      continue;
    }

    const attemptStart = Date.now();
    logRouteDecision(req, target, i);
    try {
      const stream = adapter.stream(prepared.request, target.model, providerCfg, signal);
      const firstEvent = await stream.next();
      const wasLocalFallback =
        prepared.wasLocalOnlyBudget || (i > 0 && target.provider === 'ollama');

      const finishLogging = (usage: CanonicalUsage, statusCode: number, errorCode?: string) => {
        const costUsd = ctx.store.estimateCostUsd(
          target.provider,
          target.model,
          usage.inputTokens,
          usage.outputTokens,
        );
        ctx.store.insertUsageLog({
          requestId: req.id,
          projectTag: req.projectTag || 'default',
          clientFormat: req.clientFormat,
          requestedModel: req.model,
          resolvedProviderId: target.provider,
          resolvedModel: target.model,
          tokensIn: usage.inputTokens,
          tokensOut: usage.outputTokens,
          tokensSavedEst: prepared.tokensSavedEst,
          estimatedCostUsd: costUsd,
          latencyMs: Date.now() - startedAt,
          statusCode,
          failoverCount: failoverTrace.length,
          failoverTrace,
          wasLocalFallback,
          errorCode,
        });
      };

      return {
        provider: target.provider,
        model: target.model,
        firstEvent,
        stream,
        failoverTrace,
        wasLocalFallback,
        tokensSavedEst: prepared.tokensSavedEst,
        scrubberRedactions: prepared.scrubberRedactions,
        finishLogging,
      };
    } catch (err) {
      lastError = err;
      const attemptMs = Date.now() - attemptStart;
      const statusCode = err instanceof ProviderHttpError ? err.statusCode : 502;
      failoverTrace.push({
        provider: target.provider,
        model: target.model,
        statusCode,
        error: err instanceof Error ? err.message.slice(0, 120) : 'upstream_error',
        latencyMs: attemptMs,
      });

      if (!isRetryableError(err) || i === prepared.targets.length - 1) {
        break;
      }
    }
  }

  const lastAttempt = failoverTrace[failoverTrace.length - 1];
  const lastTarget = lastAttempt ?? prepared.targets[0];
  const statusCode = lastError instanceof ProviderHttpError ? lastError.statusCode : 502;
  ctx.store.insertUsageLog({
    requestId: req.id,
    projectTag: req.projectTag || 'default',
    clientFormat: req.clientFormat,
    requestedModel: req.model,
    resolvedProviderId: lastTarget?.provider ?? 'ollama',
    resolvedModel: lastTarget?.model ?? req.model,
    tokensIn: 0,
    tokensOut: 0,
    tokensSavedEst: prepared.tokensSavedEst,
    estimatedCostUsd: 0,
    latencyMs: Date.now() - startedAt,
    statusCode,
    failoverCount: Math.max(0, failoverTrace.length - 1),
    failoverTrace,
    wasLocalFallback: false,
    errorCode: String(statusCode),
  });

  throw lastError ?? new Error('No available provider in failover chain');
}
