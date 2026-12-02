import MailComposer from 'nodemailer/lib/mail-composer';
import request from 'supertest';
import { ApiClient, createTestApp, createUser, login, resetDatabase, TestApp } from '../support/test-app.js';
import { appendToInbox, mailEnv, readFolder, resetTestMailbox } from '../support/test-mailbox.js';

const compose = (options: ConstructorParameters<typeof MailComposer>[0]) =>
  new MailComposer({ to: 'inttest@musterhaus.test', date: new Date(), ...options }).compile().build();

const customerMail = () =>
  compose({
    from: { name: 'Jürgen Müller', address: 'juergen.mueller@example.org' },
    subject: 'Frage zur Mülltrennung',
    messageId: '<int-1@example.org>',
    text: 'Guten Tag,\n\nin welche Tonne gehören Pizzakartons?\n\nViele Grüße\nJürgen Müller',
    attachments: [{ filename: 'tonne.jpg', content: Buffer.from('jpg'), contentType: 'image/jpeg' }],
  });

describe('Mailbox: e-mails become inquiries, approved replies become drafts (IMAP test mailbox)', () => {
  let t: TestApp;
  let support: ApiClient;
  let inquiryId: string;

  beforeAll(async () => {
    await resetTestMailbox();
    t = await createTestApp({ env: mailEnv() });
    await resetDatabase(t.db);
    await createUser(t.db, 'admin@test.example', 'ADMIN');
    await createUser(t.db, 'support@test.example', 'SUPPORT');
    const admin = await login(t.http, 'admin@test.example');
    await admin
      .upload('/api/documents', { name: 'muell.md', content: Buffer.from('# Müll\n\nPizzakartons gehören in die blaue Tonne. Die Biotonne wird donnerstags geleert.') }, { title: 'Mülltrennung', category: 'HAUSORDNUNG' })
      .expect(201);
    await t.drain();
    support = await login(t.http, 'support@test.example');
  });
  afterAll(() => t?.close());

  it('takes over unread e-mails once, skips auto replies and duplicates, and marks them as read', async () => {
    await appendToInbox(await customerMail());
    await appendToInbox(
      await compose({ from: 'tom.testmann@example.org', subject: 'Abwesenheitsnotiz', headers: { 'Auto-Submitted': 'auto-replied' }, text: 'Bin nicht da.' }),
    );
    // Same Message-ID as the first one (e.g. delivered twice) -> no second inquiry
    await appendToInbox(await compose({ from: 'juergen.mueller@example.org', subject: 'Doppelt', messageId: '<int-1@example.org>', text: 'Kopie' }));
    // Already read by someone in the mail program -> left alone
    await appendToInbox(await compose({ from: 'gelesen@example.org', subject: 'Schon gelesen', text: 'Wurde bereits bearbeitet.' }), ['\\Seen']);

    const summary = (await support.post('/api/mail/fetch').expect(200)).body;
    expect(summary).toMatchObject({ imported: 1, skipped: { AUTO_REPLY: 1, DUPLICATE: 1 }, tooLarge: 0, moreAvailable: false });
    inquiryId = summary.inquiries[0].id;

    const inbox = await readFolder('INBOX');
    expect(inbox).toHaveLength(4);
    expect(inbox.every((m) => m.flags.includes('\\Seen'))).toBe(true);

    const list = (await support.get('/api/inquiries').expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: inquiryId, source: 'EMAIL', subject: 'Frage zur Mülltrennung', customerName: 'Jürgen Müller', createdByName: null, status: 'NEW' });

    const detail = (await support.get(`/api/inquiries/${inquiryId}`).expect(200)).body;
    expect(detail.inquiry.message).toBe('Guten Tag,\n\nin welche Tonne gehören Pizzakartons?\n\nViele Grüße\nJürgen Müller');
    expect(detail.email).toMatchObject({
      fromAddress: 'juergen.mueller@example.org',
      fromName: 'Jürgen Müller',
      originalSubject: 'Frage zur Mülltrennung',
      mailbox: 'INBOX',
      attachmentCount: 1,
      truncated: false,
      draftSavedAt: null,
    });
    const history = (await support.get(`/api/inquiries/${inquiryId}/history`).expect(200)).body;
    expect(history.map((e: { action: string }) => e.action)).toEqual(['inquiry.imported']);

    // Nothing new on the second fetch.
    const again = (await support.post('/api/mail/fetch').expect(200)).body;
    expect(again).toMatchObject({ imported: 0, skipped: {}, tooLarge: 0 });
    expect((await support.get('/api/mail/status').expect(200)).body).toMatchObject({ enabled: true, lastFetch: { imported: 0 }, lastError: null });
  });

  it('refuses a mailbox draft before the reply is approved and for inquiries entered in the form', async () => {
    await support.post(`/api/inquiries/${inquiryId}/analyses`).expect(201);
    const draft = (await support.get(`/api/inquiries/${inquiryId}`).expect(200)).body.draft;
    const notApproved = await support.post(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision: draft.revision }).expect(409);
    expect(notApproved.body.code).toBe('DRAFT_NOT_APPROVED');

    const manual = (await support.post('/api/inquiries', { subject: 'Per Formular', message: 'Diese Anfrage kam nicht per E-Mail.' }).expect(201)).body;
    const notFromMail = await support.post(`/api/inquiries/${manual.id}/mail-draft`, { expectedRevision: 1 }).expect(409);
    expect(notFromMail.body.code).toBe('NOT_FROM_EMAIL');
    expect((await readFolder('Drafts')).length).toBe(0);
  });

  it('stores exactly the approved text as reply draft in the drafts folder – nothing is sent', async () => {
    const approvedText = 'Guten Tag Herr Müller,\n\nPizzakartons gehören in die blaue Tonne.\n\nMit freundlichen Grüßen\nIhre Musterhaus Immobilienverwaltung';
    const current = (await support.get(`/api/inquiries/${inquiryId}`).expect(200)).body.draft;
    await support.put(`/api/inquiries/${inquiryId}/draft`, { text: approvedText, expectedRevision: current.revision }).expect(200);
    await support.post(`/api/inquiries/${inquiryId}/draft/approve`, { expectedRevision: current.revision + 1 }).expect(200);
    const revision = current.revision + 1;

    const stale = await support.post(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision: revision - 1 }).expect(409);
    expect(stale.body.code).toBe('REVISION_CONFLICT');

    const info = (await support.post(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision: revision }).expect(200)).body;
    expect(info).toMatchObject({ draftSavedRevision: revision, draftSavedByName: 'Test Support', draftFolder: 'Drafts' });
    expect(info.draftSavedAt).toBeTruthy();

    // The test server starts without a drafts folder -> "Drafts" was created; exactly one draft in it.
    const drafts = await readFolder('Drafts');
    expect(drafts).toHaveLength(1);
    const [stored] = drafts;
    expect(stored!.flags).toEqual(['\\Draft', '\\Seen']);
    expect(stored!.mail.text?.trimEnd()).toBe(approvedText);
    expect(stored!.mail.subject).toBe('Re: Frage zur Mülltrennung');
    expect(stored!.mail.to).toMatchObject({ value: [{ address: 'juergen.mueller@example.org', name: 'Jürgen Müller' }] });
    expect(stored!.mail.from?.value).toEqual([{ address: 'service@musterhaus.test', name: 'Musterhaus Immobilienverwaltung' }]);
    expect(stored!.mail.inReplyTo).toBe('<int-1@example.org>');

    // The same approved version is not stored twice.
    const twice = await support.post(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision: revision }).expect(409);
    expect(twice.body.code).toBe('MAIL_DRAFT_EXISTS');
    expect(await readFolder('Drafts')).toHaveLength(1);

    const history = (await support.get(`/api/inquiries/${inquiryId}/history`).expect(200)).body;
    expect(history[0]).toMatchObject({ action: 'mail.draft_saved', details: { revision, folder: 'Drafts', createdFolder: true } });
  });

  it('uses the Reply-To of contact forms and converts HTML with attachments to text', async () => {
    await appendToInbox(
      await compose({
        from: { name: 'Kontaktformular', address: 'formular@musterhaus.test' },
        replyTo: { name: 'Lea Exempel', address: 'lea.exempel@example.org' },
        subject: 'Kontaktformular: Wasserfleck',
        html: '<p>An der Decke ist ein <b>Wasserfleck</b>.</p>',
        attachments: [{ filename: 'fleck.jpg', content: Buffer.from('jpg'), contentType: 'image/jpeg' }],
      }),
    );
    const summary = (await support.post('/api/mail/fetch').expect(200)).body;
    expect(summary.imported).toBe(1);
    const detail = (await support.get(`/api/inquiries/${summary.inquiries[0].id}`).expect(200)).body;
    expect(detail.inquiry).toMatchObject({ customerName: 'Lea Exempel', message: 'An der Decke ist ein Wasserfleck.' });
    expect(detail.email).toMatchObject({ fromAddress: 'formular@musterhaus.test', replyToAddress: 'lea.exempel@example.org', attachmentCount: 1 });
  });

  it('reports wrong credentials and an unreachable mailbox instead of failing silently', async () => {
    const wrong = await createTestApp({ env: mailEnv({ MAIL_IMAP_PASSWORD: 'falsches-passwort' }) });
    try {
      const client = await login(wrong.http, 'support@test.example');
      const res = await client.post('/api/mail/fetch').expect(502);
      expect(res.body).toMatchObject({ code: 'MAIL_AUTH_FAILED' });
      expect(res.body.message).toMatch(/Anmeldung am Postfach ist fehlgeschlagen/);
      expect((await client.get('/api/mail/status').expect(200)).body.lastError).toMatchObject({ code: 'MAIL_AUTH_FAILED' });
    } finally {
      await wrong.close();
    }

    const offline = await createTestApp({ env: mailEnv({ MAIL_IMAP_PORT: '1' }) });
    try {
      const client = await login(offline.http, 'support@test.example');
      expect((await client.post('/api/mail/fetch').expect(502)).body.code).toBe('MAIL_UNAVAILABLE');
    } finally {
      await offline.close();
    }
  });
});

describe('Mailbox not configured', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.db);
    await createUser(t.db, 'support@test.example', 'SUPPORT');
  });
  afterAll(() => t?.close());

  it('reports that the mailbox is off and offers no mailbox functions', async () => {
    expect((await request(t.http).get('/api/system/info').expect(200)).body.mailEnabled).toBe(false);
    const client = await login(t.http, 'support@test.example');
    expect((await client.post('/api/mail/fetch').expect(409)).body.code).toBe('MAIL_DISABLED');
  });
});
