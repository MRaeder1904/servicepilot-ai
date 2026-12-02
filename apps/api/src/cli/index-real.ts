import { EmbeddingIndexService } from '../ai/embedding-index.service.js';
import { createCliContext, runCli } from './context.js';

/**
 * Creates missing embeddings for all READY document versions in the embedding space of the
 * configured embedding model (AI_PROVIDER). Idempotent; run after switching to AI_MODE=real or
 * after changing the provider, embedding model or dimensions. (The API server does the same
 * automatically at startup in REAL mode.)
 */
await runCli(async () => {
  const app = await createCliContext({ AI_MODE: 'real' });
  try {
    const index = app.get(EmbeddingIndexService);
    const space = await index.currentSpace();
    console.log(`Embedding-Raum: ${space!.provider}/${space!.model}, ${space!.dimension} Dimensionen, ${space!.preprocessingVersion}, ${space!.inputFormatVersion}`);
    const result = await index.indexMissing((done, total) => console.log(`  ${done}/${total} Abschnitte indexiert`));
    const coverage = await index.coverage();
    console.log(`Fertig: ${result.indexed} neu indexiert. Durchsuchbare Abschnitte mit Embedding: ${coverage.embeddedChunks}/${coverage.searchableChunks}.`);
  } finally {
    await app.close();
  }
});
