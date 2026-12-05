import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type {
  OpenAIChatCompletionRequest,
  OpenAIModelObject,
  OpenAIModelsResponse,
} from '@tokengate/core';
import { ProviderHttpError } from '../adapters/index.js';
import { BudgetExceededError } from '../pipeline/budget.js';
import {
  type PipelineContext,
  executeNonStreaming,
  executeStreaming,
} from '../pipeline/executor.js';
import {
  canonicalResponseToOpenAI,
  createOpenAIStreamSerializer,
  openaiRequestToCanonical,
} from '../translators/openai-wire.js';
import { pipeStreamToClient } from './stream.js';

export type RouteContext = PipelineContext;

export function registerOpenAIRoutes(app: FastifyInstance, ctx: RouteContext): void {
  // GET /v1/models
  app.get('/v1/models', async (_request, reply) => {
    const created = Math.floor(Date.now() / 1000);
    const seen = new Set<string>();
    const models: OpenAIModelObject[] = [];

    const dbMappings = ctx.store.listModelMappings();
    const mappings = dbMappings.length > 0 ? dbMappings : ctx.config.modelMappings;

    // 1. Include configured model mapping aliases
    for (const mapping of mappings) {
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
        return reply.send(canonicalResponseToOpenAI(result.response));
      }

      // Streaming SSE with pre-header failover
      const exec = await executeStreaming(canonicalReq, ctx, abortController.signal);
      const serializer = createOpenAIStreamSerializer(requestId, exec.model);
      await pipeStreamToClient(reply, exec, serializer, abortController.signal);
      return reply;
    } catch (err) {
      return sendOpenAIError(reply, err);
    }
  });
}

function sendOpenAIError(reply: FastifyReply, err: unknown) {
  if (err instanceof BudgetExceededError) {
    return reply.status(err.statusCode).send({
      error: {
        message: err.message,
        type: 'budget_exceeded',
        code: err.code,
      },
    });
  }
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
