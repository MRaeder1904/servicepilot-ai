import MailComposer from 'nodemailer/lib/mail-composer';
import request from 'supertest';
import { FakeEmbeddingProvider, FakeLlmProvider, groundedResponder } from '../support/fake-providers.js';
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
  let referenceNumber: number;
  let approvedRevision: number;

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
    expect(summary).toMatchObject({ imported: 1, followUps: 0, skipped: { AUTO_REPLY: 1, DUPLICATE: 1 }, tooLarge: 0, moreAvailable: false });
    inquiryId = summary.inquiries[0].id;
    referenceNumber = summary.inquiries[0].referenceNumber;

    const inbox = await readFolder('INBOX');
    expect(inbox).toHaveLength(4);
    expect(inbox.every((m) => m.flags.includes('\\Seen'))).toBe(true);

    const list = (await support.get('/api/inquiries').expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: inquiryId, source: 'EMAIL', subject: 'Frage zur Mülltrennung', customerName: 'Jürgen Müller', createdByName: null, status: 'NEW' });

    const detail = (await support.get(`/api/inquiries/${inquiryId}`).expect(200)).body;
    expect(detail.inquiry.message).toBe('Guten Tag,\n\nin welche Tonne gehören Pizzakartons?\n\nViele Grüße\nJürgen Müller');
    expect(detail.email).toMatchObject({ replyTo: { address: 'juergen.mueller@example.org', name: 'Jürgen Müller' }, lastDraft: null, answeredDraft: false });
    expect(detail.email.messages).toHaveLength(1);
    expect(detail.email.messages[0]).toMatchObject({
      direction: 'IN',
      fromAddress: 'juergen.mueller@example.org',
      fromName: 'Jürgen Müller',
      subject: 'Frage zur Mülltrennung',
      body: detail.inquiry.message,
      mailbox: 'INBOX',
      attachmentCount: 1,
      truncated: false,
    });
    expect(detail.newMessage).toBe(false);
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
    expect(info.lastDraft).toMatchObject({
      direction: 'OUT',
      draftRevision: revision,
      createdByName: 'Test Support',
      mailbox: 'Drafts',
      toAddress: 'juergen.mueller@example.org',
      subject: `Re: Frage zur Mülltrennung [ANF-${referenceNumber}]`,
      body: approvedText,
    });
    expect(info.messages.map((m: { direction: string }) => m.direction)).toEqual(['IN', 'OUT']);
    approvedRevision = revision;

    // The test server starts without a drafts folder -> "Drafts" was created; exactly one draft in it.
    const drafts = await readFolder('Drafts');
    expect(drafts).toHaveLength(1);
    const [stored] = drafts;
    expect(stored!.flags).toEqual(['\\Draft', '\\Seen']);
    expect(stored!.mail.text?.trimEnd()).toBe(approvedText);
    expect(stored!.mail.subject).toBe(`Re: Frage zur Mülltrennung [ANF-${referenceNumber}]`);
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

  it('attaches the answer of the customer to the inquiry, reopens the approved reply and asks for a new analysis', async () => {
    const [draftMail] = await readFolder('Drafts');
    const draftMessageId = draftMail!.mail.messageId!;
    const followUpText = 'Danke! Und wohin gehören Eierkartons?';
    await appendToInbox(
      await compose({
        from: { name: 'Jürgen Müller', address: 'juergen.mueller@example.org' },
        subject: `AW: Re: Frage zur Mülltrennung [ANF-${referenceNumber}]`,
        messageId: '<int-2@example.org>',
        inReplyTo: draftMessageId,
        references: ['<int-1@example.org>', draftMessageId],
        text: followUpText,
      }),
    );

    const summary = (await support.post('/api/mail/fetch').expect(200)).body;
    expect(summary).toMatchObject({ imported: 0, followUps: 1, followUpInquiries: [{ id: inquiryId, referenceNumber }], skipped: {} });

    // No new inquiry; the answer brings the inquiry back to the top (the form inquiry is newer).
    const list = (await support.get('/api/inquiries').expect(200)).body;
    expect(list.total).toBe(2);
    expect(list.items[0]).toMatchObject({ id: inquiryId, status: 'IN_REVIEW', newMessage: true });
    expect(list.items[1]).toMatchObject({ subject: 'Per Formular', newMessage: false });

    const detail = (await support.get(`/api/inquiries/${inquiryId}`).expect(200)).body;
    expect(detail.newMessage).toBe(true);
    expect(detail.inquiry.status).toBe('IN_REVIEW');
    expect(detail.inquiry.message).toBe('Guten Tag,\n\nin welche Tonne gehören Pizzakartons?\n\nViele Grüße\nJürgen Müller');
    // The approved reply answered the previous state: back to editing, the approval record stays.
    expect(detail.draft).toMatchObject({ status: 'DRAFT', revision: approvedRevision });
    expect(detail.approvals).toHaveLength(1);
    expect(detail.email.messages.map((m: { direction: string }) => m.direction)).toEqual(['IN', 'OUT', 'IN']);
    expect(detail.email.messages[2]).toMatchObject({
      fromAddress: 'juergen.mueller@example.org',
      subject: `AW: Re: Frage zur Mülltrennung [ANF-${referenceNumber}]`,
      body: followUpText,
    });
    expect(detail.email.answeredDraft).toBe(true);
    const history = (await support.get(`/api/inquiries/${inquiryId}/history`).expect(200)).body;
    expect(history[0]).toMatchObject({ action: 'inquiry.follow_up_received', actorName: 'Test Support', details: { reopened: true, attachments: 0, truncated: false } });

    // A new analysis considers the conversation; the hint disappears.
    await support.post(`/api/inquiries/${inquiryId}/analyses`).expect(201);
    expect((await support.get(`/api/inquiries/${inquiryId}`).expect(200)).body.newMessage).toBe(false);
    expect((await support.get('/api/inquiries').expect(200)).body.items[0]).toMatchObject({ id: inquiryId, newMessage: false });
  });

  it('stores a new reply draft only for a new approved version – answering the latest e-mail of the customer', async () => {
    // Approving the unchanged text again does not lead to a second identical draft.
    await support.post(`/api/inquiries/${inquiryId}/draft/approve`, { expectedRevision: approvedRevision }).expect(200);
    const same = await support.post(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision: approvedRevision }).expect(409);
    expect(same.body.code).toBe('MAIL_DRAFT_EXISTS');

    await support.post(`/api/inquiries/${inquiryId}/draft/reopen`, { expectedRevision: approvedRevision }).expect(200);
    const answer = 'Guten Tag Herr Müller,\n\nEierkartons gehören ins Altpapier.\n\nMit freundlichen Grüßen\nIhre Musterhaus Immobilienverwaltung';
    await support.put(`/api/inquiries/${inquiryId}/draft`, { text: answer, expectedRevision: approvedRevision }).expect(200);
    const revision = approvedRevision + 1;
    await support.post(`/api/inquiries/${inquiryId}/draft/approve`, { expectedRevision: revision }).expect(200);
    const info = (await support.post(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision: revision }).expect(200)).body;
    expect(info.messages.map((m: { direction: string }) => m.direction)).toEqual(['IN', 'OUT', 'IN', 'OUT']);
    expect(info.answeredDraft).toBe(false);
    expect(info.lastDraft).toMatchObject({ draftRevision: revision, body: answer, toAddress: 'juergen.mueller@example.org' });

    const drafts = await readFolder('Drafts');
    expect(drafts).toHaveLength(2);
    const first = drafts.find((d) => d.mail.text?.includes('Pizzakartons'))!;
    const second = drafts.find((d) => d.mail.text?.includes('Eierkartons'))!;
    expect(second.mail.subject).toBe(`AW: Re: Frage zur Mülltrennung [ANF-${referenceNumber}]`);
    expect(second.mail.inReplyTo).toBe('<int-2@example.org>');
    expect(second.mail.references).toEqual(['<int-1@example.org>', first.mail.messageId, '<int-2@example.org>']);
    approvedRevision = revision;
  });

  it('assigns by reference number only within the conversation – strangers and new topics become new inquiries', async () => {
    // The reply was sent from the e-mail program: the inquiry is closed as answered (read-only).
    await support.post(`/api/inquiries/${inquiryId}/close`, { resolution: 'ANSWERED' }).expect(200);
    const refused = await support.post(`/api/inquiries/${inquiryId}/mail-draft`, { expectedRevision: approvedRevision }).expect(409);
    expect(refused.body.code).toBe('INQUIRY_DONE');

    const subject = `Noch eine Frage [ANF-${referenceNumber}]`;
    // Customer of the conversation, reference in the subject, but without thread headers -> attached.
    await appendToInbox(await compose({ from: 'juergen.mueller@example.org', subject, messageId: '<int-3@example.org>', text: 'Gilt das auch für Joghurtbecher?' }));
    // Someone else who copies the reference -> no access to the conversation, new inquiry.
    await appendToInbox(await compose({ from: 'fremd@example.org', subject, messageId: '<int-4@example.org>', text: 'Ich habe auch eine Frage.' }));
    // Same customer, new topic without reference or headers -> new inquiry.
    await appendToInbox(await compose({ from: 'juergen.mueller@example.org', subject: 'Garage', messageId: '<int-5@example.org>', text: 'Ist ein Garagenplatz frei?' }));
    // The answer from before delivered twice -> duplicate.
    await appendToInbox(await compose({ from: 'juergen.mueller@example.org', subject: 'AW: Kopie', messageId: '<int-2@example.org>', text: 'Kopie' }));

    const summary = (await support.post('/api/mail/fetch').expect(200)).body;
    expect(summary).toMatchObject({ imported: 2, followUps: 1, followUpInquiries: [{ id: inquiryId }], skipped: { DUPLICATE: 1 } });
    expect(summary.inquiries.map((i: { subject: string }) => i.subject).sort()).toEqual(['Garage', subject]);

    const detail = (await support.get(`/api/inquiries/${inquiryId}`).expect(200)).body;
    expect(detail.email.messages.map((m: { body: string }) => m.body).at(-1)).toBe('Gilt das auch für Joghurtbecher?');
    // The customer wrote again: the done inquiry is open again, the approved reply back in editing.
    expect(detail.inquiry).toMatchObject({ status: 'IN_REVIEW', closedAt: null, resolution: null });
    expect(detail.draft.status).toBe('DRAFT');
    expect(detail.newMessage).toBe(true);
    const history = (await support.get(`/api/inquiries/${inquiryId}/history`).expect(200)).body;
    expect(history[0]).toMatchObject({ action: 'inquiry.follow_up_received', details: { reopened: true, previousStatus: 'DONE' } });

    // A message that needs no reply (e.g. thanks) can be closed directly – the hint disappears.
    const closed = (await support.post(`/api/inquiries/${inquiryId}/close`, { resolution: 'ANSWERED', note: 'Nur Dank' }).expect(200)).body;
    expect(closed).toMatchObject({ newMessage: false, inquiry: { status: 'DONE' } });
    const done = (await support.get('/api/inquiries?status=DONE').expect(200)).body.items;
    expect(done).toEqual([expect.objectContaining({ id: inquiryId, newMessage: false, resolution: 'ANSWERED' })]);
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
    expect(detail.email.messages[0]).toMatchObject({ fromAddress: 'formular@musterhaus.test', replyToAddress: 'lea.exempel@example.org', attachmentCount: 1 });
    expect(detail.email.replyTo).toEqual({ address: 'lea.exempel@example.org', name: 'Lea Exempel' });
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

describe('Mailbox in REAL mode: the analysis reads the whole conversation of the customer', () => {
  let t: TestApp;
  let support: ApiClient;
  const llm = new FakeLlmProvider(groundedResponder);

  beforeAll(async () => {
    await resetTestMailbox();
    t = await createTestApp({
      env: { AI_MODE: 'real', GEMINI_API_KEY: 'unused-in-tests', RETRIEVAL_MIN_SIMILARITY: '0.15', ...mailEnv() },
      llm,
      embedding: new FakeEmbeddingProvider(),
    });
    await resetDatabase(t.db);
    await createUser(t.db, 'admin@test.example', 'ADMIN');
    await createUser(t.db, 'support@test.example', 'SUPPORT');
    const admin = await login(t.http, 'admin@test.example');
    await admin
      .upload('/api/documents', { name: 'muell.md', content: Buffer.from('# Müll\n\nPizzakartons und Eierkartons gehören in die blaue Tonne.') }, { title: 'Mülltrennung', category: 'HAUSORDNUNG' })
      .expect(201);
    await t.drain();
    support = await login(t.http, 'support@test.example');
  });
  afterAll(() => t?.close());

  it('sends all e-mails of the customer to the model, follow-ups dated – but not the own reply', async () => {
    await appendToInbox(await customerMail());
    const id = (await support.post('/api/mail/fetch').expect(200)).body.inquiries[0].id;
    await support.post(`/api/inquiries/${id}/analyses`).expect(201);
    expect(llm.requests.at(-1)!.prompt).toContain('in welche Tonne gehören Pizzakartons?');
    expect(llm.requests.at(-1)!.prompt).not.toContain('Weitere Nachricht vom');

    // Approved reply with a recognisable text, stored as draft in the mailbox.
    const draft = (await support.get(`/api/inquiries/${id}`).expect(200)).body.draft;
    const reply = 'Guten Tag Herr Müller,\n\nAntwortkennung 4711: Pizzakartons gehören in die blaue Tonne.\n\nMit freundlichen Grüßen\nIhre Musterhaus Immobilienverwaltung';
    await support.put(`/api/inquiries/${id}/draft`, { text: reply, expectedRevision: draft.revision }).expect(200);
    await support.post(`/api/inquiries/${id}/draft/approve`, { expectedRevision: draft.revision + 1 }).expect(200);
    await support.post(`/api/inquiries/${id}/mail-draft`, { expectedRevision: draft.revision + 1 }).expect(200);
    const [stored] = await readFolder('Drafts');

    await appendToInbox(
      await compose({
        from: { name: 'Jürgen Müller', address: 'juergen.mueller@example.org' },
        subject: 'AW: Re: Frage zur Mülltrennung',
        messageId: '<real-2@example.org>',
        inReplyTo: stored!.mail.messageId!,
        text: 'Nachtrag: Und die Eierkartons?',
      }),
    );
    expect((await support.post('/api/mail/fetch').expect(200)).body).toMatchObject({ imported: 0, followUps: 1 });
    await support.post(`/api/inquiries/${id}/analyses`).expect(201);

    const prompt = llm.requests.at(-1)!.prompt;
    const first = prompt.indexOf('in welche Tonne gehören Pizzakartons?');
    const followUp = prompt.search(/--- Weitere Nachricht vom \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2} Uhr ---\nNachtrag: Und die Eierkartons\?/);
    expect(first).toBeGreaterThan(-1);
    expect(followUp).toBeGreaterThan(first);
    // The own reply is not a statement of the customer and must not be used as evidence.
    expect(prompt).not.toContain('Antwortkennung 4711');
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
