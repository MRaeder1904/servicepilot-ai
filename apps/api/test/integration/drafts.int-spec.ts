import { createTestApp, createUser, login, resetDatabase, TestApp, ApiClient } from '../support/test-app.js';

describe('Reply drafts: revisions, conflicts, approval and persistence', () => {
  let t: TestApp;
  let alice: ApiClient;
  let bob: ApiClient;
  let inquiryId: string;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.db);
    await createUser(t.db, 'admin@test.example', 'ADMIN');
    await createUser(t.db, 'alice@test.example', 'SUPPORT');
    await createUser(t.db, 'bob@test.example', 'SUPPORT');
    const admin = await login(t.http, 'admin@test.example');
    await admin
      .upload('/api/documents', { name: 'muell.md', content: Buffer.from('# Müll\n\nDie Biotonne wird jeden Donnerstag geleert. Pizzakartons gehören in die blaue Tonne.') }, { title: 'Mülltrennung', category: 'HAUSORDNUNG' })
      .expect(201);
    await t.drain();
    alice = await login(t.http, 'alice@test.example');
    bob = await login(t.http, 'bob@test.example');
    inquiryId = (await alice.post('/api/inquiries', { subject: 'Biotonne', message: 'Wann wird die Biotonne geleert?' }).expect(201)).body.id;
    await alice.post(`/api/inquiries/${inquiryId}/analyses`).expect(201);
  });
  afterAll(() => t.close());

  it('saves edits with optimistic locking and detects stale revisions', async () => {
    const draft = (await alice.get(`/api/inquiries/${inquiryId}`).expect(200)).body.draft;
    expect(draft.revision).toBe(1);

    const saved = (await alice.put(`/api/inquiries/${inquiryId}/draft`, { text: 'Fassung von Alice', expectedRevision: 1 }).expect(200)).body;
    expect(saved).toMatchObject({ revision: 2, currentText: 'Fassung von Alice', updatedByName: 'Test Support' });
    expect(saved.originalText).toBe(draft.originalText); // original AI draft is kept for comparison

    // Bob still holds revision 1 -> conflict, nothing is overwritten
    const conflict = await bob.put(`/api/inquiries/${inquiryId}/draft`, { text: 'Fassung von Bob', expectedRevision: 1 }).expect(409);
    expect(conflict.body).toMatchObject({ code: 'REVISION_CONFLICT', details: { currentRevision: 2 } });
    const current = (await bob.get(`/api/inquiries/${inquiryId}`).expect(200)).body.draft;
    expect(current.currentText).toBe('Fassung von Alice');

    const revisions = (await alice.get(`/api/inquiries/${inquiryId}/draft/revisions`).expect(200)).body;
    expect(revisions.map((r: { revision: number; changeType: string }) => [r.revision, r.changeType])).toEqual([
      [2, 'EDITED'],
      [1, 'AI_GENERATED'],
    ]);
  });

  it('approves exactly the given revision and rejects approval of a stale one', async () => {
    await bob.post(`/api/inquiries/${inquiryId}/draft/approve`, { expectedRevision: 1 }).expect(409);
    await alice.put(`/api/inquiries/${inquiryId}/draft`, { text: 'Finale Fassung: Die Biotonne wird donnerstags geleert.', expectedRevision: 2 }).expect(200);
    const approved = (await alice.post(`/api/inquiries/${inquiryId}/draft/approve`, { expectedRevision: 3 }).expect(200)).body;
    expect(approved).toMatchObject({ status: 'APPROVED', approvedRevision: 3, approvedByName: 'Test Support' });
    expect(approved.approvedAt).toBeTruthy();

    // An approved draft cannot be edited without reopening it.
    const locked = await bob.put(`/api/inquiries/${inquiryId}/draft`, { text: 'Nachträgliche Änderung', expectedRevision: 3 }).expect(409);
    expect(locked.body.code).toBe('DRAFT_APPROVED');
  });

  it('does not let a new analysis overwrite an approved reply unnoticed', async () => {
    const run = (await bob.post(`/api/inquiries/${inquiryId}/analyses`).expect(201)).body;
    expect(run.draftCreated).toBe(false);
    const detail = (await bob.get(`/api/inquiries/${inquiryId}`).expect(200)).body;
    expect(detail.draft).toMatchObject({ status: 'APPROVED', currentText: 'Finale Fassung: Die Biotonne wird donnerstags geleert.' });
    expect(detail.newerAnalysisAvailable).toBe(true);

    const refused = await bob.post(`/api/inquiries/${inquiryId}/draft/adopt`, { analysisId: run.analysis.id }).expect(409);
    expect(refused.body.code).toBe('DRAFT_APPROVED');
    const adopted = (await bob.post(`/api/inquiries/${inquiryId}/draft/adopt`, { analysisId: run.analysis.id, reopenApproved: true, expectedRevision: 3 }).expect(200)).body;
    expect(adopted).toMatchObject({ status: 'DRAFT', revision: 4, originAnalysisRunId: run.analysis.id });

    // The approval record keeps exactly the approved text.
    const approvals = (await bob.get(`/api/inquiries/${inquiryId}`).expect(200)).body.approvals;
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ revision: 3, text: 'Finale Fassung: Die Biotonne wird donnerstags geleert.', approvedByName: 'Test Support' });
  });

  it('keeps inquiries, drafts and approvals after an application restart', async () => {
    await t.close();
    t = await createTestApp();
    const client = await login(t.http, 'alice@test.example');
    const detail = (await client.get(`/api/inquiries/${inquiryId}`).expect(200)).body;
    expect(detail.inquiry.subject).toBe('Biotonne');
    expect(detail.draft.revision).toBe(4);
    expect(detail.approvals[0].text).toBe('Finale Fassung: Die Biotonne wird donnerstags geleert.');
    expect(detail.analyses).toHaveLength(2);
    const history = (await client.get(`/api/inquiries/${inquiryId}/history`).expect(200)).body;
    expect(history.map((e: { action: string }) => e.action)).toEqual(
      expect.arrayContaining(['inquiry.created', 'analysis.completed', 'draft.saved', 'draft.approved', 'draft.adopted']),
    );
    const list = (await client.get('/api/inquiries?page=1&pageSize=10').expect(200)).body;
    expect(list).toMatchObject({ total: 1, page: 1, pageSize: 10 });
  });
});
