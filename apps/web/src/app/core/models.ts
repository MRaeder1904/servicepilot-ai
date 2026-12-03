// API types (mirror the NestJS responses).

export type Role = 'SUPPORT' | 'ADMIN';
export type AiMode = 'DEMO' | 'REAL';
export type Category = 'DAMAGE_REPORT' | 'APPOINTMENT' | 'DOCUMENT_REQUEST' | 'GENERAL_SERVICE' | 'OTHER';
export type Answerability = 'SUFFICIENT' | 'PARTIAL' | 'INSUFFICIENT';
export type InquiryStatus = 'NEW' | 'IN_REVIEW' | 'APPROVED' | 'DONE';
/** How a DONE inquiry was closed. */
export type InquiryResolution = 'ANSWERED' | 'NO_ANSWER';
export type InquirySource = 'MANUAL' | 'EMAIL';
export type RunStatus = 'RUNNING' | 'SUCCEEDED' | 'FAILED';
export type DraftStatus = 'DRAFT' | 'APPROVED';
export type VersionStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
export type CitationStatus = 'FORMALLY_VALID' | 'UNKNOWN_SOURCE' | 'NOT_IN_CONTEXT' | 'QUOTE_NOT_FOUND' | 'QUOTE_TOO_SHORT';
export type KnowledgeCategory = 'KONTAKT' | 'HAUSORDNUNG' | 'SCHADEN' | 'TERMINE' | 'MIETVERHAELTNIS' | 'UNTERLAGEN' | 'ALLGEMEIN';

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}

export interface SystemInfo {
  version: string;
  mode: AiMode;
  demoAccountsEnabled: boolean;
  demoAccounts: { email: string; role: Role }[];
  uploadMaxBytes: number;
  /** Name of the external AI provider in REAL mode (e.g. "Google Gemini"); null in DEMO mode. */
  aiProvider: string | null;
  /** Mailbox connected: shows "Postfach abrufen" and the button for the mailbox draft. */
  mailEnabled: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
}

export interface InquiryListItem {
  id: string;
  referenceNumber: number;
  subject: string;
  customerName: string | null;
  building: string | null;
  unit: string | null;
  status: InquiryStatus;
  source: InquirySource;
  createdAt: string;
  updatedAt: string;
  /** null for inquiries taken over from the mailbox. */
  createdByName: string | null;
  latestCategory: Category | null;
  latestAnswerability: Answerability | null;
  latestAnalysisStatus: RunStatus | null;
  latestAnalysisMode: AiMode | null;
  lastFollowUpAt: string | null;
  resolution: InquiryResolution | null;
  closedAt: string | null;
  /** A follow-up e-mail arrived after the latest analysis. */
  newMessage: boolean;
}

export interface Inquiry {
  id: string;
  referenceNumber: number;
  subject: string;
  message: string;
  customerName: string | null;
  building: string | null;
  unit: string | null;
  sampleKey: string | null;
  status: InquiryStatus;
  source: InquirySource;
  createdAt: string;
  updatedAt: string;
  /** Latest follow-up e-mail of the customer (null = none). */
  lastFollowUpAt: string | null;
  /** Set while the inquiry is DONE. */
  closedAt: string | null;
  closedByName: string | null;
  resolution: InquiryResolution | null;
  closeNote: string | null;
  createdByName: string | null;
}

export type MailDirection = 'IN' | 'OUT';

/** One e-mail of the conversation: received from the customer (IN) or stored as reply draft (OUT). */
export interface MailMessage {
  id: string;
  direction: MailDirection;
  /** null only for reply drafts from before conversations were recorded. */
  fromAddress: string | null;
  fromName: string | null;
  replyToAddress: string | null;
  replyToName: string | null;
  toAddress: string | null;
  toName: string | null;
  subject: string;
  body: string;
  receivedAt: string | null;
  /** Folder: inbox for received e-mails, drafts folder for stored replies. */
  mailbox: string;
  attachmentCount: number;
  truncated: boolean;
  /** Approved draft revision a stored reply is based on (OUT only). */
  draftRevision: number | null;
  createdByName: string | null;
  createdAt: string;
}

export interface MailThread {
  /** Oldest first. */
  messages: MailMessage[];
  /** Recipient of the next reply (Reply-To or sender of the latest e-mail of the customer). */
  replyTo: { address: string; name: string | null } | null;
  lastDraft: MailMessage | null;
  /** The customer wrote again after the latest stored reply draft. */
  answeredDraft: boolean;
}

export type MailSkipReason = 'AUTO_REPLY' | 'BULK' | 'OWN_ADDRESS' | 'NO_SENDER' | 'DUPLICATE' | 'UNREADABLE';

export interface MailStatus {
  enabled: boolean;
  pollIntervalSec: number;
  fetchLimit: number;
  running: boolean;
  lastFetch: MailFetchSummary | null;
  lastError: { at: string; code: string; message: string } | null;
}

