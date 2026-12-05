import { useMemo, useState } from 'react';
import { ShieldAlert, Sparkles } from 'lucide-react';
import { scrubText, trimTextLight } from '@tokengate/core';

const SAMPLE_PROMPT = `Please debug my deployment script:

OPENAI_API_KEY=sk-proj-demo9876543210abcdefghijklmnop
AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
DATABASE_URL=postgres://admin:superSecretPass42@db.prod.internal/app



ERROR: ECONNREFUSED 127.0.0.1:5432 retrying connection...
ERROR: ECONNREFUSED 127.0.0.1:5432 retrying connection...
ERROR: ECONNREFUSED 127.0.0.1:5432 retrying connection...
ERROR: ECONNREFUSED 127.0.0.1:5432 retrying connection...

Why is the worker failing to connect?`;

export function LiveDemo() {
  const [input, setInput] = useState(SAMPLE_PROMPT);
  const [enableTrim, setEnableTrim] = useState(true);

  const result = useMemo(() => {
    const scrubbed = scrubText(input);
    const trimmed = enableTrim
      ? trimTextLight(scrubbed.text)
      : { text: scrubbed.text, charsSaved: 0, tokensSavedEst: 0, duplicateLinesRemoved: 0 };
    return { scrubbed, trimmed };
  }, [input, enableTrim]);

  return (
    <section id="demo" className="mx-auto max-w-6xl px-6 py-20">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="metal-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-zinc-200">
            <Sparkles className="h-3.5 w-3.5 text-zinc-300" /> 100% In-Browser Demo
          </span>
          <h2 className="metal-text mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            Try the Secret Scrubber &amp; Token Trimmer
          </h2>
          <p className="mt-2 text-sm text-zinc-400">
            Runs locally in your browser using <code className="text-zinc-200">@tokengate/core</code>.
            Nothing leaves this tab.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="glass-btn flex cursor-pointer items-center gap-2 rounded-xl px-3 py-1.5 text-xs text-zinc-200">
            <input
              type="checkbox"
              checked={enableTrim}
              onChange={(e) => setEnableTrim(e.target.checked)}
              className="accent-zinc-200"
            />
            Light token trimming
          </label>
          <button
            onClick={() => setInput(SAMPLE_PROMPT)}
            className="glass-btn rounded-xl px-3.5 py-1.5 text-xs font-medium"
          >
            Reset Sample
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="glass-card flex flex-col rounded-2xl p-5">
          <label className="mb-2.5 text-[11px] font-semibold uppercase tracking-widest text-zinc-400">
            Raw Prompt (Paste anything)
          </label>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={12}
            className="glass-inset w-full flex-1 rounded-xl p-3.5 font-mono text-xs text-zinc-200 focus:border-white/30 focus:outline-none"
          />
        </div>

        <div className="glass-card flex flex-col rounded-2xl p-5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-zinc-200">
              Safe Outbound Payload
            </span>
            <div className="flex items-center gap-2 tabular-nums text-xs">
              <span className="rounded-lg border border-rose-400/25 bg-rose-400/10 px-2 py-0.5 text-rose-300">
                {result.scrubbed.totalRedactions} secrets redacted
              </span>
              <span className="rounded-lg border border-white/15 bg-white/[0.08] px-2 py-0.5 text-zinc-200">
                ~{result.trimmed.tokensSavedEst} tokens saved
              </span>
            </div>
          </div>

          <pre className="glass-inset flex-1 overflow-auto whitespace-pre-wrap rounded-xl p-3.5 font-mono text-xs text-zinc-200">
            {result.trimmed.text}
          </pre>

          {result.scrubbed.findings.length > 0 && (
            <div className="mt-3.5 flex flex-wrap gap-2">
              {result.scrubbed.findings.map((f) => (
                <span
                  key={f.ruleId}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-400/25 bg-rose-400/10 px-2.5 py-1 text-[11px] text-rose-200"
                >
                  <ShieldAlert className="h-3 w-3" />
                  {f.label} × {f.count}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
