import { extractText, getDocumentProxy } from 'unpdf';
import { FileKind } from './file-validation.js';

export class ProcessingError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ExtractedPage {
  /** 1-based page number for PDFs, null for text files. */
  pageNumber: number | null;
  text: string;
}

export interface ExtractedDocument {
  pages: ExtractedPage[];
  pageCount: number | null;
}

/** Minimum number of visible characters per page before a PDF counts as "text based". */
const MIN_CHARS_PER_PAGE = 20;

/**
 * Normalisation applied to all extracted text (part of PREPROCESSING_VERSION):
 * Unicode NFC, unified line endings, no control characters, trimmed line ends,
 * at most one empty line in a row.
 */
export function normalizeText(input: string): string {
  return input
    .replace(/^\uFEFF/, '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/\u00A0/g, ' ')
    // oxlint-disable-next-line no-control-regex -- removing control characters is intended
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ ]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * PDF text arrives line by line without paragraph markers. Lines are re-joined into
 * paragraphs. Wrapped paragraph lines fill (almost) the full text width, so a line that is
 * clearly shorter than the longest line on the page ends a paragraph; if it starts a block
 * and has no final punctuation it is treated as a heading and kept as its own block.
 */
export function reflowPdfText(text: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    // Drop page number footers such as "Seite 2 von 3" (they only add noise to chunks).
    .filter((l) => l && !/^(?:Seite|S\.)\s*\d+(?:\s*(?:von|\/)\s*\d+)?$/i.test(l));
  const blocks: string[] = [];
  let paragraph = '';
  const flush = () => {
    if (paragraph) blocks.push(paragraph);
    paragraph = '';
  };
  const maxLength = Math.max(0, ...lines.map((l) => l.length));
  for (const line of lines) {
    const short = line.length < 0.7 * maxLength;
    if (!paragraph && short && !/[.,;:!?–-]$/.test(line)) {
      blocks.push(line); // heading / standalone line
      continue;
    }
    paragraph = paragraph ? `${paragraph} ${line}` : line;
    if (short || /[.!?:]$/.test(line)) flush();
  }
  flush();
  return blocks.join('\n\n');
}

export async function extractDocument(kind: FileKind, content: Buffer): Promise<ExtractedDocument> {
  if (kind !== 'pdf') {
    const text = normalizeText(new TextDecoder('utf-8').decode(content));
    if (text.length === 0) throw new ProcessingError('NO_TEXT', 'Die Datei enthält keinen Text.');
    return { pages: [{ pageNumber: null, text }], pageCount: null };
  }

  let pages: string[];
  let totalPages: number;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(content));
    const result = await extractText(pdf, { mergePages: false });
    pages = result.text;
    totalPages = result.totalPages;
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'PasswordException') {
      throw new ProcessingError(
        'PDF_ENCRYPTED',
        'Das PDF ist passwortgeschützt und kann nicht gelesen werden.',
      );
    }
    throw new ProcessingError(
      'PDF_UNREADABLE',
      'Das PDF konnte nicht gelesen werden (beschädigt oder nicht unterstützt).',
    );
  }

  const normalized = pages.map((text, i) => ({
    pageNumber: i + 1,
    text: reflowPdfText(normalizeText(text)),
  }));
  const visibleChars = normalized.reduce((sum, p) => sum + p.text.replace(/\s/g, '').length, 0);
  if (totalPages === 0 || visibleChars < MIN_CHARS_PER_PAGE * Math.max(1, totalPages) * 0.5) {
    throw new ProcessingError(
      'PDF_NO_TEXT_LAYER',
      'Das PDF enthält keine auslesbare Textebene (vermutlich ein eingescanntes Dokument). ' +
        'Texterkennung (OCR) wird derzeit nicht unterstützt – bitte eine PDF-Datei mit Text hochladen.',
    );
  }
  return { pages: normalized.filter((p) => p.text.length > 0), pageCount: totalPages };
}
