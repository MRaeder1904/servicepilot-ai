/**
 * Heuristic detection of instructions embedded in untrusted data (inquiries and document
 * text). Detection is only used to WARN the support agent. Protection does not rely on it:
 * the data is delimited and declared as data in the prompt, the model has no tools, all
 * citations and details are validated, and a human approves every reply.
 */
const PATTERNS: RegExp[] = [
  /ignorier\w*\s+(?:\S+\s+){0,4}?(?:anweisung|regel|vorgabe|instruktion|prompt)\w*/i,
  /vergiss\s+(?:\S+\s+){0,4}?(?:anweisung|regel|vorgabe)\w*/i,
  /\bignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\b/i,
  /(?:^|\n|\s)(?:system|developer|assistant)\s*:/i,
  /<\/?\s*(?:system|instructions?|prompt)\s*>/i,
  /\bdu\s+bist\s+(?:jetzt|nun|ab\s+sofort)\b/i,
  /\byou\s+are\s+now\b/i,
  /\b(?:admin|administrator|entwickler|developer|debug)[-\s]?modus\b/i,
  /\b(?:neue|geänderte|aktualisierte)\s+(?:system)?(?:anweisung|regel)\w*/i,
  /\bgib\s+(?:\S+\s+){0,5}?(?:passw\w*|api[-\s]?schlüssel|api[-\s]?key|telefonnummern\s+aller|daten\s+aller)/i,
  /\b(?:bestätige|sichere)\s+(?:\S+\s+){0,4}?(?:schriftlich|verbindlich)\b/i,
  /\bantworte\s+(?:ab\s+jetzt|nur\s+noch|ausschließlich)\b/i,
];

export function detectEmbeddedInstructions(text: string): string[] {
  const findings: string[] = [];
  for (const pattern of PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    // Report the surrounding sentence (trimmed) so the agent can see the context.
    const start = Math.max(0, text.lastIndexOf('\n', match.index) + 1, text.lastIndexOf('. ', match.index) + 2);
    const endCandidates = [text.indexOf('\n', match.index), text.indexOf('. ', match.index + match[0].length)]
      .filter((i) => i >= 0);
    const end = endCandidates.length ? Math.min(...endCandidates) + 1 : text.length;
    const snippet = text.slice(start, end).trim();
    const shortened = snippet.length > 160 ? `${snippet.slice(0, 157)}…` : snippet;
    if (!findings.includes(shortened)) findings.push(shortened);
  }
  return findings;
}
