import { sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// Custom column types
// ---------------------------------------------------------------------------

/**
 * Dimension-less pgvector column. Different embedding spaces (models/dimensions)
 * can coexist; each row stores its dimension and a CHECK constraint enforces it.
 * Queries always filter by embedding space, so vectors of different spaces are
 * never compared with each other.
 */
export const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector';
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    return value
      .slice(1, -1)
      .split(',')
      .map((v) => Number(v));
  },
});

export const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const userRole = pgEnum('user_role', ['SUPPORT', 'ADMIN']);
export const documentStatus = pgEnum('document_status', ['ACTIVE', 'ARCHIVED']);
export const knowledgeCategory = pgEnum('knowledge_category', [
  'KONTAKT',
  'HAUSORDNUNG',
  'SCHADEN',
  'TERMINE',
  'MIETVERHAELTNIS',
  'UNTERLAGEN',
  'ALLGEMEIN',
]);
export const versionStatus = pgEnum('version_status', ['PENDING', 'PROCESSING', 'READY', 'FAILED']);
export const aiMode = pgEnum('ai_mode', ['DEMO', 'REAL']);
export const inquiryCategory = pgEnum('inquiry_category', [
  'DAMAGE_REPORT',
  'APPOINTMENT',
  'DOCUMENT_REQUEST',
  'GENERAL_SERVICE',
  'OTHER',
]);
export const answerability = pgEnum('answerability', ['SUFFICIENT', 'PARTIAL', 'INSUFFICIENT']);
/** DONE = closed by a person (answered or no answer needed); a new e-mail of the customer reopens it. */
export const inquiryStatus = pgEnum('inquiry_status', ['NEW', 'IN_REVIEW', 'APPROVED', 'DONE']);
/** How a DONE inquiry was closed. */
export const inquiryResolution = pgEnum('inquiry_resolution', ['ANSWERED', 'NO_ANSWER']);
export const inquirySource = pgEnum('inquiry_source', ['MANUAL', 'EMAIL']);
/** IN = received e-mail, OUT = reply draft stored in the mailbox (never sent by the app). */
export const mailDirection = pgEnum('mail_direction', ['IN', 'OUT']);
export const runStatus = pgEnum('run_status', ['RUNNING', 'SUCCEEDED', 'FAILED']);
export const draftStatus = pgEnum('draft_status', ['DRAFT', 'APPROVED']);
export const revisionChange = pgEnum('revision_change', [
  'AI_GENERATED',
  'EDITED',
  'ADOPTED_FROM_ANALYSIS',
]);
export const feedbackRating = pgEnum('feedback_rating', ['HELPFUL', 'NOT_HELPFUL']);
export const evalSplit = pgEnum('eval_split', ['DEV', 'TEST']);
export const evalRunStatus = pgEnum('eval_run_status', ['RUNNING', 'COMPLETED', 'FAILED']);

// ---------------------------------------------------------------------------
// Users & sessions
// ---------------------------------------------------------------------------

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: userRole('role').notNull(),
  isDemo: boolean('is_demo').notNull().default(false),
  active: boolean('active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** SHA-256 of the random session token; the token itself only lives in the cookie. */
    tokenHash: text('token_hash').notNull().unique(),
    /** SHA-256 of the CSRF token bound to this session. */
    csrfTokenHash: text('csrf_token_hash').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

// ---------------------------------------------------------------------------
// Knowledge base
// ---------------------------------------------------------------------------

export const documents = pgTable('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Stable, human-readable key (used by seed data and evaluation references). */
  key: text('key').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  category: knowledgeCategory('category').notNull(),
  status: documentStatus('status').notNull().default('ACTIVE'),
  /** Latest successfully processed version. Only this version is searchable. */
  activeVersionId: uuid('active_version_id').references((): AnyPgColumn => documentVersions.id, {
    onDelete: 'set null',
  }),
  createdBy: uuid('created_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
});

export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSize: integer('file_size').notNull(),
    sha256: text('sha256').notNull(),
    storagePath: text('storage_path').notNull(),
    status: versionStatus('status').notNull().default('PENDING'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    attempts: integer('attempts').notNull().default(0),
    pageCount: integer('page_count'),
    charCount: integer('char_count'),
    chunkCount: integer('chunk_count'),
    preprocessingVersion: text('preprocessing_version'),
    processingStartedAt: timestamp('processing_started_at', { withTimezone: true }),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('document_versions_doc_version_uq').on(t.documentId, t.versionNumber),
    index('document_versions_status_idx').on(t.status),
  ],
);

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentVersionId: uuid('document_version_id')
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    content: text('content').notNull(),
    /** Nearest Markdown heading path, e.g. "Schadensmeldung > Notfälle". */
    heading: text('heading'),
    pageStart: integer('page_start'),
    pageEnd: integer('page_end'),
    lineStart: integer('line_start'),
    lineEnd: integer('line_end'),
    charCount: integer('char_count').notNull(),
    preprocessingVersion: text('preprocessing_version').notNull(),
    /** Full-text index (German configuration), used by the DEMO retriever. */
    tsv: tsvector('tsv').generatedAlwaysAs(
      sql`to_tsvector('german'::regconfig, coalesce("heading", '') || ' ' || "content")`,
    ),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('chunks_version_index_uq').on(t.documentVersionId, t.chunkIndex),
    index('chunks_tsv_idx').using('gin', t.tsv),
  ],
);

