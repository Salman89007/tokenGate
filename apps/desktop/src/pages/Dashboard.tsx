import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Check,
  Copy,
  DollarSign,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import type { UsageLogEntry } from '@tokengate/core';
import {
  api,
  getProxyBaseUrl,
  type BudgetWithSpend,
  type DailyTimeseriesPoint,
  type DashboardSummary,
} from '../api';

export function Dashboard() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [series, setSeries] = useState<DailyTimeseriesPoint[]>([]);
  const [budgets, setBudgets] = useState<BudgetWithSpend[]>([]);
  const [recent, setRecent] = useState<UsageLogEntry[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const proxyUrl = getProxyBaseUrl();

  const refresh = async () => {
    try {
      const [s, ts, b, u] = await Promise.all([
        api.summary(),
        api.timeseries(7),
        api.budgets(),
        api.usage(10),
      ]);
      setSummary(s);
      setSeries(ts.items);
      setBudgets(b.items);
      setRecent(u.items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach local TokenGate proxy');
    }
  };

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, []);

  const setupCommands = [
    {
      id: 'claude-code',
      label: 'Claude Code',
      command: `ANTHROPIC_BASE_URL=${proxyUrl} ANTHROPIC_API_KEY=tokengate-local claude`,
    },
    {
      id: 'cursor',
      label: 'Cursor (OpenAI Base URL)',
      command: `${proxyUrl}/v1`,
    },
    {
      id: 'vscode',
      label: 'VS Code / Continue / Cline',
      command: `OPENAI_BASE_URL=${proxyUrl}/v1 OPENAI_API_KEY=tokengate-local`,
    },
  ];

  const copyCommand = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const maxProviderReq = Math.max(1, ...(summary?.byProvider.map((p) => p.requests) ?? [1]));
  const maxDayReq = Math.max(1, ...series.map((d) => d.requests));

  const removeBudget = async (projectTag: string) => {
    await api.deleteBudget(projectTag);
    await refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Dashboard</h1>
          <p className="text-sm text-slate-400">
            100% local gateway on <code className="text-emerald-400">{proxyUrl}</code>
          </p>
        </div>
        <button
          onClick={() => void refresh()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          Proxy offline or unreachable ({error}). Start it with <code>npm run proxy:dev</code> or
          launch the desktop bundle.
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<Activity className="h-4 w-4 text-emerald-400" />}
          label="Total Requests"
          value={summary ? summary.totalRequests.toLocaleString() : '—'}
          sub={summary ? `${summary.avgLatencyMs}ms avg latency` : ''}
        />
        <StatCard
          icon={<DollarSign className="h-4 w-4 text-sky-400" />}
          label="Estimated Spend"
          value={summary ? `$${summary.totalCostUsd.toFixed(4)}` : '—'}
          sub={
            summary
              ? `${(summary.totalTokensIn + summary.totalTokensOut).toLocaleString()} total tokens`
              : ''
          }
        />
        <StatCard
          icon={<ShieldAlert className="h-4 w-4 text-rose-400" />}
          label="Secrets Redacted"
          value={summary ? summary.scrubberRedactions.toLocaleString() : '—'}
          sub="Blocked before leaving device"
        />
        <StatCard
          icon={<Sparkles className="h-4 w-4 text-violet-400" />}
          label="Failovers / Saved"
          value={summary ? `${summary.failoverCount} / ${summary.totalTokensSaved} tok` : '—'}
          sub={summary ? `${summary.localFallbackCount} local Ollama fallbacks` : ''}
        />
      </div>

      {/* Copy Setup Command Card */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center gap-2">
          <Zap className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-white">Copy Setup Command</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {setupCommands.map((item) => (
            <div
              key={item.id}
              className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-950 p-3"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">{item.label}</span>
                <button
                  onClick={() => void copyCommand(item.id, item.command)}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {copiedId === item.id ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Copy
                    </>
                  )}
                </button>
              </div>
              <code className="block truncate rounded bg-slate-900 px-2 py-1.5 text-xs text-emerald-300">
                {item.command}
              </code>
            </div>
          ))}
        </div>
      </div>

      {/* 7-Day Daily Usage Chart */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">7-Day Usage &amp; Cost</h2>
          </div>
          <span className="text-xs text-slate-500">Local SQLite ledger</span>
        </div>
        {series.length === 0 ? (
          <p className="text-sm text-slate-500">No daily history recorded yet.</p>
        ) : (
          <div className="flex h-36 items-end gap-2 pt-4">
            {series.map((d) => {
              const heightPct = Math.max(8, Math.round((d.requests / maxDayReq) * 100));
              return (
                <div key={d.day} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className="text-[10px] text-slate-400">
                    {d.requests} · ${d.costUsd.toFixed(3)}
                  </span>
                  <div className="flex h-24 w-full items-end rounded-md bg-slate-950/70 p-1">
                    <div
                      className="w-full rounded bg-gradient-to-t from-emerald-600 to-sky-400 transition-all"
                      style={{ height: `${heightPct}%` }}
                      title={`${d.day}: ${d.requests} req, $${d.costUsd.toFixed(4)}`}
                    />
                  </div>
                  <span className="text-[10px] text-slate-500">{d.day.slice(5)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Provider Chart + Budget Bars */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="mb-3 text-sm font-semibold text-white">Requests by Provider</h2>
          {!summary || summary.byProvider.length === 0 ? (
            <p className="text-sm text-slate-500">No requests logged yet.</p>
          ) : (
            <div className="space-y-3">
              {summary.byProvider.map((p) => {
                const pct = Math.max(4, Math.round((p.requests / maxProviderReq) * 100));
                return (
                  <div key={p.provider}>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-medium capitalize text-slate-200">{p.provider}</span>
                      <span className="text-slate-400">
                        {p.requests} req · ${p.costUsd.toFixed(4)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="mb-3 text-sm font-semibold text-white">Budget Circuit Breakers</h2>
          {budgets.length === 0 ? (
            <p className="text-sm text-slate-500">
              No budget caps configured. Add daily/monthly limits in Settings.
            </p>
          ) : (
            <div className="space-y-3">
              {budgets.map((b) => {
                const limit = b.dailyUsdLimit ?? b.monthlyUsdLimit ?? 1;
                const used = b.dailyUsdLimit ? b.spend.dailyUsd : b.spend.monthlyUsd;
                const pct = Math.min(100, Math.round((used / limit) * 100));
                return (
                  <div key={b.projectTag}>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        {b.projectTag}{' '}
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {b.onLimitAction}
                        </span>
                      </span>
                      <span className="flex items-center gap-2 text-slate-400">
                        <span>
                          ${used.toFixed(4)} / ${limit.toFixed(2)}
                        </span>
                        <button
                          onClick={() => void removeBudget(b.projectTag)}
                          className="text-slate-500 hover:text-rose-400"
                          title="Delete budget"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full ${
                          pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-sky-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Usage Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="mb-3 text-sm font-semibold text-white">Recent Requests</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="pb-2">Time</th>
                <th className="pb-2">Project</th>
                <th className="pb-2">Provider / Model</th>
                <th className="pb-2">Tokens</th>
                <th className="pb-2">Cost</th>
                <th className="pb-2">Latency</th>
                <th className="pb-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              {recent.map((row) => (
                <tr key={row.requestId}>
                  <td className="py-2 text-slate-500">{row.timestamp?.slice(11, 19) ?? ''}</td>
                  <td className="py-2">{row.projectTag}</td>
                  <td className="py-2">
                    <span className="text-emerald-400">{row.resolvedProviderId}</span>/
                    {row.resolvedModel}
                  </td>
                  <td className="py-2">
                    {row.tokensIn} / {row.tokensOut}
                  </td>
                  <td className="py-2">${row.estimatedCostUsd.toFixed(5)}</td>
                  <td className="py-2">{row.latencyMs}ms</td>
                  <td className="py-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        row.statusCode < 400
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {row.statusCode}
                    </span>
                  </td>
                </tr>
              ))}
              {recent.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    Send a request to {proxyUrl}/v1/chat/completions or /v1/messages to see live traffic.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        {icon}
      </div>
      <div className="text-2xl font-semibold text-white">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}
