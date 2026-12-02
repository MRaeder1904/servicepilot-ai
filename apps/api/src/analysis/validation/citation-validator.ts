import { fileDownloadPath } from '../../documents/documents.service.js';
import { RetrievedChunk } from '../../retrieval/retrieval.service.js';
import { ModelOutput } from '../analysis.schema.js';
import { AnalysisWarning } from './warnings.js';
import { checkQuote } from './text-match.js';

/**
 * Citation status. FORMALLY_VALID means: the source exists, it was part of the context
 * given to the generator, and the quote literally occurs in it. It does NOT mean that
 * the statement is factually correct or follows from the quote – that remains a human check.
 */
export type CitationStatus =
  | 'FORMALLY_VALID'
  | 'UNKNOWN_SOURCE'
  | 'NOT_IN_CONTEXT'
  | 'QUOTE_NOT_FOUND'
  | 'QUOTE_TOO_SHORT';

export interface ValidatedClaim {
  statement: string;
  sourceId: string;
  quote: string;
  status: CitationStatus;
  /** Filled in by the backend – only for sources that were part of the context. */
  source: {
    documentId: string;
    documentTitle: string;
    versionId: string;
    versionNumber: number;
    location: string;
    downloadUrl: string;
  } | null;
}

export interface ValidatedConflict {
  description: string;
  sourceIds: string[];
  rejectedSourceIds: string[];
}

export interface CitationValidation {
  claims: ValidatedClaim[];
  conflicts: ValidatedConflict[];
  usedSourceIds: string[];
  citedChunkIds: Set<string>;
  warnings: AnalysisWarning[];
}

/** Returns the subset of ids that exist as chunks in the database (any version). */
export type ChunkExistenceLookup = (ids: string[]) => Promise<Set<string>>;

export const STATUS_MESSAGES: Record<CitationStatus, string> = {
  FORMALLY_VALID: 'Quelle war im Kontext, Zitat im Abschnitt gefunden',
  UNKNOWN_SOURCE: 'Quellen-ID existiert nicht',
  NOT_IN_CONTEXT: 'Quelle existiert, war aber nicht Teil des übergebenen Kontexts',
  QUOTE_NOT_FOUND: 'Zitat kommt im referenzierten Abschnitt nicht vor',
  QUOTE_TOO_SHORT: 'Zitat zu kurz, um als Beleg zu gelten',
};

export async function validateCitations(
  output: ModelOutput,
  context: RetrievedChunk[],
  exists: ChunkExistenceLookup,
): Promise<CitationValidation> {
  const contextById = new Map(context.map((c) => [c.chunkId, c]));
  const referenced = [
    ...output.claims.map((c) => c.sourceId),
    ...output.usedSourceIds,
    ...output.conflicts.flatMap((c) => c.sourceIds),
  ].filter((id) => !contextById.has(id));
  const existing = referenced.length ? await exists([...new Set(referenced)]) : new Set<string>();
  const warnings: AnalysisWarning[] = [];

  const claims: ValidatedClaim[] = output.claims.map((claim) => {
    const ctx = contextById.get(claim.sourceId);
    let status: CitationStatus;
    if (!ctx) {
      status = existing.has(claim.sourceId) ? 'NOT_IN_CONTEXT' : 'UNKNOWN_SOURCE';
    } else {
      const check = checkQuote(claim.quote, ctx.content);
      status = check === 'FOUND' ? 'FORMALLY_VALID' : check === 'TOO_SHORT' ? 'QUOTE_TOO_SHORT' : 'QUOTE_NOT_FOUND';
    }
    return {
      ...claim,
      status,
      source: ctx
        ? {
            documentId: ctx.documentId,
            documentTitle: ctx.documentTitle,
            versionId: ctx.versionId,
            versionNumber: ctx.versionNumber,
            location: ctx.location,
            downloadUrl: fileDownloadPath(ctx.documentId, ctx.versionId),
          }
        : null,
    };
  });

  const invalid = claims.filter((c) => c.status !== 'FORMALLY_VALID');
  if (invalid.length > 0) {
    warnings.push({
      code: 'INVALID_CITATIONS',
      severity: 'warning',
      message: `${invalid.length} von ${claims.length} Quellenangaben sind formal ungültig und werden nicht als geprüfte Quelle angezeigt.`,
    });
  }

  const usedSourceIds = [...new Set(output.usedSourceIds)].filter((id) => contextById.has(id));
  const rejectedUsed = output.usedSourceIds.filter((id) => !contextById.has(id));
  if (rejectedUsed.length > 0) {
    warnings.push({
      code: 'INVALID_SOURCE_REFERENCE',
      severity: 'warning',
      message: `Die Antwort verweist auf ${rejectedUsed.length} Quelle(n), die nicht Teil des Kontexts waren; diese Verweise wurden verworfen.`,
    });
  }

  const conflicts: ValidatedConflict[] = output.conflicts.map((c) => ({
    description: c.description,
    sourceIds: c.sourceIds.filter((id) => contextById.has(id)),
    rejectedSourceIds: c.sourceIds.filter((id) => !contextById.has(id)),
  }));

  const citedChunkIds = new Set(
    claims.filter((c) => c.status === 'FORMALLY_VALID').map((c) => c.sourceId),
  );
  return { claims, conflicts, usedSourceIds, citedChunkIds, warnings };
}
