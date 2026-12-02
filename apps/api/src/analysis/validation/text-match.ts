/** Normalisation used to compare quotes with source text (tolerates typography, case, spacing). */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/‹/g, '<')
    .replace(/›/g, '>')
    .replace(/[„“”«»"]/g, '"')
    .replace(/[‚‘’`´']/g, "'")
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export const MIN_QUOTE_LENGTH = 12;

export type QuoteCheck = 'FOUND' | 'NOT_FOUND' | 'TOO_SHORT';

/**
 * Checks that a quote literally occurs in the source text. Omissions marked with "…" or
 * "..." are allowed: all fragments must then occur in order. Surrounding quotation marks
 * are ignored. Very short quotes are rejected because they prove nothing.
 */
export function checkQuote(quote: string, sourceText: string): QuoteCheck {
  const source = normalizeForMatch(sourceText);
  const fragments = normalizeForMatch(quote)
    .split(/\s*(?:\[\s*(?:\.\.\.|…)\s*\]|\.\.\.|…)\s*/)
    .map((f) => f.replace(/^["']+|["']+$/g, '').trim())
    .filter((f) => f.length > 0);
  const totalLength = fragments.reduce((sum, f) => sum + f.length, 0);
  if (totalLength < MIN_QUOTE_LENGTH) return 'TOO_SHORT';

  let position = 0;
  for (const fragment of fragments) {
    const index = source.indexOf(fragment, position);
    if (index < 0) return 'NOT_FOUND';
    position = index + fragment.length;
  }
  return 'FOUND';
}
