import type { FastifyInstance } from 'fastify';
import type {
  BudgetConfig,
  GuardrailSettings,
  ModelMappingConfig,
  ModelPricingEntry,
  ProviderId,
  RoutingRuleConfig,
} from '@tokengate/core';
import { DEFAULT_GUARDRAILS, type PipelineContext } from '../pipeline/executor.js';

export function registerAdminRoutes(app: FastifyInstance, ctx: PipelineContext): void {
  // Optional bearer token guard for localhost Admin API (used when launched by Tauri)
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/admin')) return;
    if (!ctx.config.adminToken) return;
    const token = request.headers['x-tokengate-admin-token'];
    if (token !== ctx.config.adminToken) {
      return reply.status(401).send({ error: 'Unauthorized admin request' });
    }
  });

  // Dashboard summary
  app.get('/admin/summary', async () => ctx.store.getDashboardSummary());

  // Daily time-series chart data
  app.get<{ Querystring: { days?: string } }>('/admin/timeseries', async (req) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
    return { items: ctx.store.getDailyTimeseries(days) };
  });

  // Usage logs (metadata only, never prompts)
  app.get<{ Querystring: { limit?: string } }>('/admin/usage', async (req) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    return { items: ctx.store.listUsageLogs(limit) };
  });

  // CSV export of usage ledger (metadata only, never prompts or secrets)
  app.get<{ Querystring: { limit?: string } }>('/admin/usage.csv', async (req, reply) => {
    const limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 1000));
    const rows = ctx.store.listUsageLogs(limit);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'timestamp',
      'request_id',
      'project_tag',
      'client_format',
      'requested_model',
      'resolved_provider',
      'resolved_model',
      'tokens_in',
      'tokens_out',
      'tokens_saved_est',
      'estimated_cost_usd',
      'latency_ms',
      'status_code',
      'failover_count',
      'was_local_fallback',
      'error_code',
    ].join(',');
    const lines = rows.map((r) =>
      [
        r.timestamp ?? '',
        r.requestId,
        r.projectTag,
        r.clientFormat,
        r.requestedModel,
        r.resolvedProviderId,
        r.resolvedModel,
        r.tokensIn,
        r.tokensOut,
        r.tokensSavedEst,
        r.estimatedCostUsd,
        r.latencyMs,
        r.statusCode,
        r.failoverCount,
        r.wasLocalFallback ? 1 : 0,
        r.errorCode ?? '',
      ]
        .map(esc)
        .join(','),
    );
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="tokengate-usage.csv"');
    return reply.send([header, ...lines].join('\n'));
  });

  // Scrubber audit logs (metadata only, never secrets)
  app.get<{ Querystring: { limit?: string } }>('/admin/scrubber-logs', async (req) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    return { items: ctx.store.listScrubberEvents(limit) };
  });

  // Providers (returns configured status, NEVER apiKey)
  app.get('/admin/providers', async () => {
    const providers = Object.values(ctx.config.providers).map((p) => ({
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      enabled: p.enabled,
      isLocal: p.isLocal,
      configured: p.isLocal || Boolean(p.apiKey),
      timeoutMs: p.timeoutMs,
      priority: p.priority,
    }));
    return { items: providers };
  });

  app.post<{
    Params: { id: ProviderId };
    Body: { baseUrl?: string; enabled?: boolean; timeoutMs?: number; priority?: number; apiKey?: string | null };
  }>('/admin/providers/:id', async (req, reply) => {
    const provider = ctx.config.providers[req.params.id];
    if (!provider) return reply.status(404).send({ error: 'Unknown provider' });

    if (req.body.baseUrl !== undefined) provider.baseUrl = req.body.baseUrl;
    if (req.body.enabled !== undefined) provider.enabled = req.body.enabled;
    if (req.body.timeoutMs !== undefined) provider.timeoutMs = req.body.timeoutMs;
    if (req.body.priority !== undefined) provider.priority = req.body.priority;
    // Keep API key strictly in memory (never written to SQLite)
    if (req.body.apiKey !== undefined) {
      provider.apiKey = req.body.apiKey || undefined;
      if (provider.apiKey && !provider.isLocal) provider.enabled = true;
    }

    ctx.store.syncProvidersMetadata(ctx.config.providers);
    return {
      ok: true,
      provider: {
        id: provider.id,
        name: provider.name,
        baseUrl: provider.baseUrl,
        enabled: provider.enabled,
        isLocal: provider.isLocal,
        configured: provider.isLocal || Boolean(provider.apiKey),
        timeoutMs: provider.timeoutMs,
        priority: provider.priority,
      },
    };
  });

  app.post<{ Params: { id: ProviderId } }>('/admin/providers/:id/test', async (req, reply) => {
    const provider = ctx.config.providers[req.params.id];
    const adapter = ctx.adapters[req.params.id];
    if (!provider || !adapter) return reply.status(404).send({ error: 'Unknown provider' });

    const started = Date.now();
    try {
      const models = await adapter.listModels(provider);
      const ok = provider.isLocal ? models.length > 0 : Boolean(provider.apiKey);
      return { ok, latencyMs: Date.now() - started, modelCount: models.length };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Connection failed',
      };
    }
  });

  // Model Mappings
  app.get('/admin/mappings', async () => {
    const dbMappings = ctx.store.listModelMappings();
    return { items: dbMappings.length > 0 ? dbMappings : ctx.config.modelMappings };
  });

  app.post<{ Body: ModelMappingConfig }>('/admin/mappings', async (req) => {
    const id = ctx.store.upsertModelMapping(req.body);
    return { ok: true, id };
  });

  app.delete<{ Params: { alias: string } }>('/admin/mappings/:alias', async (req) => {
    ctx.store.deleteModelMapping(req.params.alias);
    return { ok: true };
  });

  app.patch<{ Params: { alias: string }; Body: { enabled: boolean } }>(
    '/admin/mappings/:alias',
    async (req) => {
      ctx.store.toggleModelMapping(req.params.alias, Boolean(req.body.enabled));
      return { ok: true };
    },
  );

  // Routing Rules
  app.get('/admin/rules', async () => ({ items: ctx.store.listRoutingRules() }));

  app.post<{ Body: Omit<RoutingRuleConfig, 'id'> }>('/admin/rules', async (req, reply) => {
    const r = req.body;
    const hasCondition = Boolean(
      r.matchModelGlob ||
        r.matchProjectTag ||
        r.matchHeaderKey ||
        (r.minPromptChars !== null && r.minPromptChars !== undefined) ||
        (r.maxPromptChars !== null && r.maxPromptChars !== undefined),
    );
    if (!hasCondition) {
      return reply.status(400).send({
        error:
          'Routing rule must specify at least one match condition (model glob, project tag, header, or prompt char limit). Use "*" as model glob for an explicit catch-all.',
      });
    }
    const id = ctx.store.createRoutingRule(r);
    return { ok: true, id };
  });

  app.delete<{ Params: { id: string } }>('/admin/rules/:id', async (req) => {
    ctx.store.deleteRoutingRule(Number(req.params.id));
    return { ok: true };
  });

  app.patch<{ Params: { id: string }; Body: { enabled: boolean } }>(
    '/admin/rules/:id',
    async (req) => {
      ctx.store.toggleRoutingRule(Number(req.params.id), Boolean(req.body.enabled));
      return { ok: true };
    },
  );

  // Budgets
  app.get('/admin/budgets', async () => {
    const budgets = ctx.store.listBudgets();
    const items = budgets.map((b) => ({
      ...b,
      spend: ctx.store.getProjectSpend(b.projectTag),
    }));
    return { items };
  });

  app.post<{ Body: BudgetConfig }>('/admin/budgets', async (req) => {
    ctx.store.upsertBudget(req.body);
    return { ok: true };
  });

  app.delete<{ Params: { projectTag: string } }>('/admin/budgets/:projectTag', async (req) => {
    ctx.store.deleteBudget(req.params.projectTag);
    return { ok: true };
  });

  // Editable Model Pricing
  app.get('/admin/pricing', async () => ({ items: ctx.store.listPricing() }));

  app.post<{ Body: ModelPricingEntry }>('/admin/pricing', async (req) => {
    ctx.store.upsertPricing(req.body);
    return { ok: true };
  });

  // Guardrail Settings
  app.get('/admin/settings', async () => {
    const saved = ctx.store.getSetting<Partial<GuardrailSettings>>('guardrails', {});
    return {
      host: ctx.config.host,
      port: ctx.config.port,
      guardrails: { ...DEFAULT_GUARDRAILS, ...ctx.config.guardrails, ...saved },
    };
  });

  app.post<{ Body: { guardrails?: Partial<GuardrailSettings> } }>('/admin/settings', async (req) => {
    if (req.body.guardrails) {
      const current = ctx.store.getSetting<Partial<GuardrailSettings>>('guardrails', {});
      ctx.store.setSetting('guardrails', { ...current, ...req.body.guardrails });
    }
    return { ok: true };
  });
}
