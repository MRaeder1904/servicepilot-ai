import MailComposer from 'nodemailer/lib/mail-composer';
import {
  buildReplyDraft,
  conversationText,
  EMPTY_BODY_TEXT,
  MAX_CONVERSATION_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_SUBJECT_LENGTH,
  parseMail,
  referencedMessageIds,
  referenceNumberInSubject,
  replyReferences,
  replySubject,
  skipReason,
  threadReplySubject,
  toIncomingMail,
} from './mail-message.js';

const OWN = 'service@musterhaus.test';

/** Raw message from header lines and a body (CRLF line endings like on the wire). */
const raw = (headers: string[], body: string) => Buffer.from(`${headers.join('\r\n')}\r\n\r\n${body.replace(/\n/g, '\r\n')}`);
const parse = parseMail;

const plain = (extra: string[] = [], body = 'Hallo,\n\ndie Heizung ist kalt.') =>
  raw(
    [
      'From: =?UTF-8?Q?J=C3=BCrgen_M=C3=BCller?= <juergen.mueller@example.org>',
      `To: ${OWN}`,
      'Subject: Heizung  kalt',
      'Message-ID: <a1@example.org>',
      'Date: Wed, 02 Dec 2026 09:00:00 +0100',
      'Content-Type: text/plain; charset=utf-8',
      ...extra,
    ],
    body,
  );

describe('toIncomingMail', () => {
  it('takes over sender, subject and normalised text of a plain e-mail', async () => {
    const source = plain(['References: <a0@example.org>'], 'Hallo,   \n\n\n\ndie Heizung ist kalt.\n\nViele Grüße\n');
    const receivedAt = new Date('2026-12-02T08:01:00Z');
    const mail = toIncomingMail(await parse(source), source, receivedAt);
    expect(mail).toMatchObject({
      messageKey: '<a1@example.org>',
      messageId: '<a1@example.org>',
      references: ['<a0@example.org>'],
      from: { address: 'juergen.mueller@example.org', name: 'Jürgen Müller' },
      replyTo: null,
      subject: 'Heizung kalt',
      originalSubject: 'Heizung kalt',
      message: 'Hallo,\n\ndie Heizung ist kalt.\n\nViele Grüße',
      truncated: false,
      receivedAt,
      attachmentCount: 0,
    });
  });

  it('converts HTML-only e-mails to text and counts attachments, but not embedded images', async () => {
    const source = await new MailComposer({
      from: 'Lea Exempel <lea@example.org>',
      to: OWN,
      subject: 'Fotos vom Schaden',
      html: '<p>Guten Tag,</p><p>anbei <b>Fotos</b> vom Wasserfleck.</p><img src="cid:logo@x">',
      attachments: [
        { filename: 'foto1.jpg', content: Buffer.from('jpg-1'), contentType: 'image/jpeg' },
        { filename: 'foto2.jpg', content: Buffer.from('jpg-2'), contentType: 'image/jpeg' },
        { filename: 'logo.png', content: Buffer.from('png'), contentType: 'image/png', cid: 'logo@x' },
      ],
    })
      .compile()
      .build();
    const mail = toIncomingMail(await parse(source), source, null);
    expect(mail.message).toContain('Guten Tag,');
    expect(mail.message).toContain('anbei Fotos vom Wasserfleck.');
    expect(mail.message).not.toMatch(/<\/?p>/);
    expect(mail.attachmentCount).toBe(2);
    expect(mail.receivedAt).toBeInstanceOf(Date); // falls back to the Date header
  });

  it('uses a hash as key without Message-ID and shortens overlong subjects and texts', async () => {
    const source = raw(['From: kunde@example.org', `Subject: ${'Sehr lang '.repeat(40)}`], 'x'.repeat(MAX_MESSAGE_LENGTH + 500));
    const mail = toIncomingMail(await parse(source), source, null);
    expect(mail.messageId).toBeNull();
    expect(mail.messageKey).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(mail.subject).toHaveLength(MAX_SUBJECT_LENGTH);
    expect(mail.subject.endsWith('…')).toBe(true);
    expect(mail.message).toHaveLength(MAX_MESSAGE_LENGTH);
    expect(mail.truncated).toBe(true);
    expect(mail.from).toEqual({ address: 'kunde@example.org', name: null });
  });

  it('handles e-mails without subject or text', async () => {
    const source = raw(['From: kunde@example.org', 'Message-ID: <leer@example.org>'], '');
    const mail = toIncomingMail(await parse(source), source, null);
    expect(mail.subject).toBe('(ohne Betreff)');
    expect(mail.originalSubject).toBe('');
    expect(mail.message).toBe(EMPTY_BODY_TEXT);
  });

  it('keeps the Reply-To of contact forms (the reply goes to the person, not the form)', async () => {
    const source = plain(['Reply-To: Paul Muster <paul.muster@example.org>']);
    const mail = toIncomingMail(await parse(source), source, null);
    expect(mail.replyTo).toEqual({ address: 'paul.muster@example.org', name: 'Paul Muster' });
  });
});

