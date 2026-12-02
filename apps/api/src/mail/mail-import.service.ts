import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { ParsedMail } from 'mailparser';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AppError, conflict } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { inquiries, inquiryEmails } from '../database/schema.js';
import { parseMail, skipReason, toIncomingMail, type SkipReason } from './mail-message.js';
import { MAILBOX, type InboxMessage, type MailboxClient } from './mailbox.js';

export type NotImportedReason = SkipReason | 'DUPLICATE' | 'UNREADABLE';

export interface FetchSummary {
  fetchedAt: string;
  imported: number;
  inquiries: { id: string; referenceNumber: number; subject: string }[];
  /** Read but not taken over (marked as read), by reason. */
  skipped: Partial<Record<NotImportedReason, number>>;
  /** Too large to download – left unread in the mailbox for manual handling. */
  tooLarge: number;
  /** More unread messages than MAIL_FETCH_LIMIT – fetch again. */
  moreAvailable: boolean;
}

type Outcome = { imported: FetchSummary['inquiries'][number] } | { skipped: NotImportedReason };

function isUniqueViolation(err: unknown): boolean {
  const code = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e ? (e as { code: unknown }).code : undefined);
  return code(err) === '23505' || code((err as { cause?: unknown } | null)?.cause) === '23505';
}

/**
 * Takes over unread e-mails of the service mailbox as inquiries. Imported and skipped messages
 * are marked as read; the Message-ID additionally prevents duplicates (e.g. if marking failed).
 * Runs never overlap: a fetch started while another one runs joins it.
 */
@Injectable()
export class MailImportService {
  private readonly logger = new Logger('Postfach');
  private running: Promise<FetchSummary> | null = null;
  private lastFetch: FetchSummary | null = null;
  private lastError: { at: string; code: string; message: string } | null = null;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
    @Inject(MAILBOX) private readonly mailbox: MailboxClient,
    private readonly audit: AuditService,
  ) {}

  ensureEnabled(): void {
    if (!this.config.mail.enabled) {
      throw conflict('MAIL_DISABLED', 'Die Postfach-Anbindung ist nicht aktiviert (MAIL_ENABLED=false).');
    }
  }

  fetch(actor: AuthUser | null): Promise<FetchSummary> {
    this.ensureEnabled();
    this.running ??= this.run(actor).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Resolves once a running fetch has finished (used on shutdown). */
  async idle(): Promise<void> {
    await this.running?.catch(() => undefined);
  }

  status() {
    const m = this.config.mail;
    return {
      enabled: m.enabled,
      pollIntervalSec: m.pollIntervalSec,
      fetchLimit: m.fetchLimit,
      running: this.running !== null,
      lastFetch: this.lastFetch,
      lastError: this.lastError,
    };
  }

  private async run(actor: AuthUser | null): Promise<FetchSummary> {
    const own = this.config.mail.fromAddress ?? '';
    try {
      const summary = await this.mailbox.withInbox(async (inbox) => {
        const { messages, more } = await inbox.unread(this.config.mail.fetchLimit);
        const result: FetchSummary = {
          fetchedAt: new Date().toISOString(),
          imported: 0,
          inquiries: [],
          skipped: {},
          tooLarge: 0,
          moreAvailable: more,
        };
        const done: number[] = [];
        for (const message of messages) {
          if (!message.source) {
            result.tooLarge++;
            continue;
          }
          const outcome = await this.importOne(message, message.source, inbox.folder, own, actor);
          if ('imported' in outcome) {
            result.imported++;
            result.inquiries.push(outcome.imported);
          } else {
            result.skipped[outcome.skipped] = (result.skipped[outcome.skipped] ?? 0) + 1;
          }
          done.push(message.uid);
        }
        await inbox.markRead(done);
        return result;
      });
      this.lastFetch = summary;
      this.lastError = null;
      if (summary.imported > 0 || summary.tooLarge > 0 || Object.keys(summary.skipped).length > 0) {
        await this.audit.record({
          actorId: actor?.id ?? null,
          action: 'mail.fetched',
          entityType: 'mailbox',
          entityId: this.config.mail.inboxFolder,
          details: { imported: summary.imported, skipped: summary.skipped, tooLarge: summary.tooLarge, automatic: actor === null },
        });
      }
      if (summary.imported > 0) this.logger.log(`${summary.imported} E-Mail(s) als Anfrage übernommen.`);
      return summary;
    } catch (err) {
      if (err instanceof AppError && err.code.startsWith('MAIL_')) {
        this.lastError = { at: new Date().toISOString(), code: err.code, message: err.message };
      }
      throw err;
    }
  }

  private async importOne(
    message: InboxMessage,
    source: Buffer,
    folder: string,
    ownAddress: string,
    actor: AuthUser | null,
  ): Promise<Outcome> {
    let parsed: ParsedMail;
    try {
      parsed = await parseMail(source);
    } catch {
      return { skipped: 'UNREADABLE' };
    }
    const reason = skipReason(parsed, ownAddress);
    if (reason) return { skipped: reason };

    const mail = toIncomingMail(parsed, source, message.internalDate);
    const [duplicate] = await this.db
      .select({ id: inquiryEmails.inquiryId })
      .from(inquiryEmails)
      .where(eq(inquiryEmails.messageKey, mail.messageKey));
    if (duplicate) return { skipped: 'DUPLICATE' };

    try {
      const created = await this.db.transaction(async (tx) => {
        const [inquiry] = await tx
          .insert(inquiries)
          .values({
            subject: mail.subject,
            message: mail.message,
            // With Reply-To (e.g. a contact form) the person is the Reply-To, not the sending system.
            customerName: mail.replyTo ? mail.replyTo.name : mail.from.name,
            source: 'EMAIL',
            createdBy: null,
          })
          .returning({ id: inquiries.id, referenceNumber: inquiries.referenceNumber, subject: inquiries.subject });
        await tx.insert(inquiryEmails).values({
          inquiryId: inquiry!.id,
          messageKey: mail.messageKey,
          messageId: mail.messageId,
          references: mail.references,
          fromAddress: mail.from.address,
          fromName: mail.from.name,
          replyToAddress: mail.replyTo?.address ?? null,
          replyToName: mail.replyTo?.name ?? null,
          originalSubject: mail.originalSubject,
          receivedAt: mail.receivedAt,
          mailbox: folder,
          attachmentCount: mail.attachmentCount,
          truncated: mail.truncated,
        });
        await this.audit.record(
          {
            actorId: actor?.id ?? null,
            action: 'inquiry.imported',
            entityType: 'inquiry',
            entityId: inquiry!.id,
            details: { attachments: mail.attachmentCount, truncated: mail.truncated },
          },
          tx,
        );
        return inquiry!;
      });
      return { imported: { id: created.id, referenceNumber: created.referenceNumber!, subject: created.subject } };
    } catch (err) {
      if (isUniqueViolation(err)) return { skipped: 'DUPLICATE' };
      throw err;
    }
  }
}
