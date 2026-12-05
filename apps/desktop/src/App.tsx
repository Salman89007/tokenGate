import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  Map,
  RefreshCw,
  Settings as SettingsIcon,
  Shield,
  X,
} from 'lucide-react';
import {
  checkForUpdate,
  initDesktopBridge,
  installUpdate,
  isTauriRuntime,
  type UpdateInfo,
} from './api';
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
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const runUpdateCheck = async () => {
    if (!isTauriRuntime()) return;
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const info = await checkForUpdate();
      if (info) {
        setUpdateInfo(info);
        if (info.updateAvailable) setDismissedUpdate(false);
      }
    } catch {
      // Offline or rate-limited — fail silently on background check
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => {
    void initDesktopBridge().finally(() => {
      setReady(true);
      void runUpdateCheck();
    });
  }, []);

  const handleInstallUpdate = async () => {
    if (!updateInfo) return;
    setInstallingUpdate(true);
    setUpdateError(null);
    try {
      await installUpdate(updateInfo);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Update failed');
      setInstallingUpdate(false);
    }
  };

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-zinc-400">
        <div className="glass-card flex items-center gap-3 rounded-2xl px-5 py-3.5">
          <div className="h-2.5 w-2.5 animate-pulse rounded-full bg-zinc-300" />
          Initializing local TokenGate gateway...
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden text-zinc-100">
      {/* Frosted Titanium Sidebar */}
      <aside className="glass-sidebar flex w-60 flex-col p-4">
        <div className="mb-7 flex items-center gap-3 px-2 pt-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-gradient-to-b from-zinc-700/80 to-zinc-900/90 shadow-inner">
            <Shield className="h-4 w-4 text-zinc-100" />
          </div>
          <div>
            <div className="metal-text text-sm font-semibold tracking-tight">TokenGate</div>
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
              127.0.0.1 · Local
            </div>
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
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] transition-all ${
                  active
                    ? 'border border-white/15 bg-gradient-to-b from-white/12 to-white/5 font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                    : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-zinc-100' : 'text-zinc-500'}`} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2.5">
          {isTauriRuntime() && (
            <button
              onClick={() => void runUpdateCheck()}
              disabled={checkingUpdate}
              className="glass-btn flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs text-zinc-300"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              {checkingUpdate
                ? 'Checking...'
                : updateInfo
                  ? `v${updateInfo.currentVersion} · Check Updates`
                  : 'Check for Updates'}
            </button>
          )}
          <div className="glass-inset rounded-xl px-3 py-2.5 text-[11px] text-zinc-500">
            Zero telemetry · $0/mo · MIT
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-7">
        <div className="mx-auto max-w-5xl space-y-5">
          {/* Native 1-Click Auto-Update Banner */}
          {updateInfo?.updateAvailable && !dismissedUpdate && (
            <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border-white/20 px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/10 text-zinc-100">
                  <ArrowDownToLine className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-medium text-white">
                    TokenGate v{updateInfo.latestVersion} is ready
                  </div>
                  <div className="text-xs text-zinc-400">
                    Current: v{updateInfo.currentVersion} · SHA-256 verified in-place upgrade
                    {updateError && <span className="ml-2 text-rose-400">({updateError})</span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleInstallUpdate()}
                  disabled={installingUpdate}
                  className="metal-btn rounded-xl px-4 py-1.5 text-xs font-semibold"
                >
                  {installingUpdate ? 'Downloading & Installing...' : 'Install & Restart'}
                </button>
                <button
                  onClick={() => setDismissedUpdate(true)}
                  className="glass-btn rounded-xl p-1.5 text-zinc-400 hover:text-zinc-200"
                  title="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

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
