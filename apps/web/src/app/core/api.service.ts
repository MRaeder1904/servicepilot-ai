import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import {
  Analysis,
  ChunkDetail,
  DatasetSummary,
  DocumentDetail,
  DocumentListItem,
  Draft,
  DraftRevision,
  EvalRunDetail,
  EvalRunListItem,
  HistoryEvent,
  Inquiry,
  InquiryDetail,
  InquiryResolution,
  MailThread,
  InquiryListItem,
  InquirySample,
  KnowledgeCategory,
  MailFetchSummary,
  MailStatus,
  Page,
  SystemConfig,
} from './models';

export interface InquiryInput {
  subject: string;
  message: string;
  customerName: string | null;
  building: string | null;
  unit: string | null;
  sampleKey: string | null;
}

export interface Rating {
  correctness: number;
  completeness: number;
  groundedness: number;
  clarity: number;
  comment: string | null;
}

function params(values: Record<string, string | number | null | undefined>): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(values)) if (v !== null && v !== undefined && v !== '') p = p.set(k, String(v));
  return p;
}

/** Thin typed wrapper around the REST API. CSRF headers are added by Angular's XSRF support. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  // Inquiries ---------------------------------------------------------------
  listInquiries(q: { page: number; pageSize: number; status?: string | null; search?: string | null }): Observable<Page<InquiryListItem>> {
    return this.http.get<Page<InquiryListItem>>('/api/inquiries', { params: params(q) });
  }
  createInquiry(input: InquiryInput): Observable<Inquiry> {
    return this.http.post<Inquiry>('/api/inquiries', input);
  }
  samples(): Observable<InquirySample[]> {
    return this.http.get<InquirySample[]>('/api/inquiries/samples');
  }
  inquiry(id: string): Observable<InquiryDetail> {
    return this.http.get<InquiryDetail>(`/api/inquiries/${id}`);
  }
  /** Marks the inquiry as done (nothing is sent). */
  closeInquiry(id: string, resolution: InquiryResolution, note: string | null): Observable<InquiryDetail> {
    return this.http.post<InquiryDetail>(`/api/inquiries/${id}/close`, { resolution, note });
  }
  reopenInquiry(id: string): Observable<InquiryDetail> {
    return this.http.post<InquiryDetail>(`/api/inquiries/${id}/reopen`, {});
  }
  history(id: string): Observable<HistoryEvent[]> {
    return this.http.get<HistoryEvent[]>(`/api/inquiries/${id}/history`);
  }
  analyze(id: string): Observable<{ analysis: Analysis; draftCreated: boolean }> {
    return this.http.post<{ analysis: Analysis; draftCreated: boolean }>(`/api/inquiries/${id}/analyses`, {});
  }
  analysis(id: string): Observable<Analysis> {
    return this.http.get<Analysis>(`/api/analyses/${id}`);
  }
  feedback(analysisId: string, rating: 'HELPFUL' | 'NOT_HELPFUL', comment: string | null) {
    return this.http.put(`/api/analyses/${analysisId}/feedback`, { rating, comment });
  }

  // Drafts ------------------------------------------------------------------
  saveDraft(inquiryId: string, text: string, expectedRevision: number): Observable<Draft> {
    return this.http.put<Draft>(`/api/inquiries/${inquiryId}/draft`, { text, expectedRevision });
  }
  approveDraft(inquiryId: string, expectedRevision: number): Observable<Draft> {
    return this.http.post<Draft>(`/api/inquiries/${inquiryId}/draft/approve`, { expectedRevision });
  }
  reopenDraft(inquiryId: string, expectedRevision: number): Observable<Draft> {
    return this.http.post<Draft>(`/api/inquiries/${inquiryId}/draft/reopen`, { expectedRevision });
  }
  adoptAnalysis(inquiryId: string, analysisId: string, expectedRevision: number | undefined, reopenApproved: boolean): Observable<Draft> {
    return this.http.post<Draft>(`/api/inquiries/${inquiryId}/draft/adopt`, { analysisId, expectedRevision, reopenApproved });
  }
  revisions(inquiryId: string): Observable<DraftRevision[]> {
    return this.http.get<DraftRevision[]>(`/api/inquiries/${inquiryId}/draft/revisions`);
  }

  // Mailbox (no sending: e-mails are read, approved replies become drafts) ----
  fetchMail(): Observable<MailFetchSummary> {
    return this.http.post<MailFetchSummary>('/api/mail/fetch', {});
  }
  mailStatus(): Observable<MailStatus> {
    return this.http.get<MailStatus>('/api/mail/status');
  }
  saveMailDraft(inquiryId: string, expectedRevision: number): Observable<MailThread> {
    return this.http.post<MailThread>(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision });
  }

  // Knowledge base ----------------------------------------------------------
  listDocuments(q: { page: number; pageSize: number; status?: string | null; search?: string | null }): Observable<Page<DocumentListItem>> {
    return this.http.get<Page<DocumentListItem>>('/api/documents', { params: params(q) });
  }
  document(id: string): Observable<DocumentDetail> {
    return this.http.get<DocumentDetail>(`/api/documents/${id}`);
  }
  uploadDocument(file: File, meta: { title: string; description: string; category: KnowledgeCategory }): Observable<{ id: string }> {
    const form = new FormData();
    form.append('title', meta.title);
    form.append('description', meta.description);
    form.append('category', meta.category);
    form.append('file', file, file.name);
    return this.http.post<{ id: string }>('/api/documents', form);
  }
  uploadVersion(id: string, file: File): Observable<unknown> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post(`/api/documents/${id}/versions`, form);
  }
  updateDocument(id: string, patch: { title?: string; description?: string; category?: KnowledgeCategory }): Observable<DocumentDetail> {
    return this.http.patch<DocumentDetail>(`/api/documents/${id}`, patch);
  }
  setDocumentStatus(id: string, action: 'archive' | 'activate'): Observable<DocumentDetail> {
    return this.http.post<DocumentDetail>(`/api/documents/${id}/${action}`, {});
  }
  reprocess(id: string, versionId: string): Observable<DocumentDetail> {
    return this.http.post<DocumentDetail>(`/api/documents/${id}/versions/${versionId}/reprocess`, {});
  }
  chunk(id: string): Observable<ChunkDetail> {
    return this.http.get<ChunkDetail>(`/api/chunks/${id}`);
  }

  // Evaluation ----------------------------------------------------------------
  dataset(): Observable<DatasetSummary> {
    return this.http.get<DatasetSummary>('/api/evaluation/dataset');
  }
  evalRuns(mode?: 'DEMO' | 'REAL'): Observable<EvalRunListItem[]> {
    return this.http.get<EvalRunListItem[]>('/api/evaluation/runs', { params: params({ mode }) });
  }
  startEval(split: 'DEV' | 'TEST' | 'ALL'): Observable<EvalRunListItem> {
    return this.http.post<EvalRunListItem>('/api/evaluation/runs', { split });
  }
  evalRun(id: string): Observable<EvalRunDetail> {
    return this.http.get<EvalRunDetail>(`/api/evaluation/runs/${id}`);
  }
  rate(resultId: string, rating: Rating) {
    return this.http.put(`/api/evaluation/results/${resultId}/rating`, rating);
  }

  // System ------------------------------------------------------------------
  systemConfig(): Observable<SystemConfig> {
    return this.http.get<SystemConfig>('/api/system/config');
  }
  reindex(): Observable<{ indexed: number; total: number }> {
    return this.http.post<{ indexed: number; total: number }>('/api/system/reindex', {});
  }
}
