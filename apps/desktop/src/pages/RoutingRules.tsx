import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ProviderId, RoutingRuleConfig } from '@tokengate/core';
import { api } from '../api';

const PROVIDERS: ProviderId[] = ['ollama', 'openai', 'anthropic', 'gemini', 'openrouter'];

export function RoutingRules() {
  const [rules, setRules] = useState<RoutingRuleConfig[]>([]);
  const [name, setName] = useState('');
  const [matchModelGlob, setMatchModelGlob] = useState('');
  const [matchProjectTag, setMatchProjectTag] = useState('');
  const [minPromptChars, setMinPromptChars] = useState('');
  const [targetProvider, setTargetProvider] = useState<ProviderId>('gemini');
  const [targetModel, setTargetModel] = useState('gemini-2.5-flash');

  const load = async () => {
    const res = await api.rules();
    setRules(res.items);
  };

  useEffect(() => {
    void load();
  }, []);

  const addRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !targetModel.trim()) return;
    await api.createRule({
      name: name.trim(),
      priority: rules.length * 10 + 10,
      enabled: true,
      matchModelGlob: matchModelGlob.trim() || null,
      matchProjectTag: matchProjectTag.trim() || null,
      minPromptChars: minPromptChars ? Number(minPromptChars) : null,
      targetChain: [{ provider: targetProvider, model: targetModel.trim() }],
    });
    setName('');
    setMatchModelGlob('');
    setMatchProjectTag('');
    setMinPromptChars('');
    await load();
  };

  const removeRule = async (id: number) => {
    await api.deleteRule(id);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">Routing Rules</h1>
        <p className="text-sm text-slate-400">
          Deterministic rules evaluated in priority order. First match wins; auto-failover ends at Ollama.
        </p>
      </div>

      <form
        onSubmit={(e) => void addRule(e)}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-3"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Rule name (e.g. Long prompts -> Gemini)"
          className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          required
        />
        <input
          value={matchModelGlob}
          onChange={(e) => setMatchModelGlob(e.target.value)}
          placeholder="Model glob (optional, e.g. claude-*)"
          className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <input
          value={matchProjectTag}
          onChange={(e) => setMatchProjectTag(e.target.value)}
          placeholder="Project tag (optional, e.g. thesis)"
          className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <input
          type="number"
          value={minPromptChars}
          onChange={(e) => setMinPromptChars(e.target.value)}
          placeholder="Min prompt chars (optional)"
          className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <div className="flex gap-2">
          <select
            value={targetProvider}
            onChange={(e) => setTargetProvider(e.target.value as ProviderId)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <input
            value={targetModel}
            onChange={(e) => setTargetModel(e.target.value)}
            placeholder="Target model"
            className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            required
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
        >
          <Plus className="h-4 w-4" />
          Add Rule
        </button>
      </form>

      <div className="space-y-2">
        {rules.map((r) => (
          <div
            key={r.id}
            className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4"
          >
            <div>
              <div className="font-medium text-white">{r.name}</div>
              <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-400">
                {r.matchModelGlob && <span>model: {r.matchModelGlob}</span>}
                {r.matchProjectTag && <span>project: {r.matchProjectTag}</span>}
                {r.minPromptChars && <span>minChars: {r.minPromptChars}</span>}
                <span className="text-emerald-400">
                  → {r.targetChain.map((t) => `${t.provider}/${t.model}`).join(' → ')}
                </span>
              </div>
            </div>
            {r.id !== undefined && (
              <button
                onClick={() => void removeRule(r.id!)}
                className="rounded-lg p-2 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
        {rules.length === 0 && (
          <p className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-sm text-slate-500">
            No custom routing rules yet. Requests currently use Model Mappings.
          </p>
        )}
      </div>
    </div>
  );
}