describe('skipReason', () => {
  it('takes over normal e-mails of persons', async () => {
    expect(skipReason(await parse(plain()), OWN)).toBeNull();
    expect(skipReason(await parse(plain(['Auto-Submitted: no'])), OWN)).toBeNull();
  });

  it('skips auto replies and delivery reports (no inquiries from out-of-office notes, no reply loops)', async () => {
    expect(skipReason(await parse(plain(['Auto-Submitted: auto-replied'])), OWN)).toBe('AUTO_REPLY');
    expect(skipReason(await parse(plain(['X-Autoreply: yes'])), OWN)).toBe('AUTO_REPLY');
    const bounce = raw(['From: MAILER-DAEMON@example.org', 'Subject: Undelivered Mail'], 'Zustellung fehlgeschlagen');
    expect(skipReason(await parse(bounce), OWN)).toBe('AUTO_REPLY');
  });

  it('skips bulk mail, mailing lists, own messages and messages without sender', async () => {
    expect(skipReason(await parse(plain(['Precedence: bulk'])), OWN)).toBe('BULK');
    expect(skipReason(await parse(plain(['List-Id: <newsletter.example.org>'])), OWN)).toBe('BULK');
    const own = raw([`From: Musterhaus <${OWN.toUpperCase()}>`, 'Subject: Test'], 'Text');
    expect(skipReason(await parse(own), OWN)).toBe('OWN_ADDRESS');
    expect(skipReason(await parse(raw(['Subject: Ohne Absender'], 'Text')), OWN)).toBe('NO_SENDER');
  });
});

describe('reply draft', () => {
  it('prefixes "Re:" once and keeps existing reply prefixes', () => {
    expect(replySubject('Heizung kalt')).toBe('Re: Heizung kalt');
    expect(replySubject('AW: Heizung kalt')).toBe('AW: Heizung kalt');
    expect(replySubject('re:Heizung')).toBe('re:Heizung');
    expect(replySubject('WG: Heizung')).toBe('Re: WG: Heizung');
    expect(replySubject('   ')).toBe('Ihre Anfrage');
  });

  it('adds the inquiry reference to the reply subject once', () => {
    expect(threadReplySubject('Heizung kalt', 1007)).toBe('Re: Heizung kalt [ANF-1007]');
    expect(threadReplySubject('AW: Re: Heizung kalt [ANF-1007]', 1007)).toBe('AW: Re: Heizung kalt [ANF-1007]');
    expect(threadReplySubject('', 1001)).toBe('Ihre Anfrage [ANF-1001]');
    expect(referenceNumberInSubject('AW: Heizung kalt [anf-1007]')).toBe(1007);
    expect(referenceNumberInSubject('Heizung ANF-1007')).toBeNull();
  });

  it('contains exactly the approved text, the recipient and the thread headers', async () => {
    const text = 'Guten Tag Herr Müller,\n\nder Heizungsnotdienst ist unter 0800 123 456 erreichbar.\n\nMit freundlichen Grüßen\nIhre Musterhaus Immobilienverwaltung';
    const draft = await buildReplyDraft({
      from: { address: OWN, name: 'Musterhaus Immobilienverwaltung' },
      to: { address: 'juergen.mueller@example.org', name: 'Jürgen Müller' },
      subject: threadReplySubject('Heizung kalt', 1007),
      inReplyTo: '<a1@example.org>',
      references: replyReferences(['<a0@example.org>'], '<a1@example.org>'),
      text,
    });
    const parsed = await parse(draft.raw);
    expect(parsed.text?.trimEnd()).toBe(text);
    expect(parsed.subject).toBe('Re: Heizung kalt [ANF-1007]');
    expect(parsed.from?.value).toEqual([{ address: OWN, name: 'Musterhaus Immobilienverwaltung' }]);
    expect(parsed.to).toMatchObject({ value: [{ address: 'juergen.mueller@example.org', name: 'Jürgen Müller' }] });
    expect(parsed.inReplyTo).toBe('<a1@example.org>');
    expect(parsed.references).toEqual(['<a0@example.org>', '<a1@example.org>']);
    expect(parsed.messageId).toBe(draft.messageId);
    expect(parsed.cc).toBeUndefined();
    expect(parsed.bcc).toBeUndefined();
  });

  it('omits thread headers when the original had no Message-ID', async () => {
    const draft = await buildReplyDraft({
      from: { address: OWN, name: null },
      to: { address: 'kunde@example.org', name: null },
      subject: threadReplySubject('', 1001),
      inReplyTo: null,
      references: replyReferences([], null),
      text: 'Antwort',
    });
    const parsed = await parse(draft.raw);
    expect(parsed.inReplyTo).toBeUndefined();
    expect(parsed.references).toBeUndefined();
    expect(parsed.subject).toBe('Ihre Anfrage [ANF-1001]');
  });

  it('keeps the References header short in long conversations', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `<m${i}@example.org>`);
    const refs = replyReferences(ids, '<neu@example.org>');
    expect(refs).toHaveLength(20);
    expect(refs[0]).toBe('<m0@example.org>');
    expect(refs.at(-1)).toBe('<neu@example.org>');
  });
});

