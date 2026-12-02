import { AiProviderError } from '../ai.types.js';
import { OpenAiEmbeddingProvider } from './openai-embedding.provider.js';
import { OpenAiLlmProvider, RESPONSE_FORMAT_NAME } from './openai-llm.provider.js';

/**
 * These tests run the REAL `openai` SDK with an injected fetch. They verify the actual HTTP
 * request built by our adapters and the handling of real-shaped responses and errors,
 * without network access or API key. (Live calls: `npm run test:live`.)
 */
interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

function fakeFetch(respond: (c: Captured) => Response | Promise<Response>, captured: Captured[]) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const c = {
      url,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    captured.push(c);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return respond(c);
  }) as typeof fetch;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const schema = {
  type: 'object',
  properties: { a: { type: 'string' } },
  required: ['a'],
  additionalProperties: false,
};

const llmResponse = (over: Record<string, unknown> = {}, content: unknown[] = [{ type: 'output_text', text: '{"a":"b"}', annotations: [] }]) =>
  json(200, {
    id: 'resp_test',
    object: 'response',
    created_at: 1_764_547_200,
    status: 'completed',
    model: 'gpt-6-luna',
    error: null,
    incomplete_details: null,
    output: [
      { type: 'reasoning', id: 'rs_1', summary: [] },
      { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content },
    ],
    usage: {
      input_tokens: 1200,
      input_tokens_details: { cached_tokens: 1024, cache_write_tokens: 0 },
      output_tokens: 300,
      output_tokens_details: { reasoning_tokens: 120 },
      total_tokens: 1500,
    },
    ...over,
  });

const request = { systemInstruction: 'SYSTEM', prompt: 'PROMPT', jsonSchema: schema };

const llm = (fetch: typeof globalThis.fetch, extra: Partial<ConstructorParameters<typeof OpenAiLlmProvider>[0]> = {}) =>
  new OpenAiLlmProvider({ apiKey: 'test-key', model: 'gpt-6-luna', timeoutMs: 5000, maxRetries: 0, fetch, ...extra });

