import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AnthropicMessagesRequest } from '@tokengate/core';
import { ProviderHttpError } from '../adapters/index.js';
import { resolveModelMapping } from '../pipeline/mapper.js';
import {
  anthropicRequestToCanonical,
  canonicalResponseToAnthropic,
  createAnthropicStreamSerializer,
} from '../translators/anthropic-wire.js';
import type { RouteContext } from './openai.js';

export function registerAnthropicRoutes(app: FastifyInstance, ctx: RouteContext): void {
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
    const resolved = resolveModelMapping(
      canonicalReq.model,
      ctx.config.modelMappings,
      ctx.config.defaultProvider ?? 'ollama',
    );
    const primary = resolved.targets[0];
    const providerCfg = ctx.config.providers[primary.provider];
    const adapter = ctx.adapters[primary.provider];

    if (!providerCfg || !adapter) {
      return reply.status(400).send({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: `Unknown provider "${primary.provider}" for model "${body.model}".`,
        },
      });
    }

    const abortController = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) abortController.abort();
    });

    try {
      if (!canonicalReq.stream) {
        const canonicalRes = await adapter.complete(
          canonicalReq,
          primary.model,
          providerCfg,
          abortController.signal,
        );
        reply.header('x-tokengate-provider', primary.provider);
        reply.header('x-tokengate-model', primary.model);
        return reply.send(canonicalResponseToAnthropic(canonicalRes));
      }

      // Streaming SSE response in Anthropic wire format
      const serializer = createAnthropicStreamSerializer(requestId, primary.model);
      const stream = adapter.stream(
        canonicalReq,
        primary.model,
        providerCfg,
        abortController.signal,
      );

      // Peek first event before writing HTTP 200 headers so upstream errors return proper status
      const first = await stream.next();

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'x-tokengate-provider': primary.provider,
        'x-tokengate-model': primary.model,
      });

      if (!first.done) {
        for (const chunk of serializer(first.value)) {
          reply.raw.write(chunk);
        }
        for await (const event of stream) {
          for (const chunk of serializer(event)) {
            reply.raw.write(chunk);
          }
        }
      }

      reply.raw.end();
      return reply;
    } catch (err) {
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
