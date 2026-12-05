import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ProviderId, ProviderTarget, RoutingRuleConfig } from '@tokengate/core';
import { api } from '../api';

const PROVIDERS: ProviderId[] = ['ollama', 'openai', 'anthropic', 'gemini', 'openrouter'];

export function RoutingRules() {
  const [rules, setRules] = useState<RoutingRuleConfig[]>([]);
  const [name, setName] = useState('');
  const [matchModelGlob, setMatchModelGlob] = useState('');
  const [matchProjectTag, setMatchProjectTag] = useState('');
  const [matchHeaderKey, setMatchHeaderKey] = useState('');
  const [matchHeaderValue, setMatchHeaderValue] = useState('');
  const [minPromptChars, setMinPromptChars] = useState('');
  const [maxPromptChars, setMaxPromptChars] = useState('');
  const [targetProvider, setTargetProvider] = useState<ProviderId>('gemini');
  const [targetModel, setTargetModel] = useState('gemini-2.5-flash');
  const [fallbackProvider, setFallbackProvider] = useState<ProviderId>('ollama');
  const [fallbackModel, setFallbackModel] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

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
    if (
      !matchModelGlob.trim() &&
      !matchProjectTag.trim() &&
      !matchHeaderKey.trim() &&
      !minPromptChars &&
      !maxPromptChars
    ) {
      setFormError('Set at least one match condition (or "*" as Model glob for a catch-all).');
      return;
    }
    setFormError(null);

    const targetChain: ProviderTarget[] = [{ provider: targetProvider, model: targetModel.trim() }];
    if (fallbackModel.trim()) {
      targetChain.push({ provider: fallbackProvider, model: fallbackModel.trim() });
    }

    await api.createRule({
      name: name.trim(),
      priority: rules.length * 10 + 10,
      enabled: true,
      matchModelGlob: matchModelGlob.trim() || null,
      matchProjectTag: matchProjectTag.trim() || null,
      matchHeaderKey: matchHeaderKey.trim() || null,
      matchHeaderValue: matchHeaderValue.trim() || null,
      minPromptChars: minPromptChars ? Number(minPromptChars) : null,
      maxPromptChars: maxPromptChars ? Number(maxPromptChars) : null,
      targetChain,
    });
    setName('');
    setMatchModelGlob('');
    setMatchProjectTag('');
    setMatchHeaderKey('');
    setMatchHeaderValue('');
    setMinPromptChars('');
    setMaxPromptChars('');
    setFallbackModel('');
    await load();
  };

  const removeRule = async (id: number) => {
    await api.deleteRule(id);
    await load();
  };

  const toggleRule = async (id: number, enabled: boolean) => {
    await api.toggleRule(id, enabled);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="metal-text text-2xl font-semibold tracking-tight">Routing Rules</h1>
        <p className="mt-0.5 text-sm text-zinc-400">
          Deterministic rules evaluated in priority order. First match wins; auto-failover ends at Ollama.
        </p>
      </div>

      <form
        onSubmit={(e) => void addRule(e)}
        className="glass-card grid grid-cols-1 gap-3 rounded-2xl p-5 md:grid-cols-3"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Rule name (e.g. Long prompts -> Gemini)"
          className="glass-input rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
          required
        />
        <input
          value={matchModelGlob}
          onChange={(e) => setMatchModelGlob(e.target.value)}
          placeholder="Model glob (e.g. claude-*)"
          className="glass-input rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
        />
        <input
          value={matchProjectTag}
          onChange={(e) => setMatchProjectTag(e.target.value)}
          placeholder="Project tag (e.g. thesis)"
          className="glass-input rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
        />
        <input
          value={matchHeaderKey}
          onChange={(e) => setMatchHeaderKey(e.target.value)}
          placeholder="Header key (e.g. x-route)"
          className="glass-input rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
        />
        <input
          value={matchHeaderValue}
          onChange={(e) => setMatchHeaderValue(e.target.value)}
          placeholder="Header value / glob (e.g. fast)"
          className="glass-input rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
        />
        <div className="flex gap-2">
          <input
            type="number"
            value={minPromptChars}
            onChange={(e) => setMinPromptChars(e.target.value)}
            placeholder="Min chars"
            className="glass-input w-1/2 rounded-xl px-3 py-2 text-sm tabular-nums placeholder:text-zinc-600"
          />
          <input
            type="number"
            value={maxPromptChars}
            onChange={(e) => setMaxPromptChars(e.target.value)}
            placeholder="Max chars"
            className="glass-input w-1/2 rounded-xl px-3 py-2 text-sm tabular-nums placeholder:text-zinc-600"
          />
        </div>
        <div className="flex gap-2">
          <select
            value={targetProvider}
            onChange={(e) => setTargetProvider(e.target.value as ProviderId)}
            className="glass-input rounded-xl px-3 py-2 text-sm"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p} className="bg-zinc-900">
                {p}
              </option>
            ))}
          </select>
          <input
            value={targetModel}
            onChange={(e) => setTargetModel(e.target.value)}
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
            placeholder="Optional 2nd fallback model"
            className="glass-input flex-1 rounded-xl px-3 py-2 text-sm placeholder:text-zinc-600"
          />
        </div>
        <button
          type="submit"
          className="metal-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          Add Rule
        </button>
        {formError && (
          <p className="text-xs text-rose-300 md:col-span-3">{formError}</p>
        )}
      </form>

      <div className="space-y-2.5">
        {rules.map((r) => (
          <div
            key={r.id}
            className="glass-card flex items-center justify-between rounded-2xl px-5 py-4"
          >
            <div className={r.enabled ? '' : 'opacity-50'}>
              <div className="flex items-center gap-2 font-medium text-white">
                <span>{r.name}</span>
                {!r.enabled && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-400">
                    Disabled
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap gap-2 text-xs text-zinc-400">
                {r.matchModelGlob && (
                  <span className="rounded bg-white/5 px-1.5 py-0.5">model: {r.matchModelGlob}</span>
                )}
                {r.matchProjectTag && (
                  <span className="rounded bg-white/5 px-1.5 py-0.5">project: {r.matchProjectTag}</span>
                )}
                {r.matchHeaderKey && (
                  <span className="rounded bg-white/5 px-1.5 py-0.5">
                    header: {r.matchHeaderKey}={r.matchHeaderValue || '*'}
                  </span>
                )}
                {(r.minPromptChars || r.maxPromptChars) && (
                  <span className="rounded bg-white/5 px-1.5 py-0.5 tabular-nums">
                    chars: {r.minPromptChars ?? 0}..{r.maxPromptChars ?? '∞'}
                  </span>
                )}
                <span className="font-medium text-zinc-200">
                  → {r.targetChain.map((t) => `${t.provider}/${t.model}`).join(' → ')}
                </span>
              </div>
            </div>
            {r.id !== undefined && (
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={(e) => void toggleRule(r.id!, e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-zinc-200"
                  title={r.enabled ? 'Disable rule' : 'Enable rule'}
                />
                <button
                  onClick={() => void removeRule(r.id!)}
                  className="rounded-xl p-2 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        ))}
        {rules.length === 0 && (
          <p className="glass-inset rounded-2xl p-8 text-center text-sm text-zinc-500">
            No custom routing rules yet. Requests currently use Model Mappings.
          </p>
        )}
      </div>
    </div>
  );
}
