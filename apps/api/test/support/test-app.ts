import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import type { Server } from 'node:http';
import request from 'supertest';
import { EMBEDDING_PROVIDER, EmbeddingProvider, LLM_PROVIDER, LlmProvider } from '../../src/ai/ai.types.js';
import { AppModule } from '../../src/app.module.js';
import { hashPassword } from '../../src/auth/password.js';
import { configureApp } from '../../src/bootstrap.js';
import { AppConfig } from '../../src/config/app-config.js';
import { parseEnv } from '../../src/config/env.schema.js';
import { DB, Database } from '../../src/database/database.module.js';
import { users } from '../../src/database/schema.js';
import { DocumentProcessingService } from '../../src/documents/document-processing.service.js';
import { testEnv } from './test-env.js';

export interface TestAppOptions {
  env?: Record<string, string>;
  llm?: LlmProvider | null;
  embedding?: EmbeddingProvider | null;
}

export interface TestApp {
  app: INestApplication;
  http: Server;
  db: Database;
  config: AppConfig;
  drain: () => Promise<number>;
  close: () => Promise<void>;
}

/** Boots the complete AppModule (real DB, real HTTP pipeline) with optional test providers. */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const config = new AppConfig(parseEnv(testEnv(options.env)));
  let builder = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(AppConfig).useValue(config);
  if ('llm' in options) builder = builder.overrideProvider(LLM_PROVIDER).useValue(options.llm);
  if ('embedding' in options) builder = builder.overrideProvider(EMBEDDING_PROVIDER).useValue(options.embedding);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  return {
    app,
    http: app.getHttpServer() as Server,
    db: app.get<Database>(DB),
    config,
    drain: () => app.get(DocumentProcessingService).drain(),
    close: () => app.close(),
  };
}

export async function resetDatabase(db: Database): Promise<void> {
  await db.execute(sql`
    TRUNCATE users, sessions, documents, document_versions, chunks, embedding_spaces, chunk_embeddings,
             inquiries, inquiry_emails, analysis_runs, analysis_sources, reply_drafts, draft_revisions, approvals,
             feedback, eval_cases, eval_runs, eval_results, audit_events
    RESTART IDENTITY CASCADE
  `);
}

export const PASSWORD = 'Test-Passwort-2026!';

export async function createUser(db: Database, email: string, role: 'SUPPORT' | 'ADMIN') {
  const [user] = await db
    .insert(users)
    .values({ email, displayName: role === 'ADMIN' ? 'Test Admin' : 'Test Support', role, passwordHash: await hashPassword(PASSWORD) })
    .returning();
  return user!;
}

function cookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const match = raw?.find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split(';')[0]!.slice(name.length + 1)) : undefined;
}

/** Authenticated API client that sends the session cookie and the CSRF header like the SPA. */
export class ApiClient {
  constructor(
    private readonly http: Server,
    readonly session: string,
    readonly csrf: string,
  ) {}

  private withAuth(req: request.Test, csrf = true): request.Test {
    req.set('Cookie', `sp_session=${this.session}; sp_csrf=${this.csrf}`);
    return csrf ? req.set('X-CSRF-Token', this.csrf) : req;
  }
  get(url: string) {
    return this.withAuth(request(this.http).get(url), false);
  }
  post(url: string, body?: object) {
    return this.withAuth(request(this.http).post(url)).send(body ?? {});
  }
  put(url: string, body: object) {
    return this.withAuth(request(this.http).put(url)).send(body);
  }
  patch(url: string, body: object) {
    return this.withAuth(request(this.http).patch(url)).send(body);
  }
  postWithoutCsrf(url: string, body?: object) {
    return this.withAuth(request(this.http).post(url), false).send(body ?? {});
  }
  upload(url: string, file: { name: string; content: Buffer }, fields: Record<string, string> = {}) {
    let req = this.withAuth(request(this.http).post(url));
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach('file', file.content, file.name);
  }
}

export async function login(http: Server, email: string, password = PASSWORD): Promise<ApiClient> {
  const pre = await request(http).get('/api/auth/csrf').expect(200);
  const preCsrf = cookie(pre, 'sp_csrf')!;
  const res = await request(http)
    .post('/api/auth/login')
    .set('Cookie', `sp_csrf=${preCsrf}`)
    .set('X-CSRF-Token', preCsrf)
    .send({ email, password })
    .expect(200);
  return new ApiClient(http, cookie(res, 'sp_session')!, cookie(res, 'sp_csrf')!);
}

export { cookie as readCookie };
