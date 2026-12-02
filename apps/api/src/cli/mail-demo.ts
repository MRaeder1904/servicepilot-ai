import { ImapFlow } from 'imapflow';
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

void runCli(async () => {
  loadLocalEnvFile();
  const env = parseEnv(process.env);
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
