import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { conflict, notFound } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { approvals, inquiries, mailMessages, replyDrafts } from '../database/schema.js';
import { loadMailInfo, type MailInfo } from './mail-info.js';
import { buildReplyDraft, replyReferences, threadReplySubject } from './mail-message.js';
import { MAILBOX, type MailboxClient } from './mailbox.js';
import { MailImportService } from './mail-import.service.js';

/**
 * Stores the approved reply as a draft in the mailbox. Nothing is sent: a person opens the
 * draft in their e-mail program and sends it there.
 */
@Injectable()
export class MailDraftsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
    @Inject(MAILBOX) private readonly mailbox: MailboxClient,
    private readonly imports: MailImportService,
    private readonly audit: AuditService,
  ) {}

  async saveDraft(inquiryId: string, expectedRevision: number, user: AuthUser): Promise<MailInfo> {
    this.imports.ensureEnabled();
    await this.db.transaction(async (tx) => {
      // Row lock: two clicks at the same time must not create two drafts.
      const [inquiry] = await tx
        .select({ id: inquiries.id, source: inquiries.source, referenceNumber: inquiries.referenceNumber })
        .from(inquiries)
        .where(eq(inquiries.id, inquiryId))
        .for('update');
      if (!inquiry) throw notFound('Anfrage nicht gefunden.');
      const [latestIncoming] = await tx
        .select()
        .from(mailMessages)
        .where(and(eq(mailMessages.inquiryId, inquiryId), eq(mailMessages.direction, 'IN')))
        .orderBy(desc(mailMessages.createdAt), desc(mailMessages.id))
        .limit(1);
      if (inquiry.source !== 'EMAIL' || !latestIncoming) {
        throw conflict('NOT_FROM_EMAIL', 'Diese Anfrage stammt nicht aus dem Postfach – es gibt keine E-Mail, auf die geantwortet werden kann.');
      }
      const [draft] = await tx.select().from(replyDrafts).where(eq(replyDrafts.inquiryId, inquiryId));
      if (!draft || draft.status !== 'APPROVED' || draft.approvedRevision === null) {
        throw conflict('DRAFT_NOT_APPROVED', 'Nur eine freigegebene Antwort kann als Entwurf ins Postfach gelegt werden.');
      }
      if (draft.revision !== expectedRevision) {
        throw conflict('REVISION_CONFLICT', 'Der Entwurf wurde zwischenzeitlich geändert. Bitte laden Sie den aktuellen Stand.', {
          currentRevision: draft.revision,
        });
      }
      const [stored] = await tx
        .select({ id: mailMessages.id })
        .from(mailMessages)
        .where(and(eq(mailMessages.inquiryId, inquiryId), eq(mailMessages.direction, 'OUT'), eq(mailMessages.draftRevision, draft.approvedRevision)))
        .limit(1);
      if (stored) throw conflict('MAIL_DRAFT_EXISTS', 'Diese freigegebene Fassung liegt bereits als Entwurf im Postfach.');

      // Exactly the text of the approval record (immutable), not a value that could change later.
      const [approval] = await tx
        .select({ text: approvals.text })
        .from(approvals)
        .where(and(eq(approvals.draftId, draft.id), eq(approvals.revision, draft.approvedRevision)))
        .orderBy(desc(approvals.approvedAt))
        .limit(1);
      if (!approval) throw conflict('DRAFT_NOT_APPROVED', 'Zur freigegebenen Fassung wurde kein Freigabeeintrag gefunden.');

      // The reply answers the latest e-mail of the customer and continues its thread.
      const from = { address: this.config.mail.fromAddress!, name: this.config.mail.fromName };
      const to = latestIncoming.replyToAddress
        ? { address: latestIncoming.replyToAddress, name: latestIncoming.replyToName }
        : { address: latestIncoming.fromAddress!, name: latestIncoming.fromName };
      const subject = threadReplySubject(latestIncoming.subject, inquiry.referenceNumber!);
      const references = replyReferences(latestIncoming.references, latestIncoming.messageId);
      const { raw, messageId } = await buildReplyDraft({ from, to, subject, inReplyTo: latestIncoming.messageId, references, text: approval.text });
      const saved = await this.mailbox.saveDraft(raw);
      await tx.insert(mailMessages).values({
        inquiryId,
        direction: 'OUT',
        messageKey: messageId,
        messageId,
        references,
        fromAddress: from.address,
        fromName: from.name,
        toAddress: to.address,
        toName: to.name,
        subject,
        body: approval.text,
        mailbox: saved.folder,
        draftRevision: draft.approvedRevision,
        createdBy: user.id,
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'mail.draft_saved',
          entityType: 'inquiry',
          entityId: inquiryId,
          details: { revision: draft.approvedRevision, folder: saved.folder, createdFolder: saved.createdFolder },
        },
        tx,
      );
    });
    return (await loadMailInfo(this.db, inquiryId))!;
  }
}
