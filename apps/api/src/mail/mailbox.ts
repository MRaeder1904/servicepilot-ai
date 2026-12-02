import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { AppError } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { MAX_MESSAGE_BYTES } from './mail-message.js';

export const MAILBOX = Symbol('MAILBOX');

export interface InboxMessage {
  uid: number;
  size: number;
  /** Time the mail server received the message (IMAP INTERNALDATE). */
  internalDate: Date | null;
  /** Raw message; null if it is larger than MAX_MESSAGE_BYTES (then it is not downloaded). */
  source: Buffer | null;
}

export interface InboxSession {
  readonly folder: string;
  /** Unread messages, oldest first, at most `limit`. `more` is true if further unread ones exist. */
  unread(limit: number): Promise<{ messages: InboxMessage[]; more: boolean }>;
  markRead(uids: number[]): Promise<void>;
}

/**
 * Access to the service mailbox. Deliberately limited to reading the inbox, marking messages
 * as read and storing drafts – there is no way to send a message.
 */
export interface MailboxClient {
  withInbox<T>(work: (inbox: InboxSession) => Promise<T>): Promise<T>;
  /** Stores a message in the drafts folder with the flags \Draft and \Seen. */
  saveDraft(raw: Buffer): Promise<{ folder: string; createdFolder: boolean }>;
}

const logger = new Logger('Postfach');

/** Maps IMAP/network errors to a uniform, understandable error. Details only go to the log. */
export function mailError(err: unknown, folder?: string): AppError {
  if (err instanceof AppError) return err;
  const e = (err ?? {}) as { authenticationFailed?: boolean; mailboxMissing?: boolean; tlsFailed?: boolean; code?: string; message?: string };
  logger.warn(`IMAP-Fehler: ${e.code ?? 'unbekannt'} – ${e.message ?? String(err)}`);
  if (e.authenticationFailed) {
    return new AppError(
      HttpStatus.BAD_GATEWAY,
      'MAIL_AUTH_FAILED',
      'Die Anmeldung am Postfach ist fehlgeschlagen. Bitte Benutzername und Passwort prüfen (MAIL_IMAP_USER, MAIL_IMAP_PASSWORD).',
    );
  }
  if (e.mailboxMissing) {
    return new AppError(HttpStatus.BAD_GATEWAY, 'MAIL_FOLDER_NOT_FOUND', `Der Ordner „${folder ?? '?'}“ existiert im Postfach nicht.`);
  }
  if (e.tlsFailed) {
    return new AppError(
      HttpStatus.BAD_GATEWAY,
      'MAIL_TLS_FAILED',
      'Die verschlüsselte Verbindung zum Postfach ist fehlgeschlagen (MAIL_IMAP_SECURITY und Port prüfen).',
    );
  }
  return new AppError(HttpStatus.BAD_GATEWAY, 'MAIL_UNAVAILABLE', 'Das Postfach ist derzeit nicht erreichbar. Bitte später erneut versuchen.');
}

async function imap<T>(call: () => Promise<T>, folder?: string): Promise<T> {
  try {
    return await call();
  } catch (err) {
    throw mailError(err, folder);
  }
}

/** IMAP implementation (imapflow). Opens one connection per operation. */
@Injectable()
export class ImapMailbox implements MailboxClient {
  constructor(private readonly config: AppConfig) {}

  private async connect(): Promise<ImapFlow> {
    const e = this.config.env;
    const client = new ImapFlow({
      host: e.MAIL_IMAP_HOST,
      port: e.MAIL_IMAP_PORT,
      secure: e.MAIL_IMAP_SECURITY === 'tls',
      // starttls: the upgrade is mandatory; none: only for the local test mailbox
      doSTARTTLS: e.MAIL_IMAP_SECURITY === 'starttls' ? true : e.MAIL_IMAP_SECURITY === 'none' ? false : undefined,
      auth: { user: e.MAIL_IMAP_USER ?? '', pass: e.MAIL_IMAP_PASSWORD },
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 60_000,
      // Bounds memory against oversized server responses; larger messages are not downloaded anyway.
      maxLiteralSize: MAX_MESSAGE_BYTES + 1024 * 1024,
      maxResponseSize: MAX_MESSAGE_BYTES + 2 * 1024 * 1024,
    });
    // Errors surface through the awaited calls; without a listener an 'error' event would end the process.
    client.on('error', (err: Error) => logger.warn(`IMAP-Verbindung: ${err.message}`));
    await imap(() => client.connect());
    return client;
  }

