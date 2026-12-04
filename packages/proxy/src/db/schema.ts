import type { ModelPricingEntry } from '@tokengate/core';

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS providers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  base_url    TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  is_local    INTEGER NOT NULL DEFAULT 0,
  key_ref     TEXT,
  timeout_ms  INTEGER NOT NULL DEFAULT 30000,
  priority    INTEGER NOT NULL DEFAULT 100,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS model_mappings (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  alias               TEXT NOT NULL UNIQUE,
  target_provider_id  TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  target_model        TEXT NOT NULL,
  fallback_chain_json TEXT NOT NULL DEFAULT '[]',
  enabled             INTEGER NOT NULL DEFAULT 1,
  priority            INTEGER NOT NULL DEFAULT 100,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS routing_rules (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL,
  priority            INTEGER NOT NULL DEFAULT 100,
  enabled             INTEGER NOT NULL DEFAULT 1,
  match_model_glob    TEXT,
  match_project_tag   TEXT,
  match_header_key    TEXT,
  match_header_value  TEXT,
  min_prompt_chars    INTEGER,
  max_prompt_chars    INTEGER,
  target_chain_json   TEXT NOT NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS budgets (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  project_tag         TEXT NOT NULL UNIQUE,
  daily_token_limit   INTEGER,
  monthly_token_limit INTEGER,
  daily_usd_limit     REAL,
  monthly_usd_limit   REAL,
  on_limit_action     TEXT NOT NULL DEFAULT 'local_only'
                      CHECK (on_limit_action IN ('pause', 'local_only')),
  enabled             INTEGER NOT NULL DEFAULT 1,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS model_pricing (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id            TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_pattern          TEXT NOT NULL,
  input_cost_per_1m_usd  REAL NOT NULL DEFAULT 0.0,
  output_cost_per_1m_usd REAL NOT NULL DEFAULT 0.0,
  is_user_override       INTEGER NOT NULL DEFAULT 0,
  updated_at             TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider_id, model_pattern)
);

CREATE TABLE IF NOT EXISTS usage_logs (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id           TEXT NOT NULL UNIQUE,
  timestamp            TEXT NOT NULL DEFAULT (datetime('now')),
  project_tag          TEXT NOT NULL DEFAULT 'default',
  client_format        TEXT NOT NULL CHECK (client_format IN ('openai', 'anthropic')),
  requested_model      TEXT NOT NULL,
  resolved_provider_id TEXT NOT NULL,
  resolved_model       TEXT NOT NULL,
  tokens_in            INTEGER NOT NULL DEFAULT 0,
  tokens_out           INTEGER NOT NULL DEFAULT 0,
  tokens_saved_est     INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd   REAL NOT NULL DEFAULT 0.0,
  latency_ms           INTEGER NOT NULL DEFAULT 0,
  status_code          INTEGER NOT NULL,
  failover_count       INTEGER NOT NULL DEFAULT 0,
  failover_trace_json  TEXT NOT NULL DEFAULT '[]',
  was_local_fallback   INTEGER NOT NULL DEFAULT 0,
  error_code           TEXT
);

CREATE TABLE IF NOT EXISTS scrubber_events (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id         TEXT NOT NULL,
  timestamp          TEXT NOT NULL DEFAULT (datetime('now')),
  project_tag        TEXT NOT NULL DEFAULT 'default',
  target_provider_id TEXT NOT NULL,
  rule_id            TEXT NOT NULL,
  category           TEXT NOT NULL,
  redaction_count    INTEGER NOT NULL DEFAULT 1,
  action             TEXT NOT NULL DEFAULT 'redacted'
                     CHECK (action IN ('redacted', 'blocked'))
);

CREATE INDEX IF NOT EXISTS idx_usage_timestamp          ON usage_logs (timestamp);
CREATE INDEX IF NOT EXISTS idx_usage_project_timestamp  ON usage_logs (project_tag, timestamp);
CREATE INDEX IF NOT EXISTS idx_scrubber_timestamp       ON scrubber_events (timestamp);
CREATE INDEX IF NOT EXISTS idx_routing_enabled_priority ON routing_rules (enabled, priority);
`;

/**
 * Starter pricing table (USD per 1M tokens).
 * Seeded into SQLite on first launch and fully editable via /admin/pricing or Desktop UI.
 */
export const DEFAULT_PRICING_SEED: ModelPricingEntry[] = [
  { providerId: 'ollama', modelPattern: '*', inputCostPer1mUsd: 0, outputCostPer1mUsd: 0 },
  { providerId: 'openai', modelPattern: 'gpt-4o-mini*', inputCostPer1mUsd: 0.15, outputCostPer1mUsd: 0.6 },
  { providerId: 'openai', modelPattern: 'gpt-4o*', inputCostPer1mUsd: 2.5, outputCostPer1mUsd: 10.0 },
  { providerId: 'openai', modelPattern: 'gpt-4.1-mini*', inputCostPer1mUsd: 0.4, outputCostPer1mUsd: 1.6 },
  { providerId: 'openai', modelPattern: 'gpt-4.1*', inputCostPer1mUsd: 2.0, outputCostPer1mUsd: 8.0 },
  { providerId: 'anthropic', modelPattern: 'claude-3-5-haiku*', inputCostPer1mUsd: 0.8, outputCostPer1mUsd: 4.0 },
  { providerId: 'anthropic', modelPattern: 'claude-sonnet-4*', inputCostPer1mUsd: 3.0, outputCostPer1mUsd: 15.0 },
  { providerId: 'anthropic', modelPattern: 'claude-3-7-sonnet*', inputCostPer1mUsd: 3.0, outputCostPer1mUsd: 15.0 },
  { providerId: 'anthropic', modelPattern: 'claude-opus-4*', inputCostPer1mUsd: 15.0, outputCostPer1mUsd: 75.0 },
  { providerId: 'gemini', modelPattern: 'gemini-2.5-flash*', inputCostPer1mUsd: 0.15, outputCostPer1mUsd: 0.6 },
  { providerId: 'gemini', modelPattern: 'gemini-2.5-pro*', inputCostPer1mUsd: 1.25, outputCostPer1mUsd: 10.0 },
  { providerId: 'gemini', modelPattern: 'gemini-2.0-flash*', inputCostPer1mUsd: 0.1, outputCostPer1mUsd: 0.4 },
  { providerId: 'openrouter', modelPattern: '*', inputCostPer1mUsd: 1.0, outputCostPer1mUsd: 3.0 },
];
