import { Logger } from '@nestjs/common';
import type { EmbeddingIndexService } from '../ai/embedding-index.service.js';
import type { AppConfig } from '../config/app-config.js';
import type { DocumentProcessingService } from './document-processing.service.js';
import { ProcessingWorker } from './processing.worker.js';

const POLL_MS = 1000;

function setup(options: { embeddingsEnabled: boolean; indexMissing?: () => Promise<unknown> }) {
  const config = { env: { WORKER_ENABLED: true, WORKER_POLL_MS: POLL_MS } } as unknown as AppConfig;
  const processing = { requeueStale: vi.fn(async () => 0), drain: vi.fn(async () => 0) };
  const embeddings = {
    enabled: options.embeddingsEnabled,
    indexMissing: vi.fn(options.indexMissing ?? (async () => ({ indexed: 0 }))),
  };
  const worker = new ProcessingWorker(
    config,
    processing as unknown as DocumentProcessingService,
    embeddings as unknown as EmbeddingIndexService,
  );
  return { worker, processing, embeddings };
}

describe('ProcessingWorker – embeddings at startup', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('creates missing embeddings exactly once when embeddings are enabled (REAL mode)', async () => {
    const { worker, processing, embeddings } = setup({ embeddingsEnabled: true });
    await worker.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    await worker.onApplicationShutdown();

    expect(embeddings.indexMissing).toHaveBeenCalledTimes(1);
    expect(processing.drain.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('does not index in DEMO mode (no embedding provider)', async () => {
    const { worker, processing, embeddings } = setup({ embeddingsEnabled: false });
    await worker.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await worker.onApplicationShutdown();

    expect(embeddings.indexMissing).not.toHaveBeenCalled();
    expect(processing.drain).toHaveBeenCalled();
  });

  it('logs a failed indexing run, does not retry it and keeps processing documents', async () => {
    const { worker, processing, embeddings } = setup({
      embeddingsEnabled: true,
      indexMissing: async () => {
        throw new Error('Das Anfragelimit ist erreicht.');
      },
    });
    await worker.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    await worker.onApplicationShutdown();

    expect(embeddings.indexMissing).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('Embeddings beim Start nicht erzeugt'));
    expect(processing.drain.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