export interface MailFetchSummary {
  fetchedAt: string;
  imported: number;
  inquiries: { id: string; referenceNumber: number; subject: string }[];
  /** Answers of customers attached to existing inquiries. */
  followUps: number;
  followUpInquiries: { id: string; referenceNumber: number; subject: string }[];
  skipped: Partial<Record<MailSkipReason, number>>;
  tooLarge: number;
  moreAvailable: boolean;
}

export interface Draft {
  id: string;
  inquiryId: string;
  originAnalysisRunId: string | null;
  originalText: string;
  currentText: string;
  revision: number;
  status: DraftStatus;
  approvedRevision: number | null;
  approvedAt: string | null;
  approvedByName: string | null;
  updatedByName: string | null;
  updatedAt: string;
}

export interface CitationSource {
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  location: string;
  downloadUrl: string;
}

export interface Claim {
  statement: string;
  sourceId: string;
  quote: string;
  status: CitationStatus;
  source: CitationSource | null;
}

export interface Conflict {
  description: string;
  sourceIds: string[];
  rejectedSourceIds: string[];
}

export interface AnalysisWarning {
  code: string;
  severity: 'info' | 'warning';
  message: string;
}

export interface AnalysisSource {
  chunkId: string;
  rank: number;
  score: number;
  cited: boolean;
  content: string;
  heading: string | null;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  location: string;
  isCurrentVersion: boolean;
  downloadUrl: string;
}

export interface RetrievalInfo {
  method: 'FULLTEXT' | 'VECTOR';
  candidateCount: number;
  discardedBelowThreshold: number;
  threshold: number;
  topK: number;
  topScore: number | null;
  coverage: { embedded: number; searchable: number } | null;
}

export interface Analysis {
  id: string;
  inquiryId: string;
  mode: AiMode;
  provider: string;
  model: string;
  retrievalMethod: 'FULLTEXT' | 'VECTOR';
  promptVersion: string;
  status: RunStatus;
  errorCode: string | null;
  errorMessage: string | null;
  category: Category | null;
  summary: string | null;
  missingInformation: string[] | null;
  answerability: Answerability | null;
  answerabilityReason: string | null;
  draftReply: string | null;
  basisNotice: string | null;
  claims: Claim[] | null;
  conflicts: Conflict[] | null;
  warnings: AnalysisWarning[] | null;
  suspiciousInstructions: string[] | null;
  retrievalInfo: RetrievalInfo | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  totalTokens: number | null;
  latencyMs: number | null;
  createdAt: string;
  completedAt: string | null;
  sources: AnalysisSource[];
  feedback: { rating: 'HELPFUL' | 'NOT_HELPFUL'; comment: string | null } | null;
}

export interface AnalysisListItem {
  id: string;
  status: RunStatus;
  mode: AiMode;
  model: string;
  category: Category | null;
  answerability: Answerability | null;
  errorCode: string | null;
  createdAt: string;
}

export interface Approval {
  id: string;
  revision: number;
  text: string;
  approvedAt: string;
  approvedByName: string;
  analysisRunId: string | null;
}

export interface InquiryDetail {
  inquiry: Inquiry;
  /** E-mail conversation; null for inquiries entered in the form. */
  email: MailThread | null;
  /** A follow-up e-mail arrived after the latest analysis – analyse again to consider it. */
  newMessage: boolean;
  /** Closing as ANSWERED needs an approved reply. */
  canCloseAsAnswered: boolean;
  draft: Draft | null;
  latestAnalysis: Analysis | null;
  analyses: AnalysisListItem[];
  approvals: Approval[];
  newerAnalysisAvailable: boolean;
}

export interface DraftRevision {
  revision: number;
  text: string;
  changeType: 'AI_GENERATED' | 'EDITED' | 'ADOPTED_FROM_ANALYSIS';
  analysisRunId: string | null;
  createdAt: string;
  createdByName: string;
}

export interface HistoryEvent {
  id: string;
  action: string;
  details: Record<string, unknown> | null;
  createdAt: string;
  actorName: string | null;
}

export interface InquirySample {
  key: string;
  subject: string;
  message: string;
  customerName: string | null;
  building: string | null;
  unit: string | null;
}

export interface DocumentListItem {
  id: string;
  key: string;
  title: string;
  description: string;
  category: KnowledgeCategory;
  status: 'ACTIVE' | 'ARCHIVED';
  updatedAt: string;
  activeVersionNumber: number | null;
  activeChunkCount: number | null;
  latestVersionNumber: number | null;
  latestVersionStatus: VersionStatus | null;
  latestVersionError: string | null;
}

export interface DocumentVersion {
  id: string;
  versionNumber: number;
  fileName: string;
  mimeType: string;
  fileSize: number;
  status: VersionStatus;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  pageCount: number | null;
  chunkCount: number | null;
  preprocessingVersion: string | null;
  processedAt: string | null;
  createdAt: string;
  isActive: boolean;
  downloadUrl: string;
}

export interface DocumentDetail {
  id: string;
  key: string;
  title: string;
  description: string;
  category: KnowledgeCategory;
  status: 'ACTIVE' | 'ARCHIVED';
  activeVersionId: string | null;
  createdAt: string;
  updatedAt: string;
  versions: DocumentVersion[];
}