describe('conversation', () => {
  it('reads In-Reply-To and References of an answer (In-Reply-To first, no duplicates)', async () => {
    const source = plain(['In-Reply-To: <r2@musterhaus.test>', 'References: <a0@example.org> <r2@musterhaus.test>']);
    const mail = toIncomingMail(await parse(source), source, null);
    expect(mail.inReplyTo).toBe('<r2@musterhaus.test>');
    expect(referencedMessageIds(mail)).toEqual(['<r2@musterhaus.test>', '<a0@example.org>']);
  });

  it('builds the analysis text from all e-mails of the customer, follow-ups dated', () => {
    const text = conversationText([
      { body: 'Bei mir tropft Wasser von der Decke.', at: new Date('2026-12-02T09:00:00Z') },
      { body: 'Nachtrag: Wohnung 7, 2. OG.', at: new Date('2026-12-03T08:15:00Z') },
    ]);
    expect(text).toBe('Bei mir tropft Wasser von der Decke.\n\n--- Weitere Nachricht vom 03.12.2026, 09:15 Uhr ---\nNachtrag: Wohnung 7, 2. OG.');
    expect(conversationText([{ body: 'Nur eine.', at: new Date() }])).toBe('Nur eine.');
  });

  it('leaves out follow-ups in the middle of very long conversations, keeping the first and the latest', () => {
    const at = new Date('2026-12-03T08:00:00Z');
    const long = (label: string) => `${label} ${'x'.repeat(7000)}`;
    const text = conversationText([
      { body: long('Erste'), at },
      { body: long('Zweite'), at },
      { body: long('Dritte'), at },
      { body: long('Vierte'), at },
    ]);
    expect(text.length).toBeLessThanOrEqual(MAX_CONVERSATION_LENGTH);
    expect(text.startsWith('Erste')).toBe(true);
    expect(text).toContain('--- 2 ältere Nachrichten ausgelassen ---');
    expect(text).not.toContain('Zweite');
    expect(text).not.toContain('Dritte');
    expect(text).toContain('Vierte');
  });

  it('stays within the limit including the omission note', () => {
    const at = new Date('2026-12-03T08:00:00Z');
    // Sizes chosen so that the kept e-mails alone almost reach the limit.
    const messages = [{ body: 'a'.repeat(8000), at }, ...Array.from({ length: 5 }, (_, i) => ({ body: `${i}`.repeat(5938), at }))];
    const text = conversationText(messages);
    expect(text).toContain('ältere Nachrichten ausgelassen');
    expect(text.length).toBeLessThanOrEqual(MAX_CONVERSATION_LENGTH);
  });
});
