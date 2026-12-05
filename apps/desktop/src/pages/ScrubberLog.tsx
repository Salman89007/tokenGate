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
        <h1 className="metal-text text-2xl font-semibold tracking-tight">Secret Scrubber Log</h1>
        <p className="mt-0.5 text-sm text-zinc-400">
          Audit log of secrets redacted before leaving your machine. Raw secret values are never stored.
        </p>
      </div>

      <div className="glass-card rounded-2xl p-5">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 text-zinc-400">
              <tr>
                <th className="pb-2.5 font-medium">Timestamp</th>
                <th className="pb-2.5 font-medium">Project</th>
                <th className="pb-2.5 font-medium">Target Provider</th>
                <th className="pb-2.5 font-medium">Rule</th>
                <th className="pb-2.5 font-medium">Category</th>
                <th className="pb-2.5 font-medium">Count</th>
                <th className="pb-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] tabular-nums text-zinc-300">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 text-zinc-500">{ev.timestamp}</td>
                  <td className="py-2.5">{ev.projectTag}</td>
                  <td className="py-2.5 capitalize">{ev.targetProviderId}</td>
                  <td className="py-2.5 font-mono text-rose-300">{ev.ruleId}</td>
                  <td className="py-2.5">{ev.category}</td>
                  <td className="py-2.5">{ev.redactionCount}</td>
                  <td className="py-2.5">
                    <span className="rounded-md border border-rose-400/20 bg-rose-400/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
                      {ev.action}
                    </span>
                  </td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-zinc-500">
                    <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-zinc-400" />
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
