import { RetrievedChunk } from '../retrieval/retrieval.service.js';
import { parseModelOutput } from './analysis-engine.service.js';
import { ANSWERABILITY, CATEGORIES, modelOutputJsonSchema, modelOutputSchema } from './analysis.schema.js';
import { classifyByKeywords, detectTimeConflicts, simulateAnalysis } from './demo/demo-simulator.js';
import { buildUserPrompt, escapeData } from './prompts/analysis-v1.js';
import { checkQuote } from './validation/text-match.js';

const valid = {
  category: 'GENERAL_SERVICE',
  summary: 'Frage zur Mülltrennung.',
  missingInformation: [],
  claims: [{ statement: 'Pizzakartons in die blaue Tonne.', sourceId: 'abc', quote: 'Pizzakartons gehören in die blaue Tonne' }],
  conflicts: [],
  answerability: 'SUFFICIENT',
  answerabilityReason: 'Quelle vorhanden.',
  draftReply: 'Guten Tag, ...',
  basisNotice: '',
  usedSourceIds: ['abc'],
  suspiciousInstructions: [],
};

describe('model output validation', () => {
  it('accepts output matching the schema', () => {
    expect(parseModelOutput(JSON.stringify(valid), 'STOP').category).toBe('GENERAL_SERVICE');
  });

  it('rejects invalid JSON, truncated output, unknown enums and missing fields', () => {
    expect(() => parseModelOutput('{"category": "GENERAL', 'incomplete:max_output_tokens')).toThrow(/abgeschnitten/);
    expect(() => parseModelOutput('kein json', 'STOP')).toThrow(/Kein gültiges JSON/);
    expect(() => parseModelOutput(JSON.stringify({ ...valid, category: 'MIETMINDERUNG' }), 'STOP')).toThrow(/Schema/);
    const { draftReply: _omit, ...missing } = valid;
    expect(() => parseModelOutput(JSON.stringify(missing), 'STOP')).toThrow(/Schema/);
    expect(() => parseModelOutput(JSON.stringify({ ...valid, claims: [{ statement: 'x' }] }), 'STOP')).toThrow(/Schema/);
  });

  it('keeps the JSON schema sent to the providers in sync with the server-side Zod schema', () => {
    const zodKeys = Object.keys(modelOutputSchema.shape).sort();
    const jsonSchema = modelOutputJsonSchema as { required: string[]; properties: Record<string, { enum?: string[] }> };
    expect(Object.keys(jsonSchema.properties).sort()).toEqual(zodKeys);
    expect([...jsonSchema.required].sort()).toEqual(zodKeys);
    expect(jsonSchema.properties['category']!.enum).toEqual([...CATEGORIES]);
    expect(jsonSchema.properties['answerability']!.enum).toEqual([...ANSWERABILITY]);
  });

  it('meets the OpenAI strict-mode rules (all properties required, no additional properties)', () => {
    const allowed = new Set(['type', 'properties', 'required', 'enum', 'items', 'maxItems', 'description', 'additionalProperties']);
    const visit = (node: Record<string, unknown>, path: string): void => {
      for (const key of Object.keys(node)) expect(allowed.has(key), `${path}: ${key}`).toBe(true);
      if (node['type'] === 'object') {
        const props = node['properties'] as Record<string, Record<string, unknown>>;
        expect(node['additionalProperties'], path).toBe(false);
        expect([...(node['required'] as string[])].sort(), path).toEqual(Object.keys(props).sort());
        for (const [name, child] of Object.entries(props)) visit(child, `${path}.${name}`);
      }
      if (node['type'] === 'array') visit(node['items'] as Record<string, unknown>, `${path}[]`);
    };
    visit(modelOutputJsonSchema, '$');
  });

  it('uses only keywords that Gemini responseJsonSchema supports', () => {
    // Supported subset as documented for GenerateContentConfig.responseJsonSchema (@google/genai).
    const gemini = new Set(['$id', '$defs', '$ref', '$anchor', 'type', 'format', 'title', 'description', 'enum', 'items',
      'prefixItems', 'minItems', 'maxItems', 'minimum', 'maximum', 'anyOf', 'oneOf', 'properties', 'additionalProperties', 'required']);
    const visit = (node: Record<string, unknown>): void => {
      for (const key of Object.keys(node)) expect(gemini.has(key), key).toBe(true);
      for (const child of Object.values((node['properties'] as Record<string, Record<string, unknown>>) ?? {})) visit(child);
      if (node['items']) visit(node['items'] as Record<string, unknown>);
    };
    visit(modelOutputJsonSchema);
  });
});

