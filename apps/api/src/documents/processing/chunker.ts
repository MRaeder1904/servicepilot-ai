import { splitSentences } from '../../common/sentences.js';
import { ExtractedPage } from './extraction.js';
import { FileKind } from './file-validation.js';

export interface ChunkingOptions {
  /** Target maximum characters per chunk. */
  size: number;
  /** Maximum characters carried over from the previous chunk (whole sentences, same section only). */
  overlap: number;
}

export interface ChunkDraft {
  chunkIndex: number;
  content: string;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  lineStart: number | null;
  lineEnd: number | null;
  charCount: number;
}

/** Sections shorter than this are merged into the following section (e.g. "Stand: …" preambles). */
export const MIN_SECTION_CHARS = 150;

/** Smallest piece of text that is packed into chunks; keeps its source location. */
interface Unit {
  text: string;
  page: number | null;
  lineStart: number | null;
  lineEnd: number | null;
  heading: string | null;
  block: number;
  isHeading: boolean;
  /** Markdown headings and PDF page starts begin a new section; chunks never span sections. */
  sectionStart: boolean;
}

interface Block {
  lines: string[];
  page: number | null;
  lineStart: number | null;
  lineEnd: number | null;
  heading: string | null;
  isHeading: boolean;
  sectionStart: boolean;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;

function hardSplit(text: string, size: number): string[] {
  const parts: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/)) {
    if (current && current.length + 1 + word.length > size) {
      parts.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** Splits pages into paragraph blocks and tracks Markdown heading paths and line numbers. */
function toBlocks(pages: ExtractedPage[], kind: FileKind): Block[] {
  const blocks: Block[] = [];
  const headingStack: string[] = [];
  let globalLine = 0;

  for (const page of pages) {
    let current: Block | null = null;
    let firstOnPage = true;
    const push = (block: Block) => {
      // For PDFs every page starts a new section, so chunks map to exact page numbers.
      block.sectionStart = block.sectionStart || (kind === 'pdf' && firstOnPage);
      firstOnPage = false;
      blocks.push(block);
    };
    const flush = () => {
      if (current && current.lines.length > 0) push(current);
      current = null;
    };
    for (const rawLine of page.text.split('\n')) {
      globalLine++;
      // Line numbers are meaningful for text files; PDFs are located by page number.
      const lineNo = kind === 'pdf' ? null : globalLine;
      const line = rawLine.trim();
      if (line === '') {
        flush();
        continue;
      }
      const heading = kind === 'markdown' ? HEADING.exec(line) : null;
      if (heading) {
        flush();
        const level = heading[1]!.length;
        headingStack.length = level - 1;
        headingStack[level - 1] = heading[2]!;
        push({
          lines: [line],
          page: page.pageNumber,
          lineStart: lineNo,
          lineEnd: lineNo,
          heading: headingStack.filter(Boolean).join(' > '),
          isHeading: true,
          sectionStart: true,
        });
        continue;
      }
      const target: Block = (current ??= {
        lines: [],
        page: page.pageNumber,
        lineStart: lineNo,
        lineEnd: lineNo,
        heading: headingStack.filter(Boolean).join(' > ') || null,
        isHeading: false,
        sectionStart: false,
      });
      target.lines.push(line);
      target.lineEnd = lineNo;
    }
    flush();
  }
  return blocks;
}

function toUnits(blocks: Block[], size: number): Unit[] {
  const units: Unit[] = [];
  blocks.forEach((block, blockIndex) => {
    const text = block.lines.join('\n');
    const base = {
      page: block.page,
      lineStart: block.lineStart,
      lineEnd: block.lineEnd,
      heading: block.heading,
      block: blockIndex,
      isHeading: block.isHeading,
    };
    if (text.length <= size) {
      units.push({ ...base, text, sectionStart: block.sectionStart });
      return;
    }
    let first = true;
    for (const sentence of splitSentences(text)) {
      const pieces = sentence.length <= size ? [sentence] : hardSplit(sentence, size);
      for (const piece of pieces) {
        units.push({ ...base, text: piece, sectionStart: first && block.sectionStart });
        first = false;
      }
    }
  });
  return units;
}

function joinUnits(units: Unit[]): string {
  let out = '';
  units.forEach((u, i) => {
    if (i === 0) out = u.text;
    else out += (units[i - 1]!.block === u.block ? ' ' : '\n\n') + u.text;
  });
  return out;
}

function minOf(values: (number | null)[]): number | null {
  const nums = values.filter((v): v is number => v !== null);
  return nums.length ? Math.min(...nums) : null;
}

function maxOf(values: (number | null)[]): number | null {
  const nums = values.filter((v): v is number => v !== null);
  return nums.length ? Math.max(...nums) : null;
}

/** Trailing whole sentences (≤ overlap chars) of a finished chunk, used to prefix the next one. */
function overlapTail(units: Unit[], overlap: number): Unit[] {
  if (overlap <= 0) return [];
  const tail: Unit[] = [];
  let length = 0;
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i]!;
    if (unit.isHeading) break;
    if (length + unit.text.length <= overlap) {
      tail.unshift({ ...unit, sectionStart: false });
      length += unit.text.length + 1;
      continue;
    }
    // Unit too long: take its trailing sentences that still fit, then stop.
    const sentences = splitSentences(unit.text);
    const kept: string[] = [];
    for (let s = sentences.length - 1; s >= 0; s--) {
      if (length + sentences[s]!.length + 1 > overlap) break;
      kept.unshift(sentences[s]!);
      length += sentences[s]!.length + 1;
    }
    if (kept.length > 0) tail.unshift({ ...unit, text: kept.join(' '), sectionStart: false });
    break;
  }
  return tail;
}

