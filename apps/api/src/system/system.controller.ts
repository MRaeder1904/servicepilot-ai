import { Controller, Get, HttpCode, Inject, Post, ServiceUnavailableException } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { EmbeddingIndexService } from '../ai/embedding-index.service.js';
import { AnalysisEngine } from '../analysis/analysis-engine.service.js';
import { PROMPT_VERSION } from '../analysis/prompts/analysis-v1.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { conflict } from '../common/errors.js';
import { AppConfig, PREPROCESSING_VERSION } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { DatasetService } from '../evaluation/dataset.service.js';

export const APP_VERSION = '1.0.0';

@ApiTags('System')
@Controller()
export class SystemController {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly engine: AnalysisEngine,
    private readonly embeddings: EmbeddingIndexService,
    private readonly dataset: DatasetService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Healthcheck inkl. Datenbankverbindung.' })
  async health() {
    try {
      await this.db.execute(sql`SELECT 1`);
      return { status: 'ok', database: 'ok' };
    } catch {
      throw new ServiceUnavailableException({ statusCode: 503, code: 'UNHEALTHY', message: 'Datenbank nicht erreichbar.' });
    }
  }

  @Public()
  @Get('system/info')
  @ApiOperation({ summary: 'Öffentliche Basisinformationen (Modus, Demo-Zugänge aktiv).' })
  info() {
    const demo = this.config.env.DEMO_ACCOUNTS_ENABLED;
    return {
      version: APP_VERSION,
      mode: this.config.mode,
      demoAccountsEnabled: demo,
      demoAccounts: demo
        ? [
            { email: 'support@servicepilot.demo', role: 'SUPPORT' },
            { email: 'admin@servicepilot.demo', role: 'ADMIN' },
          ]
        : [],
      uploadMaxBytes: this.config.env.UPLOAD_MAX_BYTES,
      // Which external provider answers in REAL mode (shown in the navigation); null in DEMO.
      aiProvider: this.config.mode === 'REAL' ? this.config.ai.label : null,
      // Shows "Postfach abrufen" and "Als Entwurf ins Postfach legen" in the UI.
      mailEnabled: this.config.mail.enabled,
    };
  }

  @Get('system/config')
  @Roles('ADMIN')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Technische Konfiguration und Betriebsmodus (ohne Geheimnisse).' })
  async systemConfig() {
    const env = this.config.env;
    const ai = this.config.ai;
    const d = this.engine.describe();
    const coverage = this.embeddings.enabled ? await this.embeddings.coverage() : null;
    const counts = await this.db.execute<Record<string, number>>(sql`
      SELECT
        (SELECT count(*)::int FROM documents) AS documents,
        (SELECT count(*)::int FROM documents WHERE status = 'ACTIVE' AND active_version_id IS NOT NULL) AS searchable_documents,
        (SELECT count(*)::int FROM document_versions WHERE status = 'PENDING' OR status = 'PROCESSING') AS versions_in_progress,
        (SELECT count(*)::int FROM document_versions WHERE status = 'FAILED') AS versions_failed,
        (SELECT count(*)::int FROM chunks) AS chunks,
        (SELECT count(*)::int FROM chunk_embeddings) AS embeddings,
        (SELECT count(*)::int FROM embedding_spaces) AS embedding_spaces,
        (SELECT count(*)::int FROM inquiries) AS inquiries,
        (SELECT count(*)::int FROM analysis_runs) AS analysis_runs
    `);
    return {
      version: APP_VERSION,
      mode: d.mode,
      generation: { provider: d.provider, model: d.model, promptVersion: d.mode === 'REAL' ? PROMPT_VERSION : d.promptVersion },
      retrieval: {
        method: d.retrievalMethod,
        topK: env.RETRIEVAL_TOP_K,
        minSimilarity: this.config.retrieval.minSimilarity,
        minFtsRank: env.RETRIEVAL_MIN_FTS_RANK,
        search: d.mode === 'REAL' ? 'pgvector, exakte Kosinus-Suche' : 'PostgreSQL-Volltextsuche (german)',
      },
      embedding:
        d.mode === 'REAL'
          ? {
              provider: ai.provider,
              model: ai.embeddingModel,
              dimension: ai.embeddingDimensions,
              space: coverage?.space ?? null,
              embeddedChunks: coverage?.embeddedChunks ?? 0,
              searchableChunks: coverage?.searchableChunks ?? 0,
            }
          : null,
      provider:
        d.mode === 'REAL'
          ? {
              provider: ai.provider,
              label: ai.label,
              apiKeyConfigured: ai.apiKeyConfigured,
              reasoningLabel: ai.reasoningLabel,
              reasoningSetting: ai.reasoningSetting,
              providerStorage: ai.providerStorage,
              timeoutMs: env.AI_TIMEOUT_MS,
              maxRetries: env.AI_MAX_RETRIES,
            }
          : null,
      processing: {
        chunkSize: env.CHUNK_SIZE,
        chunkOverlap: env.CHUNK_OVERLAP,
        preprocessingVersion: PREPROCESSING_VERSION,
        uploadMaxBytes: env.UPLOAD_MAX_BYTES,
      },
      evaluation: { datasetVersion: await this.dataset.currentVersion() },
      // Without the password; nothing is sent from this mailbox (drafts only).
      mail: this.config.mail.enabled ? this.config.mail : { enabled: false },
      pricing: this.config.pricing,
      security: {
        demoAccountsEnabled: env.DEMO_ACCOUNTS_ENABLED,
        sessionTtlHours: env.SESSION_TTL_HOURS,
        cookieSecure: env.COOKIE_SECURE,
      },
      counts: counts.rows[0] ?? {},
    };
  }

  @Post('system/reindex')
  @HttpCode(200)
  @Roles('ADMIN')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'REAL-Modus: fehlende Embeddings im aktuellen Embedding-Raum erzeugen.' })
  async reindex(@CurrentUser() user: AuthUser) {
    if (!this.embeddings.enabled) {
      throw conflict('NOT_AVAILABLE_IN_DEMO', 'Die Indexierung mit Embeddings ist nur im REAL-Modus verfügbar.');
    }
    const result = await this.embeddings.indexMissing();
    await this.audit.record({ actorId: user.id, action: 'system.reindex', entityType: 'system', entityId: 'embeddings', details: result });
    return result;
  }
}
