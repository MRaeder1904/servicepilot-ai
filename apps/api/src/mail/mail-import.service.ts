import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { ParsedMail } from 'mailparser';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AppError, conflict } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { inquiries, mailMessages, replyDrafts } from '../database/schema.js';
import {
  parseMail,
  referencedMessageIds,
  referenceNumberInSubject,
  skipReason,
  toIncomingMail,
  type IncomingMail,
  type SkipReason,
} from './mail-message.js';
import { MAILBOX, type InboxMessage, type MailboxClient } from './mailbox.js';

export type NotImportedReason = SkipReason | 'DUPLICATE' | 'UNREADABLE';

type InquiryRef = { id: string; referenceNumber: number; subject: string };

export interface FetchSummary {
  fetchedAt: string;
  /** New inquiries created from e-mails. */
  imported: number;
  inquiries: InquiryRef[];
  /** Answers of customers attached to the conversation of an existing inquiry. */
  followUps: number;
  followUpInquiries: InquiryRef[];
  /** Read but not taken over (marked as read), by reason. */
  skipped: Partial<Record<NotImportedReason, number>>;
  /** Too large to download – left unread in the mailbox for manual handling. */
  tooLarge: number;
  /** More unread messages than MAIL_FETCH_LIMIT – fetch again. */
  moreAvailable: boolean;
}

type Outcome = { imported: InquiryRef } | { followUp: InquiryRef } | { skipped: NotImportedReason };

function isUniqueViolation(err: unknown): boolean {
  const code = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e ? (e as { code: unknown }).code : undefined);
  return code(err) === '23505' || code((err as { cause?: unknown } | null)?.cause) === '23505';
}

