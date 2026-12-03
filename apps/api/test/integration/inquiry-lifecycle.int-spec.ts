import { ApiClient, createTestApp, createUser, login, resetDatabase, TestApp } from '../support/test-app.js';

describe('Inquiry lifecycle: closing as done, read-only while done, reopening', () => {
  let t: TestApp;
  let support: ApiClient;
  let answeredId: string;

  const create = async (subject: string, message: string) =>
    (await support.post('/api/inquiries', { subject, message }).expect(201)).body.id as string;
  const detail = async (id: string) => (await support.get(`/api/inquiries/${id}`).expect(200)).body;
  const listIds = async (status?: string) =>
    (await support.get(`/api/inquiries${status ? `?status=${status}` : ''}`).expect(200)).body.items.map((i: { id: string }) => i.id) as string[];

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.db);
    await createUser(t.db, 'admin@test.example', 'ADMIN');
    await createUser(t.db, 'support@test.example', 'SUPPORT');
    const admin = await login(t.http, 'admin@test.example');
    await admin
      .upload('/api/documents', { name: 'muell.md', content: Buffer.from('# Müll\n\nDie Biotonne wird jeden Donnerstag geleert.') }, { title: 'Mülltrennung', category: 'HAUSORDNUNG' })
      .expect(201);
    await t.drain();
    support = await login(t.http, 'support@test.example');
  });
  afterAll(() => t?.close());

  it('closes an inquiry without answer, hides it from the open list and records who and why', async () => {
    const id = await create('Werbung', 'Kaufen Sie jetzt unsere neuen Heizkörper zum Sonderpreis!');
    const closed = (await support.post(`/api/inquiries/${id}/close`, { resolution: 'NO_ANSWER', note: 'Werbung' }).expect(200)).body;
    expect(closed.inquiry).toMatchObject({ status: 'DONE', resolution: 'NO_ANSWER', closeNote: 'Werbung', closedByName: 'Test Support' });
    expect(closed.inquiry.closedAt).toBeTruthy();

    expect(await listIds('OPEN')).not.toContain(id);
    expect(await listIds('DONE')).toEqual([id]);
    expect(await listIds()).toContain(id);

    const history = (await support.get(`/api/inquiries/${id}/history`).expect(200)).body;
    expect(history[0]).toMatchObject({ action: 'inquiry.closed', details: { resolution: 'NO_ANSWER', previousStatus: 'NEW', note: 'Werbung' } });

    const again = await support.post(`/api/inquiries/${id}/close`, { resolution: 'NO_ANSWER' }).expect(409);
    expect(again.body.code).toBe('INQUIRY_DONE');
  });

  it('marks an inquiry as answered only after an approval', async () => {
    const id = await create('Biotonne', 'Wann wird die Biotonne geleert?');
    await support.post(`/api/inquiries/${id}/analyses`).expect(201);
    const notAnswered = await support.post(`/api/inquiries/${id}/close`, { resolution: 'ANSWERED' }).expect(409);
    expect(notAnswered.body.code).toBe('NOT_ANSWERED');
    expect((await detail(id)).canCloseAsAnswered).toBe(false);

    await support.post(`/api/inquiries/${id}/draft/approve`, { expectedRevision: 1 }).expect(200);
    expect((await detail(id)).canCloseAsAnswered).toBe(true);
    const closed = (await support.post(`/api/inquiries/${id}/close`, { resolution: 'ANSWERED' }).expect(200)).body;
    expect(closed.inquiry).toMatchObject({ status: 'DONE', resolution: 'ANSWERED', closeNote: null });
    expect(closed.draft).toMatchObject({ status: 'APPROVED', approvedRevision: 1 });
    answeredId = id;
  });

  it('keeps a done inquiry read-only and reopens it with the status of its reply draft', async () => {
    const answered = await detail(answeredId);

    // No analysis, no draft change, no new approval while done.
    for (const res of [
      await support.post(`/api/inquiries/${answeredId}/analyses`),
      await support.post(`/api/inquiries/${answeredId}/draft/reopen`, { expectedRevision: 1 }),
      await support.put(`/api/inquiries/${answeredId}/draft`, { text: 'Neu', expectedRevision: 1 }),
      await support.post(`/api/inquiries/${answeredId}/draft/adopt`, { analysisId: answered.latestAnalysis.id, reopenApproved: true }),
    ]) {
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INQUIRY_DONE');
    }

    const reopened = (await support.post(`/api/inquiries/${answeredId}/reopen`).expect(200)).body;
    expect(reopened.inquiry).toMatchObject({ status: 'APPROVED', closedAt: null, closedByName: null, resolution: null, closeNote: null });
    expect(await listIds('OPEN')).toContain(answeredId);
    const history = (await support.get(`/api/inquiries/${answeredId}/history`).expect(200)).body;
    expect(history[0]).toMatchObject({ action: 'inquiry.reopened', details: { status: 'APPROVED' } });

    // Editing works again after reopening the approved draft.
    await support.post(`/api/inquiries/${answeredId}/draft/reopen`, { expectedRevision: 1 }).expect(200);
    expect((await detail(answeredId)).inquiry.status).toBe('IN_REVIEW');

    const notDone = await support.post(`/api/inquiries/${answeredId}/reopen`).expect(409);
    expect(notDone.body.code).toBe('INQUIRY_NOT_DONE');
  });

  it('reopens an inquiry without reply draft as new', async () => {
    const id = await create('Fehlläufer', 'Diese Nachricht war für eine andere Verwaltung gedacht.');
    await support.post(`/api/inquiries/${id}/close`, { resolution: 'NO_ANSWER' }).expect(200);
    expect((await support.post(`/api/inquiries/${id}/reopen`).expect(200)).body.inquiry.status).toBe('NEW');
  });

  it('validates the resolution and the length of the note', async () => {
    const id = await create('Prüfung', 'Eine Anfrage zum Prüfen der Eingaben.');
    await support.post(`/api/inquiries/${id}/close`, { resolution: 'SENT' }).expect(400);
    await support.post(`/api/inquiries/${id}/close`, { resolution: 'NO_ANSWER', note: 'x'.repeat(501) }).expect(400);
    await support.post('/api/inquiries/00000000-0000-4000-8000-000000000000/close', { resolution: 'NO_ANSWER' }).expect(404);
  });
});
