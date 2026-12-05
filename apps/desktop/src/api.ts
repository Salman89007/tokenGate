import type {
  BudgetConfig,
  GuardrailSettings,
  ModelMappingConfig,
  ModelPricingEntry,
  ProviderId,
  RoutingRuleConfig,
  ScrubberEventEntry,
  UsageLogEntry,
} from '@tokengate/core';

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  baseUrl: string;
  enabled: boolean;
  isLocal: boolean;
  configured: boolean;
  timeoutMs: number;
  priority: number;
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

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseNotes: string;
  releaseUrl: string;
  assetName?: string | null;
  downloadUrl?: string | null;
  checksumsUrl?: string | null;
}

export interface DailyTimeseriesPoint {
  day: string;
  requests: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface BudgetWithSpend extends BudgetConfig {
  spend: {
    dailyTokens: number;
    monthlyTokens: number;
    dailyUsd: number;
    monthlyUsd: number;
  };
}

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInvoke(): TauriInternals['invoke'] | null {
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__?.invoke ?? null;
}

export function isTauriRuntime(): boolean {
  return getTauriInvoke() !== null;
}

let proxyBaseUrl = 'http://127.0.0.1:4040';
let adminToken = '';

export function getProxyBaseUrl(): string {
  return proxyBaseUrl;
}

export function setProxyBaseUrl(url: string): void {
  proxyBaseUrl = url.replace(/\/+$/, '');
}

async function waitAndHydrateKeys(invoke: TauriInternals['invoke']): Promise<void> {
  // Wait briefly for the local proxy sidecar to become ready, then hydrate saved OS Keychain keys
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await api.health();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  const cloudProviders: ProviderId[] = ['openai', 'anthropic', 'gemini', 'openrouter'];
  await Promise.allSettled(
    cloudProviders.map(async (providerId) => {
      const key = await invoke<string | null>('get_provider_key', { providerId });
      if (key) {
        await api.updateProvider(providerId, { apiKey: key, enabled: true });
      }
    }),
  );
}

export async function initDesktopBridge(): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  try {
    const conn = await invoke<{ baseUrl: string; adminToken: string }>('get_proxy_connection');
    if (conn.baseUrl) proxyBaseUrl = conn.baseUrl;
    if (conn.adminToken) adminToken = conn.adminToken;
    await waitAndHydrateKeys(invoke);
  } catch {
    // Fall back to default localhost:4040
  }
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  return invoke<UpdateInfo>('check_for_update');
}

export async function installUpdate(info: UpdateInfo): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke || !info.downloadUrl || !info.assetName) return;
  await invoke('install_update', {
    downloadUrl: info.downloadUrl,
    assetName: info.assetName,
    checksumsUrl: info.checksumsUrl ?? null,
  });
}

export async function restartProxyOnPort(port: number): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  const res = await invoke<{ baseUrl: string }>('restart_proxy', { port });
  if (res.baseUrl) proxyBaseUrl = res.baseUrl;
  await waitAndHydrateKeys(invoke);
}

export async function saveKeyToKeychain(providerId: ProviderId, apiKey: string): Promise<boolean> {
  const invoke = getTauriInvoke();
  if (!invoke) return false;
  await invoke('save_provider_key', { providerId, apiKey });
  return true;
}

export async function deleteKeyFromKeychain(providerId: ProviderId): Promise<boolean> {
  const invoke = getTauriInvoke();
  if (!invoke) return false;
  await invoke('delete_provider_key', { providerId });
  return true;
}

export async function getCloseToTray(): Promise<boolean> {
  const invoke = getTauriInvoke();
  if (!invoke) return true;
  return invoke<boolean>('get_close_to_tray');
}

export async function setCloseToTray(enabled: boolean): Promise<boolean> {
  const invoke = getTauriInvoke();
  if (!invoke) return enabled;
  return invoke<boolean>('set_close_to_tray', { enabled });
}

