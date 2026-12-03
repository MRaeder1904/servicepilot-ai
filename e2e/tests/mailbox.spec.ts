import { expect, test } from '@playwright/test';
import { ImapFlow } from 'imapflow';
import { login, SUPPORT, unique } from './helpers';

/**
 * Mailbox round trip against the local GreenMail test mailbox (docker compose profile "mail"):
 * unread e-mail -> inquiry -> analysis -> approval -> reply DRAFT in the mailbox -> answer of the
 * customer joins the same inquiry. Nothing is sent (the test mailbox has no SMTP at all).
 * Skipped when the stack runs with MAIL_ENABLED=false.
 * Uses the same fictional account the API reads (see .env.example).
 */
const imapOptions = () => ({
  host: process.env.E2E_IMAP_HOST ?? '127.0.0.1',
  port: Number(process.env.E2E_IMAP_PORT ?? process.env.MAIL_TEST_IMAP_PORT ?? 3143),
  secure: false,
  doSTARTTLS: false,
  auth: { user: process.env.E2E_IMAP_USER ?? 'service@musterhaus.test', pass: process.env.E2E_IMAP_PASSWORD ?? 'servicepilot-test' },
  logger: false as const,
});

async function withImap<T>(work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = new ImapFlow(imapOptions());
  client.on('error', () => undefined);
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.logout().catch(() => undefined);
  }
}

