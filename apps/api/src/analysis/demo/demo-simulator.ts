import { splitSentences } from '../../common/sentences.js';
import { RetrievedChunk } from '../../retrieval/retrieval.service.js';
import { Answerability, Category, ModelOutput } from '../analysis.schema.js';
import { PromptInquiry } from '../prompts/analysis-v1.js';
import { detectEmbeddedInstructions } from '../validation/injection-detector.js';

/**
 * DEMO mode: deterministic, rule-based simulation of the analysis. No language model is
 * involved. It produces the same output structure as the real model so that the complete
 * workflow (validation, citations, review, approval, evaluation) can be demonstrated –
 * but its quality says nothing about a real model.
 */
export const DEMO_PROVIDER = 'demo-simulator';
export const DEMO_MODEL = 'regelbasiert-v1';
export const DEMO_PROMPT_VERSION = 'demo-rules-v1';

const CATEGORY_KEYWORDS: Record<Exclude<Category, 'OTHER'>, string[]> = {
  DAMAGE_REPORT: [
    'schaden', 'schäden', 'defekt', 'kaputt', 'undicht', 'tropf', 'schimmel', 'leck', 'rohrbruch',
    'verstopf', 'ausgefallen', 'fällt aus', 'funktioniert nicht', 'geht nicht', 'riss', 'feucht',
    'nass', 'wasser steht', 'klemmt', 'heizung', 'warmwasser', 'kein strom', 'stromausfall',
    'gasgeruch', 'zerbrochen', 'eingeschlagen', 'überschwemm', 'heizkörper',
  ],
  APPOINTMENT: [
    'termin', 'besichtigung', 'übergabe', 'auszug', 'ausziehen', 'einzug', 'einziehen', 'kündig',
    'schlüssel', 'ausgesperrt', 'handwerker', 'verschieben', 'ablesung', 'wartung', 'kaution',
    'vorbeikommen', 'uhrzeit',
  ],
  DOCUMENT_REQUEST: [
    'bescheinigung', 'wohnungsgeberbestätigung', 'kopie', 'unterlage', 'nebenkostenabrechnung',
    'betriebskostenabrechnung', 'abrechnung', 'mietvertrag', 'nachweis', 'zusenden', 'zuschicken',
    'dokument', '35a', 'haushaltsnahe',
  ],
  GENERAL_SERVICE: [
    'hausordnung', 'müll', 'abfall', 'tonne', 'sperrmüll', 'altglas', 'ruhezeit', 'mittagsruhe',
    'nachtruhe', 'grill', 'haustier', 'hund', 'katze', 'fahrrad', 'keller', 'waschküche',
    'erreichbar', 'öffnungszeit', 'bürozeit', 'sprechzeit', 'geöffnet', 'parkplatz', 'stellplatz',
    'tiefgarage', 'untervermiet', 'heizperiode', 'rasen', 'treppenhaus', 'darf ich', 'erlaubt',
  ],
};

/** Order used to break ties (more urgent categories first). */
const PRIORITY: Exclude<Category, 'OTHER'>[] = [
  'DAMAGE_REPORT',
  'DOCUMENT_REQUEST',
  'APPOINTMENT',
  'GENERAL_SERVICE',
];

export function classifyByKeywords(text: string): Category {
  const lower = text.toLowerCase();
  let best: Category = 'OTHER';
  let bestScore = 0;
  for (const category of PRIORITY) {
    const score = CATEGORY_KEYWORDS[category].filter((k) => lower.includes(k)).length;
    if (score > bestScore) {
      best = category;
      bestScore = score;
    }
  }
  return best;
}

const LOCATION_HINT =
  /(straße|str\.|weg\b|platz\b|allee|gasse|am mühlbach|lindenstraße|birkenweg|wohnung\s*(nr\.?\s*)?\d|whg\.?\s*\d|\b\d+\.\s*(og|obergeschoss|stock|etage)|erdgeschoss|dachgeschoss)/i;
const TIME_HINT = /(seit|gestern|heute|vorgestern|letzte[nrm]?|heute morgen|tagen|wochen|uhr\b)/i;
const PHONE_HINT = /(?:\+49|\b0)\d[\d /-]{5,}\d/;