export async function getAutostartEnabled(): Promise<boolean> {
  const invoke = getTauriInvoke();
  if (!invoke) return false;
  return invoke<boolean>('get_autostart_enabled');
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  const invoke = getTauriInvoke();
  if (!invoke) return enabled;
  return invoke<boolean>('set_autostart_enabled', { enabled });
}

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(adminToken ? { 'X-TokenGate-Admin-Token': adminToken } : {}),
  };
  const res = await fetch(`${proxyBaseUrl}${path}`, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => adminFetch<{ status: string; service: string; version: string }>('/health'),
  summary: () => adminFetch<DashboardSummary>('/admin/summary'),
  timeseries: (days = 7) =>
    adminFetch<{ items: DailyTimeseriesPoint[] }>(`/admin/timeseries?days=${days}`),
  usage: (limit = 50) => adminFetch<{ items: UsageLogEntry[] }>(`/admin/usage?limit=${limit}`),
  downloadUsageCsv: async (limit = 2000): Promise<void> => {
    const headers: Record<string, string> = adminToken
      ? { 'X-TokenGate-Admin-Token': adminToken }
      : {};
    const res = await fetch(`${proxyBaseUrl}/admin/usage.csv?limit=${limit}`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tokengate-usage-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },
  scrubberLogs: (limit = 100) =>
    adminFetch<{ items: ScrubberEventEntry[] }>(`/admin/scrubber-logs?limit=${limit}`),
  providers: () => adminFetch<{ items: ProviderStatus[] }>('/admin/providers'),
  updateProvider: (
    id: ProviderId,
    body: { baseUrl?: string; enabled?: boolean; timeoutMs?: number; apiKey?: string | null },
  ) => adminFetch<{ ok: boolean; provider: ProviderStatus }>(`/admin/providers/${id}`, {
    method: 'POST',
    body: JSON.stringify(body),
  }),
  testProvider: (id: ProviderId) =>
    adminFetch<{ ok: boolean; latencyMs: number; modelCount?: number; error?: string }>(
      `/admin/providers/${id}/test`,
      { method: 'POST', body: '{}' },
    ),
  mappings: () => adminFetch<{ items: ModelMappingConfig[] }>('/admin/mappings'),
  saveMapping: (m: ModelMappingConfig) =>
    adminFetch<{ ok: boolean; id: number }>('/admin/mappings', {
      method: 'POST',
      body: JSON.stringify(m),
    }),
  deleteMapping: (alias: string) =>
    adminFetch<{ ok: boolean }>(`/admin/mappings/${encodeURIComponent(alias)}`, {
      method: 'DELETE',
    }),
  toggleMapping: (alias: string, enabled: boolean) =>
    adminFetch<{ ok: boolean }>(`/admin/mappings/${encodeURIComponent(alias)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  rules: () => adminFetch<{ items: RoutingRuleConfig[] }>('/admin/rules'),
  createRule: (r: Omit<RoutingRuleConfig, 'id'>) =>
    adminFetch<{ ok: boolean; id: number }>('/admin/rules', {
      method: 'POST',
      body: JSON.stringify(r),
    }),
  deleteRule: (id: number) => adminFetch<{ ok: boolean }>(`/admin/rules/${id}`, { method: 'DELETE' }),
  toggleRule: (id: number, enabled: boolean) =>
    adminFetch<{ ok: boolean }>(`/admin/rules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  budgets: () => adminFetch<{ items: BudgetWithSpend[] }>('/admin/budgets'),
  saveBudget: (b: BudgetConfig) =>
    adminFetch<{ ok: boolean }>('/admin/budgets', {
      method: 'POST',
      body: JSON.stringify(b),
    }),
  deleteBudget: (tag: string) =>
    adminFetch<{ ok: boolean }>(`/admin/budgets/${encodeURIComponent(tag)}`, { method: 'DELETE' }),
  pricing: () => adminFetch<{ items: ModelPricingEntry[] }>('/admin/pricing'),
  savePricing: (p: ModelPricingEntry) =>
    adminFetch<{ ok: boolean }>('/admin/pricing', {
      method: 'POST',
      body: JSON.stringify(p),
    }),
  settings: () =>
    adminFetch<{ host: string; port: number; guardrails: GuardrailSettings }>('/admin/settings'),
  saveSettings: (guardrails: Partial<GuardrailSettings>) =>
    adminFetch<{ ok: boolean }>('/admin/settings', {
      method: 'POST',
      body: JSON.stringify({ guardrails }),
    }),
};