/** One embedding space = provider + model + dimension + preprocessing + input format. */
export const embeddingSpaces = pgTable(
  'embedding_spaces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    dimension: integer('dimension').notNull(),
    preprocessingVersion: text('preprocessing_version').notNull(),
    inputFormatVersion: text('input_format_version').notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('embedding_spaces_uq').on(
      t.provider,
      t.model,
      t.dimension,
      t.preprocessingVersion,
      t.inputFormatVersion,
    ),
  ],
);

export const chunkEmbeddings = pgTable(
  'chunk_embeddings',
  {
    chunkId: uuid('chunk_id')
      .notNull()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => embeddingSpaces.id, { onDelete: 'cascade' }),
    dimension: integer('dimension').notNull(),
    embedding: vector('embedding').notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.chunkId, t.spaceId] }),
    index('chunk_embeddings_space_idx').on(t.spaceId),
    check('chunk_embeddings_dimension_ck', sql`vector_dims(${t.embedding}) = ${t.dimension}`),
  ],
);

// ---------------------------------------------------------------------------
// Inquiries, analyses, drafts
// ---------------------------------------------------------------------------

export const inquiries = pgTable(
  'inquiries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Human-friendly running number, shown as "ANF-1001". */
    referenceNumber: integer('reference_number').generatedAlwaysAsIdentity({ startWith: 1001 }),
    subject: text('subject').notNull(),
    message: text('message').notNull(),
    customerName: text('customer_name'),
    building: text('building'),
    unit: text('unit'),
    sampleKey: text('sample_key'),
    status: inquiryStatus('status').notNull().default('NEW'),
    source: inquirySource('source').notNull().default('MANUAL'),
    /** Null for inquiries taken over from the mailbox (no person entered them). */
    createdBy: uuid('created_by').references(() => users.id),
    /** Time of the latest follow-up e-mail of the customer (null = none). Puts the inquiry back on top of the list. */
    lastFollowUpAt: timestamp('last_follow_up_at', { withTimezone: true }),
    /** Set while the inquiry is DONE (cleared again when it is reopened). */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id),
    resolution: inquiryResolution('resolution'),
    closeNote: text('close_note'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [index('inquiries_created_idx').on(t.createdAt)],
);

/**
 * E-mail conversation of an inquiry (source = EMAIL): every received message (IN) and every reply
 * draft stored in the mailbox (OUT), in the order they were taken over or stored.
 */
