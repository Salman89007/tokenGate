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
  const [monthlyUsd, setMonthlyUsd] = useState('');
  const [dailyTokens, setDailyTokens] = useState('');
  const [monthlyTokens, setMonthlyTokens] = useState('');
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
      monthlyUsdLimit: monthlyUsd ? Number(monthlyUsd) : null,
      dailyTokenLimit: dailyTokens ? Number(dailyTokens) : null,
      monthlyTokenLimit: monthlyTokens ? Number(monthlyTokens) : null,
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
          <h1 className="metal-text text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-0.5 text-sm text-zinc-400">
            Gateway port, autostart, tray mode, guardrails, budget caps, and editable pricing table.
          </p>
        </div>
        {savedNotice && (
          <span className="rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 text-xs text-emerald-300">
            {savedNotice}
          </span>
        )}
      </div>

      {/* General & Guardrails */}
      <div className="glass-card space-y-4 rounded-2xl p-5">
        <h2 className="text-sm font-semibold tracking-tight text-white">Gateway &amp; Guardrails</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-xs text-zinc-400">
            Local Port (127.0.0.1)
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              className="glass-input rounded-xl px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-zinc-400">
            Default Ollama Fallback Model
            <input
              value={guardrails.defaultOllamaModel}
              onChange={(e) =>
                setGuardrails((g) => ({ ...g, defaultOllamaModel: e.target.value }))
              }
              className="glass-input rounded-xl px-3 py-2 text-sm"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
            label="Keep running in System Tray on close"
            checked={trayEnabled}
            onChange={setTrayEnabled}
          />
        </div>

        <button
          onClick={() => void saveGuardrails()}
          className="metal-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
        >
          <Save className="h-3.5 w-3.5" />
          Save Settings
        </button>
      </div>

      {/* Budget Cap Form */}
      <form
        onSubmit={(e) => void saveBudget(e)}
        className="glass-card space-y-3 rounded-2xl p-5"
      >
        <h2 className="text-sm font-semibold tracking-tight text-white">
          Add / Update Budget Circuit Breaker
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input
            value={budgetTag}
            onChange={(e) => setBudgetTag(e.target.value)}
            placeholder="Project tag (__global__ for all)"
            className="glass-input rounded-xl px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            value={dailyUsd}
            onChange={(e) => setDailyUsd(e.target.value)}
            placeholder="Daily USD limit (optional)"
            className="glass-input rounded-xl px-3 py-2 text-sm tabular-nums"
          />
          <input
            type="number"
            step="0.01"
            value={monthlyUsd}
            onChange={(e) => setMonthlyUsd(e.target.value)}
            placeholder="Monthly USD limit (optional)"
            className="glass-input rounded-xl px-3 py-2 text-sm tabular-nums"
          />
          <input
            type="number"
            value={dailyTokens}
            onChange={(e) => setDailyTokens(e.target.value)}
            placeholder="Daily token limit (optional)"
            className="glass-input rounded-xl px-3 py-2 text-sm tabular-nums"
          />
          <input
            type="number"
            value={monthlyTokens}
            onChange={(e) => setMonthlyTokens(e.target.value)}
            placeholder="Monthly token limit (optional)"
            className="glass-input rounded-xl px-3 py-2 text-sm tabular-nums"
          />
          <select
            value={budgetAction}
            onChange={(e) => setBudgetAction(e.target.value as BudgetLimitAction)}
            className="glass-input rounded-xl px-3 py-2 text-sm"
          >
            <option value="local_only" className="bg-zinc-900">
              Switch to Local-Only (Ollama)
            </option>
            <option value="pause" className="bg-zinc-900">
              Pause Requests (HTTP 429)
            </option>
          </select>
        </div>
        <button
          type="submit"
          className="metal-btn rounded-xl px-4 py-2 text-xs font-semibold"
        >
          Save Budget
        </button>
      </form>

      {/* Editable Pricing Table */}
      <div className="glass-card rounded-2xl p-5">
        <h2 className="mb-3.5 text-sm font-semibold tracking-tight text-white">
          Editable Model Pricing Table (USD / 1M tokens)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 text-zinc-400">
              <tr>
                <th className="pb-2.5 font-medium">Provider</th>
                <th className="pb-2.5 font-medium">Model Pattern</th>
                <th className="pb-2.5 font-medium">Input ($/1M)</th>
                <th className="pb-2.5 font-medium">Output ($/1M)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] tabular-nums">
              {pricing.map((row) => (
                <tr key={`${row.providerId}:${row.modelPattern}`}>
                  <td className="py-2 capitalize text-zinc-300">{row.providerId}</td>
                  <td className="py-2 font-mono text-zinc-200">{row.modelPattern}</td>
                  <td className="py-1.5">
                    <input
                      type="number"
                      step="0.01"
                      defaultValue={row.inputCostPer1mUsd}
                      onBlur={(e) => void updatePriceRow(row, 'input', e.target.value)}
                      className="glass-input w-24 rounded-lg px-2 py-1 text-zinc-100"
                    />
                  </td>
                  <td className="py-1.5">
                    <input
                      type="number"
                      step="0.01"
                      defaultValue={row.outputCostPer1mUsd}
                      onBlur={(e) => void updatePriceRow(row, 'output', e.target.value)}
                      className="glass-input w-24 rounded-lg px-2 py-1 text-zinc-100"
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
    <label className="glass-inset flex cursor-pointer items-center justify-between rounded-xl px-3.5 py-2.5 text-xs text-zinc-200 hover:border-white/15">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-zinc-200"
      />
    </label>
  );
}
