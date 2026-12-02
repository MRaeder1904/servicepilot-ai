import { readFileSync } from 'node:fs';
import path from 'node:path';
import { extractDocument, normalizeText, ProcessingError, reflowPdfText } from './extraction.js';
import { detectFile } from './file-validation.js';

const repoRoot = path.resolve(import.meta.dirname, '../../../../..');
const samplePdf = readFileSync(path.join(repoRoot, 'data/knowledge/einzug-auszug.pdf'));
const scanPdf = readFileSync(path.join(repoRoot, 'apps/api/test/fixtures/scan-ohne-text.pdf'));

describe('extractDocument', () => {
  it('extracts PDF text per page and keeps page numbers', async () => {
    const result = await extractDocument('pdf', samplePdf);
    expect(result.pageCount).toBe(3);
    expect(result.pages.map((p) => p.pageNumber)).toEqual([1, 2, 3]);
    expect(result.pages[0]!.text).toContain('Wohnungsgeberbestätigung');
    expect(result.pages[2]!.text).toContain('innerhalb von sechs Monaten');
    // footers are removed, sentences are not broken by PDF line wraps
    expect(result.pages[0]!.text).not.toMatch(/Seite \d von \d/);
    expect(result.pages[0]!.text).toContain('vereinbarten Termin statt.');
  });

  it('rejects PDFs without a text layer with an understandable message', async () => {
    await expect(extractDocument('pdf', scanPdf)).rejects.toMatchObject({
      code: 'PDF_NO_TEXT_LAYER',
    });
    await expect(extractDocument('pdf', scanPdf)).rejects.toBeInstanceOf(ProcessingError);
  });

  it('decodes and normalises text files', async () => {
    const result = await extractDocument('text', Buffer.from('\uFEFFZeile 1\r\nZeile 2\t \n\n\n\nZeile 3', 'utf8'));
    expect(result.pages).toEqual([{ pageNumber: null, text: 'Zeile 1\nZeile 2\n\nZeile 3' }]);
  });

  it('reflows PDF lines into paragraphs and keeps short headings separate', () => {
    expect(reflowPdfText('1. Einzug\nDie Übergabe findet zu einem\nTermin statt.\nSeite 1 von 3')).toBe(
      '1. Einzug\n\nDie Übergabe findet zu einem Termin statt.',
    );
  });

  it('normalises unicode and control characters', () => {
    expect(normalizeText('a\u0000b  \nc\u00A0d')).toBe('ab\nc d');
  });
});

describe('detectFile', () => {
  it('accepts real PDF, Markdown and text content', () => {
    expect(detectFile('a.pdf', samplePdf).kind).toBe('pdf');
    expect(detectFile('a.md', Buffer.from('# Titel')).kind).toBe('markdown');
    expect(detectFile('A.TXT', Buffer.from('Hallo Welt')).kind).toBe('text');
  });

  it('checks the actual content, not only the extension', () => {
    expect(() => detectFile('fake.pdf', Buffer.from('kein PDF'))).toThrow(/kein gültiges PDF/);
    expect(() => detectFile('fake.txt', samplePdf)).toThrow(/Binärdaten/);
    expect(() => detectFile('bild.md', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]))).toThrow(/Binärdaten/);
    expect(() => detectFile('latin1.txt', Buffer.from([0x47, 0x72, 0xfc, 0xdf, 0x65]))).toThrow(/UTF-8/);
  });

  it('rejects unsupported types and empty files', () => {
    expect(() => detectFile('tabelle.xlsx', Buffer.from('x'))).toThrow(/Nicht unterstützter Dateityp/);
    expect(() => detectFile('leer.txt', Buffer.alloc(0))).toThrow(/leer/);
  });
});
