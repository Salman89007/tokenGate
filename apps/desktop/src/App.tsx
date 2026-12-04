import { useEffect, useState } from 'react';
import {
  GitBranch,
  KeyRound,
  LayoutDashboard,
  Map,
  Settings as SettingsIcon,
  Shield,
} from 'lucide-react';
import { initDesktopBridge } from './api';
import { Dashboard } from './pages/Dashboard';
import { ModelMapping } from './pages/ModelMapping';
import { Providers } from './pages/Providers';
import { RoutingRules } from './pages/RoutingRules';
import { ScrubberLog } from './pages/ScrubberLog';
import { Settings } from './pages/Settings';

type TabId = 'dashboard' | 'providers' | 'routing' | 'mappings' | 'scrubber' | 'settings';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'providers', label: 'Providers', icon: KeyRound },
  { id: 'routing', label: 'Routing Rules', icon: GitBranch },
  { id: 'mappings', label: 'Model Mapping', icon: Map },
  { id: 'scrubber', label: 'Secret Scrubber', icon: Shield },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export function App() {
  const [tab, setTab] = useState<TabId>('dashboard');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void initDesktopBridge().finally(() => setReady(true));
  }, []);

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Connecting to local TokenGate gateway...
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-100">
      <aside className="flex w-56 flex-col border-r border-slate-800 bg-slate-900/60 p-4">
        <div className="mb-6 flex items-center gap-2.5 px-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">TokenGate</div>
            <div className="text-[11px] text-slate-400">127.0.0.1 · Local Only</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? 'bg-emerald-500/15 font-medium text-emerald-300'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-[11px] text-slate-400">
          Zero telemetry · $0/mo · Open Source (MIT)
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-5xl">
          {tab === 'dashboard' && <Dashboard />}
          {tab === 'providers' && <Providers />}
          {tab === 'routing' && <RoutingRules />}
          {tab === 'mappings' && <ModelMapping />}
          {tab === 'scrubber' && <ScrubberLog />}
          {tab === 'settings' && <Settings />}
        </div>
      </main>
    </div>
  );
}
