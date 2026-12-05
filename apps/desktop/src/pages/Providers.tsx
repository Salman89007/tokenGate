import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, PlugZap, Save, SlidersHorizontal, Trash2, XCircle } from 'lucide-react';
import type { ProviderId } from '@tokengate/core';
import {
  api,
  deleteKeyFromKeychain,
  isTauriRuntime,
  saveKeyToKeychain,
  type ProviderStatus,
} from '../api';

export function Providers() {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [urlInputs, setUrlInputs] = useState<Record<string, string>>({});
  const [timeoutInputs, setTimeoutInputs] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; msg: string }>
  >({});

  const load = async () => {
    const res = await api.providers();
    setProviders(res.items);
    const urls: Record<string, string> = {};
    const timeouts: Record<string, string> = {};
    for (const p of res.items) {
      urls[p.id] = p.baseUrl;
      timeouts[p.id] = String(p.timeoutMs);
    }
    setUrlInputs(urls);
    setTimeoutInputs(timeouts);
  };

  useEffect(() => {
    void load();
  }, []);

  const saveKey = async (id: ProviderId) => {
    const apiKey = (keyInputs[id] || '').trim();
    if (!apiKey) return;
    await saveKeyToKeychain(id, apiKey);
    await api.updateProvider(id, { apiKey, enabled: true });
    setKeyInputs((prev) => ({ ...prev, [id]: '' }));
    await load();
  };

  const removeKey = async (id: ProviderId) => {
    await deleteKeyFromKeychain(id);
    await api.updateProvider(id, { apiKey: null, enabled: false });
    await load();
  };

  const saveEndpoint = async (id: ProviderId) => {
    const baseUrl = (urlInputs[id] || '').trim();
    const timeoutMs = Number(timeoutInputs[id]);
    if (!baseUrl) return;
    await api.updateProvider(id, {
      baseUrl,
      timeoutMs: Number.isFinite(timeoutMs) && timeoutMs >= 1000 ? timeoutMs : undefined,
    });
    setTestResults((prev) => ({
      ...prev,
      [id]: { ok: true, msg: 'Endpoint & timeout saved' },
    }));
    await load();
  };

  const testConnection = async (id: ProviderId) => {
    setTestResults((prev) => ({ ...prev, [id]: { ok: true, msg: 'Testing...' } }));
    const res = await api.testProvider(id);
    setTestResults((prev) => ({
      ...prev,
      [id]: {
        ok: res.ok,
        msg: res.ok
          ? `Connected (${res.latencyMs}ms${res.modelCount ? `, ${res.modelCount} models` : ''})`
          : res.error || 'Not reachable / missing key',
      },
    }));
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="metal-text text-2xl font-semibold tracking-tight">Providers (BYOK)</h1>
        <p className="mt-0.5 text-sm text-zinc-400">
          {isTauriRuntime()
            ? 'API keys are stored securely in your OS Keychain and never written to SQLite.'
            : 'Running in browser dev mode — keys stay in proxy memory only and are never written to SQLite.'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {providers.map((p) => {
          const test = testResults[p.id];
          const showAdv = Boolean(expanded[p.id]);
          return (
            <div key={p.id} className="glass-card rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`h-2.5 w-2.5 rounded-full ${
                      p.configured && p.enabled
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                        : 'bg-zinc-600'
                    }`}
                  />
                  <div>
                    <div className="font-medium text-white">{p.name}</div>
                    <div className="text-xs text-zinc-400">
                      {p.baseUrl} · {(p.timeoutMs / 1000).toFixed(0)}s timeout
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [p.id]: !prev[p.id] }))
                    }
                    className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs text-zinc-300"
                    title="Customize Base URL & timeout"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Endpoint
                  </button>
                  <button
                    onClick={() => void testConnection(p.id)}
                    className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
                  >
                    <PlugZap className="h-3.5 w-3.5 text-zinc-200" />
                    Test Connection
                  </button>
                </div>
              </div>

              {showAdv && (
                <div className="glass-inset mt-3.5 flex flex-wrap items-end gap-2.5 rounded-xl p-3">
                  <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-[11px] text-zinc-400">
                    Custom Base URL (e.g. LM Studio, vLLM, Groq, DeepSeek)
                    <input
                      value={urlInputs[p.id] ?? p.baseUrl}
                      onChange={(e) =>
                        setUrlInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      className="glass-input rounded-lg px-2.5 py-1.5 font-mono text-xs"
                    />
                  </label>
                  <label className="flex w-32 flex-col gap-1 text-[11px] text-zinc-400">
                    Timeout (ms)
                    <input
                      type="number"
                      min={1000}
                      step={1000}
                      value={timeoutInputs[p.id] ?? String(p.timeoutMs)}
                      onChange={(e) =>
                        setTimeoutInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      className="glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </label>
                  <button
                    onClick={() => void saveEndpoint(p.id)}
                    className="metal-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save
                  </button>
                </div>
              )}

              {p.isLocal && (
                <div className="glass-inset mt-3.5 rounded-xl px-3.5 py-2.5 text-xs text-zinc-400">
                  Local fallback provider ($0). Install a fast coding model with{' '}
                  <code className="text-zinc-200">ollama pull qwen2.5-coder:7b</code> and click{' '}
                  <strong className="text-zinc-200">Test Connection</strong>.
                </div>
              )}

              {!p.isLocal && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <div className="relative flex-1">
                    <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                    <input
                      type="password"
                      value={keyInputs[p.id] ?? ''}
                      onChange={(e) =>
                        setKeyInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      placeholder={
                        p.configured ? 'Key saved (paste new key to replace)' : `Enter ${p.name} API key`
                      }
                      className="glass-input w-full rounded-xl py-2 pl-9 pr-3 text-sm placeholder:text-zinc-600"
                    />
                  </div>
                  <button
                    onClick={() => void saveKey(p.id)}
                    className="metal-btn rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    Save Key
                  </button>
                  {p.configured && (
                    <button
                      onClick={() => void removeKey(p.id)}
                      className="rounded-xl border border-rose-400/25 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/20"
                      title="Remove key"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}

              {test && (
                <div
                  className={`mt-3 flex items-center gap-1.5 text-xs ${
                    test.ok ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {test.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {test.msg}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
