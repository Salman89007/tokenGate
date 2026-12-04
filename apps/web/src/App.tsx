import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Cpu,
  DollarSign,
  Download,
  GitBranch,
  Github,
  Lock,
  RefreshCw,
  Shield,
  Terminal,
} from 'lucide-react';
import { LiveDemo } from './components/LiveDemo';

const REPO = 'Salman89007/tokenGate';

type DetectedOS = 'windows' | 'macos' | 'linux';

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface ReleaseInfo {
  tag_name: string;
  body: string;
  html_url: string;
  assets: ReleaseAsset[];
}

function detectOS(): DetectedOS {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('win')) return 'windows';
  if (ua.includes('mac')) return 'macos';
  return 'linux';
}

function pickAsset(assets: ReleaseAsset[], os: DetectedOS): ReleaseAsset | undefined {
  if (os === 'windows') return assets.find((a) => a.name.endsWith('.msi') || a.name.endsWith('.exe'));
  if (os === 'macos') return assets.find((a) => a.name.endsWith('.dmg'));
  return assets.find((a) => a.name.endsWith('.AppImage') || a.name.endsWith('.deb'));
}

const OS_LABELS: Record<DetectedOS, string> = {
  windows: 'Windows (.msi / .exe)',
  macos: 'macOS (.dmg)',
  linux: 'Linux (.AppImage / .deb)',
};