/** Minimal quoted-printable decoder (the composed draft body is QP-encoded UTF-8). */
function decodeQuotedPrintable(body: string): string {
  const bytes: number[] = [];
  const text = body.replace(/=\r?\n/g, '');
  for (let i = 0; i < text.length; i++) {
    const hex = text[i] === '=' ? text.slice(i + 1, i + 3) : '';
    if (/^[0-9A-F]{2}$/i.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(text[i]!, 'utf8'));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

test('10 · E-Mail aus dem Postfach übernehmen, Antwort als Entwurf ablegen, Rückfrage zuordnen', async ({ page, request }) => {
  const info = await (await request.get('/api/system/info')).json();
  test.skip(!info.mailEnabled, 'Postfach-Anbindung nicht aktiviert (MAIL_ENABLED=false, docker compose profile "mail")');

  const subject = unique('E2E Pizzakartons');
  const messageId = `<${Date.now().toString(36)}.e2e@kunden.test>`;
  const marker = unique('Postfach-Marker');
  const raw = [
    'From: Erika Beispiel <erika.beispiel@kunden.test>',
    'To: Musterhaus Service <service@musterhaus.test>',
    `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    'Guten Tag, in welche Tonne gehören Pizzakartons? Bei uns im Haus wird darüber gestritten.',
    '',
    'Viele Grüße',
    'Erika Beispiel',
    '',
  ].join('\r\n');
  await withImap((c) => c.append('INBOX', Buffer.from(raw, 'utf8'), []));

  // Fetch: the unread mail becomes an inquiry.
  await login(page, SUPPORT);
  await page.getByRole('button', { name: 'Postfach abrufen' }).click();
  await expect(page.getByText(/E-Mails? als Anfragen? übernommen/)).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: subject });
  await expect(row.getByText('E-Mail von Erika Beispiel')).toBeVisible();
  await row.getByRole('link', { name: subject }).click();

  await expect(page.getByText('aus dem Postfach übernommen')).toBeVisible();
  const facts = page.getByLabel('Herkunft der E-Mail');
  await expect(facts).toContainText('Erika Beispiel <erika.beispiel@kunden.test>');
  const reference = (await page.locator('h1 .ref').textContent())!.trim();
  expect(reference).toMatch(/^ANF-\d+$/);

  // Analyse, edit, save, approve.
  await page.getByRole('button', { name: /Analyse starten/ }).first().click();
  const editor = page.getByLabel('Antwortentwurf bearbeiten');
  await expect(editor).toHaveValue(/Pizzakarton/);
  await editor.fill(`${await editor.inputValue()}\n\n${marker}`);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText(/Entwurf gespeichert \(Revision 2\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Freigeben' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Freigeben' }).click();
  await expect(page.getByText('Antwort freigegeben', { exact: true })).toBeVisible();

  // Store as draft (explicit confirmation, nothing is sent).
  await page.getByRole('button', { name: 'Als Entwurf ins Postfach legen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Es wird nichts versendet');
  await dialog.getByRole('button', { name: 'Entwurf ablegen' }).click();
  await expect(page.getByText('Als Entwurf im Postfach', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Als Entwurf ins Postfach legen' })).toHaveCount(0);

  // The draft really is in the mailbox: reply headers, \Draft flag, approved text incl. marker.
  let draftMessageId = '';
  await withImap(async (c) => {
    const folders = await c.list();
    const drafts = folders.find((f) => f.specialUse === '\\Drafts') ?? folders.find((f) => /^(drafts|entwürfe)$/i.test(f.name));
    expect(drafts, 'Entwurfsordner').toBeTruthy();
    const lock = await c.getMailboxLock(drafts!.path);
    try {
      const uids = (await c.search({ header: { 'in-reply-to': messageId } }, { uid: true })) || [];
      expect(uids).toHaveLength(1);
      const msg = await c.fetchOne(String(uids[0]), { source: true, flags: true }, { uid: true });
      if (!msg) throw new Error('Entwurf nicht abrufbar');
      const source = msg.source!.toString('utf8');
      const [head, ...bodyParts] = source.split(/\r?\n\r?\n/);
      expect(head).toMatch(/^To: Erika Beispiel <erika\.beispiel@kunden\.test>$/m);
      // The reference in the subject lets answers of the customer find their way back to the inquiry.
      expect(head).toMatch(new RegExp(`^Subject: Re: ${subject} \\[${reference}\\]$`, 'm'));
      expect(head).toMatch(/^From: .*<service@musterhaus\.test>$/m);
      expect(head).not.toMatch(/^(Cc|Bcc):/im);
      expect([...msg.flags!]).toContain('\\Draft');
      expect(decodeQuotedPrintable(bodyParts.join('\n\n'))).toContain(marker);
      draftMessageId = head!.match(/^Message-ID: (<[^>\r\n]+>)$/im)?.[1] ?? '';
      expect(draftMessageId).not.toBe('');
      // Keep the shared test mailbox tidy.
      await c.messageDelete(String(uids[0]), { uid: true });
    } finally {
      lock.release();
    }
    const inbox = await c.getMailboxLock('INBOX');
    try {
      const original = (await c.search({ header: { 'message-id': messageId } }, { uid: true })) || [];
      expect(original).toHaveLength(1);
      const orig = await c.fetchOne(String(original[0]), { flags: true }, { uid: true });
      if (!orig) throw new Error('Original-E-Mail nicht abrufbar');
      expect([...orig.flags!]).toContain('\\Seen');
      await c.messageDelete(String(original[0]), { uid: true });
    } finally {
      inbox.release();
    }
  });

  // Sent from the mail program -> mark the inquiry as answered (ServicePilot itself sends nothing).
  await page.getByRole('status').filter({ hasText: 'Als Entwurf im Postfach' }).getByRole('button', { name: 'Als erledigt markieren' }).click();
  const closeDialog = page.getByRole('dialog');
  await expect(closeDialog.getByRole('radio', { name: /Beantwortet/ })).toBeChecked();
  await expect(closeDialog).toContainText('Schreibt der Kunde erneut, wird sie automatisch wieder geöffnet.');
  await closeDialog.getByRole('button', { name: 'Als erledigt markieren' }).click();
  await expect(page.getByText('Erledigt – Beantwortet', { exact: true })).toBeVisible();

  // The customer answers the (sent) reply: the answer joins the conversation of the same inquiry.
  const followUpId = `<${Date.now().toString(36)}.e2e-2@kunden.test>`;
  const followUpMarker = unique('Nachtrag-Marker');
  const followUp = [
    'From: Erika Beispiel <erika.beispiel@kunden.test>',
    'To: Musterhaus Service <service@musterhaus.test>',
    `Subject: AW: Re: ${subject} [${reference}]`,
    `Message-ID: ${followUpId}`,
    `In-Reply-To: ${draftMessageId}`,
    `References: ${messageId} ${draftMessageId}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    `Danke! Und wohin gehören Eierkartons? ${followUpMarker}`,
    '',
  ].join('\r\n');
  await withImap((c) => c.append('INBOX', Buffer.from(followUp, 'utf8'), []));

  await page.getByRole('link', { name: 'Alle Anfragen' }).click();
  await page.getByRole('radio', { name: 'Erledigt' }).click();
  await expect(page.getByRole('row').filter({ hasText: subject })).toContainText('Beantwortet');
  await page.getByRole('radio', { name: 'Offen' }).click();
  await page.getByRole('button', { name: 'Postfach abrufen' }).click();
  await expect(page.getByText(`1 Antwort der Anfrage ${reference} zugeordnet.`)).toBeVisible();
  // The answer reopened the done inquiry: it is back in the open list (and there is no second inquiry).
  await expect(page.getByRole('row').filter({ hasText: subject })).toHaveCount(1);
  const answered = page.getByRole('row').filter({ hasText: subject });
  await expect(answered.getByText('Neue Nachricht')).toBeVisible();
  await expect(answered.getByText('In Prüfung')).toBeVisible();
  await answered.getByRole('link', { name: subject }).click();

  // Workspace: notice, conversation, approval reset – until the inquiry is analysed again.
  const notice = page.getByRole('status').filter({ hasText: 'Neue Nachricht des Kunden' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Die zuvor freigegebene Antwort ist wieder in Bearbeitung');
  const thread = page.getByLabel('Weitere E-Mails zu dieser Anfrage');
  await expect(thread).toContainText(followUpMarker);
  await expect(thread).toContainText('Antwortentwurf · Revision 2');
  await page.getByRole('button', { name: 'Erneut analysieren' }).click();
  await expect(page.getByText('Neue Analyse verfügbar')).toBeVisible();
  await expect(notice).toHaveCount(0);

  await withImap(async (c) => {
    const inbox = await c.getMailboxLock('INBOX');
    try {
      const uids = (await c.search({ header: { 'message-id': followUpId } }, { uid: true })) || [];
      expect(uids).toHaveLength(1);
      await c.messageDelete(String(uids[0]), { uid: true });
    } finally {
      inbox.release();
    }
  });
});
