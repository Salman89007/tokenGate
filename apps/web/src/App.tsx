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
    <div className="min-h-screen text-zinc-100">
      {/* Frosted Glass Sticky Header */}
      <header className="glass-nav sticky top-0 z-30">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-gradient-to-b from-zinc-700/80 to-zinc-900 shadow-inner">
              <Shield className="h-4 w-4 text-zinc-100" />
            </div>
            <span className="metal-text font-semibold tracking-tight">TokenGate</span>
          </div>
          <nav className="flex items-center gap-6 text-sm text-zinc-400">
            <a href="#features" className="transition-colors hover:text-white">
              Features
            </a>
            <a href="#demo" className="transition-colors hover:text-white">
              Live Demo
            </a>
            <a href="#setup" className="transition-colors hover:text-white">
              Setup
            </a>
            <a
              href={`https://github.com/${REPO}`}
              target="_blank"
              rel="noreferrer"
              className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-zinc-100"
            >
              <Github className="h-3.5 w-3.5" />
              GitHub
            </a>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pb-20 pt-24 text-center">
        <div className="metal-pill inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs text-zinc-200">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
          <span>{release ? `Latest: ${release.tag_name}` : 'Open Source · MIT License'}</span>
          <span className="text-zinc-500">·</span>
          <span>100% Local on 127.0.0.1</span>
          <span className="text-zinc-500">·</span>
          <span>$0/month</span>
        </div>

        <h1 className="metal-text mx-auto mt-7 max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl sm:leading-[1.08]">
          One local AI gateway for every coding tool.
        </h1>

        <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
          Sit TokenGate on <code className="text-zinc-200">127.0.0.1</code> between Claude Code,
          Cursor, or VS Code and your providers. Route across Ollama, OpenAI, Anthropic, Gemini, and
          OpenRouter with auto-failover, budget caps, auto-updates, and on-device secret scrubbing.
        </p>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
          <a
            href={downloadHref}
            className="metal-btn inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold"
          >
            <Download className="h-4 w-4" />
            Download for {OS_LABELS[os]}
          </a>
          <a
            href="#demo"
            className="glass-btn inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-medium"
          >
            Try Scrubber Demo
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>

        <p className="mt-5 text-xs text-zinc-500">
          All platforms:{' '}
          <a
            href={`https://github.com/${REPO}/releases`}
            className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 hover:text-zinc-200"
          >
            Windows (.msi/.exe) · macOS (.dmg) · Linux (.AppImage/.deb) + SHA-256 checksums
          </a>
        </p>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl px-6 py-16">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FeatureCard
            icon={<Terminal className="h-5 w-5 text-zinc-200" />}
            title="OpenAI & Anthropic Native"
            desc="Speaks both /v1/chat/completions and /v1/messages (streaming + tool use + count_tokens), so Claude Code works with one env var."
          />
          <FeatureCard
            icon={<RefreshCw className="h-5 w-5 text-zinc-200" />}
            title="Auto-Failover to Ollama"
            desc="Hit a 429 rate limit or 5xx outage? TokenGate automatically rolls to the next provider and ends at local Ollama."
          />
          <FeatureCard
            icon={<DollarSign className="h-5 w-5 text-zinc-200" />}
            title="Budget Circuit Breaker"
            desc="Set daily or monthly token and USD caps per project. At the limit, pause requests or switch to local-only Ollama."
          />
          <FeatureCard
            icon={<Lock className="h-5 w-5 text-zinc-200" />}
            title="On-Device Secret Scrubber"
            desc="Detects and redacts API keys, PEM private keys, .env secrets, and passwords before prompts leave your machine."
          />
          <FeatureCard
            icon={<GitBranch className="h-5 w-5 text-zinc-200" />}
            title="Rule-Based Routing & Aliases"
            desc="Map sonnet -> gemini or haiku -> ollama/qwen, or route by prompt length, header, and project tag."
          />
          <FeatureCard
            icon={<Cpu className="h-5 w-5 text-zinc-200" />}
            title="In-App Auto-Updates, $0 Forever"
            desc="Built-in SHA-256 verified updates, OS Keychain key storage, local SQLite logs, zero cloud servers, MIT licensed."
          />
        </div>
      </section>

      {/* Live Browser Demo */}
      <LiveDemo />

      {/* Setup Guide */}
      <section id="setup" className="mx-auto max-w-6xl px-6 py-16">
        <h2 className="metal-text text-3xl font-semibold tracking-tight">60-Second Setup</h2>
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
          <div className="glass-card mt-8 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-white">
              Latest Release Notes ({release.tag_name})
            </h3>
            <pre className="mt-2.5 whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-400">
              {release.body}
            </pre>
          </div>
        )}

        <div className="glass-inset mt-6 rounded-2xl p-4 text-xs text-zinc-400">
          <strong className="text-zinc-200">Unsigned Free Installers:</strong> Because TokenGate is
          free open-source software without paid signing certificates, macOS users can run{' '}
          <code className="text-zinc-200">xattr -cr /Applications/TokenGate.app</code> on first
          launch, and Windows users can click <em>More info → Run anyway</em> after verifying{' '}
          <code>SHA256SUMS.txt</code>.
        </div>
      </section>

      <footer className="border-t border-white/[0.07] py-10 text-center text-xs text-zinc-500">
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
    <div className="glass-card glass-card-hover rounded-2xl p-6">
      <div className="mb-4 inline-flex rounded-xl border border-white/12 bg-gradient-to-b from-white/10 to-white/[0.03] p-2.5 shadow-inner">
        {icon}
      </div>
      <h3 className="font-semibold tracking-tight text-white">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">{desc}</p>
    </div>
  );
}

function CodeCard({ title, code }: { title: string; code: string }) {
  return (
    <div className="glass-card rounded-2xl p-5">
      <div className="mb-2.5 text-xs font-semibold text-zinc-300">{title}</div>
      <pre className="glass-inset overflow-x-auto rounded-xl p-3.5 font-mono text-xs text-zinc-200">
        {code}
      </pre>
    </div>
  );
}