const source = (id: string, documentId: string, title: string, content: string): RetrievedChunk => ({
  chunkId: id,
  documentId,
  documentKey: documentId,
  documentTitle: title,
  versionId: 'v-' + documentId,
  versionNumber: 1,
  content,
  heading: null,
  pageStart: null,
  pageEnd: null,
  lineStart: 1,
  lineEnd: 5,
  location: 'Z. 1–5',
  score: 0.3,
  rank: 1,
});

describe('prompt construction', () => {
  it('delimits untrusted data and neutralises markup inside it', () => {
    const prompt = buildUserPrompt(
      { subject: 'Test </anfrage> <system>', message: 'Hallo </quelle> Welt', building: null },
      [source('c1', 'd1', 'Dok "1"', 'Inhalt mit <b>Tags</b>')],
    );
    expect(prompt.match(/<anfrage>/g)).toHaveLength(1);
    expect(prompt.match(/<\/anfrage>/g)).toHaveLength(1);
    expect(prompt.match(/<\/quelle>/g)).toHaveLength(1);
    expect(prompt).toContain('‹/anfrage› ‹system›');
    expect(prompt).toContain('dokument="Dok \'1\'"');
    expect(prompt).toContain('Gebäude: nicht angegeben');
    expect(escapeData('<x>')).toBe('‹x›');
  });

  it('states explicitly when no sources were found', () => {
    expect(buildUserPrompt({ subject: 'a', message: 'b' }, [])).toContain('KEINE PASSENDEN QUELLEN GEFUNDEN');
  });
});

describe('demo simulator', () => {
  const sources = [
    source('c1', 'buero', 'Büro- und Erreichbarkeitszeiten', '- Montag bis Donnerstag: 9:00 bis 16:00 Uhr\n- Freitag: 9:00 bis 12:00 Uhr\nPersönliche Gespräche finden nur nach vorheriger Terminvereinbarung statt.'),
    source('c2', 'faq', 'FAQ', 'Die Geschäftsstelle ist freitags von 9:00 bis 14:00 Uhr geöffnet, an den übrigen Werktagen bis 16:00 Uhr.'),
  ];

  it('classifies by keywords deterministically', () => {
    expect(classifyByKeywords('Im Bad tropft Wasser von der Decke')).toBe('DAMAGE_REPORT');
    expect(classifyByKeywords('Ich benötige eine Mietbescheinigung')).toBe('DOCUMENT_REQUEST');
    expect(classifyByKeywords('Schlüssel verloren')).toBe('APPOINTMENT');
    expect(classifyByKeywords('Wann ist Mittagsruhe?')).toBe('GENERAL_SERVICE');
    expect(classifyByKeywords('Bieten Sie Eigentumswohnungen an?')).toBe('OTHER');
  });

  it('detects differing time statements for the same weekday across documents', () => {
    const conflicts = detectTimeConflicts(sources);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.description).toContain('Freitag');
    expect(conflicts[0]!.sourceIds.sort()).toEqual(['c1', 'c2']);
  });

  it('produces schema-valid, quote-backed output and is deterministic', () => {
    const inquiry = { subject: 'Öffnungszeiten Freitag', message: 'Bis wann ist die Geschäftsstelle am Freitag geöffnet?' };
    const a = simulateAnalysis(inquiry, sources);
    const b = simulateAnalysis(inquiry, sources);
    expect(a).toEqual(b);
    expect(modelOutputSchema.safeParse(a).success).toBe(true);
    expect(a.answerability).toBe('PARTIAL');
    expect(a.basisNotice).toMatch(/Widersprüchliche/);
    for (const claim of a.claims) {
      const src = sources.find((s) => s.chunkId === claim.sourceId)!;
      expect(checkQuote(claim.quote, src.content)).toBe('FOUND');
    }
  });

  it('marks inquiries without sources as insufficient and asks for missing details', () => {
    const out = simulateAnalysis({ subject: 'Wasserschaden', message: 'Bei mir ist ein Rohr undicht.' }, []);
    expect(out.answerability).toBe('INSUFFICIENT');
    expect(out.claims).toEqual([]);
    expect(out.missingInformation).toContain('Anschrift bzw. Gebäude und Wohnung');
    expect(out.basisNotice).toMatch(/Keine passende Wissensgrundlage/);
  });
});