export interface ChunkDetail {
  id: string;
  content: string;
  heading: string | null;
  documentId: string;
  documentTitle: string;
  documentStatus: 'ACTIVE' | 'ARCHIVED';
  versionId: string;
  versionNumber: number;
  fileName: string;
  location: string;
  isCurrentVersion: boolean;
  downloadUrl: string;
}

export interface EvalMetrics {
  cases: number;
  succeeded: number;
  failed: number;
  categoryAccuracy: number | null;
  answerabilityAgreement: number | null;
  sourceRecall: number | null;
  citedSourceRecall: number | null;
  citationValidity: number | null;
  claimsTotal: number;
  claimsValid: number;
  pointCoverage: number | null;
  noBasisCases: number;
  noBasisDetected: number;
  latency: { avgMs: number | null; p50Ms: number | null; p95Ms: number | null; maxMs: number | null };
  tokens: { casesWithUsage: number; input: number; cachedInput: number; cacheWrite: number; output: number; total: number } | null;
  estimatedCostUsd: number | null;
  costNote: string;
  perCategory: Record<string, { total: number; correct: number }>;
}

export interface EvalRunListItem {
  id: string;
  mode: AiMode;
  provider: string;
  model: string;
  embeddingModel: string | null;
  promptVersion: string;
  datasetVersion: string;
  split: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  totalCases: number;
  completedCases: number;
  metrics: EvalMetrics | null;
  startedAt: string;
  finishedAt: string | null;
  startedByName: string | null;
}

export interface EvalCaseInfo {
  caseKey: string;
  split: 'DEV' | 'TEST';
  subject: string;
  message: string;
  expectedCategory: Category;
  expectedAnswerability: Answerability;
  expectedDocumentKeys: string[];
  expectedPoints: string[];
  tags: string[];
}

export interface EvalResult {
  id: string;
  status: RunStatus;
  errorCode: string | null;
  errorMessage: string | null;
  predictedCategory: Category | null;
  predictedAnswerability: Answerability | null;
  retrievedDocumentKeys: string[] | null;
  citedDocumentKeys: string[] | null;
  claimsTotal: number | null;
  claimsValid: number | null;
  categoryCorrect: boolean | null;
  answerabilityCorrect: boolean | null;
  sourceRecall: number | null;
  citedSourceRecall: number | null;
  pointCoverage: number | null;
  output: {
    summary?: string;
    draftReply?: string;
    basisNotice?: string;
    claims?: Claim[];
    warnings?: AnalysisWarning[];
    sources?: { documentKey: string; documentTitle?: string; location?: string; score: number; cited?: boolean }[];
  } | null;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  totalTokens: number | null;
  ratingCorrectness: number | null;
  ratingCompleteness: number | null;
  ratingGroundedness: number | null;
  ratingClarity: number | null;
  ratingComment: string | null;
  ratedAt: string | null;
  case: EvalCaseInfo;
}

export interface EvalRunDetail extends Omit<EvalRunListItem, 'startedByName'> {
  retrievalMethod: string;
  config: Record<string, unknown> | null;
  errorMessage: string | null;
  startedByName: string | null;
  manualRatings: {
    rated: number;
    total: number;
    correctness: number | null;
    completeness: number | null;
    groundedness: number | null;
    clarity: number | null;
  };
  results: EvalResult[];
}

export interface DatasetSummary {
  version: string;
  total: number;
  bySplit: { DEV: number; TEST: number };
  byCategory: Record<string, number>;
}

export interface SystemConfig {
  version: string;
  mode: AiMode;
  generation: { provider: string; model: string; promptVersion: string };
  retrieval: { method: string; topK: number; minSimilarity: number; minFtsRank: number; search: string };
  embedding: {
    provider: string;
    model: string;
    dimension: number;
    space: { id: string; model: string; dimension: number; preprocessingVersion: string; inputFormatVersion: string } | null;
    embeddedChunks: number;
    searchableChunks: number;
  } | null;
  provider: {
    provider: 'gemini' | 'openai';
    label: string;
    apiKeyConfigured: boolean;
    reasoningLabel: string;
    reasoningSetting: string | null;
    providerStorage: string;
    timeoutMs: number;
    maxRetries: number;
  } | null;
  processing: { chunkSize: number; chunkOverlap: number; preprocessingVersion: string; uploadMaxBytes: number };
  evaluation: { datasetVersion: string };
  pricing: {
    inputPerMTok: number | null;
    cachedInputPerMTok: number | null;
    cacheWritePerMTok: number | null;
    outputPerMTok: number | null;
    embeddingPerMTok: number | null;
    source: string | null;
  };
  mail:
    | {
        enabled: true;
        host: string | null;
        port: number;
        security: 'tls' | 'starttls' | 'none';
        user: string | null;
        passwordConfigured: boolean;
        inboxFolder: string;
        draftsFolder: string | null;
        fromAddress: string | null;
        fromName: string;
        pollIntervalSec: number;
        fetchLimit: number;
      }
    | { enabled: false };
  security: { demoAccountsEnabled: boolean; sessionTtlHours: number; cookieSecure: boolean };
  counts: Record<string, number>;
}