/**
 * Structure-aware chunking (part of PREPROCESSING_VERSION):
 * - Markdown headings and PDF pages start a new section; chunks never span two sections and
 *   overlap is never carried across a section boundary. Very short sections (< MIN_SECTION_CHARS,
 *   e.g. a title with a "Stand:" line) are merged into the next section.
 * - Paragraphs are kept whole when possible; long paragraphs are split by sentence.
 * - Overlap consists of whole trailing sentences of the previous chunk.
 * - Each chunk keeps its page range (PDF) or line range (TXT/MD) and heading path.
 */
export function chunkDocument(pages: ExtractedPage[], kind: FileKind, options: ChunkingOptions): ChunkDraft[] {
  const units = toUnits(toBlocks(pages, kind), options.size);
  const result: ChunkDraft[] = [];
  let current: Unit[] = [];
  let fresh = 0; // units in `current` that are not overlap carry-over

  const emit = () => {
    if (fresh === 0 || current.every((u) => u.isHeading)) return;
    const content = joinUnits(current);
    // Heading of the section the chunk's content belongs to (last content unit; a merged
    // preamble therefore gets the heading of the section it was merged into).
    const anchor = [...current].reverse().find((u) => !u.isHeading) ?? current[current.length - 1]!;
    result.push({
      chunkIndex: result.length,
      content,
      heading: anchor.heading,
      pageStart: minOf(current.map((u) => u.page)),
      pageEnd: maxOf(current.map((u) => u.page)),
      lineStart: minOf(current.map((u) => u.lineStart)),
      lineEnd: maxOf(current.map((u) => u.lineEnd)),
      charCount: content.length,
    });
  };

  for (const unit of units) {
    const currentLength = joinUnits(current).length;
    const contentLength = joinUnits(current.filter((u) => !u.isHeading)).length;
    if (unit.sectionStart && current.length > 0 && contentLength >= MIN_SECTION_CHARS) {
      emit();
      current = [];
      fresh = 0;
    } else if (fresh > 0 && contentLength > 0 && currentLength + 2 + unit.text.length > options.size) {
      emit();
      current = overlapTail(current, options.overlap);
      fresh = 0;
    }
    current.push(unit);
    fresh++;
  }
  emit();
  return result;
}
