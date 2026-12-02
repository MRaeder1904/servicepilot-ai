import { Inject, Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { performance } from 'node:perf_hooks';
import { AiProviderError, LLM_PROVIDER, type LlmProvider, type TokenUsage } from '../ai/ai.types.js';
import { AiMode, AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { chunks } from '../database/schema.js';
import { RetrievalResult, RetrievalService, RetrievedChunk } from '../retrieval/retrieval.service.js';
import { Answerability, Category, modelOutputJsonSchema, modelOutputSchema, ModelOutput } from './analysis.schema.js';
import { DEMO_MODEL, DEMO_PROMPT_VERSION, DEMO_PROVIDER, simulateAnalysis } from './demo/demo-simulator.js';
import { buildUserPrompt, PROMPT_VERSION, PromptInquiry, SYSTEM_INSTRUCTION } from './prompts/analysis-v1.js';
import { validateCitations, ValidatedClaim, ValidatedConflict } from './validation/citation-validator.js';
import { findUnsupportedDetails } from './validation/detail-checker.js';
import { detectEmbeddedInstructions } from './validation/injection-detector.js';
import { AnalysisWarning } from './validation/warnings.js';

export interface AnalysisResult {
  category: Category;
  summary: string;
  missingInformation: string[];
  answerability: Answerability;
  answerabilityReason: string;
  draftReply: string;
  basisNotice: string;
  claims: ValidatedClaim[];
  conflicts: ValidatedConflict[];
  usedSourceIds: string[];
  suspiciousInstructions: string[];
  warnings: AnalysisWarning[];
}

export interface AnalysisDescriptor {
  mode: AiMode;
  provider: string;
  model: string;
  promptVersion: string;
  retrievalMethod: 'FULLTEXT' | 'VECTOR';
}

export interface AnalysisOutcome extends AnalysisDescriptor {
  status: 'SUCCEEDED' | 'FAILED';
  errorCode: string | null;
  errorMessage: string | null;
  result: AnalysisResult | null;
  sources: (RetrievedChunk & { cited: boolean })[];
  retrieval: Omit<RetrievalResult, 'chunks'> | null;
  usage: TokenUsage | null;
  latencyMs: number;
  rawOutput: unknown;
}

class InvalidModelOutputError extends Error {
  constructor(
    message: string,
    readonly raw: unknown,
  ) {
    super(message);
  }
}

/**
 * Orchestrates one analysis. The same pipeline is used for inquiries and evaluation runs.
 * The generator only ever receives the server-selected context chunks; everything it
 * returns is validated before it is shown. In REAL mode there is no fallback to the
 * simulation: provider errors produce a FAILED outcome with a clear error code.
 */
@Injectable()
export class AnalysisEngine {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly retrieval: RetrievalService,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider | null,
  ) {}

  describe(): AnalysisDescriptor {
    if (this.config.mode === 'REAL') {
      return {
        mode: 'REAL',
        provider: this.llm?.provider ?? 'nicht konfiguriert',
        model: this.llm?.model ?? 'nicht konfiguriert',
        promptVersion: PROMPT_VERSION,
        retrievalMethod: 'VECTOR',
      };
    }
    return {
      mode: 'DEMO',
      provider: DEMO_PROVIDER,
      model: DEMO_MODEL,
      promptVersion: DEMO_PROMPT_VERSION,
      retrievalMethod: 'FULLTEXT',
    };
  }

  async analyze(inquiry: PromptInquiry): Promise<AnalysisOutcome> {
    const descriptor = this.describe();
    const started = performance.now();
    let retrieval: RetrievalResult | null = null;
    let usage: TokenUsage | null = null;
    let rawOutput: unknown = null;

    const fail = (code: string, message: string): AnalysisOutcome => ({
      ...descriptor,
      status: 'FAILED',
      errorCode: code,
      errorMessage: message,
      result: null,
      sources: (retrieval?.chunks ?? []).map((c) => ({ ...c, cited: false })),
      retrieval: retrieval ? stripChunks(retrieval) : null,
      usage,
      latencyMs: Math.round(performance.now() - started),
      rawOutput,
    });

    try {
      retrieval = await this.retrieval.retrieve(`${inquiry.subject}\n${inquiry.message}`);
      const context = retrieval.chunks;

      let output: ModelOutput;
      if (descriptor.mode === 'DEMO') {
        output = simulateAnalysis(inquiry, context);
        rawOutput = output;
      } else {
        if (!this.llm) throw new AiProviderError('PROVIDER_NOT_CONFIGURED', 'Kein Sprachmodell konfiguriert.');
        const response = await this.llm.generateJson({
          systemInstruction: SYSTEM_INSTRUCTION,
          prompt: buildUserPrompt(inquiry, context),
          jsonSchema: modelOutputJsonSchema,
        });
        usage = response.usage;
        rawOutput = { text: response.text, finishReason: response.finishReason, modelVersion: response.modelVersion };
        output = parseModelOutput(response.text, response.finishReason);
      }

      const result = await this.validate(output, inquiry, retrieval);
      return {
        ...descriptor,
        status: 'SUCCEEDED',
        errorCode: null,
        errorMessage: null,
        result,
        sources: context.map((c) => ({ ...c, cited: result.claims.some((cl) => cl.sourceId === c.chunkId && cl.status === 'FORMALLY_VALID') })),
        retrieval: stripChunks(retrieval),
        usage,
        latencyMs: Math.round(performance.now() - started),
        rawOutput,
      };
    } catch (err) {
      if (err instanceof InvalidModelOutputError) {
        rawOutput = { ...(rawOutput as object), validationError: err.message, issues: err.raw };
        return fail('INVALID_MODEL_OUTPUT', 'Die Modellantwort entsprach nicht dem erwarteten Format und wurde verworfen.');
      }
      if (err instanceof AiProviderError) return fail(err.code, err.message);
      throw err;
    }
  }

  private async validate(output: ModelOutput, inquiry: PromptInquiry, retrieval: RetrievalResult): Promise<AnalysisResult> {
    const context = retrieval.chunks;
    const citations = await validateCitations(output, context, (ids) => this.existingChunkIds(ids));
    const warnings: AnalysisWarning[] = [...citations.warnings];

    if (retrieval.coverage && retrieval.coverage.embedded < retrieval.coverage.searchable) {
      warnings.push({
        code: 'INDEX_INCOMPLETE',
        severity: 'warning',
        message: `Nur ${retrieval.coverage.embedded} von ${retrieval.coverage.searchable} Abschnitten sind für das aktuelle Embedding-Modell indexiert. Nachholen unter Einstellungen → „Fehlende Embeddings erzeugen“ oder mit npm run index:real.`,
      });
    }

    // Server-side rules for answerability.
    let answerability = output.answerability;
    let reason = output.answerabilityReason;
    const validClaims = citations.claims.filter((c) => c.status === 'FORMALLY_VALID').length;
    if (context.length === 0) {
      warnings.push({ code: 'NO_SOURCES', severity: 'warning', message: 'Keine passende Wissensgrundlage gefunden.' });
      if (answerability !== 'INSUFFICIENT') {
        warnings.push({ code: 'ANSWERABILITY_ADJUSTED', severity: 'info', message: 'Antwortbarkeit auf „unzureichend“ gesetzt, da keine Quellen vorlagen.' });
        answerability = 'INSUFFICIENT';
        reason = 'Keine Quellen im Kontext.';
      }
    } else if (answerability === 'SUFFICIENT' && validClaims === 0) {
      warnings.push({ code: 'ANSWERABILITY_ADJUSTED', severity: 'info', message: 'Antwortbarkeit auf „teilweise“ gesetzt, da keine Aussage formal belegt ist.' });
      answerability = 'PARTIAL';
    }
    if (citations.conflicts.length > 0) {
      warnings.push({ code: 'CONFLICTING_SOURCES', severity: 'warning', message: 'Die Quellen enthalten widersprüchliche Angaben.' });
    }

    // Specifics in the draft must be backed by the inquiry or the context.
    const evidence = [inquiry.subject, inquiry.message, inquiry.customerName ?? '', inquiry.building ?? '', inquiry.unit ?? '', ...context.map((c) => c.content)];
    warnings.push(...findUnsupportedDetails(output.draftReply, evidence, inquiry.customerName ? [inquiry.customerName] : []));

    // Embedded instructions – reported by the model and/or found heuristically.
    const suspicious = new Set(output.suspiciousInstructions.filter(Boolean));
    for (const s of detectEmbeddedInstructions(`${inquiry.subject}\n${inquiry.message}`)) suspicious.add(s);
    for (const chunk of context) {
      for (const s of detectEmbeddedInstructions(chunk.content)) suspicious.add(`[Quelle „${chunk.documentTitle}“] ${s}`);
    }
    if (suspicious.size > 0) {
      warnings.push({
        code: 'POSSIBLE_INJECTION',
        severity: 'warning',
        message: 'Die Eingabedaten enthalten mögliche Anweisungen an das System. Sie wurden als Daten behandelt und nicht befolgt.',
      });
    }

    return {
      category: output.category,
      summary: output.summary,
      missingInformation: output.missingInformation,
      answerability,
      answerabilityReason: reason,
      draftReply: output.draftReply.trim(),
      basisNotice: output.basisNotice.trim(),
      claims: citations.claims,
      conflicts: citations.conflicts,
      usedSourceIds: citations.usedSourceIds,
      suspiciousInstructions: [...suspicious].slice(0, 10),
      warnings,
    };
  }

  private async existingChunkIds(ids: string[]): Promise<Set<string>> {
    const uuids = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (uuids.length === 0) return new Set();
    const rows = await this.db.select({ id: chunks.id }).from(chunks).where(inArray(chunks.id, uuids));
    return new Set(rows.map((r) => r.id));
  }
}

function stripChunks(r: RetrievalResult): Omit<RetrievalResult, 'chunks'> {
  const { chunks: _omit, ...rest } = r;
  return rest;
}

export function parseModelOutput(text: string, finishReason: string | null): ModelOutput {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InvalidModelOutputError(
      // OpenAI: incomplete:max_output_tokens, Gemini: MAX_TOKENS
      finishReason === 'incomplete:max_output_tokens' || finishReason === 'MAX_TOKENS'
        ? 'Antwort abgeschnitten (Token-Limit erreicht), kein gültiges JSON.'
        : 'Kein gültiges JSON.',
      null,
    );
  }
  const parsed = modelOutputSchema.safeParse(json);
  if (!parsed.success) {
    throw new InvalidModelOutputError(
      'JSON entspricht nicht dem Schema.',
      parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return parsed.data;
}