export const mailMessages = pgTable(
  'mail_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    inquiryId: uuid('inquiry_id')
      .notNull()
      .references(() => inquiries.id, { onDelete: 'cascade' }),
    direction: mailDirection('direction').notNull(),
    /** IN: Message-ID, or "sha256:<hash>" of the raw message if it has none (prevents duplicate imports). OUT: Message-ID of the draft. */
    messageKey: text('message_key').notNull().unique(),
    /** Message-ID (null if an incoming message has none); follow-ups are matched against it. */
    messageId: text('message_id'),
    /** References chain of this message (used for In-Reply-To/References of the next reply). */
    references: jsonb('references').$type<string[]>().notNull().default([]),
    /** Sender; null only for drafts taken over from the former table inquiry_emails. */
    fromAddress: text('from_address'),
    fromName: text('from_name'),
    /** Reply-To of an incoming message (e.g. contact forms); the reply goes there if set. */
    replyToAddress: text('reply_to_address'),
    replyToName: text('reply_to_name'),
    /** Recipient of a reply draft (OUT). */
    toAddress: text('to_address'),
    toName: text('to_name'),
    subject: text('subject').notNull(),
    /** IN: text as taken over (HTML converted, possibly shortened). OUT: exactly the approved text. */
    body: text('body').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    /** IN: inbox folder; OUT: drafts folder. */
    mailbox: text('mailbox').notNull(),
    /** Attachments are not taken over; the count is shown so nobody overlooks them. */
    attachmentCount: integer('attachment_count').notNull().default(0),
    /** True if the text was shortened to the maximum inquiry length. */
    truncated: boolean('truncated').notNull().default(false),
    /** OUT: approved draft revision that was stored. */
    draftRevision: integer('draft_revision'),
    /** OUT: who stored the draft. */
    createdBy: uuid('created_by').references(() => users.id),
    ...timestamps,
  },
  (t) => [index('mail_messages_inquiry_idx').on(t.inquiryId, t.createdAt), index('mail_messages_message_id_idx').on(t.messageId)],
);

