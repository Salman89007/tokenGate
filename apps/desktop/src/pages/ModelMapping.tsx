import { useEffect, useState } from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import type { ModelMappingConfig, ProviderId } from '@tokengate/core';
import { api } from '../api';

const PROVIDERS: ProviderId[] = ['ollama', 'openai', 'anthropic', 'gemini', 'openrouter'];

export function ModelMapping() {
  const [mappings, setMappings] = useState<ModelMappingConfig[]>([]);
  const [alias, setAlias] = useState('');
  const [provider, setProvider] = useState<ProviderId>('gemini');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [fallbackProvider, setFallbackProvider] = useState<ProviderId>('ollama');
  const [fallbackModel, setFallbackModel] = useState('');

  const load = async () => {
    const res = await api.mappings();
    setMappings(res.items);
  };

  useEffect(() => {
    void load();
  }, []);

  const addMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alias.trim() || !model.trim()) return;
    await api.saveMapping({
      alias: alias.trim(),
      target: { provider, model: model.trim() },
      fallbacks: fallbackModel.trim()
        ? [{ provider: fallbackProvider, model: fallbackModel.trim() }]
        : [],
      enabled: true,
    });
    setAlias('');
    setFallbackModel('');
    await load();
  };

  const removeMapping = async (a: string) => {
    await api.deleteMapping(a);
    await load();
  };

  const toggleMapping = async (a: string, enabled: boolean) => {
    await api.toggleMapping(a, enabled);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="metal-text text-2xl font-semibold tracking-tight">Model Mapping</h1>
        <p className="mt-0.5 text-sm text-zinc-400">
          Map aliases like <code className="text-zinc-200">sonnet</code> or{' '}
          <code className="text-zinc-200">haiku</code> to any cloud or local Ollama model, with optional failover targets.
        </p>
      </div>

      <form
        onSubmit={(e) => void addMapping(e)}
        className="glass-card grid grid-cols-1 gap-3 rounded-2xl p-5 md:grid-cols-3"
      >
        <input
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
          placeholder="Alias (e.g. sonnet, haiku, claude-3-5-*)"
          className="glass-input rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
          required
        />
        <div className="flex gap-2">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as ProviderId)}
            className="glass-input rounded-xl px-3 py-2 text-sm"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p} className="bg-zinc-900">
                {p}
              </option>
            ))}
          </select>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="Primary target model"
            className="glass-input flex-1 rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
            required
          />
        </div>
        <div className="flex gap-2">
          <select
            value={fallbackProvider}
            onChange={(e) => setFallbackProvider(e.target.value as ProviderId)}
            className="glass-input rounded-xl px-3 py-2 text-sm"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p} className="bg-zinc-900">
                {p}
              </option>
            ))}
          </select>
          <input
            value={fallbackModel}
            onChange={(e) => setFallbackModel(e.target.value)}
            placeholder="Optional fallback model"
            className="glass-input flex-1 rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
          />
        </div>
        <div className="md:col-span-3">
          <button
            type="submit"
            className="metal-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <Plus className="h-4 w-4" />
            Save Mapping
          </button>
        </div>
      </form>

      <div className="space-y-2.5">
        {mappings.map((m) => (
          <div
            key={m.alias}
            className="glass-card flex items-center justify-between rounded-2xl px-5 py-3.5"
          >
            <div className={`flex flex-wrap items-center gap-2.5 text-sm ${m.enabled === false ? 'opacity-50' : ''}`}>
              <code className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-zinc-100">
                {m.alias}
              </code>
              <ArrowRight className="h-4 w-4 text-zinc-500" />
              <span className="font-medium text-white">
                {m.target.provider}/{m.target.model}
              </span>
              {m.fallbacks && m.fallbacks.length > 0 && (
                <>
                  <ArrowRight className="h-3.5 w-3.5 text-zinc-600" />
                  <span className="text-xs text-zinc-400">
                    {m.fallbacks.map((f) => `${f.provider}/${f.model}`).join(' → ')}
                  </span>
                </>
              )}
              {m.enabled === false && (
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-400">
                  Disabled
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={m.enabled !== false}
                onChange={(e) => void toggleMapping(m.alias, e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-zinc-200"
                title={m.enabled !== false ? 'Disable mapping' : 'Enable mapping'}
              />
              <button
                onClick={() => void removeMapping(m.alias)}
                className="rounded-xl p-2 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-400"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
