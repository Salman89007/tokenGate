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
        <h1 className="text-2xl font-semibold tracking-tight text-white">Model Mapping</h1>
        <p className="text-sm text-slate-400">
          Map aliases like <code>sonnet</code> or <code>haiku</code> to any cloud or local Ollama model.
        </p>
      </div>

      <form
        onSubmit={(e) => void addMapping(e)}
        className="flex flex-wrap gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4"
      >
        <input
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
          placeholder="Alias (e.g. sonnet, haiku, claude-3-5-*)"
          className="min-w-[200px] flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          required
        />
        <select
          value={provider}
          onChange={(e) => setProvider(e.target.value as ProviderId)}
          className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        >
          {PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="Target model (e.g. gemini-2.5-flash)"
          className="min-w-[220px] flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          required
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
        >
          <Plus className="h-4 w-4" />
          Save Mapping
        </button>
      </form>

      <div className="space-y-2">
        {mappings.map((m) => (
          <div
            key={m.alias}
            className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3"
          >
            <div className="flex items-center gap-3 text-sm">
              <code className="rounded bg-slate-800 px-2 py-0.5 text-emerald-300">{m.alias}</code>
              <ArrowRight className="h-4 w-4 text-slate-500" />
              <span className="font-medium text-white">
                {m.target.provider}/{m.target.model}
              </span>
            </div>
            <button
              onClick={() => void removeMapping(m.alias)}
              className="rounded-lg p-2 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
