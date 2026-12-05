import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AnthropicMessagesRequest, CanonicalUsage } from '@tokengate/core';
import { ProviderHttpError } from '../adapters/index.js';
import { BudgetExceededError } from '../pipeline/budget.js';
import { executeNonStreaming, executeStreaming } from '../pipeline/executor.js';
import {
  anthropicRequestToCanonical,
  canonicalResponseToAnthropic,
  createAnthropicStreamSerializer,
} from '../translators/anthropic-wire.js';
import type { RouteContext } from './openai.js';

export function registerAnthropicRoutes(app: FastifyInstance, ctx: RouteContext): void {
  // POST /v1/messages/count_tokens (used by Claude Code & Anthropic SDKs for local token estimates)
  app.post<{ Body: Partial<AnthropicMessagesRequest> }>('/v1/messages/count_tokens', async (request, reply) => {
    const body = request.body ?? {};
    let totalChars = 0;
    if (typeof body.system === 'string') totalChars += body.system.length;
    else if (Array.isArray(body.system)) {
      for (const b of body.system) totalChars += b.text?.length ?? 0;
    }
    if (Array.isArray(body.messages)) {
      for (const m of body.messages) {
        if (typeof m.content === 'string') totalChars += m.content.length;
        else if (Array.isArray(m.content)) {
          for (const block of m.content) {
            if (block.type === 'text') totalChars += block.text.length;
            else if (block.type === 'tool_use') totalChars += JSON.stringify(block.input ?? {}).length + block.name.length;
            else if (block.type === 'tool_result') {
              totalChars += typeof block.content === 'string' ? block.content.length : JSON.stringify(block.content ?? '').length;
            }
          }
        }
      }
    }
    if (Array.isArray(body.tools)) {
      totalChars += JSON.stringify(body.tools).length;
    }
    return reply.send({ input_tokens: Math.ceil(totalChars / 4) });
  });

  // POST /v1/messages (Claude Code compatible via ANTHROPIC_BASE_URL=http://127.0.0.1:<port>)
  app.post<{ Body: AnthropicMessagesRequest }>('/v1/messages', async (request, reply) => {
    const body = request.body;
    if (!body || !body.model || !Array.isArray(body.messages)) {
      return reply.status(400).send({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Invalid request: `model` and `messages` are required.',
        },
      });
    }

    const requestId = `msg_${crypto.randomBytes(12).toString('hex')}`;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(request.headers)) {
      if (typeof v === 'string') headers[k.toLowerCase()] = v;
      else if (Array.isArray(v) && v.length > 0) headers[k.toLowerCase()] = v[0];
    }

    const canonicalReq = anthropicRequestToCanonical(body, requestId, headers);

    const abortController = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) abortController.abort();
    });

    try {
      if (!canonicalReq.stream) {
        const result = await executeNonStreaming(canonicalReq, ctx, abortController.signal);
        reply.header('x-tokengate-provider', result.provider);
        reply.header('x-tokengate-model', result.model);
        reply.header('x-tokengate-failovers', String(result.failoverTrace.length));
        reply.header('x-tokengate-tokens-saved', String(result.tokensSavedEst));
        reply.header('x-tokengate-redactions', String(result.scrubberRedactions));
        return reply.send(canonicalResponseToAnthropic(result.response));
      }

      // Streaming SSE with pre-header failover
      const exec = await executeStreaming(canonicalReq, ctx, abortController.signal);
      const serializer = createAnthropicStreamSerializer(requestId, exec.model);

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

      const finalUsage: CanonicalUsage = { inputTokens: 0, outputTokens: 0 };
      const trackAndWrite = (event: Parameters<typeof serializer>[0]) => {
        if (event.type === 'message_start' && event.usage?.inputTokens) {
          finalUsage.inputTokens = event.usage.inputTokens;
        } else if (event.type === 'usage') {
          finalUsage.inputTokens = event.usage.inputTokens || finalUsage.inputTokens;
          finalUsage.outputTokens = event.usage.outputTokens || finalUsage.outputTokens;
        } else if (event.type === 'message_stop' && event.usage) {
          finalUsage.inputTokens = event.usage.inputTokens || finalUsage.inputTokens;
          finalUsage.outputTokens = event.usage.outputTokens || finalUsage.outputTokens;
        }
        for (const chunk of serializer(event)) {
          reply.raw.write(chunk);
        }
      };

      if (!exec.firstEvent.done) {
        trackAndWrite(exec.firstEvent.value);
        for await (const event of exec.stream) {
          trackAndWrite(event);
        }
      }

      exec.finishLogging(finalUsage, 200);
      reply.raw.end();
      return reply;
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        return reply.status(err.statusCode).send({
          type: 'error',
          error: {
            type: 'rate_limit_error',
            message: err.message,
          },
        });
      }
      if (err instanceof ProviderHttpError) {
        return reply.status(err.statusCode).send({
          type: 'error',
          error: {
            type: err.statusCode === 429 ? 'rate_limit_error' : 'api_error',
            message: err.message,
          },
        });
      }
      const message = err instanceof Error ? err.message : 'Internal proxy error';
      return reply.status(502).send({
        type: 'error',
        error: {
          type: 'api_error',
          message,
        },
      });
    }
  });
}
