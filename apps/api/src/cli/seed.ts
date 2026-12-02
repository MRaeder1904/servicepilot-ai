import { and, desc, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { hashPassword } from '../auth/password.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { runMigrations } from '../database/migrate.js';
import { documents, documentVersions, users } from '../database/schema.js';
import { DocumentProcessingService } from '../documents/document-processing.service.js';
import { KNOWLEDGE_CATEGORIES } from '../documents/documents.schemas.js';
import { DocumentsService } from '../documents/documents.service.js';
import { DatasetService } from '../evaluation/dataset.service.js';
import { createCliContext, runCli } from './context.js';

const manifestSchema = z.object({
  documents: z.array(
    z.object({
      key: z.string(),
      file: z.string(),
      title: z.string(),
      description: z.string(),
      category: z.enum(KNOWLEDGE_CATEGORIES),
    }),
  ),
});

/**
 * Repeatable seed (safe to run on every start):
 * - demo accounts ONLY if DEMO_ACCOUNTS_ENABLED=true (otherwise existing demo accounts are deactivated)
 * - knowledge documents from data/knowledge (new file content => new document version)
 * - evaluation dataset from data/eval/dataset.json
 * - processes all pending document versions
 */
await runCli(async () => {
  if (process.argv.includes('--migrate')) {
    const { loadLocalEnvFile } = await import('../config/load-env.js');
    loadLocalEnvFile();
    await runMigrations(process.env.DATABASE_URL!);
  }
  const app = await createCliContext();
  try {
    const config = app.get(AppConfig);
    const db = app.get<Database>(DB);
    const documentsService = app.get(DocumentsService);

    // 1) Demo accounts
    const demoUsers = [
      { email: 'admin@servicepilot.demo', displayName: 'Demo-Administration', role: 'ADMIN' as const, password: config.env.DEMO_ADMIN_PASSWORD },
      { email: 'support@servicepilot.demo', displayName: 'Demo-Support', role: 'SUPPORT' as const, password: config.env.DEMO_SUPPORT_PASSWORD },
    ];
    if (config.env.DEMO_ACCOUNTS_ENABLED) {
      for (const u of demoUsers) {
        const passwordHash = await hashPassword(u.password);
        await db
          .insert(users)
          .values({ email: u.email, displayName: u.displayName, role: u.role, passwordHash, isDemo: true })
          .onConflictDoUpdate({ target: users.email, set: { passwordHash, role: u.role, active: true, isDemo: true } });
      }
      console.log('Demo-Zugänge angelegt/aktualisiert (DEMO_ACCOUNTS_ENABLED=true).');
    } else {
      const result = await db.update(users).set({ active: false }).where(eq(users.isDemo, true)).returning({ id: users.id });
      console.log(`Demo-Zugänge nicht aktiviert${result.length ? ` – ${result.length} vorhandene Demo-Konten deaktiviert` : ''}.`);
    }

    // 2) Knowledge documents
    const knowledgeDir = path.join(config.dataDir, 'knowledge');
    const manifest = manifestSchema.parse(JSON.parse(readFileSync(path.join(knowledgeDir, 'manifest.json'), 'utf8')));
    for (const entry of manifest.documents) {
      const buffer = readFileSync(path.join(knowledgeDir, entry.file));
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      const [existing] = await db.select().from(documents).where(eq(documents.key, entry.key));
      if (!existing) {
        await documentsService.create(
          { title: entry.title, description: entry.description, category: entry.category },
          { originalName: entry.file, buffer },
          null,
          entry.key,
        );
        console.log(`  + ${entry.title}`);
        continue;
      }
      const [latest] = await db
        .select({ sha256: documentVersions.sha256 })
        .from(documentVersions)
        .where(and(eq(documentVersions.documentId, existing.id)))
        .orderBy(desc(documentVersions.versionNumber))
        .limit(1);
      if (latest?.sha256 !== sha256) {
        await documentsService.addVersion(existing.id, { originalName: entry.file, buffer }, null);
        console.log(`  ~ ${entry.title}: neue Version`);
      }
    }

    // 3) Evaluation dataset
    const count = await app.get(DatasetService).sync();
    console.log(`Evaluationsdatensatz synchronisiert (${count} Fälle).`);

    // 4) Process queued document versions
    const processed = await app.get(DocumentProcessingService).drain();
    console.log(`Dokumentverarbeitung: ${processed} Version(en) verarbeitet.`);
  } finally {
    await app.close();
  }
});
