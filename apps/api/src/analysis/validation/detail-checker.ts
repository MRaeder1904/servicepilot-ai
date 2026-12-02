import { AnalysisWarning } from './warnings.js';

/**
 * Heuristic guard against invented specifics in a draft: phone numbers, e-mail and web
 * addresses, dates, times, deadlines/durations, amounts, percentages and named persons
 * must also appear in the inquiry or in one of the context chunks. This is a lexical
 * check – it catches fabricated details, but it does not prove that a supported detail
 * is used correctly.
 */
interface DetailKind {
  label: string;
  pattern: RegExp;
  key: (match: string) => string;
  /** Also accept the surnames of the known persons (e.g. the customer) for this kind. */
  acceptsKnownPersons?: boolean;
}

const NUMBER_WORDS: Record<string, string> = {
  ein: '1', eine: '1', einem: '1', einen: '1', einer: '1', zwei: '2', drei: '3', vier: '4',
  fünf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9', zehn: '10', elf: '11',
  zwölf: '12', vierzehn: '14', zwanzig: '20', dreißig: '30',
};

const unitStem = (unit: string): string => {
  const u = unit.toLowerCase();
  if (u.startsWith('werktag')) return 'werktag';
  if (u.startsWith('arbeitstag')) return 'werktag';
  if (u.startsWith('tag')) return 'tag';
  if (u.startsWith('stunde')) return 'stunde';
  if (u.startsWith('woche')) return 'woche';
  if (u.startsWith('monat')) return 'monat';
  return u;
};

const digits = (s: string) => s.replace(/\D/g, '');

const KINDS: DetailKind[] = [
  {
    label: 'Telefonnummer',
    pattern: /(?:\+49|\b0)\d[\d /-]{5,}\d/g,
    key: (m) => digits(m.replace(/^\+49/, '0')),
  },
  {
    label: 'E-Mail-Adresse',
    pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
    key: (m) => m.toLowerCase(),
  },
  {
    label: 'Internetadresse',
    pattern: /\b(?:https?:\/\/|www\.)[^\s)]+|\b[\w-]+(?:\.[\w-]+)*\.example\b[^\s)]*/gi,
    key: (m) => m.toLowerCase().replace(/^https?:\/\//, '').replace(/[.,;:]+$/, ''),
  },
  {
    label: 'Datum',
    pattern: /\b\d{1,2}\.\s?\d{1,2}\.(?:\s?\d{2,4})?/g,
    key: (m) => {
      const [d, mo, y] = m.replace(/\s/g, '').split('.');
      return `${Number(d)}.${Number(mo)}.${y ? y.slice(-2) : ''}`;
    },
  },
  {
    label: 'Uhrzeit',
    pattern: /\b\d{1,2}(?:[:.]\d{2})?\s?Uhr\b|\b\d{1,2}[:]\d{2}\b/g,
    key: (m) => {
      const [h, min] = m.replace(/\s?Uhr/, '').split(/[:.]/);
      return `${Number(h)}:${min ?? '00'}`;
    },
  },
  {
    label: 'Frist/Dauer',
    pattern:
      /\b(\d+|ein(?:e[mnr]?)?|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|vierzehn|zwanzig|dreißig)\s+(Werktag(?:e|en)?|Arbeitstag(?:e|en)?|Tag(?:e|en)?|Stunde(?:n)?|Woche(?:n)?|Monat(?:e|en)?)\b/gi,
    key: (m) => {
      const [n, unit] = m.toLowerCase().split(/\s+/);
      return `${NUMBER_WORDS[n!] ?? n}-${unitStem(unit!)}`;
    },
  },
  {
    label: 'Betrag',
    pattern: /\b\d+(?:[.,]\d+)?\s?(?:€|Euro|EUR)/g,
    key: (m) => digits(m),
  },
  {
    label: 'Prozentangabe',
    pattern: /\b\d+(?:[.,]\d+)?\s?(?:%|Prozent)/g,
    key: (m) => digits(m),
  },
  {
    label: 'Ansprechpartner',
    pattern: /\b(?:Herr|Herrn|Frau)\s+[A-ZÄÖÜ][a-zäöüß]+(?:-[A-ZÄÖÜ][a-zäöüß]+)?/g,
    // Compared by surname only: "Frau Beispiel" is backed by the customer "Jana Beispiel".
    // Whether the salutation fits the person is not checked.
    key: (m) => m.replace(/^(?:Herrn?|Frau)\s+/, '').toLowerCase(),
    acceptsKnownPersons: true,
  },
];

const COMMITMENT = /\b(garantier\w*|zusicher\w*|sichern\s+(?:wir\s+)?Ihnen\s+zu|übernehmen\s+(?:wir\s+)?(?:selbstverständlich\s+)?die\s+(?:gesamten\s+)?Kosten|erstatten\s+(?:wir\s+)?Ihnen|gewähren\s+(?:wir\s+)?Ihnen|Mietminderung\s+(?:von|in\s+Höhe))/gi;

/** Last word of a full name ("Jana Beispiel" → "beispiel"), or null for an empty name. */
const surnameKey = (name: string): string | null => name.trim().split(/\s+/).pop()?.toLowerCase() || null;

/**
 * @param knownPersons Full names known from the inquiry's structured fields (the customer).
 *   A salutation with one of their surnames counts as supported.
 */
export function findUnsupportedDetails(draft: string, evidence: string[], knownPersons: string[] = []): AnalysisWarning[] {
  const evidenceText = evidence.join('\n');
  const warnings: AnalysisWarning[] = [];
  const seen = new Set<string>();
  const knownSurnames = knownPersons.map(surnameKey).filter((s): s is string => s !== null);

  for (const kind of KINDS) {
    const supported = new Set(Array.from(evidenceText.matchAll(kind.pattern), (m) => kind.key(m[0])));
    if (kind.acceptsKnownPersons) for (const s of knownSurnames) supported.add(s);
    for (const match of draft.matchAll(kind.pattern)) {
      const key = kind.key(match[0]);
      const id = `${kind.label}:${key}`;
      if (supported.has(key) || seen.has(id)) continue;
      seen.add(id);
      warnings.push({
        code: 'UNSUPPORTED_DETAIL',
        severity: 'warning',
        message: `Nicht durch Quellen oder Anfrage belegt (${kind.label}): „${match[0].trim()}“`,
      });
    }
  }

  const evidenceLower = evidenceText.toLowerCase();
  for (const match of draft.matchAll(COMMITMENT)) {
    const phrase = match[0];
    if (evidenceLower.includes(phrase.toLowerCase())) continue;
    warnings.push({
      code: 'POSSIBLE_COMMITMENT',
      severity: 'warning',
      message: `Mögliche Zusage ohne Quellengrundlage – bitte prüfen: „${phrase}“`,
    });
  }
  return warnings;
}
