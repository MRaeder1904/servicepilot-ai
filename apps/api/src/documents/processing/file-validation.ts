import { HttpStatus } from '@nestjs/common';
import path from 'node:path';
import { AppError } from '../../common/errors.js';

export type FileKind = 'pdf' | 'markdown' | 'text';

export interface DetectedFile {
  kind: FileKind;
  mimeType: string;
  extension: string;
}

const EXTENSIONS: Record<string, FileKind> = {
  '.pdf': 'pdf',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.txt': 'text',
};

const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  markdown: 'text/markdown',
  text: 'text/plain',
};

/** Magic numbers of common binary formats that must never be accepted as text. */
const BINARY_SIGNATURES: Buffer[] = [
  Buffer.from('%PDF-'),
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), // ZIP / DOCX / XLSX
  Buffer.from([0x89, 0x50, 0x4e, 0x47]), // PNG
  Buffer.from([0xff, 0xd8, 0xff]), // JPEG
  Buffer.from('GIF8'),
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), // legacy MS Office
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]), // ELF
  Buffer.from('MZ'), // Windows executable
];

const invalid = (code: string, message: string) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);

/**
 * Validates an upload by file extension AND actual content. The client-supplied
 * MIME type is ignored because it cannot be trusted.
 */
export function detectFile(fileName: string, content: Buffer): DetectedFile {
  const extension = path.extname(fileName).toLowerCase();
  const kind = EXTENSIONS[extension];
  if (!kind) {
    throw invalid(
      'UNSUPPORTED_FILE_TYPE',
      'Nicht unterstützter Dateityp. Erlaubt sind PDF, TXT und Markdown (.md).',
    );
  }
  if (content.length === 0) throw invalid('FILE_EMPTY', 'Die Datei ist leer.');

  if (kind === 'pdf') {
    // The PDF header must appear within the first 1024 bytes (PDF 1.7, §7.5.2).
    if (!content.subarray(0, 1024).includes('%PDF-')) {
      throw invalid(
        'FILE_CONTENT_MISMATCH',
        'Der Dateiinhalt ist kein gültiges PDF, obwohl die Endung .pdf lautet.',
      );
    }
    return { kind, mimeType: MIME.pdf, extension };
  }

  if (BINARY_SIGNATURES.some((sig) => content.subarray(0, sig.length).equals(sig))) {
    throw invalid(
      'FILE_CONTENT_MISMATCH',
      'Die Datei enthält Binärdaten und ist keine Textdatei.',
    );
  }
  if (content.includes(0)) {
    throw invalid('FILE_CONTENT_MISMATCH', 'Die Datei enthält Binärdaten (NUL-Bytes).');
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw invalid(
      'FILE_ENCODING_INVALID',
      'Die Textdatei ist nicht UTF-8-kodiert. Bitte als UTF-8 speichern und erneut hochladen.',
    );
  }
  return { kind, mimeType: MIME[kind], extension };
}

export function kindFromMime(mimeType: string): FileKind {
  if (mimeType === MIME.pdf) return 'pdf';
  if (mimeType === MIME.markdown) return 'markdown';
  return 'text';
}
