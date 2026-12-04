import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type {
  OpenAIChatCompletionRequest,
  OpenAIModelObject,
  OpenAIModelsResponse,
  ProviderId,
  ProxyConfig,
} from '@tokengate/core';
import { type ProviderAdapter, ProviderHttpError } from '../adapters/index.js';
import { resolveModelMapping } from '../pipeline/mapper.js';
import {
  canonicalResponseToOpenAI,
  createOpenAIStreamSerializer,
  openaiRequestToCanonical,
} from '../translators/openai-wire.js';

export interface RouteContext {
  config: ProxyConfig;
  adapters: Record<ProviderId, ProviderAdapter>;
}

export function registerOpenAIRoutes(app: FastifyInstance, ctx: RouteContext): void {
  // GET /v1/models
  app.get('/v1/models', async (_request, reply) => {
    const created = Math.floor(Date.now() / 1000);
    const seen = new Set<string>();
    const models: OpenAIModelObject[] = [];

    // 1. Include configured model mapping aliases
    for (const mapping of ctx.config.modelMappings) {
      if (mapping.enabled === false) continue;
      if (!seen.has(mapping.alias)) {
        seen.add(mapping.alias);
        models.push({
          id: mapping.alias,
          object: 'model',
          created,
          owned_by: `tokengate:${mapping.target.provider}`,
        });
      }
    }

    // 2. Query enabled providers in parallel (fail silently if a provider is offline)
    const providerEntries = Object.values(ctx.config.providers).filter((p) => p.enabled);
    const results = await Promise.allSettled(
      providerEntries.map((p) => ctx.adapters[p.id].listModels(p)),
    );

    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const m of r.value) {
        const qualified = `${m.provider}/${m.id}`;
        if (!seen.has(qualified)) {
          seen.add(qualified);
          models.push({
            id: qualified,
            object: 'model',
            created,
            owned_by: m.provider,
          });
        }
      }
    }

    const response: OpenAIModelsResponse = {
      object: 'list',
      data: models,
    };
    return reply.send(response);
  });

  // POST /v1/chat/completions
  app.post<{ Body: OpenAIChatCompletionRequest }>('/v1/chat/completions', async (request, reply) => {
    const body = request.body;
    if (!body || !body.model || !Array.isArray(body.messages)) {
      return reply.status(400).send({
        error: {
          message: 'Invalid request: `model` and `messages` are required.',
          type: 'invalid_request_error',
          code: 'invalid_request',
        },
      });
    }

    const requestId = `chatcmpl_${crypto.randomBytes(12).toString('hex')}`;
    const headers = normalizeHeaders(request.headers);
    const canonicalReq = openaiRequestToCanonical(body, requestId, headers);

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
        error: {
          message: `Unknown provider "${primary.provider}" for model "${body.model}".`,
          type: 'invalid_request_error',
          code: 'unknown_provider',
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
        return reply.send(canonicalResponseToOpenAI(canonicalRes));
      }

      // Streaming SSE response
      const serializer = createOpenAIStreamSerializer(requestId, primary.model);
      const stream = adapter.stream(
        canonicalReq,
        primary.model,
        providerCfg,
        abortController.signal,
      );

      // Peek first event before committing HTTP 200 headers so upstream 4xx/5xx propagate cleanly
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
      return sendOpenAIError(reply, err);
    }
  });
}

function sendOpenAIError(reply: FastifyReply, err: unknown) {
  if (err instanceof ProviderHttpError) {
    return reply.status(err.statusCode).send({
      error: {
        message: err.message,
        type: 'upstream_error',
        code: `${err.provider}_${err.statusCode}`,
      },
    });
  }
  const message = err instanceof Error ? err.message : 'Internal proxy error';
  return reply.status(502).send({
    error: {
      message,
      type: 'proxy_error',
      code: 'proxy_error',
    },
  });
}

function normalizeHeaders(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string') out[k.toLowerCase()] = v;
    else if (Array.isArray(v) && v.length > 0) out[k.toLowerCase()] = v[0];
  }
  return out;
}
