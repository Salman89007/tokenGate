/**
 * Lightweight Server-Sent Events (SSE) parser and formatter.
 * Works on any Web ReadableStream<Uint8Array> returned by fetch().
 */

export interface SSEMessage {
  event?: string;
  data: string;
}

/**
 * Parses an HTTP SSE response body stream into discrete SSE messages.
 * Handles \r\n and \n line endings and multi-line `data:` fields.
 */
export async function* parseSSEStream(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<SSEMessage, void, unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Normalize CRLF to LF for uniform event splitting
      buffer = buffer.replace(/\r\n/g, '\n');

      let boundaryIdx: number;
      while ((boundaryIdx = buffer.indexOf('\n\n')) !== -1) {
        const rawBlock = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);

        const parsed = parseSSEBlock(rawBlock);
        if (parsed) yield parsed;
      }
    }

    // Flush any remaining trailing event without trailing blank line
    buffer += decoder.decode();
    const trailing = buffer.replace(/\r\n/g, '\n').trim();
    if (trailing) {
      const parsed = parseSSEBlock(trailing);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

function parseSSEBlock(block: string): SSEMessage | null {
  let event: string | undefined;
  const dataLines: string[] = [];

  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue; // comment or keepalive
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'event') {
      event = value;
    } else if (field === 'data') {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

export function formatSSE(data: unknown, event?: string): string {
  const payload = typeof data === 'string' ? data : JSON.stringify(data);
  if (event) {
    return `event: ${event}\ndata: ${payload}\n\n`;
  }
  return `data: ${payload}\n\n`;
}
