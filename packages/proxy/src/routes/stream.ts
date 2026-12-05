import type { FastifyReply } from 'fastify';
import type { CanonicalStreamEvent, CanonicalUsage } from '@tokengate/core';
import type { StreamingExecutionResult } from '../pipeline/executor.js';

/**
 * Writes a canonical event stream to the client as SSE.
 *
 * Once HTTP 200 headers are committed we can no longer fail over or change the status code,
 * so mid-stream upstream failures are reported as an in-band SSE error event, and client
 * disconnects are logged as 499. Usage is always logged exactly once.
 */
export async function pipeStreamToClient(
  reply: FastifyReply,
  exec: StreamingExecutionResult,
  serialize: (event: CanonicalStreamEvent) => string[],
  signal: AbortSignal,
): Promise<void> {
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'x-tokengate-provider': exec.provider,
    'x-tokengate-model': exec.model,
    'x-tokengate-failovers': String(exec.failoverTrace.length),
    'x-tokengate-tokens-saved': String(exec.tokensSavedEst),
    'x-tokengate-redactions': String(exec.scrubberRedactions),
  });

  const usage: CanonicalUsage = { inputTokens: 0, outputTokens: 0 };
  let sawUpstreamErrorEvent = false;

  const mergeUsage = (u: CanonicalUsage) => {
    usage.inputTokens = u.inputTokens || usage.inputTokens;
    usage.outputTokens = u.outputTokens || usage.outputTokens;
  };

  const write = (event: CanonicalStreamEvent) => {
    if (event.type === 'message_start' && event.usage?.inputTokens) {
      usage.inputTokens = event.usage.inputTokens;
    } else if (event.type === 'usage') {
      mergeUsage(event.usage);
    } else if (event.type === 'message_stop' && event.usage) {
      mergeUsage(event.usage);
    } else if (event.type === 'error') {
      sawUpstreamErrorEvent = true;
    }
    if (reply.raw.destroyed || reply.raw.writableEnded) return;
    for (const chunk of serialize(event)) reply.raw.write(chunk);
  };

  let statusCode = 200;
  let errorCode: string | undefined;

  try {
    if (!exec.firstEvent.done) {
      write(exec.firstEvent.value);
      for await (const event of exec.stream) write(event);
    }
    if (sawUpstreamErrorEvent) {
      statusCode = 502;
      errorCode = 'upstream_stream_error';
    }
  } catch (err) {
    if (signal.aborted) {
      statusCode = 499;
      errorCode = 'client_closed';
    } else {
      const detail = err instanceof Error ? err.message.slice(0, 300) : 'unknown error';
      write({
        type: 'error',
        code: 'upstream_stream_error',
        message: `Upstream stream interrupted: ${detail}`,
      });
      statusCode = 502;
      errorCode = 'stream_interrupted';
    }
  } finally {
    if (!reply.raw.writableEnded) reply.raw.end();
  }

  try {
    exec.finishLogging(usage, statusCode, errorCode);
  } catch {
    // Never let a logging failure break an already-delivered response
  }
}
