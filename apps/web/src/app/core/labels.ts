import {
  Answerability,
  Category,
  CitationStatus,
  InquiryResolution,
  InquiryStatus,
  KnowledgeCategory,
  MailFetchSummary,
  MailSkipReason,
  VersionStatus,
} from './models';

export const CATEGORY_LABELS: Record<Category, string> = {
  DAMAGE_REPORT: 'Schadensmeldung',
  APPOINTMENT: 'Termin und Organisation',
  DOCUMENT_REQUEST: 'Dokumentenanfrage',
  GENERAL_SERVICE: 'Allgemeine Servicefrage',
  OTHER: 'Sonstiges',
};

export const ANSWERABILITY_LABELS: Record<Answerability, string> = {
  SUFFICIENT: 'Ausreichend belegt',
  PARTIAL: 'Teilweise belegt',
  INSUFFICIENT: 'Unzureichende Grundlage',
};

export const INQUIRY_STATUS_LABELS: Record<InquiryStatus, string> = {
  NEW: 'Neu',
  IN_REVIEW: 'In Prüfung',
  APPROVED: 'Freigegeben',
  DONE: 'Erledigt',
};

export const RESOLUTION_LABELS: Record<InquiryResolution, string> = {
  ANSWERED: 'Beantwortet',
  NO_ANSWER: 'Ohne Antwort erledigt',
};

export const VERSION_STATUS_LABELS: Record<VersionStatus, string> = {
  PENDING: 'Wartet auf Verarbeitung',
  PROCESSING: 'Wird verarbeitet',
  READY: 'Bereit',
  FAILED: 'Fehlgeschlagen',
};

export const KNOWLEDGE_CATEGORY_LABELS: Record<KnowledgeCategory, string> = {
  KONTAKT: 'Kontakt & Erreichbarkeit',
  HAUSORDNUNG: 'Hausordnung & Entsorgung',
  SCHADEN: 'Schäden & Reparaturen',
  TERMINE: 'Termine',
  MIETVERHAELTNIS: 'Mietverhältnis',
  UNTERLAGEN: 'Unterlagen',
  ALLGEMEIN: 'Allgemein',
};

export const CITATION_STATUS_LABELS: Record<CitationStatus, string> = {
  FORMALLY_VALID: 'Zitat im Abschnitt gefunden',
  UNKNOWN_SOURCE: 'Quelle existiert nicht',
  NOT_IN_CONTEXT: 'Quelle war nicht im Kontext',
  QUOTE_NOT_FOUND: 'Zitat nicht im Abschnitt',
  QUOTE_TOO_SHORT: 'Zitat zu kurz',
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'inquiry.created': 'Anfrage erfasst',
  'inquiry.imported': 'Aus dem Postfach übernommen',
  'inquiry.follow_up_received': 'Neue E-Mail des Kunden im Verlauf',
  'inquiry.closed': 'Als erledigt markiert',
  'inquiry.reopened': 'Anfrage wieder geöffnet',
  'mail.draft_saved': 'Als Entwurf ins Postfach gelegt',
  'analysis.completed': 'Analyse abgeschlossen',
  'analysis.failed': 'Analyse fehlgeschlagen',
  'analysis.feedback': 'Feedback gegeben',
  'draft.saved': 'Entwurf gespeichert',
  'draft.approved': 'Antwort freigegeben',
  'draft.reopened': 'Freigabe zur Bearbeitung geöffnet',
  'draft.adopted': 'Entwurf aus Analyse übernommen',
};

export const CHANGE_TYPE_LABELS: Record<string, string> = {
  AI_GENERATED: 'Erzeugt durch Analyse',
  EDITED: 'Bearbeitet',
  ADOPTED_FROM_ANALYSIS: 'Aus neuer Analyse übernommen',
};

export const ERROR_HINTS: Record<string, string> = {
  PROVIDER_TIMEOUT: 'KI-Anbieter hat nicht rechtzeitig geantwortet',
  PROVIDER_UNREACHABLE: 'KI-Anbieter nicht erreichbar',
  PROVIDER_UNAVAILABLE: 'KI-Anbieter nicht erreichbar',
  PROVIDER_RATE_LIMITED: 'Anfragelimit des KI-Anbieters erreicht',
  PROVIDER_AUTH: 'Zugang zum KI-Anbieter abgelehnt',
  PROVIDER_MODEL_NOT_FOUND: 'Modell beim KI-Anbieter nicht verfügbar',
  PROVIDER_BLOCKED: 'Antwort vom KI-Anbieter blockiert',
  PROVIDER_EMPTY_RESPONSE: 'Leere Antwort des KI-Anbieters',
  PROVIDER_BAD_REQUEST: 'Anfrage vom KI-Anbieter abgelehnt',
  PROVIDER_ERROR: 'Fehler beim KI-Anbieter',
  INVALID_MODEL_OUTPUT: 'Ungültige Modellantwort verworfen',
  EMBEDDING_INVALID: 'Ungültige Embeddings',
};

export const MAIL_SKIP_LABELS: Record<MailSkipReason, string> = {
  AUTO_REPLY: 'automatische Antwort',
  BULK: 'Massen-E-Mail',
  OWN_ADDRESS: 'eigene Adresse',
  NO_SENDER: 'ohne Absender',
  DUPLICATE: 'bereits übernommen',
  UNREADABLE: 'nicht lesbar',
};

/** One-line result of a mailbox fetch for the notification. */
export function mailFetchMessage(s: MailFetchSummary): string {
  const parts = [
    s.imported === 0 && s.followUps === 0
      ? 'Keine neuen E-Mails.'
      : s.imported === 0
        ? ''
        : s.imported === 1
          ? '1 E-Mail als Anfrage übernommen.'
          : `${s.imported} E-Mails als Anfragen übernommen.`,
  ];
  if (s.followUps === 1) parts.push(`1 Antwort der Anfrage ${formatReference(s.followUpInquiries[0]!.referenceNumber)} zugeordnet.`);
  else if (s.followUps > 1) parts.push(`${s.followUps} Antworten bestehenden Anfragen zugeordnet.`);
  const skipped = (Object.entries(s.skipped) as [MailSkipReason, number][]).filter(([, n]) => n > 0);
  if (skipped.length) parts.push(`Übersprungen: ${skipped.map(([r, n]) => `${n} ${MAIL_SKIP_LABELS[r]}`).join(', ')}.`);
  if (s.tooLarge) parts.push(`${s.tooLarge} zu große E-Mail(s) bitte im Postfach bearbeiten.`);
  if (s.moreAvailable) parts.push('Weitere ungelesene E-Mails – bitte erneut abrufen.');
  return parts.filter(Boolean).join(' ');
}

export function errorTitle(code: string | null | undefined): string {
  if (!code) return 'Analyse fehlgeschlagen';
  return ERROR_HINTS[code] ?? 'Analyse fehlgeschlagen';
}

export const formatReference = (n: number) => `ANF-${n}`;
