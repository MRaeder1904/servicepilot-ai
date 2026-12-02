import { splitSentences } from './sentences.js';

describe('splitSentences', () => {
  it('does not split at German abbreviations and ordinals', () => {
    expect(splitSentences('Bitte nennen Sie die Wohnung (z. B. Lindenstraße 12, 2. OG links). Danke.')).toEqual([
      'Bitte nennen Sie die Wohnung (z. B. Lindenstraße 12, 2. OG links).',
      'Danke.',
    ]);
  });

  it('keeps list items as separate sentences', () => {
    expect(splitSentences('Notfälle sind:\n- Wasserrohrbruch\n- Stromausfall')).toEqual(['Notfälle sind:', '- Wasserrohrbruch', '- Stromausfall']);
  });
});
