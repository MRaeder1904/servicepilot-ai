import { ImapFlow } from 'imapflow';
import { parseMail } from '../../src/mail/mail-message.js';

/**
 * Dedicated account on the local test mailbox (GreenMail, see docker-compose.yml – started with
 * `npm run dev:db`; in CI a service container). Separate from the demo account, so the tests
 * never touch e-mails someone put there for trying things out.
 */
export const TEST_MAILBOX = {
  host: process.env.MAIL_TEST_IMAP_HOST ?? '127.0.0.1',
  port: Number(process.env.MAIL_TEST_IMAP_PORT ?? 3143),
  user: 'inttest@musterhaus.test',
  pass: 'inttest-2026',
};

/** App environment for the test mailbox. */
export function mailEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    MAIL_ENABLED: 'true',
    MAIL_IMAP_HOST: TEST_MAILBOX.host,
    MAIL_IMAP_PORT: String(TEST_MAILBOX.port),
    MAIL_IMAP_SECURITY: 'none',
    MAIL_IMAP_USER: TEST_MAILBOX.user,
    MAIL_IMAP_PASSWORD: TEST_MAILBOX.pass,
    MAIL_FROM_ADDRESS: 'service@musterhaus.test',
    MAIL_FROM_NAME: 'Musterhaus Immobilienverwaltung',
    ...overrides,
  };
}

/** Direct IMAP access to the test account, used to prepare and inspect the mailbox. */
export async function withTestMailbox<T>(work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = new ImapFlow({ host: TEST_MAILBOX.host, port: TEST_MAILBOX.port, secure: false, doSTARTTLS: false, auth: { user: TEST_MAILBOX.user, pass: TEST_MAILBOX.pass }, logger: false });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `Testpostfach ${TEST_MAILBOX.host}:${TEST_MAILBOX.port} nicht erreichbar – mit \`npm run dev:db\` starten (${err instanceof Error ? err.message : String(err)}).`,
    );
  }
  try {
    return await work(client);
  } finally {
    await client.logout();
  }
}

/** Empties the inbox and removes all other folders (e.g. "Drafts" from an earlier run). */
export async function resetTestMailbox(): Promise<void> {
  await withTestMailbox(async (client) => {
    for (const folder of await client.list()) {
      if (folder.path === 'INBOX') {
        const lock = await client.getMailboxLock('INBOX');
        try {
          if (client.mailbox && client.mailbox.exists > 0) await client.messageDelete('1:*');
        } finally {
          lock.release();
        }
      } else {
        await client.mailboxDelete(folder.path);
      }
    }
  });
}

export interface StoredMessage {
  uid: number;
  flags: string[];
  mail: Awaited<ReturnType<typeof parseMail>>;
}

/** All messages of a folder with flags and parsed content ([] if the folder does not exist). */
export async function readFolder(folder: string): Promise<StoredMessage[]> {
  return withTestMailbox(async (client) => {
    if (!(await client.list()).some((f) => f.path === folder)) return [];
    const lock = await client.getMailboxLock(folder);
    try {
      const messages: StoredMessage[] = [];
      if (client.mailbox && client.mailbox.exists === 0) return messages;
      for await (const m of client.fetch('1:*', { uid: true, flags: true, source: true })) {
        messages.push({ uid: m.uid, flags: [...(m.flags ?? [])].sort(), mail: await parseMail(m.source!) });
      }
      return messages;
    } finally {
      lock.release();
    }
  });
}

export async function appendToInbox(raw: Buffer | string, flags: string[] = []): Promise<void> {
  await withTestMailbox(async (client) => {
    await client.append('INBOX', raw, flags);
  });
}
