import type { CanonicalRequest } from '../types/canonical.js';

export interface TrimTextResult {
  text: string;
  charsSaved: number;
  tokensSavedEst: number;
  duplicateLinesRemoved: number;
}

/**
 * Rough, deterministic token estimate (~4 chars/token for English + code).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Light, code-safe token trimmer:
 * 1. Normalizes CRLF to LF and strips trailing spaces/tabs per line.
 * 2. Collapses 3+ consecutive blank lines into at most 2 newlines (1 blank line).
 * 3. Deduplicates consecutive identical non-empty lines longer than 20 chars
 *    (catches noisy repeated log lines / stack frames without breaking code).
 */
export function trimTextLight(input: string): TrimTextResult {
  if (!input) {
    return { text: input, charsSaved: 0, tokensSavedEst: 0, duplicateLinesRemoved: 0 };
  }

  const originalLen = input.length;
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const outLines: string[] = [];
  let blankStreak = 0;
  let duplicateLinesRemoved = 0;
  let prevNonEmpty: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/[ \t]+$/g, '');

    if (line.length === 0) {
      blankStreak++;
      if (blankStreak <= 1) {
        outLines.push('');
      }
      continue;
    }

    blankStreak = 0;

    // Deduplicate consecutive identical long lines (e.g. repeated log entries)
    if (line.length >= 20 && line === prevNonEmpty) {
      duplicateLinesRemoved++;
      continue;
    }

    prevNonEmpty = line;
    outLines.push(line);
  }

  const trimmed = outLines.join('\n').replace(/^\n+|\n+$/g, '');
  const charsSaved = Math.max(0, originalLen - trimmed.length);
  return {
    text: trimmed,
    charsSaved,
    tokensSavedEst: Math.floor(charsSaved / 4),
    duplicateLinesRemoved,
  };
}

/**
 * Applies light token trimming across a CanonicalRequest's system prompt, text parts, and tool results.
 */
export function trimCanonicalRequest(req: CanonicalRequest): {
  request: CanonicalRequest;
  charsSaved: number;
  tokensSavedEst: number;
} {
  let charsSaved = 0;

  let system = req.system;
  if (system) {
    const res = trimTextLight(system);
    system = res.text;
    charsSaved += res.charsSaved;
  }

  const messages = req.messages.map((msg) => ({
    ...msg,
    content: msg.content.map((part) => {
      if (part.type === 'text') {
        const res = trimTextLight(part.text);
        charsSaved += res.charsSaved;
        return { ...part, text: res.text };
      }
      if (part.type === 'tool_result') {
        const res = trimTextLight(part.content);
        charsSaved += res.charsSaved;
        return { ...part, content: res.text };
      }
      return part;
    }),
  }));

  return {
    request: { ...req, system, messages },
    charsSaved,
    tokensSavedEst: Math.floor(charsSaved / 4),
  };
}
