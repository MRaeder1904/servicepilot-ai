import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { EmbeddingIndexService } from '../ai/embedding-index.service.js';
import { AppConfig } from '../config/app-config.js';
import { DocumentProcessingService } from './document-processing.service.js';

/**
 * Minimal in-process job worker backed by the document_versions table (status PENDING).
 * Sufficient for a modular monolith; no extra queue infrastructure needed.
 * In REAL mode it also creates missing embeddings once at startup (e.g. after switching from
 * DEMO mode or to another provider/embedding model), so the vector search finds all documents.
 */
@Injectable()
export class ProcessingWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ProcessingWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;
  private indexPending = false;

  constructor(
    private readonly config: AppConfig,
    private readonly processing: DocumentProcessingService,
    private readonly embeddings: EmbeddingIndexService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.env.WORKER_ENABLED) return;
    const requeued = await this.processing.requeueStale(0);
    if (requeued > 0) this.logger.log(`${requeued} unterbrochene Verarbeitung(en) erneut eingeplant.`);
    this.indexPending = this.embeddings.enabled;
    this.schedule(0);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  /** Triggers processing immediately (e.g. right after an upload). */
  kick(): void {
    if (!this.config.env.WORKER_ENABLED || this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.schedule(0);
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => void this.tick(), delay);
  }

  private async tick(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = (async () => {
      if (this.indexPending) {
        // Runs once; on failure (e.g. invalid key, quota) it is logged and not retried
        // automatically – the admin can retry under Einstellungen ("Fehlende Embeddings erzeugen").
        this.indexPending = false;
        try {
          await this.embeddings.indexMissing();
        } catch (err) {
          this.logger.error(`Embeddings beim Start nicht erzeugt: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      try {
        await this.processing.drain();
      } catch (err) {
        this.logger.error(err instanceof Error ? err.message : String(err));
      }
    })();
    await this.running;
    this.running = null;
    if (!this.stopped) this.schedule(this.config.env.WORKER_POLL_MS);
  }
}
