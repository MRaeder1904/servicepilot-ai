import { AiProviderError } from '../ai.types.js';
import { GeminiEmbeddingProvider } from './gemini-embedding.provider.js';
import { GeminiLlmProvider } from './gemini-llm.provider.js';

/**
 * These tests run the REAL @google/genai SDK with an injected fetch. They verify the actual
 * HTTP request built by our adapters and the handling of real-shaped responses and errors,
 * without network access or API key. (Live calls: `npm run test:live`.)
 */
interface Captured {
  url: string;
  headers: Record<string, string>;
  body: any;
}

function fakeFetch(respond: (c: Captured) => Response | Promise<Response>, captured: Captured[]) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const c = { url, headers, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null };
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

const okResponse = (over: Record<string, unknown> = {}) =>
  json(200, {
    candidates: [{ content: { role: 'model', parts: [{ text: '{"a":"b"}' }] }, finishReason: 'STOP' }],
    // Gemini: totalTokenCount = prompt + candidates + thoughts
    usageMetadata: {
      promptTokenCount: 1200,
      cachedContentTokenCount: 1024,
      candidatesTokenCount: 300,
      thoughtsTokenCount: 50,
      totalTokenCount: 1550,
    },
    modelVersion: 'gemini-3.8-flash',
    ...over,
  });

const llm = (fetch: typeof globalThis.fetch, over: Partial<ConstructorParameters<typeof GeminiLlmProvider>[0]> = {}) =>
  new GeminiLlmProvider({ apiKey: 'test-key', model: 'gemini-3.8-flash', timeoutMs: 5000, maxRetries: 0, fetch, ...over });

const request = { systemInstruction: 'SYSTEM', prompt: 'PROMPT', jsonSchema: schema };

