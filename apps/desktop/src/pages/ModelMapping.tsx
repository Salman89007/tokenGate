import { useEffect, useState } from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import type { ModelMappingConfig, ProviderId } from '@tokengate/core';
import { api } from '../api';

const PROVIDERS: ProviderId[] = ['ollama', 'openai', 'anthropic', 'gemini', 'openrouter'];

export function ModelMapping() {
  const [mappings, setMappings] = useState<ModelMappingConfig[]>([]);
  const [alias, setAlias] = useState('');
  const [provider, setProvider] = useState<ProviderId>('ollama');
  const [model, setModel] = useState('qwen2.5-coder:7b');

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
      enabled: true,
    });
    setAlias('');
    await load();
  };

  const removeMapping = async (a: string) => {
    await api.deleteMapping(a);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="metal-text text-2xl font-semibold tracking-tight">Model Mapping</h1>
        <p className="mt-0.5 text-sm text-zinc-400">
          Map aliases like <code className="text-zinc-200">sonnet</code> or{' '}
          <code className="text-zinc-200">haiku</code> to any cloud or local Ollama model.
        </p>
      </div>

      <form
        onSubmit={(e) => void addMapping(e)}
        className="glass-card flex flex-wrap gap-3 rounded-2xl p-5"
      >
        <input
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
          placeholder="Alias (e.g. sonnet, haiku, claude-3-5-*)"
          className="glass-input min-w-[200px] flex-1 rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
          required
        />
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
          placeholder="Target model (e.g. gemini-2.5-flash)"
          className="glass-input min-w-[220px] flex-1 rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
          required
        />
        <button
          type="submit"
          className="metal-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          Save Mapping
        </button>
      </form>

      <div className="space-y-2.5">
        {mappings.map((m) => (
          <div
            key={m.alias}
            className="glass-card flex items-center justify-between rounded-2xl px-5 py-3.5"
          >
            <div className="flex items-center gap-3 text-sm">
              <code className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-zinc-100">
                {m.alias}
              </code>
              <ArrowRight className="h-4 w-4 text-zinc-500" />
              <span className="font-medium text-white">
                {m.target.provider}/{m.target.model}
              </span>
            </div>
            <button
              onClick={() => void removeMapping(m.alias)}
              className="rounded-xl p-2 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-400"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