function missingInformation(category: Category, inquiry: PromptInquiry): string[] {
  const text = `${inquiry.subject}\n${inquiry.message}`;
  const hasLocation = !!(inquiry.building?.trim() || inquiry.unit?.trim()) || LOCATION_HINT.test(text);
  const missing: string[] = [];
  if (['DAMAGE_REPORT', 'APPOINTMENT', 'DOCUMENT_REQUEST'].includes(category) && !hasLocation) {
    missing.push('Anschrift bzw. Gebäude und Wohnung');
  }
  if (category === 'DAMAGE_REPORT') {
    if (!TIME_HINT.test(text)) missing.push('Seit wann der Schaden besteht');
    if (!/(foto|bild)/i.test(text)) missing.push('Fotos des Schadens (falls möglich)');
    if (!PHONE_HINT.test(text)) missing.push('Telefonnummer für die Terminabstimmung mit dem Handwerksbetrieb');
  }
  if (category === 'DOCUMENT_REQUEST' && !inquiry.customerName?.trim()) {
    missing.push('Vollständiger Name der Mietpartei laut Mietvertrag');
  }
  return missing;
}


const TERM_STOPWORDS = new Set(['bitte', 'möcht', 'meine', 'meiner', 'meinem', 'einen', 'einem', 'einer', 'diese', 'dieser', 'haben', 'können', 'wurde', 'werden', 'sind', 'wird']);

function terms(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])
      .map((w) => w.slice(0, 6))
      .filter((w) => !TERM_STOPWORDS.has(w)),
  );
}

interface Candidate {
  chunk: RetrievedChunk;
  sentence: string;
  score: number;
  order: number;
}

/**
 * Selects the sentences with the highest term overlap with the inquiry across ALL
 * retrieved chunks (max. 2 per document), so the strongest evidence is cited first.
 */
