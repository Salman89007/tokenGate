import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import type { BudgetLimitAction, GuardrailSettings, ModelPricingEntry } from '@tokengate/core';
import {
  api,
  getAutostartEnabled,
  getCloseToTray,
  isTauriRuntime,
  restartProxyOnPort,
  setAutostartEnabled,
  setCloseToTray,
} from '../api';

export function Settings() {
  const [port, setPort] = useState(4040);
  const [autostart, setAutostart] = useState(false);
  const [trayEnabled, setTrayEnabled] = useState(true);
  const [guardrails, setGuardrails] = useState<GuardrailSettings>({
    scrubberEnabled: true,
    scrubberApplyToLocal: false,
    trimmerEnabled: false,
    autoFailoverToOllama: true,
    defaultOllamaModel: 'qwen2.5-coder:7b',
  });
  const [pricing, setPricing] = useState<ModelPricingEntry[]>([]);
  const [budgetTag, setBudgetTag] = useState('__global__');
  const [dailyUsd, setDailyUsd] = useState('5.00');
  const [budgetAction, setBudgetAction] = useState<BudgetLimitAction>('local_only');
  const [savedNotice, setSavedNotice] = useState('');

  useEffect(() => {
    void Promise.all([
      api.settings(),
      api.pricing(),
      getAutostartEnabled(),
      getCloseToTray(),
    ]).then(([s, p, auto, tray]) => {
      setPort(s.port);
      setGuardrails(s.guardrails);
      setPricing(p.items);
      setAutostart(auto);
      setTrayEnabled(tray);
    });
  }, []);

  const saveGuardrails = async () => {
    await api.saveSettings(guardrails);
    if (isTauriRuntime()) {
      await setAutostartEnabled(autostart);
      await setCloseToTray(trayEnabled);
      if (port >= 1024 && port <= 65535) {
        await restartProxyOnPort(port);
      }
    }
    setSavedNotice('Settings saved');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  const saveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.saveBudget({
      projectTag: budgetTag.trim() || '__global__',
      dailyUsdLimit: dailyUsd ? Number(dailyUsd) : null,
      onLimitAction: budgetAction,
      enabled: true,
    });
    setSavedNotice('Budget saved');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  const updatePriceRow = async (row: ModelPricingEntry, field: 'input' | 'output', val: string) => {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) return;
    const updated: ModelPricingEntry = {
      ...row,
      inputCostPer1mUsd: field === 'input' ? num : row.inputCostPer1mUsd,
      outputCostPer1mUsd: field === 'output' ? num : row.outputCostPer1mUsd,
    };
    setPricing((prev) =>
      prev.map((p) =>
        p.providerId === row.providerId && p.modelPattern === row.modelPattern ? updated : p,
      ),
    );
    await api.savePricing(updated);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Settings</h1>
          <p className="text-sm text-slate-400">
            Gateway port, autostart, guardrails, budget caps, and editable pricing table.
          </p>
        </div>
        {savedNotice && (
          <span className="rounded-lg bg-emerald-500/15 px-3 py-1 text-xs text-emerald-300">
            {savedNotice}
          </span>
        )}
      </div>

      {/* General & Guardrails */}
      <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="text-sm font-semibold text-white">Gateway & Guardrails</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Local Port (127.0.0.1)
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Default Ollama Fallback Model
            <input
              value={guardrails.defaultOllamaModel}
              onChange={(e) =>
                setGuardrails((g) => ({ ...g, defaultOllamaModel: e.target.value }))
              }
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Toggle
            label="Secret Scrubber (redact keys before cloud calls)"
            checked={guardrails.scrubberEnabled}
            onChange={(v) => setGuardrails((g) => ({ ...g, scrubberEnabled: v }))}
          />
          <Toggle
            label="Light Token Trimmer (whitespace & duplicates)"
            checked={guardrails.trimmerEnabled}
            onChange={(v) => setGuardrails((g) => ({ ...g, trimmerEnabled: v }))}
          />
          <Toggle
            label="Auto-failover chain ends at local Ollama"
            checked={guardrails.autoFailoverToOllama}
            onChange={(v) => setGuardrails((g) => ({ ...g, autoFailoverToOllama: v }))}
          />
          <Toggle
            label="Launch at login (OS Autostart)"
            checked={autostart}
            onChange={setAutostart}
          />
          <Toggle
            label="Keep running in System Tray"
            checked={trayEnabled}
            onChange={setTrayEnabled}
          />
        </div>

        <button
          onClick={() => void saveGuardrails()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500"
        >
          <Save className="h-3.5 w-3.5" />
          Save Settings
        </button>
      </div>

      {/* Budget Cap Form */}
      <form
        onSubmit={(e) => void saveBudget(e)}
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4"
      >
        <h2 className="text-sm font-semibold text-white">Add / Update Budget Circuit Breaker</h2>
        <div className="flex flex-wrap gap-3">
          <input
            value={budgetTag}
            onChange={(e) => setBudgetTag(e.target.value)}
            placeholder="Project tag (__global__ for all)"
            className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
          <input
            type="number"
            step="0.01"
            value={dailyUsd}
            onChange={(e) => setDailyUsd(e.target.value)}
            placeholder="Daily USD limit"
            className="w-36 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
          <select
            value={budgetAction}
            onChange={(e) => setBudgetAction(e.target.value as BudgetLimitAction)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            <option value="local_only">Switch to Local-Only (Ollama)</option>
            <option value="pause">Pause Requests (HTTP 429)</option>
          </select>
          <button
            type="submit"
            className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            Save Budget
          </button>
        </div>
      </form>

      {/* Editable Pricing Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="mb-3 text-sm font-semibold text-white">
          Editable Model Pricing Table (USD / 1M tokens)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="pb-2">Provider</th>
                <th className="pb-2">Model Pattern</th>
                <th className="pb-2">Input ($/1M)</th>
                <th className="pb-2">Output ($/1M)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {pricing.map((row) => (
                <tr key={`${row.providerId}:${row.modelPattern}`}>
                  <td className="py-2 capitalize text-slate-300">{row.providerId}</td>
                  <td className="py-2 font-mono text-slate-200">{row.modelPattern}</td>
                  <td className="py-1.5">
                    <input
                      type="number"
                      step="0.01"
                      defaultValue={row.inputCostPer1mUsd}
                      onBlur={(e) => void updatePriceRow(row, 'input', e.target.value)}
                      className="w-24 rounded border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"
                    />
                  </td>
                  <td className="py-1.5">
                    <input
                      type="number"
                      step="0.01"
                      defaultValue={row.outputCostPer1mUsd}
                      onBlur={(e) => void updatePriceRow(row, 'output', e.target.value)}
                      className="w-24 rounded border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-emerald-500"
      />
    </label>
  );
}