export function App() {
  const [os] = useState<DetectedOS>(() => detectOS());
  const [release, setRelease] = useState<ReleaseInfo | null>(null);

  useEffect(() => {
    fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
      .then((r) => (r.ok ? (r.json() as Promise<ReleaseInfo>) : null))
      .then((data) => {
        if (data) setRelease(data);
      })
      .catch(() => {
        // Fallback cleanly to Releases page when offline or before first tag
      });
  }, []);

  const primaryAsset = release ? pickAsset(release.assets, os) : undefined;
  const downloadHref =
    primaryAsset?.browser_download_url ?? `https://github.com/${REPO}/releases`;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-900 bg-slate-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
              <Shield className="h-4 w-4" />
            </div>
            <span className="font-semibold tracking-tight text-white">TokenGate</span>
          </div>
          <nav className="flex items-center gap-6 text-sm text-slate-400">
            <a href="#features" className="hover:text-white">
              Features
            </a>
            <a href="#demo" className="hover:text-white">
              Live Demo
            </a>
            <a href="#setup" className="hover:text-white">
              Setup
            </a>
            <a
              href={`https://github.com/${REPO}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
            >
              <Github className="h-4 w-4" />
              GitHub
            </a>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pb-16 pt-20 text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-300">
          <span>{release ? `Latest: ${release.tag_name}` : 'Open Source · MIT License'}</span>
          <span>·</span>
          <span>100% Local on 127.0.0.1</span>
          <span>·</span>
          <span>$0/month</span>
        </div>

        <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-bold tracking-tight text-white sm:text-6xl">
          One local AI gateway for{' '}
          <span className="bg-gradient-to-r from-emerald-400 to-sky-400 bg-clip-text text-transparent">
            every coding tool
          </span>
        </h1>

        <p className="mx-auto mt-5 max-w-2xl text-base text-slate-400 sm:text-lg">
          Sit TokenGate on <code className="text-emerald-300">127.0.0.1</code> between Claude Code,
          Cursor, or VS Code and your providers. Route across Ollama, OpenAI, Anthropic, Gemini, and
          OpenRouter with auto-failover, budget caps, and on-device secret scrubbing.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <a
            href={downloadHref}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 hover:bg-emerald-500"
          >
            <Download className="h-4 w-4" />
            Download for {OS_LABELS[os]}
          </a>
          <a
            href="#demo"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-6 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-800"
          >
            Try Scrubber Demo
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>

        <p className="mt-4 text-xs text-slate-500">
          All platforms:{' '}
          <a href={`https://github.com/${REPO}/releases`} className="underline hover:text-slate-300">
            Windows (.msi/.exe) · macOS (.dmg) · Linux (.AppImage/.deb) + SHA-256 checksums
          </a>
        </p>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl px-6 py-16">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FeatureCard
            icon={<Terminal className="h-5 w-5 text-emerald-400" />}
            title="OpenAI & Anthropic Native"
            desc="Speaks both /v1/chat/completions and /v1/messages (streaming + tool use), so Claude Code works with one env var."
          />
          <FeatureCard
            icon={<RefreshCw className="h-5 w-5 text-sky-400" />}
            title="Auto-Failover to Ollama"
            desc="Hit a 429 rate limit or 5xx outage? TokenGate automatically rolls to the next provider and ends at local Ollama."
          />
          <FeatureCard
            icon={<DollarSign className="h-5 w-5 text-amber-400" />}
            title="Budget Circuit Breaker"
            desc="Set daily or monthly token and USD caps per project. At the limit, pause requests or switch to local-only Ollama."
          />
          <FeatureCard
            icon={<Lock className="h-5 w-5 text-rose-400" />}
            title="On-Device Secret Scrubber"
            desc="Detects and redacts API keys, PEM private keys, .env secrets, and passwords before prompts leave your machine."
          />
          <FeatureCard
            icon={<GitBranch className="h-5 w-5 text-violet-400" />}
            title="Rule-Based Routing & Aliases"
            desc="Map sonnet -> gemini or haiku -> ollama/qwen, or route by prompt length, header, and project tag."
          />
          <FeatureCard
            icon={<Cpu className="h-5 w-5 text-teal-400" />}
            title="Zero Telemetry, $0 Forever"
            desc="BYOK stored in your OS Keychain, SQLite usage logs on your disk, zero cloud servers, MIT licensed."
          />
        </div>
      </section>

      {/* Live Browser Demo */}
      <LiveDemo />

      {/* Setup Guide */}
      <section id="setup" className="mx-auto max-w-6xl px-6 py-16">
        <h2 className="text-3xl font-bold tracking-tight text-white">60-Second Setup</h2>
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          <CodeCard
            title="1. Point Claude Code at TokenGate"
            code={`export ANTHROPIC_BASE_URL=http://127.0.0.1:4040\nexport ANTHROPIC_API_KEY=tokengate-local\nclaude`}
          />
          <CodeCard
            title="2. Point Cursor / VS Code / Scripts"
            code={`OPENAI_BASE_URL=http://127.0.0.1:4040/v1\nOPENAI_API_KEY=tokengate-local`}
          />
        </div>

        {release && (
          <div className="mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <h3 className="text-sm font-semibold text-white">
              Latest Release Notes ({release.tag_name})
            </h3>
            <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-slate-400">
              {release.body}
            </pre>
          </div>
        )}

        <div className="mt-6 rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-400">
          <strong className="text-slate-200">Unsigned Free Installers:</strong> Because TokenGate is
          free open-source software without paid signing certificates, macOS users can run{' '}
          <code className="text-emerald-300">xattr -cr /Applications/TokenGate.app</code> on first
          launch, and Windows users can click <em>More info → Run anyway</em> after verifying{' '}
          <code>SHA256SUMS.txt</code>.
        </div>
      </section>

      <footer className="border-t border-slate-900 py-8 text-center text-xs text-slate-500">
        TokenGate · MIT License · 100% Local AI Gateway
      </footer>
    </div>
  );
}

function FeatureCard({
  icon,
  title,
  desc,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="mb-3 inline-flex rounded-lg bg-slate-950 p-2">{icon}</div>
      <h3 className="font-semibold text-white">{title}</h3>
      <p className="mt-1.5 text-sm text-slate-400">{desc}</p>
    </div>
  );
}

function CodeCard({ title, code }: { title: string; code: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="mb-2 text-xs font-semibold text-slate-300">{title}</div>
      <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-emerald-300">
        {code}
      </pre>
    </div>
  );
}