describe('GeminiLlmProvider (official SDK, injected fetch)', () => {
  it('sends a structured-output generateContent request and maps text and token usage', async () => {
    const captured: Captured[] = [];
    const res = await llm(fakeFetch(() => okResponse(), captured), { thinkingLevel: 'low' }).generateJson(request);

    expect(res.text).toBe('{"a":"b"}');
    expect(res.finishReason).toBe('STOP');
    expect(res.modelVersion).toBe('gemini-3.8-flash');
    // Output includes the thinking tokens (billed as output); cached tokens are part of the input.
    expect(res.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 350,
      thinkingTokens: 50,
      cachedInputTokens: 1024,
      cacheWriteTokens: null,
      totalTokens: 1550,
    });

    expect(captured).toHaveLength(1);
    const req = captured[0]!;
    expect(req.url).toContain('models/gemini-3.8-flash:generateContent');
    expect(req.headers['x-goog-api-key']).toBe('test-key');
    expect(JSON.stringify(req.body.systemInstruction)).toContain('SYSTEM');
    expect(JSON.stringify(req.body.contents)).toContain('PROMPT');
    expect(req.body.generationConfig.responseMimeType).toBe('application/json');
    expect(req.body.generationConfig.responseJsonSchema).toEqual(schema);
    expect(req.body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    // No sampling parameters (ignored by Gemini 3.6+/4 according to the docs).
    expect(req.body.generationConfig.temperature).toBeUndefined();
  });

  it('omits thinkingConfig when no thinking level is configured (model default)', async () => {
    const captured: Captured[] = [];
    await llm(fakeFetch(() => okResponse(), captured)).generateJson(request);
    expect(captured[0]!.body.generationConfig.thinkingConfig).toBeUndefined();
  });

  it('reports usage without thinking tokens and keeps MAX_TOKENS as finish reason', async () => {
    const res = await llm(
      fakeFetch(
        () =>
          okResponse({
            candidates: [{ content: { role: 'model', parts: [{ text: '{"a":' }] }, finishReason: 'MAX_TOKENS' }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
          }),
        [],
      ),
    ).generateJson(request);
    expect(res.finishReason).toBe('MAX_TOKENS');
    expect(res.usage).toMatchObject({ inputTokens: 10, outputTokens: 5, thinkingTokens: null, cachedInputTokens: 0, totalTokens: 15 });
  });

  it.each([
    [429, 'PROVIDER_RATE_LIMITED'],
    [401, 'PROVIDER_AUTH'],
    [403, 'PROVIDER_AUTH'],
    [404, 'PROVIDER_MODEL_NOT_FOUND'],
    [503, 'PROVIDER_UNAVAILABLE'],
    [504, 'PROVIDER_TIMEOUT'],
    [400, 'PROVIDER_BAD_REQUEST'],
  ])('maps HTTP %i to %s', async (status, code) => {
    const provider = llm(fakeFetch(() => json(status, { error: { code: status, message: 'error', status: 'X' } }), []));
    await expect(provider.generateJson(request)).rejects.toMatchObject({ code, status });
  });

  it('maps an invalid API key reported as HTTP 400 to PROVIDER_AUTH', async () => {
    const provider = llm(
      fakeFetch(
        () =>
          json(400, {
            error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] },
          }),
        [],
      ),
    );
    await expect(provider.generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_AUTH' });
  });

  it('reports blocked and empty responses as provider errors', async () => {
    const promptBlocked = llm(fakeFetch(() => json(200, { promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }), []));
    await expect(promptBlocked.generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_BLOCKED' });

    const answerBlocked = llm(fakeFetch(() => json(200, { candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] }), []));
    await expect(answerBlocked.generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_BLOCKED' });

    const empty = llm(fakeFetch(() => json(200, { candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }] }), []));
    await expect(empty.generateJson(request)).rejects.toMatchObject({ code: 'PROVIDER_EMPTY_RESPONSE' });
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

describe('GeminiEmbeddingProvider (official SDK, injected fetch)', () => {
  const embeddingResponse = (n: number, dim: number) =>
    json(200, { embeddings: Array.from({ length: n }, (_, i) => ({ values: Array.from({ length: dim }, (_, j) => (i + 1) * (j + 1)) })) });
  const embedder = (fetch: typeof globalThis.fetch, model = 'gemini-embedding-2', dimension = 4) =>
    new GeminiEmbeddingProvider({ apiKey: 'k', model, dimension, timeoutMs: 5000, maxRetries: 0, fetch });

  it('embeds each text separately with the documented task prefixes and dimension', async () => {
    const captured: Captured[] = [];
    const provider = embedder(fakeFetch((c) => embeddingResponse(c.body.requests?.length ?? 1, 4), captured));

    const vectors = await provider.embedDocuments([
      { title: 'Hausordnung', text: 'Nachtruhe ab 22 Uhr' },
      { title: '', text: 'Zweiter Text' },
    ]);
    expect(vectors).toHaveLength(2);
    for (const v of vectors) expect(Math.hypot(...v)).toBeCloseTo(1); // L2-normalised

    const req = captured[0]!;
    expect(req.url).toContain('models/gemini-embedding-2:batchEmbedContents');
    // One request (= one embedding) per text, not one aggregated embedding.
    expect(req.body.requests).toHaveLength(2);
    const body = JSON.stringify(req.body);
    expect(body).toContain('title: Hausordnung | text: Nachtruhe ab 22 Uhr');
    expect(body).toContain('title: none | text: Zweiter Text');
    expect(body).toContain('"outputDimensionality":4');
    expect(body).not.toContain('taskType'); // not supported by gemini-embedding-2

    await provider.embedQuery('Wann ist Nachtruhe?');
    expect(JSON.stringify(captured[1]!.body)).toContain('task: search result | query: Wann ist Nachtruhe?');
  });

  it('splits large inputs into batches of 50', async () => {
    const captured: Captured[] = [];
    const provider = embedder(fakeFetch((c) => embeddingResponse(c.body.requests.length, 4), captured));
    const vectors = await provider.embedDocuments(Array.from({ length: 120 }, (_, i) => ({ title: 't', text: `x${i}` })));
    expect(vectors).toHaveLength(120);
    expect(captured.map((c) => c.body.requests.length)).toEqual([50, 50, 20]);
  });

  it('uses task types for gemini-embedding-001 and records a different input format', async () => {
    const captured: Captured[] = [];
    const provider = embedder(fakeFetch((c) => embeddingResponse(c.body.requests?.length ?? 1, 4), captured), 'gemini-embedding-001');
    await provider.embedQuery('Frage');
    expect(JSON.stringify(captured[0]!.body)).toContain('RETRIEVAL_QUERY');
    expect(provider.inputFormatVersion).not.toBe(embedder(fetch).inputFormatVersion);
  });

  it('rejects responses with wrong count or dimension', async () => {
    const wrongCount = embedder(fakeFetch(() => embeddingResponse(1, 4), []));
    await expect(wrongCount.embedDocuments([{ title: 'a', text: 'a' }, { title: 'b', text: 'b' }])).rejects.toMatchObject({
      code: 'EMBEDDING_INVALID',
    });
    const wrongDim = embedder(fakeFetch(() => embeddingResponse(1, 3), []));
    await expect(wrongDim.embedQuery('x')).rejects.toMatchObject({ code: 'EMBEDDING_INVALID' });
  });

  it('maps a quota error (HTTP 429) to PROVIDER_RATE_LIMITED', async () => {
    const provider = embedder(fakeFetch(() => json(429, { error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } }), []));
    await expect(provider.embedQuery('x')).rejects.toMatchObject({ code: 'PROVIDER_RATE_LIMITED' });
  });
});