/**
 * Takes over unread e-mails of the service mailbox. A new e-mail becomes an inquiry; an answer of
 * the customer to an existing conversation is attached to that inquiry instead. Imported and
 * skipped messages are marked as read; the Message-ID additionally prevents duplicates (e.g. if
 * marking failed). Runs never overlap: a fetch started while another one runs joins it.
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
          followUps: 0,
          followUpInquiries: [],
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
          } else if ('followUp' in outcome) {
            result.followUps++;
            if (!result.followUpInquiries.some((i) => i.id === outcome.followUp.id)) result.followUpInquiries.push(outcome.followUp);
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
      if (summary.imported > 0 || summary.followUps > 0 || summary.tooLarge > 0 || Object.keys(summary.skipped).length > 0) {
        await this.audit.record({
          actorId: actor?.id ?? null,
          action: 'mail.fetched',
          entityType: 'mailbox',
          entityId: this.config.mail.inboxFolder,
          details: {
            imported: summary.imported,
            followUps: summary.followUps,
            skipped: summary.skipped,
            tooLarge: summary.tooLarge,
            automatic: actor === null,
          },
        });
      }
      if (summary.imported > 0 || summary.followUps > 0) {
        this.logger.log(`${summary.imported} E-Mail(s) als Anfrage übernommen, ${summary.followUps} Antwort(en) zugeordnet.`);
      }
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
      .select({ id: mailMessages.id })
      .from(mailMessages)
      .where(eq(mailMessages.messageKey, mail.messageKey));
    if (duplicate) return { skipped: 'DUPLICATE' };

    try {
      const thread = await this.findConversation(mail);
      if (thread) return { followUp: await this.attachFollowUp(thread, mail, folder, actor) };
      return { imported: await this.createInquiry(mail, folder, actor) };
    } catch (err) {
      if (isUniqueViolation(err)) return { skipped: 'DUPLICATE' };
      throw err;
    }
  }

  /**
   * Finds the inquiry an incoming e-mail answers: via In-Reply-To/References (Message-IDs of the
   * conversation, including stored reply drafts) or via the reference "[ANF-n]" in the subject.
   * Only if the sender already took part in that conversation – otherwise a mail that merely
   * mentions a reference would end up in a stranger's inquiry. No match = new inquiry.
   */
  private async findConversation(mail: IncomingMail): Promise<string | null> {
    const candidates: string[] = [];
    const ids = referencedMessageIds(mail);
    if (ids.length > 0) {
      const rows = await this.db
        .select({ inquiryId: mailMessages.inquiryId, messageId: mailMessages.messageId })
        .from(mailMessages)
        .where(inArray(mailMessages.messageId, ids));
      // In-Reply-To first, then the newest reference.
      rows.sort((a, b) => ids.indexOf(a.messageId!) - ids.indexOf(b.messageId!));
      candidates.push(...rows.map((r) => r.inquiryId));
    }
    const referenceNumber = referenceNumberInSubject(mail.originalSubject);
    if (referenceNumber !== null) {
      const [row] = await this.db
        .select({ id: inquiries.id })
        .from(inquiries)
        .where(and(eq(inquiries.referenceNumber, referenceNumber), eq(inquiries.source, 'EMAIL')));
      if (row) candidates.push(row.id);
    }

    const senders = [...new Set([mail.from.address, mail.replyTo?.address].filter((a): a is string => !!a).map((a) => a.toLowerCase()))];
    for (const inquiryId of new Set(candidates)) {
      const [participant] = await this.db
        .select({ id: mailMessages.id })
        .from(mailMessages)
        .where(
          and(
            eq(mailMessages.inquiryId, inquiryId),
            or(
              inArray(sql`lower(${mailMessages.fromAddress})`, senders),
              inArray(sql`lower(${mailMessages.replyToAddress})`, senders),
              inArray(sql`lower(${mailMessages.toAddress})`, senders),
            ),
          ),
        )
        .limit(1);
      if (participant) return inquiryId;
    }
    return null;
  }

  private incomingRow(inquiryId: string, mail: IncomingMail, folder: string) {
    return {
      inquiryId,
      direction: 'IN' as const,
      messageKey: mail.messageKey,
      messageId: mail.messageId,
      references: mail.references,
      fromAddress: mail.from.address,
      fromName: mail.from.name,
      replyToAddress: mail.replyTo?.address ?? null,
      replyToName: mail.replyTo?.name ?? null,
      subject: mail.originalSubject,
      body: mail.message,
      receivedAt: mail.receivedAt,
      mailbox: folder,
      attachmentCount: mail.attachmentCount,
      truncated: mail.truncated,
    };
  }

  private createInquiry(mail: IncomingMail, folder: string, actor: AuthUser | null): Promise<InquiryRef> {
    return this.db.transaction(async (tx) => {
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
      await tx.insert(mailMessages).values(this.incomingRow(inquiry!.id, mail, folder));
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
      return { id: inquiry!.id, referenceNumber: inquiry!.referenceNumber!, subject: inquiry!.subject };
    });
  }

  /**
   * Attaches an answer of the customer to the conversation. An approved reply is set back to
   * "in review": it answered the previous state of the conversation, and the new message needs a
   * decision by a person (the approval record itself stays unchanged in the history). A DONE
   * inquiry is reopened the same way (without reply draft: NEW).
   */
  private attachFollowUp(inquiryId: string, mail: IncomingMail, folder: string, actor: AuthUser | null): Promise<InquiryRef> {
    return this.db.transaction(async (tx) => {
      const [inquiry] = await tx
        .select({ id: inquiries.id, status: inquiries.status, referenceNumber: inquiries.referenceNumber, subject: inquiries.subject })
        .from(inquiries)
        .where(eq(inquiries.id, inquiryId))
        .for('update');
      await tx.insert(mailMessages).values(this.incomingRow(inquiryId, mail, folder));
      const now = new Date();
      const previousStatus = inquiry!.status;
      const reopened = previousStatus === 'APPROVED' || previousStatus === 'DONE';
      let status: 'NEW' | 'IN_REVIEW' | null = null;
      if (reopened) {
        const reset = await tx
          .update(replyDrafts)
          .set({ status: 'DRAFT', updatedAt: now })
          .where(and(eq(replyDrafts.inquiryId, inquiryId), eq(replyDrafts.status, 'APPROVED')))
          .returning({ id: replyDrafts.id });
        const [draft] = reset.length > 0 ? reset : await tx.select({ id: replyDrafts.id }).from(replyDrafts).where(eq(replyDrafts.inquiryId, inquiryId));
        status = draft ? 'IN_REVIEW' : 'NEW';
      }
      await tx
        .update(inquiries)
        // Database time: it is compared with the start of analyses and the creation of inquiries,
        // which are also set by the database (the API clock may differ from it).
        .set({
          lastFollowUpAt: sql`now()`,
          updatedAt: now,
          ...(status ? { status } : {}),
          ...(previousStatus === 'DONE' ? { closedAt: null, closedBy: null, resolution: null, closeNote: null } : {}),
        })
        .where(eq(inquiries.id, inquiryId));
      await this.audit.record(
        {
          actorId: actor?.id ?? null,
          action: 'inquiry.follow_up_received',
          entityType: 'inquiry',
          entityId: inquiryId,
          details: { attachments: mail.attachmentCount, truncated: mail.truncated, reopened, previousStatus },
        },
        tx,
      );
      return { id: inquiry!.id, referenceNumber: inquiry!.referenceNumber!, subject: inquiry!.subject };
    });
  }
}
