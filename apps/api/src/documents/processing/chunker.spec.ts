import { chunkDocument, MIN_SECTION_CHARS } from './chunker.js';

const opts = { size: 300, overlap: 80 };

describe('chunkDocument', () => {
  it('keeps the Markdown heading path and line numbers and never spans two sections', () => {
    const md = [
      '# Hausordnung',
      '',
      'Stand: 01.03.2026',
      '',
      '## Ruhezeiten',
      '',
      'Nachtruhe gilt täglich von 22:00 bis 6:00 Uhr. Mittagsruhe gilt von 13:00 bis 15:00 Uhr. An Sonn- und Feiertagen gilt ganztägig Ruhe.',
      '',
      '## Grillen',
      '',
      'Auf Balkonen ist ausschließlich das Grillen mit Elektrogrills erlaubt. Holzkohlegrills sind dort nicht gestattet, Gasgrills ebenfalls nicht.',
    ].join('\n');
    const chunks = chunkDocument([{ pageNumber: null, text: md }], 'markdown', opts);

    expect(chunks).toHaveLength(2);
    // The short preamble ("# Hausordnung / Stand") is merged into the first real section.
    expect(chunks[0]!.content).toContain('Stand: 01.03.2026');
    expect(chunks[0]!.content).toContain('Nachtruhe');
    expect(chunks[0]!.heading).toBe('Hausordnung > Ruhezeiten');
    expect(chunks[0]!.lineStart).toBe(1);
    expect(chunks[0]!.lineEnd).toBe(7);
    expect(chunks[1]!.heading).toBe('Hausordnung > Grillen');
    expect(chunks[1]!.content).not.toContain('Nachtruhe');
    expect(chunks[1]!.lineStart).toBe(9);
    expect(chunks[1]!.lineEnd).toBe(11);
    expect(chunks.map((c) => c.chunkIndex)).toEqual([0, 1]);
  });

  it('splits long sections by sentence, respects the size and overlaps with whole sentences', () => {
    const sentences = Array.from({ length: 12 }, (_, i) => `Satz Nummer ${i + 1} beschreibt eine Regel der Hausordnung ausführlich.`);
    const chunks = chunkDocument([{ pageNumber: null, text: sentences.join(' ') }], 'text', opts);

    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.charCount).toBeLessThanOrEqual(opts.size);
    for (let i = 1; i < chunks.length; i++) {
      // overlap starts at a sentence boundary
      expect(chunks[i]!.content).toMatch(/^Satz Nummer \d+/);
      const firstSentence = chunks[i]!.content.split('.')[0]!;
      expect(chunks[i - 1]!.content).toContain(firstSentence);
    }
    // every sentence is contained in at least one chunk
    for (const s of sentences) expect(chunks.some((c) => c.content.includes(s))).toBe(true);
  });

  it('maps PDF chunks to exact page numbers (pages start new sections)', () => {
    const pages = [
      { pageNumber: 1, text: 'Erste Seite. ' + 'Inhalt der ersten Seite. '.repeat(8) },
      { pageNumber: 2, text: 'Zweite Seite. ' + 'Inhalt der zweiten Seite. '.repeat(8) },
    ];
    const chunks = chunkDocument(pages, 'pdf', { size: 900, overlap: 150 });
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ pageStart: 1, pageEnd: 1, lineStart: null });
    expect(chunks[1]).toMatchObject({ pageStart: 2, pageEnd: 2 });
    expect(chunks[1]!.content).not.toContain('ersten Seite');
  });

  it('does not emit heading-only chunks', () => {
    const md = '# Titel\n\n## Abschnitt\n\n' + 'Text '.repeat(MIN_SECTION_CHARS / 4);
    const chunks = chunkDocument([{ pageNumber: null, text: md }], 'markdown', opts);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content.startsWith('# Titel')).toBe(true);
  });
});