describe('OpenAiLlmProvider (official SDK, injected fetch)', () => {
  it('sends a strict structured-output request without storing it and parses text and usage', async () => {
    const captured: Captured[] = [];
    const provider = llm(fakeFetch(() => llmResponse(), captured), { reasoningEffort: 'low' });

    const res = await provider.generateJson(request);

    expect(res.text).toBe('{"a":"b"}');
    expect(res.finishReason).toBe('completed');
    expect(res.modelVersion).toBe('gpt-6-luna');
    expect(res.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 300,
      thinkingTokens: 120,
      cachedInputTokens: 1024,
      cacheWriteTokens: 0,
      totalTokens: 1500,
    });

    expect(captured).toHaveLength(1);
    const req = captured[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('https://api.openai.com/v1/responses');
    expect(req.headers['authorization']).toBe('Bearer test-key');
    expect(req.body).toMatchObject({
      model: 'gpt-6-luna',
      instructions: 'SYSTEM',
      input: 'PROMPT',
      store: false,
      reasoning: { effort: 'low' },
      text: { format: { type: 'json_schema', name: RESPONSE_FORMAT_NAME, strict: true, schema } },
    });
    expect(req.body).not.toHaveProperty('temperature');
    expect(RESPONSE_FORMAT_NAME).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it('omits the reasoning parameter when no effort is configured (model default)', async () => {
    const captured: Captured[] = [];
    await llm(fakeFetch(() => llmResponse(), captured)).generateJson(request);
    expect(captured[0]!.body).not.toHaveProperty('reasoning');
  });

  it.each([
    [429, 'rate_limit_exceeded', 'PROVIDER_RATE_LIMITED', /Anfragelimit/],
    [429, 'insufficient_quota', 'PROVIDER_RATE_LIMITED', /Kontingent/],
    [429, 'credit_balance_exhausted', 'PROVIDER_RATE_LIMITED', /Guthaben/],
    [401, 'invalid_api_key', 'PROVIDER_AUTH', /API-Schlüssel/],
    [404, 'model_not_found', 'PROVIDER_MODEL_NOT_FOUND', /Modell/],
    [503, null, 'PROVIDER_UNAVAILABLE', /nicht verfügbar/],
    [400, 'invalid_json_schema', 'PROVIDER_BAD_REQUEST', /invalid_json_schema/],
  ])('maps HTTP %i (%s) to %s', async (status, code, expected, message) => {
    const provider = llm(
      fakeFetch(() => json(status, { error: { message: 'error', type: 'x', param: null, code } }), []),
    );
    const err = await provider.generateJson(request).catch((e) => e);
    expect(err).toBeInstanceOf(AiProviderError);
    expect(err).toMatchObject({ code: expected, status });
    expect(err.message).toMatch(message);
  });

  it('reports refusals, content-filter stops and empty responses as provider errors', async () => {
    const refusal = llm(fakeFetch(() => llmResponse({}, [{ type: 'refusal', refusal: 'Nein.' }]), []));
    await expect(refusal.generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_BLOCKED' });

    const filtered = llm(
      fakeFetch(() => llmResponse({ status: 'incomplete', incomplete_details: { reason: 'content_filter' } }), []),
    );
    await expect(filtered.generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_BLOCKED' });

    const empty = llm(fakeFetch(() => llmResponse({}, []), []));
    await expect(empty.generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_EMPTY_RESPONSE' });
  });

  it('passes truncated output on with a recognisable finish reason', async () => {
    const truncated = llm(
      fakeFetch(
        () =>
          llmResponse(
            { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } },
            [{ type: 'output_text', text: '{"a":"', annotations: [] }],
          ),
        [],
      ),
    );
    const res = await truncated.generateJson(request);
    expect(res.finishReason).toBe('incomplete:max_output_tokens');
  });

  it('maps timeouts and network failures', async () => {
    const hanging = (async (_: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
      })) as typeof fetch;
    await expect(llm(hanging, { timeoutMs: 50 }).generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });

    const offline = llm((async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch);
    const err = await offline.generateJson(request).catch((e) => e);
    expect(err).toBeInstanceOf(AiProviderError);
    expect(err.code).toBe('PROVIDER_UNREACHABLE');
  });
});

describe('OpenAiEmbeddingProvider (official SDK, injected fetch)', () => {
  /** Answers like the API: base64-encoded float32 vectors if requested (SDK default), else floats. */
  const embeddingResponse = (n: number, dim: number, base64: boolean) =>
    json(200, {
      object: 'list',
      model: 'text-embedding-3-small',
      usage: { prompt_tokens: 10, total_tokens: 10 },
      data: Array.from({ length: n }, (_, i) => {
        const values = Array.from({ length: dim }, (_, j) => (i + 1) * (j + 1));
        return {
          object: 'embedding',
          index: i,
          embedding: base64 ? Buffer.from(new Float32Array(values).buffer).toString('base64') : values,
        };
      }),
    });

  const respondFor = (dim: number, count?: number) => (c: Captured) =>
    embeddingResponse(count ?? (Array.isArray(c.body.input) ? c.body.input.length : 1), dim, c.body.encoding_format === 'base64');

  const embedder = (fetch: typeof globalThis.fetch, dimension = 4) =>
    new OpenAiEmbeddingProvider({ apiKey: 'k', model: 'text-embedding-3-small', dimension, timeoutMs: 5000, maxRetries: 0, fetch });

  it('embeds documents with title and text, requests the configured dimension and normalises', async () => {
    const captured: Captured[] = [];
    const provider = embedder(fakeFetch(respondFor(4), captured));

    const vectors = await provider.embedDocuments([
      { title: 'Hausordnung', text: 'Nachtruhe ab 22 Uhr' },
      { title: ' ', text: 'Zweiter Text' },
    ]);
    expect(vectors).toHaveLength(2);
    for (const v of vectors) {
      expect(Array.isArray(v)).toBe(true); // plain array, not Float32Array
      expect(Math.hypot(...v)).toBeCloseTo(1);
    }

    const req = captured[0]!;
    expect(req.url).toBe('https://api.openai.com/v1/embeddings');
    expect(req.body).toMatchObject({
      model: 'text-embedding-3-small',
      dimensions: 4,
      input: ['Hausordnung\n\nNachtruhe ab 22 Uhr', 'Zweiter Text'],
    });

    await provider.embedQuery('Wann ist Nachtruhe?');
    expect(captured[1]!.body.input).toEqual(['Wann ist Nachtruhe?']);
    expect(provider.inputFormatVersion).toBe('openai-title-text-v1');
  });

  it('splits large document sets into batches', async () => {
    const captured: Captured[] = [];
    const provider = embedder(fakeFetch(respondFor(4), captured));
    const items = Array.from({ length: 120 }, (_, i) => ({ title: '', text: `Text ${i}` }));
    expect(await provider.embedDocuments(items)).toHaveLength(120);
    expect(captured.map((c) => c.body.input.length)).toEqual([50, 50, 20]);
  });

  it('rejects responses with wrong count or dimension', async () => {
    const wrongCount = embedder(fakeFetch(respondFor(4, 1), []));
    await expect(wrongCount.embedDocuments([{ title: 'a', text: 'a' }, { title: 'b', text: 'b' }])).rejects.toMatchObject({
      code: 'EMBEDDING_INVALID',
    });

    const wrongDim = embedder(fakeFetch(respondFor(3), []));
    await expect(wrongDim.embedQuery('x')).rejects.toMatchObject({ code: 'EMBEDDING_INVALID' });
  });

  it('maps API errors like the language model adapter', async () => {
    const provider = embedder(fakeFetch(() => json(401, { error: { message: 'bad key', type: 'x', param: null, code: 'invalid_api_key' } }), []));
    await expect(provider.embedQuery('x')).rejects.toMatchObject({ code: 'PROVIDER_AUTH', status: 401 });
  });
});
