import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BudgetConfig,
  BudgetLimitAction,
  ClientFormat,
  FailoverAttempt,
  ModelMappingConfig,
  ModelPricingEntry,
  ProviderConfig,
  ProviderId,
  ProviderTarget,
  RoutingRuleConfig,
  ScrubberEventEntry,
  UsageLogEntry,
} from '@tokengate/core';
import { BRAND } from '../config/brand.js';
import { matchGlob } from '../pipeline/mapper.js';
import { DEFAULT_PRICING_SEED, SCHEMA_SQL } from './schema.js';

export interface SpendSummary {
  dailyTokens: number;
  monthlyTokens: number;
  dailyUsd: number;
  monthlyUsd: number;
}

export interface DailyTimeseriesPoint {
  day: string;
  requests: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface DashboardSummary {
  totalRequests: number;
  totalTokensIn: number;
  totalTokensOut: number;
  totalTokensSaved: number;
  totalCostUsd: number;
  avgLatencyMs: number;
  failoverCount: number;
  localFallbackCount: number;
  scrubberRedactions: number;
  byProvider: Array<{
    provider: string;
    requests: number;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
  }>;
}

export function getDefaultDbPath(): string {
  const platform = process.platform;
  let baseDir: string;
  if (platform === 'win32') {
    baseDir = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  } else if (platform === 'darwin') {
    baseDir = path.join(os.homedir(), 'Library', 'Application Support');
  } else {
    baseDir = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  }
  const dir = path.join(baseDir, BRAND.name);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${BRAND.slug}.db`);
}

export class TokenGateStore {
  readonly db: DatabaseSync;

  constructor(dbPath: string = ':memory:', initialProviders?: Record<ProviderId, ProviderConfig>) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA_SQL);

    // Record schema v1 if not present
    this.db.prepare('INSERT OR IGNORE INTO schema_migrations (version) VALUES (1)').run();

    if (initialProviders) {
      this.applySavedProviders(initialProviders);
      this.syncProvidersMetadata(initialProviders);
    }
    this.seedDefaultPricing();
  }

  /**
   * Restores user-edited provider baseUrl / timeoutMs from SQLite onto in-memory config.
   * Never reads or stores API keys.
   */
  applySavedProviders(providers: Record<ProviderId, ProviderConfig>): void {
    const rows = this.db
      .prepare('SELECT id, base_url, timeout_ms, priority FROM providers')
      .all() as Array<{ id: string; base_url: string; timeout_ms: number; priority: number }>;
    for (const r of rows) {
      const target = providers[r.id as ProviderId];
      if (!target) continue;
      if (r.base_url) target.baseUrl = r.base_url;
      if (Number.isFinite(r.timeout_ms) && r.timeout_ms > 0) target.timeoutMs = r.timeout_ms;
      if (Number.isFinite(r.priority)) target.priority = r.priority;
    }
  }

  close(): void {
    this.db.close();
  }

  /**
   * Persists provider metadata ONLY (never API keys).
   */
  syncProvidersMetadata(providers: Record<ProviderId, ProviderConfig>): void {
    const stmt = this.db.prepare(`
      INSERT INTO providers (id, name, base_url, enabled, is_local, timeout_ms, priority)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        base_url = excluded.base_url,
        enabled = excluded.enabled,
        is_local = excluded.is_local,
        timeout_ms = excluded.timeout_ms,
        priority = excluded.priority,
        updated_at = datetime('now')
    `);
    for (const p of Object.values(providers)) {
      stmt.run(p.id, p.name, p.baseUrl, p.enabled ? 1 : 0, p.isLocal ? 1 : 0, p.timeoutMs, p.priority);
    }
  }

  private seedDefaultPricing(): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO model_pricing (provider_id, model_pattern, input_cost_per_1m_usd, output_cost_per_1m_usd, is_user_override)
      VALUES (?, ?, ?, ?, 0)
    `);
    for (const entry of DEFAULT_PRICING_SEED) {
      // Only seed if provider exists
      const exists = this.db.prepare('SELECT 1 FROM providers WHERE id = ?').get(entry.providerId);
      if (exists) {
        stmt.run(entry.providerId, entry.modelPattern, entry.inputCostPer1mUsd, entry.outputCostPer1mUsd);
      }
    }
  }

  // --- Settings ---

  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as
      | { value_json: string }
      | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`,
      )
      .run(key, JSON.stringify(value));
  }

  // --- Model Mappings ---

  listModelMappings(): ModelMappingConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM model_mappings ORDER BY priority ASC, id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      alias: r.alias as string,
      target: {
        provider: r.target_provider_id as ProviderId,
        model: r.target_model as string,
      },
      fallbacks: JSON.parse((r.fallback_chain_json as string) || '[]') as ProviderTarget[],
      enabled: Boolean(r.enabled),
      priority: r.priority as number,
    }));
  }

  upsertModelMapping(mapping: ModelMappingConfig): number {
    const res = this.db
      .prepare(
        `INSERT INTO model_mappings (alias, target_provider_id, target_model, fallback_chain_json, enabled, priority, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(alias) DO UPDATE SET
           target_provider_id = excluded.target_provider_id,
           target_model = excluded.target_model,
           fallback_chain_json = excluded.fallback_chain_json,
           enabled = excluded.enabled,
           priority = excluded.priority,
           updated_at = datetime('now')`,
      )
      .run(
        mapping.alias,
        mapping.target.provider,
        mapping.target.model,
        JSON.stringify(mapping.fallbacks ?? []),
        mapping.enabled === false ? 0 : 1,
        mapping.priority ?? 100,
      );
    return Number(res.lastInsertRowid);
  }

  deleteModelMapping(alias: string): void {
    this.db.prepare('DELETE FROM model_mappings WHERE alias = ?').run(alias);
  }

  toggleModelMapping(alias: string, enabled: boolean): void {
    this.db
      .prepare("UPDATE model_mappings SET enabled = ?, updated_at = datetime('now') WHERE alias = ?")
      .run(enabled ? 1 : 0, alias);
  }

  // --- Routing Rules ---

  listRoutingRules(): RoutingRuleConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM routing_rules ORDER BY priority ASC, id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      name: r.name as string,
      priority: r.priority as number,
      enabled: Boolean(r.enabled),
      matchModelGlob: (r.match_model_glob as string | null) ?? null,
      matchProjectTag: (r.match_project_tag as string | null) ?? null,
      matchHeaderKey: (r.match_header_key as string | null) ?? null,
      matchHeaderValue: (r.match_header_value as string | null) ?? null,
      minPromptChars: (r.min_prompt_chars as number | null) ?? null,
      maxPromptChars: (r.max_prompt_chars as number | null) ?? null,
      targetChain: JSON.parse((r.target_chain_json as string) || '[]') as ProviderTarget[],
    }));
  }

  createRoutingRule(rule: Omit<RoutingRuleConfig, 'id'>): number {
    const res = this.db
      .prepare(
        `INSERT INTO routing_rules
         (name, priority, enabled, match_model_glob, match_project_tag, match_header_key, match_header_value, min_prompt_chars, max_prompt_chars, target_chain_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rule.name,
        rule.priority,
        rule.enabled ? 1 : 0,
        rule.matchModelGlob ?? null,
        rule.matchProjectTag ?? null,
        rule.matchHeaderKey ?? null,
        rule.matchHeaderValue ?? null,
        rule.minPromptChars ?? null,
        rule.maxPromptChars ?? null,
        JSON.stringify(rule.targetChain),
      );
    return Number(res.lastInsertRowid);
  }

  deleteRoutingRule(id: number): void {
    this.db.prepare('DELETE FROM routing_rules WHERE id = ?').run(id);
  }

  toggleRoutingRule(id: number, enabled: boolean): void {
    this.db
      .prepare("UPDATE routing_rules SET enabled = ?, updated_at = datetime('now') WHERE id = ?")
      .run(enabled ? 1 : 0, id);
  }

  // --- Budgets ---

  listBudgets(): BudgetConfig[] {
    const rows = this.db.prepare('SELECT * FROM budgets ORDER BY project_tag ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      id: r.id as number,
      projectTag: r.project_tag as string,
      dailyTokenLimit: (r.daily_token_limit as number | null) ?? null,
      monthlyTokenLimit: (r.monthly_token_limit as number | null) ?? null,
      dailyUsdLimit: (r.daily_usd_limit as number | null) ?? null,
      monthlyUsdLimit: (r.monthly_usd_limit as number | null) ?? null,
      onLimitAction: r.on_limit_action as BudgetLimitAction,
      enabled: Boolean(r.enabled),
    }));
  }

  upsertBudget(budget: BudgetConfig): void {
    this.db
      .prepare(
        `INSERT INTO budgets
         (project_tag, daily_token_limit, monthly_token_limit, daily_usd_limit, monthly_usd_limit, on_limit_action, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(project_tag) DO UPDATE SET
           daily_token_limit = excluded.daily_token_limit,
           monthly_token_limit = excluded.monthly_token_limit,
           daily_usd_limit = excluded.daily_usd_limit,
           monthly_usd_limit = excluded.monthly_usd_limit,
           on_limit_action = excluded.on_limit_action,
           enabled = excluded.enabled,
           updated_at = datetime('now')`,
      )
      .run(
        budget.projectTag,
        budget.dailyTokenLimit ?? null,
        budget.monthlyTokenLimit ?? null,
        budget.dailyUsdLimit ?? null,
        budget.monthlyUsdLimit ?? null,
        budget.onLimitAction,
        budget.enabled ? 1 : 0,
      );
  }

  deleteBudget(projectTag: string): void {
    this.db.prepare('DELETE FROM budgets WHERE project_tag = ?').run(projectTag);
  }

  getProjectSpend(projectTag: string): SpendSummary {
    const isGlobal = projectTag === '__global__';
    const whereClause = isGlobal ? '' : 'AND project_tag = ?';

    const dailySql = `
      SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS tokens,
             COALESCE(SUM(estimated_cost_usd), 0.0) AS usd
      FROM usage_logs
      WHERE timestamp >= datetime('now', 'start of day') ${whereClause}
    `;
    const monthlySql = `
      SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS tokens,
             COALESCE(SUM(estimated_cost_usd), 0.0) AS usd
      FROM usage_logs
      WHERE timestamp >= datetime('now', 'start of month') ${whereClause}
    `;

    const daily = (
      isGlobal
        ? this.db.prepare(dailySql).get()
        : this.db.prepare(dailySql).get(projectTag)
    ) as { tokens: number; usd: number };

    const monthly = (
      isGlobal
        ? this.db.prepare(monthlySql).get()
        : this.db.prepare(monthlySql).get(projectTag)
    ) as { tokens: number; usd: number };

    return {
      dailyTokens: Number(daily.tokens || 0),
      monthlyTokens: Number(monthly.tokens || 0),
      dailyUsd: Number(daily.usd || 0),
      monthlyUsd: Number(monthly.usd || 0),
    };
  }

  // --- Editable Model Pricing ---

  listPricing(): ModelPricingEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM model_pricing ORDER BY provider_id ASC, model_pattern ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      providerId: r.provider_id as ProviderId,
      modelPattern: r.model_pattern as string,
      inputCostPer1mUsd: Number(r.input_cost_per_1m_usd),
      outputCostPer1mUsd: Number(r.output_cost_per_1m_usd),
      isUserOverride: Boolean(r.is_user_override),
    }));
  }

  upsertPricing(entry: ModelPricingEntry): void {
    this.db
      .prepare(
        `INSERT INTO model_pricing (provider_id, model_pattern, input_cost_per_1m_usd, output_cost_per_1m_usd, is_user_override, updated_at)
         VALUES (?, ?, ?, ?, 1, datetime('now'))
         ON CONFLICT(provider_id, model_pattern) DO UPDATE SET
           input_cost_per_1m_usd = excluded.input_cost_per_1m_usd,
           output_cost_per_1m_usd = excluded.output_cost_per_1m_usd,
           is_user_override = 1,
           updated_at = datetime('now')`,
      )
      .run(
        entry.providerId,
        entry.modelPattern,
        entry.inputCostPer1mUsd,
        entry.outputCostPer1mUsd,
      );
  }

  estimateCostUsd(provider: ProviderId, model: string, tokensIn: number, tokensOut: number): number {
    if (provider === 'ollama') return 0;
    const rows = this.db
      .prepare('SELECT model_pattern, input_cost_per_1m_usd, output_cost_per_1m_usd FROM model_pricing WHERE provider_id = ?')
      .all(provider) as Array<{
      model_pattern: string;
      input_cost_per_1m_usd: number;
      output_cost_per_1m_usd: number;
    }>;

    // Prefer exact match, then longest matching glob pattern
    const lowerModel = model.toLowerCase();
    const matches = rows
      .filter((r) => matchGlob(r.model_pattern.toLowerCase(), lowerModel))
      .sort((a, b) => {
        const aWild = a.model_pattern.includes('*') ? 1 : 0;
        const bWild = b.model_pattern.includes('*') ? 1 : 0;
        if (aWild !== bWild) return aWild - bWild;
        return b.model_pattern.length - a.model_pattern.length;
      });

    const chosen = matches[0];
    if (!chosen) return 0;
    const cost =
      (tokensIn / 1_000_000) * Number(chosen.input_cost_per_1m_usd) +
      (tokensOut / 1_000_000) * Number(chosen.output_cost_per_1m_usd);
    return Math.round(cost * 1_000_000) / 1_000_000;
  }

  // --- Usage Logs ---

  insertUsageLog(entry: UsageLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO usage_logs (
          request_id, project_tag, client_format, requested_model,
          resolved_provider_id, resolved_model, tokens_in, tokens_out,
          tokens_saved_est, estimated_cost_usd, latency_ms, status_code,
          failover_count, failover_trace_json, was_local_fallback, error_code
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.requestId,
        entry.projectTag,
        entry.clientFormat,
        entry.requestedModel,
        entry.resolvedProviderId,
        entry.resolvedModel,
        entry.tokensIn,
        entry.tokensOut,
        entry.tokensSavedEst,
        entry.estimatedCostUsd,
        entry.latencyMs,
        entry.statusCode,
        entry.failoverCount,
        JSON.stringify(entry.failoverTrace),
        entry.wasLocalFallback ? 1 : 0,
        entry.errorCode ?? null,
      );
  }

  listUsageLogs(limit = 50): UsageLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM usage_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      requestId: r.request_id as string,
      timestamp: r.timestamp as string,
      projectTag: r.project_tag as string,
      clientFormat: r.client_format as ClientFormat,
      requestedModel: r.requested_model as string,
      resolvedProviderId: r.resolved_provider_id as ProviderId,
      resolvedModel: r.resolved_model as string,
      tokensIn: Number(r.tokens_in),
      tokensOut: Number(r.tokens_out),
      tokensSavedEst: Number(r.tokens_saved_est),
      estimatedCostUsd: Number(r.estimated_cost_usd),
      latencyMs: Number(r.latency_ms),
      statusCode: Number(r.status_code),
      failoverCount: Number(r.failover_count),
      failoverTrace: JSON.parse((r.failover_trace_json as string) || '[]') as FailoverAttempt[],
      wasLocalFallback: Boolean(r.was_local_fallback),
      errorCode: (r.error_code as string | null) ?? null,
    }));
  }

  getDashboardSummary(): DashboardSummary {
    const totals = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total_requests,
          COALESCE(SUM(tokens_in), 0) AS tokens_in,
          COALESCE(SUM(tokens_out), 0) AS tokens_out,
          COALESCE(SUM(tokens_saved_est), 0) AS tokens_saved,
          COALESCE(SUM(estimated_cost_usd), 0.0) AS cost_usd,
          COALESCE(AVG(latency_ms), 0) AS avg_latency,
          COALESCE(SUM(failover_count), 0) AS failovers,
          COALESCE(SUM(was_local_fallback), 0) AS local_fallbacks
        FROM usage_logs
      `)
      .get() as Record<string, number>;

    const scrubber = this.db
      .prepare('SELECT COALESCE(SUM(redaction_count), 0) AS total FROM scrubber_events')
      .get() as { total: number };

    const byProvider = this.db
      .prepare(`
        SELECT
          resolved_provider_id AS provider,
          COUNT(*) AS requests,
          COALESCE(SUM(tokens_in), 0) AS tokens_in,
          COALESCE(SUM(tokens_out), 0) AS tokens_out,
          COALESCE(SUM(estimated_cost_usd), 0.0) AS cost_usd
        FROM usage_logs
        GROUP BY resolved_provider_id
        ORDER BY requests DESC
      `)
      .all() as Array<Record<string, unknown>>;

    return {
      totalRequests: Number(totals.total_requests || 0),
      totalTokensIn: Number(totals.tokens_in || 0),
      totalTokensOut: Number(totals.tokens_out || 0),
      totalTokensSaved: Number(totals.tokens_saved || 0),
      totalCostUsd: Number(totals.cost_usd || 0),
      avgLatencyMs: Math.round(Number(totals.avg_latency || 0)),
      failoverCount: Number(totals.failovers || 0),
      localFallbackCount: Number(totals.local_fallbacks || 0),
      scrubberRedactions: Number(scrubber.total || 0),
      byProvider: byProvider.map((r) => ({
        provider: r.provider as string,
        requests: Number(r.requests),
        tokensIn: Number(r.tokens_in),
        tokensOut: Number(r.tokens_out),
        costUsd: Number(r.cost_usd),
      })),
    };
  }

  getDailyTimeseries(days = 7): DailyTimeseriesPoint[] {
    const safeDays = Math.min(90, Math.max(1, Math.floor(days)));
    const rows = this.db
      .prepare(`
        SELECT
          date(timestamp) AS day,
          COUNT(*) AS requests,
          COALESCE(SUM(tokens_in), 0) AS tokens_in,
          COALESCE(SUM(tokens_out), 0) AS tokens_out,
          COALESCE(SUM(estimated_cost_usd), 0.0) AS cost_usd
        FROM usage_logs
        WHERE timestamp >= datetime('now', '-' || ? || ' days')
        GROUP BY date(timestamp)
        ORDER BY day ASC
      `)
      .all(safeDays) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      day: r.day as string,
      requests: Number(r.requests),
      tokensIn: Number(r.tokens_in),
      tokensOut: Number(r.tokens_out),
      costUsd: Number(r.cost_usd),
    }));
  }

  // --- Scrubber Audit Log (metadata only, NEVER secrets) ---

  insertScrubberEvent(entry: ScrubberEventEntry): void {
    this.db
      .prepare(
        `INSERT INTO scrubber_events (request_id, project_tag, target_provider_id, rule_id, category, redaction_count, action)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.requestId,
        entry.projectTag,
        entry.targetProviderId,
        entry.ruleId,
        entry.category,
        entry.redactionCount,
        entry.action,
      );
  }

  listScrubberEvents(limit = 100): ScrubberEventEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM scrubber_events ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      requestId: r.request_id as string,
      timestamp: r.timestamp as string,
      projectTag: r.project_tag as string,
      targetProviderId: r.target_provider_id as ProviderId,
      ruleId: r.rule_id as string,
      category: r.category as string,
      redactionCount: Number(r.redaction_count),
      action: r.action as 'redacted' | 'blocked',
    }));
  }
}