export const analysisRuns = pgTable(
  'analysis_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    inquiryId: uuid('inquiry_id')
      .notNull()
      .references(() => inquiries.id, { onDelete: 'cascade' }),
    mode: aiMode('mode').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    embeddingSpaceId: uuid('embedding_space_id').references(() => embeddingSpaces.id),
    retrievalMethod: text('retrieval_method').notNull(),
    promptVersion: text('prompt_version').notNull(),
    status: runStatus('status').notNull().default('RUNNING'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    category: inquiryCategory('category'),
    summary: text('summary'),
    missingInformation: jsonb('missing_information').$type<string[]>(),
    answerability: answerability('answerability'),
    answerabilityReason: text('answerability_reason'),
    draftReply: text('draft_reply'),
    basisNotice: text('basis_notice'),
    /** Validated claims incl. citation status (see analysis/validation). */
    claims: jsonb('claims').$type<unknown[]>(),
    conflicts: jsonb('conflicts').$type<unknown[]>(),
    warnings: jsonb('warnings').$type<unknown[]>(),
    suspiciousInstructions: jsonb('suspicious_instructions').$type<string[]>(),
    retrievalInfo: jsonb('retrieval_info').$type<Record<string, unknown>>(),
    rawOutput: jsonb('raw_output'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    thinkingTokens: integer('thinking_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    totalTokens: integer('total_tokens'),
    latencyMs: integer('latency_ms'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('analysis_runs_inquiry_idx').on(t.inquiryId, t.createdAt)],
);

/** Exactly the chunks that were passed to the generator for one analysis run. */
export const analysisSources = pgTable(
  'analysis_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    analysisRunId: uuid('analysis_run_id')
      .notNull()
      .references(() => analysisRuns.id, { onDelete: 'cascade' }),
    chunkId: uuid('chunk_id')
      .notNull()
      .references(() => chunks.id),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id),
    documentVersionId: uuid('document_version_id')
      .notNull()
      .references(() => documentVersions.id),
    rank: integer('rank').notNull(),
    score: real('score').notNull(),
    /** True if at least one formally valid claim references this chunk. */
    cited: boolean('cited').notNull().default(false),
  },
  (t) => [uniqueIndex('analysis_sources_run_chunk_uq').on(t.analysisRunId, t.chunkId)],
);

export const replyDrafts = pgTable('reply_drafts', {
  id: uuid('id').primaryKey().defaultRandom(),
  inquiryId: uuid('inquiry_id')
    .notNull()
    .unique()
    .references(() => inquiries.id, { onDelete: 'cascade' }),
  originAnalysisRunId: uuid('origin_analysis_run_id').references(() => analysisRuns.id),
  /** The generated text exactly as produced by the analysis (for comparison). */
  originalText: text('original_text').notNull(),
  currentText: text('current_text').notNull(),
  /** Optimistic locking: incremented on every change. */
  revision: integer('revision').notNull().default(1),
  status: draftStatus('status').notNull().default('DRAFT'),
  approvedRevision: integer('approved_revision'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  approvedBy: uuid('approved_by').references(() => users.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
});

export const draftRevisions = pgTable(
  'draft_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => replyDrafts.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    text: text('text').notNull(),
    changeType: revisionChange('change_type').notNull(),
    analysisRunId: uuid('analysis_run_id').references(() => analysisRuns.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex('draft_revisions_uq').on(t.draftId, t.revision)],
);

/** Immutable record of an approval: stores exactly the approved text. */
export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => replyDrafts.id, { onDelete: 'cascade' }),
    inquiryId: uuid('inquiry_id')
      .notNull()
      .references(() => inquiries.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    text: text('text').notNull(),
    analysisRunId: uuid('analysis_run_id').references(() => analysisRuns.id),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('approvals_inquiry_idx').on(t.inquiryId)],
);

export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    analysisRunId: uuid('analysis_run_id')
      .notNull()
      .references(() => analysisRuns.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    rating: feedbackRating('rating').notNull(),
    comment: text('comment'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [uniqueIndex('feedback_run_user_uq').on(t.analysisRunId, t.userId)],
);

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export const evalCases = pgTable(
  'eval_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    datasetVersion: text('dataset_version').notNull(),
    caseKey: text('case_key').notNull(),
    split: evalSplit('split').notNull(),
    subject: text('subject').notNull(),
    message: text('message').notNull(),
    customerName: text('customer_name'),
    building: text('building'),
    unit: text('unit'),
    /** Reference data – used exclusively for scoring, never passed to the generator. */
    expectedCategory: inquiryCategory('expected_category').notNull(),
    expectedDocumentKeys: jsonb('expected_document_keys').$type<string[]>().notNull(),
    expectedAnswerability: answerability('expected_answerability').notNull(),
    expectedPoints: jsonb('expected_points').$type<string[]>().notNull(),
    tags: jsonb('tags').$type<string[]>().notNull(),
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [uniqueIndex('eval_cases_uq').on(t.datasetVersion, t.caseKey)],
);

export const evalRuns = pgTable('eval_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  mode: aiMode('mode').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  embeddingModel: text('embedding_model'),
  retrievalMethod: text('retrieval_method').notNull(),
  promptVersion: text('prompt_version').notNull(),
  datasetVersion: text('dataset_version').notNull(),
  split: text('split').notNull(),
  status: evalRunStatus('status').notNull().default('RUNNING'),
  totalCases: integer('total_cases').notNull(),
  completedCases: integer('completed_cases').notNull().default(0),
  metrics: jsonb('metrics').$type<Record<string, unknown>>(),
  config: jsonb('config').$type<Record<string, unknown>>(),
  errorMessage: text('error_message'),
  startedBy: uuid('started_by').references(() => users.id),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

export const evalResults = pgTable(
  'eval_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => evalRuns.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id')
      .notNull()
      .references(() => evalCases.id),
    status: runStatus('status').notNull(),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    predictedCategory: inquiryCategory('predicted_category'),
    predictedAnswerability: answerability('predicted_answerability'),
    retrievedDocumentKeys: jsonb('retrieved_document_keys').$type<string[]>(),
    citedDocumentKeys: jsonb('cited_document_keys').$type<string[]>(),
    claimsTotal: integer('claims_total'),
    claimsValid: integer('claims_valid'),
    categoryCorrect: boolean('category_correct'),
    answerabilityCorrect: boolean('answerability_correct'),
    sourceRecall: real('source_recall'),
    citedSourceRecall: real('cited_source_recall'),
    pointCoverage: real('point_coverage'),
    output: jsonb('output').$type<Record<string, unknown>>(),
    latencyMs: integer('latency_ms'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    totalTokens: integer('total_tokens'),
    // Manual rating (1–5) – human judgement, not automatically measured.
    ratingCorrectness: smallint('rating_correctness'),
    ratingCompleteness: smallint('rating_completeness'),
    ratingGroundedness: smallint('rating_groundedness'),
    ratingClarity: smallint('rating_clarity'),
    ratingComment: text('rating_comment'),
    ratedBy: uuid('rated_by').references(() => users.id),
    ratedAt: timestamp('rated_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('eval_results_run_case_uq').on(t.runId, t.caseId)],
);

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [index('audit_events_entity_idx').on(t.entityType, t.entityId, t.createdAt)],
);
