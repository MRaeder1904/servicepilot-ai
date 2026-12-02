import { ImapFlow, type FetchMessageObject } from 'imapflow';
import MailComposer from 'nodemailer/lib/mail-composer';
import { LOCAL_MAIL_HOSTS, parseEnv } from '../config/env.schema.js';
import { loadLocalEnvFile } from '../config/load-env.js';
import { runCli } from './context.js';

/**
 * Puts fictional example e-mails into the inbox of the LOCAL test mailbox so the import can be
 * tried out (`npm run mail:demo`). Uses IMAP APPEND – nothing is sent. Any host other than the
 * local test mailbox is refused, so no test data ends up in a real mailbox.
 */
const SAMPLES: ConstructorParameters<typeof MailComposer>[0][] = [
  {
    from: { name: 'Jana Beispiel', address: 'jana.beispiel@example.org' },
    subject: 'Frage zur Mülltrennung',
    text: 'Guten Tag,\n\nin welche Tonne gehören eigentlich Pizzakartons? Bei uns im Haus wird darüber gestritten.\n\nViele Grüße\nJana Beispiel\nLindenstraße 12, 1. OG rechts',
  },
  {
    from: { name: 'Paul Muster', address: 'paul.muster@example.org' },
    subject: 'Schlüsselbund verloren',
    text: 'Hallo,\n\nich habe gestern meinen Schlüsselbund verloren (Haustür und Wohnung). Was muss ich jetzt tun?\n\nPaul Muster\nBirkenweg 7, EG links',
  },
  {
    // Contact form: the reply goes to the Reply-To address, the photo is counted but not taken over.
    from: { name: 'Kontaktformular Musterhaus', address: 'kontaktformular@musterhaus.test' },
    replyTo: { name: 'Lea Exempel', address: 'lea.exempel@example.org' },
    subject: 'Kontaktformular: Wasserfleck an der Decke',
    html:
      '<p>Nachricht über das Kontaktformular:</p><p><b>Name:</b> Lea Exempel<br><b>Adresse:</b> Am Mühlbach 3, Wohnung 7</p>' +
      '<p>An der Schlafzimmerdecke ist seit heute Morgen ein Wasserfleck, der größer wird. Ein Foto ist angehängt.</p>',
    attachments: [{ filename: 'wasserfleck.jpg', content: Buffer.from('kein echtes Foto'), contentType: 'image/jpeg' }],
  },
  {
    // Out-of-office reply: is skipped (no inquiry, no reply loop).
    from: { name: 'Tom Testmann', address: 'tom.testmann@example.org' },
    subject: 'Abwesenheitsnotiz: Ihre Nachricht',
    headers: { 'Auto-Submitted': 'auto-replied' },
    text: 'Ich bin bis zum 15.12. nicht erreichbar.',
  },
];

/**
 * `--antwort`: simulates that the customer answered the latest reply draft (as if it had been sent):
 * a fictional answer with In-Reply-To/References to the draft and the subject incl. reference number.
 */
async function appendAnswer(client: ImapFlow, inbox: string, draftsFolder: string | undefined): Promise<string> {
  const folders = await client.list();
  const drafts =
    (draftsFolder ? folders.find((f) => f.path === draftsFolder) : undefined) ??
    folders.find((f) => f.specialUse === '\\Drafts') ??
    folders.find((f) => /^(drafts|entw(ü|ue)rfe)$/i.test(f.name));
  if (!drafts) throw new Error('Im Testpostfach liegt noch kein Entwurfsordner – zuerst eine Antwort als Entwurf ins Postfach legen.');

  const lock = await client.getMailboxLock(drafts.path);
  let latest: { envelope: NonNullable<FetchMessageObject['envelope']>; references: string } | null = null;
  try {
    // Ascending UIDs: the last reply draft is the most recently stored one.
    for await (const msg of client.fetch('1:*', { envelope: true, headers: ['references'] })) {
      if (!msg.envelope?.inReplyTo || !msg.envelope.messageId) continue; // only reply drafts
      const references = msg.headers?.toString('utf8').replace(/^references:\s*/i, '').replace(/\s+/g, ' ').trim() ?? '';
      latest = { envelope: msg.envelope, references };
    }
  } finally {
    lock.release();
  }
  if (!latest) throw new Error('Kein Antwort-Entwurf im Testpostfach – zuerst eine freigegebene Antwort als Entwurf ins Postfach legen.');

  const customer = latest.envelope.to?.[0];
  if (!customer?.address) throw new Error('Der Entwurf hat keinen Empfänger.');
  const subject = latest.envelope.subject ?? '';
  const raw = await new MailComposer({
    from: { name: customer.name ?? '', address: customer.address },
    to: latest.envelope.from?.[0]?.address,
    date: new Date(),
    subject: /^\s*(re|aw)\s*:/i.test(subject) ? `AW: ${subject.replace(/^\s*(re|aw)\s*:\s*/i, '')}` : `AW: ${subject}`,
    inReplyTo: latest.envelope.messageId!,
    references: [...latest.references.split(' ').filter(Boolean), latest.envelope.messageId!],
    text: 'Guten Tag,\n\nvielen Dank für die schnelle Antwort! Eine Rückfrage habe ich noch: Ab wann gilt das, und an wen kann ich mich bei weiteren Fragen wenden?\n\nViele Grüße',
  })
    .compile()
    .build();
  await client.append(inbox, raw);
  return `${customer.address} auf „${subject}“`;
}

void runCli(async () => {
  loadLocalEnvFile();
  const env = parseEnv(process.env);
  const answerMode = process.argv.includes('--antwort');
  const host = env.MAIL_IMAP_HOST;
  if (!host || !LOCAL_MAIL_HOSTS.has(host)) {
    throw new Error(
      `Beispiel-E-Mails werden nur in das lokale Testpostfach gelegt (MAIL_IMAP_HOST: ${[...LOCAL_MAIL_HOSTS].join(', ')}), nicht in "${host ?? ''}".`,
    );
  }
  const client = new ImapFlow({
    host,
    port: env.MAIL_IMAP_PORT,
    secure: env.MAIL_IMAP_SECURITY === 'tls',
    doSTARTTLS: env.MAIL_IMAP_SECURITY === 'none' ? false : undefined,
    auth: { user: env.MAIL_IMAP_USER ?? '', pass: env.MAIL_IMAP_PASSWORD },
    logger: false,
  });
  await client.connect();
  if (answerMode) {
    try {
      const answered = await appendAnswer(client, env.MAIL_INBOX_FOLDER, env.MAIL_DRAFTS_FOLDER);
      console.log(
        `Fiktive Antwort von ${answered} in "${env.MAIL_INBOX_FOLDER}" gelegt.\n` +
          'Jetzt in ServicePilot auf „Postfach abrufen“ klicken – sie wird der bestehenden Anfrage zugeordnet.',
      );
    } finally {
      await client.logout();
    }
    return;
  }
  try {
    for (const sample of SAMPLES) {
      const raw = await new MailComposer({ to: env.MAIL_IMAP_USER, date: new Date(), ...sample }).compile().build();
      await client.append(env.MAIL_INBOX_FOLDER, raw);
    }
  } finally {
    await client.logout();
  }
  console.log(
    `${SAMPLES.length} fiktive E-Mails in "${env.MAIL_INBOX_FOLDER}" von ${env.MAIL_IMAP_USER} gelegt (davon 1 Abwesenheitsnotiz, die übersprungen wird).\n` +
      'Jetzt in ServicePilot unter „Kundenanfragen“ auf „Postfach abrufen“ klicken.',
  );
});
