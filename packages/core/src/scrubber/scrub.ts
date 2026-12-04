import type { CanonicalRequest } from '../types/canonical.js';
import { SECRET_PATTERNS, type SecretCategory, type SecretPattern } from './patterns.js';

export interface ScrubberFinding {
  ruleId: string;
  label: string;
  category: SecretCategory;
  count: number;
}

export interface ScrubTextResult {
  text: string;
  findings: ScrubberFinding[];
  totalRedactions: number;
}

/**
 * Redacts detected secrets from plain text and returns metadata-only findings.
 * NEVER returns or logs the matched secret values.
 */
export function scrubText(
  input: string,
  patterns: SecretPattern[] = SECRET_PATTERNS,
): ScrubTextResult {
  let text = input;
  const counts = new Map<string, ScrubberFinding>();
  let totalRedactions = 0;

  for (const pattern of patterns) {
    // Clone regex to reset lastIndex safely across calls
    const flags = pattern.regex.flags.includes('g') ? pattern.regex.flags : `${pattern.regex.flags}g`;
    const re = new RegExp(pattern.regex.source, flags);

    let matchCount = 0;
    text = text.replace(re, (...args: unknown[]) => {
      const fullMatch = args[0] as string;
      // Skip already-redacted placeholders
      if (fullMatch.includes('[REDACTED:')) return fullMatch;

      if (pattern.valueGroup !== undefined) {
        const groupValue = args[pattern.valueGroup] as string | undefined;
        if (!groupValue || groupValue.includes('[REDACTED:')) return fullMatch;
        matchCount++;
        const idx = fullMatch.lastIndexOf(groupValue);
        if (idx === -1) return fullMatch;
        return fullMatch.slice(0, idx) + pattern.placeholder + fullMatch.slice(idx + groupValue.length);
      }

      matchCount++;
      return pattern.placeholder;
    });

    if (matchCount > 0) {
      totalRedactions += matchCount;
      const existing = counts.get(pattern.id);
      if (existing) {
        existing.count += matchCount;
      } else {
        counts.set(pattern.id, {
          ruleId: pattern.id,
          label: pattern.label,
          category: pattern.category,
          count: matchCount,
        });
      }
    }
  }

  return {
    text,
    findings: Array.from(counts.values()),
    totalRedactions,
  };
}

/**
 * Deeply scrubs a CanonicalRequest (system prompt, message text parts, and tool_result content).
 * Returns a new request object without mutating the caller's input.
 */
export function scrubCanonicalRequest(
  req: CanonicalRequest,
  patterns: SecretPattern[] = SECRET_PATTERNS,
): { request: CanonicalRequest; findings: ScrubberFinding[]; totalRedactions: number } {
  const merged = new Map<string, ScrubberFinding>();
  let totalRedactions = 0;

  const mergeFindings = (list: ScrubberFinding[]) => {
    for (const f of list) {
      totalRedactions += f.count;
      const prev = merged.get(f.ruleId);
      if (prev) prev.count += f.count;
      else merged.set(f.ruleId, { ...f });
    }
  };

  let system = req.system;
  if (system) {
    const res = scrubText(system, patterns);
    system = res.text;
    mergeFindings(res.findings);
  }

  const messages = req.messages.map((msg) => ({
    ...msg,
    content: msg.content.map((part) => {
      if (part.type === 'text') {
        const res = scrubText(part.text, patterns);
        mergeFindings(res.findings);
        return { ...part, text: res.text };
      }
      if (part.type === 'tool_result') {
        const res = scrubText(part.content, patterns);
        mergeFindings(res.findings);
        return { ...part, content: res.text };
      }
      return part;
    }),
  }));

  return {
    request: { ...req, system, messages },
    findings: Array.from(merged.values()),
    totalRedactions,
  };
}