  private static async disconnect(client: ImapFlow): Promise<void> {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }

  async withInbox<T>(work: (inbox: InboxSession) => Promise<T>): Promise<T> {
    const folder = this.config.env.MAIL_INBOX_FOLDER;
    const client = await this.connect();
    try {
      const lock = await imap(() => client.getMailboxLock(folder), folder);
      try {
        return await work({
          folder,
          unread: (limit) =>
            imap(async () => {
              const uids = ((await client.search({ seen: false }, { uid: true })) || []).sort((a, b) => a - b);
              const batch = uids.slice(0, limit);
              if (batch.length === 0) return { messages: [], more: false };
              const meta = new Map<number, { size: number; internalDate: Date | null }>();
              for await (const m of client.fetch(batch, { uid: true, size: true, internalDate: true }, { uid: true })) {
                meta.set(m.uid, { size: m.size ?? 0, internalDate: m.internalDate ? new Date(m.internalDate) : null });
              }
              const small = batch.filter((uid) => (meta.get(uid)?.size ?? 0) <= MAX_MESSAGE_BYTES);
              const sources = new Map<number, Buffer>();
              if (small.length > 0) {
                for await (const m of client.fetch(small, { uid: true, source: true }, { uid: true })) {
                  if (m.source) sources.set(m.uid, m.source);
                }
              }
              const messages = batch.map((uid) => ({
                uid,
                size: meta.get(uid)?.size ?? 0,
                internalDate: meta.get(uid)?.internalDate ?? null,
                source: sources.get(uid) ?? null,
              }));
              return { messages, more: uids.length > batch.length };
            }, folder),
          markRead: async (uids) => {
            if (uids.length > 0) await imap(() => client.messageFlagsAdd(uids, ['\\Seen'], { uid: true }), folder);
          },
        });
      } finally {
        lock.release();
      }
    } finally {
      await ImapMailbox.disconnect(client);
    }
  }

  async saveDraft(raw: Buffer): Promise<{ folder: string; createdFolder: boolean }> {
    const client = await this.connect();
    try {
      const target = await this.draftsFolder(client);
      const stored = await imap(() => client.append(target.folder, raw, ['\\Draft', '\\Seen']), target.folder);
      if (!stored) {
        throw new AppError(HttpStatus.BAD_GATEWAY, 'MAIL_DRAFT_FAILED', 'Der Entwurf konnte nicht im Postfach gespeichert werden.');
      }
      return target;
    } finally {
      await ImapMailbox.disconnect(client);
    }
  }

  /**
   * Configured folder (must exist – a typo should not silently create a new folder), otherwise
   * the folder marked \Drafts (RFC 6154), otherwise one named "Drafts"/"Entwürfe", otherwise
   * "Drafts" is created (e.g. on the local test server, which starts with an inbox only).
   */
  private async draftsFolder(client: ImapFlow): Promise<{ folder: string; createdFolder: boolean }> {
    const configured = this.config.env.MAIL_DRAFTS_FOLDER;
    const folders = await imap(() => client.list());
    if (configured) {
      if (!folders.some((f) => f.path === configured)) {
        throw new AppError(
          HttpStatus.BAD_GATEWAY,
          'MAIL_FOLDER_NOT_FOUND',
          `Der Entwurfsordner „${configured}“ existiert im Postfach nicht (MAIL_DRAFTS_FOLDER prüfen).`,
        );
      }
      return { folder: configured, createdFolder: false };
    }
    const found = folders.find((f) => f.specialUse === '\\Drafts') ?? folders.find((f) => /^(drafts|entw(ü|ue)rfe)$/i.test(f.name));
    if (found) return { folder: found.path, createdFolder: false };
    const created = await imap(() => client.mailboxCreate('Drafts'));
    return { folder: created.path, createdFolder: true };
  }
}
