import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { ScrubberEventEntry } from '@tokengate/core';
import { api } from '../api';

export function ScrubberLog() {
  const [events, setEvents] = useState<ScrubberEventEntry[]>([]);

  useEffect(() => {
    void api.scrubberLogs(100).then((r) => setEvents(r.items));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">Secret Scrubber Log</h1>
        <p className="text-sm text-slate-400">
          Audit log of secrets redacted before leaving your machine. Raw secret values are never stored.
        </p>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="pb-2">Timestamp</th>
                <th className="pb-2">Project</th>
                <th className="pb-2">Target Provider</th>
                <th className="pb-2">Rule</th>
                <th className="pb-2">Category</th>
                <th className="pb-2">Count</th>
                <th className="pb-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2 text-slate-500">{ev.timestamp}</td>
                  <td className="py-2">{ev.projectTag}</td>
                  <td className="py-2 capitalize">{ev.targetProviderId}</td>
                  <td className="py-2 font-mono text-rose-300">{ev.ruleId}</td>
                  <td className="py-2">{ev.category}</td>
                  <td className="py-2">{ev.redactionCount}</td>
                  <td className="py-2">
                    <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">
                      {ev.action}
                    </span>
                  </td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-emerald-500/70" />
                    No secrets intercepted yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