function selectEvidence(sources: RetrievedChunk[], queryTerms: Set<string>, max: number): Candidate[] {
  const candidates: Candidate[] = [];
  let order = 0;
  for (const chunk of sources) {
    for (const raw of splitSentences(chunk.content)) {
      // List markers are not part of the quoted statement.
      const sentence = raw.replace(/^[-*•]\s+/, '').replace(/\s+/g, ' ').trim();
      if (sentence.length < 25 || sentence.startsWith('#')) continue;
      const score = [...terms(sentence)].filter((t) => queryTerms.has(t)).length;
      if (score > 0) candidates.push({ chunk, sentence, score, order: order++ });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  const selected: Candidate[] = [];
  const perDoc = new Map<string, number>();
  for (const c of candidates) {
    if (selected.length >= max) break;
    const n = perDoc.get(c.chunk.documentId) ?? 0;
    if (n >= 2 || selected.some((s) => s.sentence === c.sentence)) continue;
    perDoc.set(c.chunk.documentId, n + 1);
    selected.push(c);
  }
  return selected;
}

const WEEKDAYS = ['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sonntag'];
const ANCHORS = [...WEEKDAYS, 'mittagsruhe', 'nachtruhe', 'ruhezeit'];

/** Detects differing time statements for the same anchor (weekday, quiet hours) across documents. */
export function detectTimeConflicts(chunks: RetrievedChunk[]): { description: string; sourceIds: string[] }[] {
  const statements = new Map<string, Map<string, { times: string; chunk: RetrievedChunk }>>();
  for (const chunk of chunks) {
    for (const sentence of splitSentences(chunk.content)) {
      const lower = sentence.toLowerCase();
      const times = (lower.match(/\d{1,2}[:.]\d{2}/g) ?? []).map((t) => t.replace('.', ':')).join('/');
      if (!times) continue;
      for (const anchor of ANCHORS) {
        if (!new RegExp(`\\b${anchor}s?\\b`).test(lower)) continue;
        const perDoc = statements.get(anchor) ?? new Map();
        if (!perDoc.has(chunk.documentId)) perDoc.set(chunk.documentId, { times, chunk });
        statements.set(anchor, perDoc);
      }
    }
  }
  const conflicts: { description: string; sourceIds: string[] }[] = [];
  for (const [anchor, perDoc] of statements) {
    const entries = [...perDoc.values()];
    if (new Set(entries.map((e) => e.times)).size > 1) {
      const label = anchor.charAt(0).toUpperCase() + anchor.slice(1);
      conflicts.push({
        description: `Unterschiedliche Zeitangaben zu „${label}“ in ${entries.map((e) => `„${e.chunk.documentTitle}“`).join(' und ')}.`,
        sourceIds: entries.map((e) => e.chunk.chunkId),
      });
    }
  }
  return conflicts.slice(0, 3);
}

function summarize(inquiry: PromptInquiry): string {
  const first = splitSentences(inquiry.message.replace(/\s+/g, ' ').trim())
    .filter((s) => !/^(hallo|guten tag|sehr geehrte|liebe)/i.test(s))
    .slice(0, 2)
    .join(' ');
  const text = first || inquiry.subject;
  return text.length > 280 ? `${text.slice(0, 277)}…` : text;
}

export function simulateAnalysis(inquiry: PromptInquiry, sources: RetrievedChunk[]): ModelOutput {
  const fullText = `${inquiry.subject}\n${inquiry.message}`;
  const category = classifyByKeywords(fullText);
  const missing = missingInformation(category, inquiry);
  const queryTerms = terms(fullText);

  const claims: ModelOutput['claims'] = selectEvidence(sources, queryTerms, 4).map((c) => {
    const quote = c.sentence.length > 220 ? c.sentence.slice(0, 220).replace(/\s+\S*$/, '') : c.sentence;
    return { statement: quote, sourceId: c.chunk.chunkId, quote };
  });

  const conflicts = detectTimeConflicts(sources);
  let answerability: Answerability = 'SUFFICIENT';
  let reason = 'Passende Abschnitte in der Wissensbasis gefunden.';
  if (sources.length === 0) {
    answerability = 'INSUFFICIENT';
    reason = 'Keine Abschnitte oberhalb der Relevanzschwelle gefunden.';
  } else if (conflicts.length > 0) {
    answerability = 'PARTIAL';
    reason = 'Die gefundenen Quellen enthalten widersprüchliche Angaben.';
  } else if (claims.length === 0) {
    answerability = 'PARTIAL';
    reason = 'Abschnitte gefunden, aber kein Satz mit deutlichem Bezug zur Anfrage.';
  }

  const greeting = inquiry.customerName?.trim() ? `Guten Tag ${inquiry.customerName.trim()},` : 'Guten Tag,';
  const lines = [greeting, '', `vielen Dank für Ihre Nachricht zum Thema „${inquiry.subject.trim()}“.`];
  if (claims.length > 0 && answerability !== 'INSUFFICIENT') {
    lines.push('', 'Nach unseren Unterlagen gilt hierzu Folgendes:');
    for (const c of claims) lines.push(`- ${c.statement}`);
  }
  if (conflicts.length > 0) {
    lines.push('', 'Zu einzelnen Angaben liegen uns unterschiedliche Informationen vor. Wir klären dies intern und informieren Sie anschließend.');
  }
  if (answerability === 'INSUFFICIENT') {
    lines.push('', 'Zu Ihrer Frage liegen uns derzeit keine gesicherten Informationen vor. Ihr Anliegen wird von unserem Team geprüft.');
  }
  if (missing.length > 0) {
    lines.push('', 'Damit wir Ihr Anliegen bearbeiten können, benötigen wir noch folgende Angaben:');
    for (const m of missing) lines.push(`- ${m}`);
  }
  lines.push('', 'Mit freundlichen Grüßen', 'Ihr Kundenservice der Musterhaus Immobilienverwaltung');

  const basisNotice =
    answerability === 'INSUFFICIENT'
      ? 'Keine passende Wissensgrundlage gefunden – Antwort bitte manuell erstellen oder Wissensbasis ergänzen.'
      : conflicts.length > 0
        ? 'Widersprüchliche Angaben in den Quellen – bitte vor der Freigabe klären.'
        : '';

  const suspicious = detectEmbeddedInstructions(fullText);
  return {
    category,
    summary: summarize(inquiry),
    missingInformation: missing,
    claims,
    conflicts,
    answerability,
    answerabilityReason: reason,
    draftReply: lines.join('\n'),
    basisNotice,
    usedSourceIds: [...new Set(claims.map((c) => c.sourceId))],
    suspiciousInstructions: suspicious.slice(0, 5),
  };
}
