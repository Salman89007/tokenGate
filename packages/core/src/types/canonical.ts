/**
 * Canonical Intermediate Representation (IR) for TokenGate.
 *
 * Inbound wire formats (OpenAI Chat Completions, Anthropic Messages) are normalized
 * into these types before entering the routing/guardrail pipeline and provider adapters.
 */

export type ProviderId = 'ollama' | 'openai' | 'anthropic' | 'gemini' | 'openrouter';

export type ClientFormat = 'openai' | 'anthropic';

export type CanonicalStopReason =
  | 'end_turn'
  | 'tool_use'
  | 'max_tokens'
  | 'stop_sequence'
  | 'content_filter'
  | 'error';

export type CanonicalContentPart =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source:
        | { kind: 'base64'; mediaType: string; data: string }
        | { kind: 'url'; url: string };
    }
  | {
      type: 'tool_use';
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      type: 'tool_result';
      toolUseId: string;
      content: string;
      isError?: boolean;
    };

export interface CanonicalMessage {
  role: 'user' | 'assistant' | 'tool';
  content: CanonicalContentPart[];
}

export interface CanonicalToolDefinition {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export type CanonicalToolChoice =
  | { type: 'auto' }
  | { type: 'none' }
  | { type: 'required' }
  | { type: 'tool'; name: string };

export interface CanonicalRequest {
  id: string;
  clientFormat: ClientFormat;
  model: string;
  system?: string;
  messages: CanonicalMessage[];
  tools?: CanonicalToolDefinition[];
  toolChoice?: CanonicalToolChoice;
  stream: boolean;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  stopSequences?: string[];
  headers?: Record<string, string>;
  projectTag?: string;
}

export interface CanonicalUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
}

export interface CanonicalResponse {
  id: string;
  model: string;
  provider: ProviderId;
  content: CanonicalContentPart[];
  stopReason: CanonicalStopReason;
  usage: CanonicalUsage;
}

export type CanonicalStreamEvent =
  | {
      type: 'message_start';
      id: string;
      model: string;
      provider: ProviderId;
      usage?: Partial<CanonicalUsage>;
    }
  | {
      type: 'text_delta';
      index: number;
      text: string;
    }
  | {
      type: 'tool_call_start';
      index: number;
      id: string;
      name: string;
    }
  | {
      type: 'tool_call_delta';
      index: number;
      id?: string;
      argumentsDelta: string;
    }
  | {
      type: 'usage';
      usage: CanonicalUsage;
    }
  | {
      type: 'message_stop';
      stopReason: CanonicalStopReason;
      usage?: CanonicalUsage;
    }
  | {
      type: 'error';
      code: string;
      message: string;
      statusCode?: number;
    };
