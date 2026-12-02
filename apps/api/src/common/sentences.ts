const segmenter = new Intl.Segmenter('de', { granularity: 'sentence' });

/** Common German abbreviations after which Intl.Segmenter wrongly assumes a sentence end. */
const ABBREVIATION_END = /(?:\b(?:z|B|u|a|d|h|o|ä|s|vgl|ggf|bzw|ca|evtl|inkl|zzgl|Nr|Str|Tel|Abs|bspw|usw|etc|Hr|Fr|Dr|S|Z)\.|\b\d{1,3}\.)$/;

/**
 * Splits German text into sentences. Line breaks end a sentence (list items stay separate);
 * fragments ending with an abbreviation ("z.", "B.", "Nr.") or an ordinal ("2.") are merged
 * with the following fragment.
 */
export function splitSentences(text: string): string[] {
  const raw = Array.from(segmenter.segment(text), (s) => s.segment);
  const merged: string[] = [];
  let buffer = '';
  for (const part of raw) {
    buffer += part;
    const trimmed = buffer.trimEnd();
    const endsWithNewline = /\n\s*$/.test(buffer);
    if (!endsWithNewline && ABBREVIATION_END.test(trimmed)) continue;
    merged.push(trimmed.trim());
    buffer = '';
  }
  if (buffer.trim()) merged.push(buffer.trim());
  return merged.filter(Boolean);
}
