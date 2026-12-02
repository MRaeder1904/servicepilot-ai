import OpenAI from 'openai';
import {
  AiProviderError,
  LlmJsonRequest,
  LlmJsonResponse,
  LlmProvider,
} from '../ai.types.js';
import { mapOpenAiError } from './openai-errors.js';
import type { ReasoningEffort } from './reasoning-effort.js';

/** Name of the structured-output format (a-z, A-Z, 0-9, _ and -, max. 64 characters). */
export const RESPONSE_FORMAT_NAME = 'servicepilot_analyse';

export interface OpenAiLlmOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
  /** Empty = default of the model. Not every model accepts every value (API answers 400). */
  reasoningEffort?: ReasoningEffort;
  /** Injectable fetch – used by tests to verify the real request/response handling offline. */
  fetch?: typeof fetch;
}

/**
 * OpenAI Responses API via the official `openai` SDK with Structured Outputs
 * (`text.format` = json_schema, strict). The SDK retries 408/409/429/5xx and connection
 * errors with exponential backoff; each attempt is bounded by `timeoutMs`.
 *
 * `store: false`: customer inquiries contain personal data and must not be kept as
 * stored responses on the provider side (the API default would be to store them).
 * No `temperature`: OpenAI's guide for the current model generation says to omit it
 * (not stated explicitly for every model); behaviour is controlled via `reasoning.effort`.
 */
export class OpenAiLlmProvider implements LlmProvider {
  readonly provider = 'openai';
  readonly model: string;
  private readonly client: OpenAI;

  constructor(private readonly options: OpenAiLlmOptions) {
    this.model = options.model;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      timeout: options.timeoutMs,
      maxRetries: options.maxRetries,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async generateJson(request: LlmJsonRequest): Promise<LlmJsonResponse> {
    let response;
    try {
      response = await this.client.responses.create({
        model: this.model,
        instructions: request.systemInstruction,
        input: request.prompt,
        text: {
          format: {
            type: 'json_schema',
            name: RESPONSE_FORMAT_NAME,
            schema: request.jsonSchema,
            strict: true,
          },
        },
        ...(this.options.reasoningEffort ? { reasoning: { effort: this.options.reasoningEffort } } : {}),
        store: false,
      });
    } catch (err) {
      throw mapOpenAiError(err);
    }

    const refused = response.output.some(
      (item) => item.type === 'message' && item.content.some((part) => part.type === 'refusal'),
    );
    const incompleteReason = response.status === 'incomplete' ? (response.incomplete_details?.reason ?? 'unknown') : null;
    if (refused || incompleteReason === 'content_filter') {
      throw new AiProviderError(
        'PROVIDER_BLOCKED',
        refused
          ? 'Das Modell hat die Bearbeitung der Anfrage abgelehnt.'
          : 'Der KI-Anbieter hat die Antwort durch seinen Inhaltsfilter blockiert.',
      );
    }

    const text = response.output_text;
    if (!text) {
      if (response.status === 'failed') {
        throw new AiProviderError('PROVIDER_ERROR', 'Der KI-Anbieter meldet einen Fehler bei der Verarbeitung.');
      }
      throw new AiProviderError('PROVIDER_EMPTY_RESPONSE', 'Der KI-Anbieter hat keine Antwort geliefert.');
    }

    const u = response.usage;
    return {
      text,
      finishReason: incompleteReason ? `incomplete:${incompleteReason}` : (response.status ?? null),
      modelVersion: response.model ?? null,
      usage: u
        ? {
            inputTokens: u.input_tokens ?? null,
            // Contains the reasoning tokens (billed as output tokens).
            outputTokens: u.output_tokens ?? null,
            thinkingTokens: u.output_tokens_details?.reasoning_tokens ?? null,
            cachedInputTokens: u.input_tokens_details?.cached_tokens ?? null,
            cacheWriteTokens: u.input_tokens_details?.cache_write_tokens ?? null,
            totalTokens: u.total_tokens ?? null,
          }
        : null,
    };
  }
}
