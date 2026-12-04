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
    <section id="demo" className="mx-auto max-w-6xl px-6 py-16">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" /> 100% In-Browser Demo
          </span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight text-white">
            Try the Secret Scrubber &amp; Token Trimmer
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            Runs locally in your browser using <code>@tokengate/core</code>. Nothing is sent over the network.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={enableTrim}
              onChange={(e) => setEnableTrim(e.target.checked)}
              className="accent-emerald-500"
            />
            Light token trimming
          </label>
          <button
            onClick={() => setInput(SAMPLE_PROMPT)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            Reset Sample
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <label className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Raw Prompt (Paste anything)
          </label>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={12}
            className="w-full flex-1 rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Safe Outbound Payload
            </span>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">
                {result.scrubbed.totalRedactions} secrets redacted
              </span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                ~{result.trimmed.tokensSavedEst} tokens saved
              </span>
            </div>
          </div>

          <pre className="flex-1 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-200">
            {result.trimmed.text}
          </pre>

          {result.scrubbed.findings.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {result.scrubbed.findings.map((f) => (
                <span
                  key={f.ruleId}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200"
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
