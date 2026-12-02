import request from 'supertest';
import { createTestApp, createUser, login, readCookie, resetDatabase, TestApp } from '../support/test-app.js';

describe('Authentication, CSRF and server-side role checks', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.db);
    await createUser(t.db, 'support@test.example', 'SUPPORT');
    await createUser(t.db, 'admin@test.example', 'ADMIN');
  });
  afterAll(() => t.close());

  it('logs in with HttpOnly session cookie and returns the user', async () => {
    const pre = await request(t.http).get('/api/auth/csrf');
    const csrf = readCookie(pre, 'sp_csrf')!;
    const res = await request(t.http)
      .post('/api/auth/login')
      .set('Cookie', `sp_csrf=${csrf}`)
      .set('X-CSRF-Token', csrf)
      .send({ email: 'SUPPORT@test.example', password: 'Test-Passwort-2026!' })
      .expect(200);
    expect(res.body).toMatchObject({ email: 'support@test.example', role: 'SUPPORT' });
    const setCookie = (res.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(setCookie).toMatch(/sp_session=[^;]+;.*HttpOnly/);
    expect(setCookie).toMatch(/sp_session=[^;]+;.*SameSite=Lax/);
    expect(setCookie).toMatch(/sp_csrf=[^;]+;(?!.*HttpOnly)/);
  });

  it('rejects wrong passwords and unknown users with the same generic error', async () => {
    const pre = await request(t.http).get('/api/auth/csrf');
    const csrf = readCookie(pre, 'sp_csrf')!;
    for (const email of ['support@test.example', 'nobody@test.example']) {
      const res = await request(t.http)
        .post('/api/auth/login')
        .set('Cookie', `sp_csrf=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({ email, password: 'falsch-falsch' })
        .expect(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    }
  });

  it('requires a session for protected routes', async () => {
    const res = await request(t.http).get('/api/inquiries').expect(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it('rejects state-changing requests without a valid CSRF token', async () => {
    const client = await login(t.http, 'support@test.example');
    const noHeader = await client.postWithoutCsrf('/api/inquiries', { subject: 'Test', message: 'Eine Testnachricht.' }).expect(403);
    expect(noHeader.body.code).toBe('CSRF_INVALID');
    // A token that matches the cookie but is not bound to the session is rejected, too.
    await request(t.http)
      .post('/api/inquiries')
      .set('Cookie', `sp_session=${client.session}; sp_csrf=forged`)
      .set('X-CSRF-Token', 'forged')
      .send({ subject: 'Test', message: 'Eine Testnachricht.' })
      .expect(403);
    await client.post('/api/inquiries', { subject: 'Test', message: 'Eine Testnachricht.' }).expect(201);
  });

  it('denies admin functions to SUPPORT even when the API is called directly', async () => {
    const support = await login(t.http, 'support@test.example');
    for (const url of ['/api/documents', '/api/evaluation/runs', '/api/evaluation/dataset', '/api/system/config']) {
      const res = await support.get(url).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }
    await support
      .upload('/api/documents', { name: 'x.md', content: Buffer.from('# Test') }, { title: 'Test', category: 'ALLGEMEIN' })
      .expect(403);
    await support.post('/api/evaluation/runs', { split: 'TEST' }).expect(403);
    await support.post('/api/system/reindex').expect(403);

    const admin = await login(t.http, 'admin@test.example');
    await admin.get('/api/documents').expect(200);
    await admin.get('/api/system/config').expect(200);
  });

  it('revokes the session server-side on logout', async () => {
    const client = await login(t.http, 'support@test.example');
    await client.get('/api/auth/me').expect(200);
    await client.post('/api/auth/logout').expect(200);
    // The old cookie value no longer works, even though the browser could still send it.
    await client.get('/api/auth/me').expect(401);
  });

  it('validates input and returns structured errors', async () => {
    const client = await login(t.http, 'support@test.example');
    const res = await client.post('/api/inquiries', { subject: 'x', message: '' }).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    await client.get('/api/inquiries/not-a-uuid').expect(400);
    await client.get('/api/inquiries/00000000-0000-4000-8000-000000000000').expect(404);
  });
});
