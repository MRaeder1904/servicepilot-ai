import { asc, desc, eq } from 'drizzle-orm';
import type { DbOrTx } from '../database/database.module.js';
import { analysisRuns, inquiries, mailMessages, users } from '../database/schema.js';

/** The e-mail conversation of an inquiry, oldest first (null = inquiry not from the mailbox). */
export async function loadMailInfo(db: DbOrTx, inquiryId: string) {
  const messages = await db
    .select({
      id: mailMessages.id,
      direction: mailMessages.direction,
      fromAddress: mailMessages.fromAddress,
      fromName: mailMessages.fromName,
      replyToAddress: mailMessages.replyToAddress,
      replyToName: mailMessages.replyToName,
      toAddress: mailMessages.toAddress,
      toName: mailMessages.toName,
      subject: mailMessages.subject,
      body: mailMessages.body,
      receivedAt: mailMessages.receivedAt,
      mailbox: mailMessages.mailbox,
      attachmentCount: mailMessages.attachmentCount,
      truncated: mailMessages.truncated,
      draftRevision: mailMessages.draftRevision,
      createdByName: users.displayName,
      createdAt: mailMessages.createdAt,
    })
    .from(mailMessages)
    .leftJoin(users, eq(users.id, mailMessages.createdBy))
    .where(eq(mailMessages.inquiryId, inquiryId))
    .orderBy(asc(mailMessages.createdAt), asc(mailMessages.id));
  if (messages.length === 0) return null;

  const latestIncoming = messages.filter((m) => m.direction === 'IN').at(-1) ?? null;
  const lastDraft = messages.filter((m) => m.direction === 'OUT').at(-1) ?? null;
  return {
    messages,
    /** Recipient of the next reply: Reply-To or sender of the latest e-mail of the customer. */
    replyTo: latestIncoming
      ? latestIncoming.replyToAddress
        ? { address: latestIncoming.replyToAddress, name: latestIncoming.replyToName }
        : { address: latestIncoming.fromAddress ?? '', name: latestIncoming.fromName }
      : null,
    /** Latest reply draft stored in the mailbox (null = none yet). */
    lastDraft,
    /** True if the customer wrote again after the latest stored reply draft. */
    answeredDraft: !!lastDraft && !!latestIncoming && latestIncoming.createdAt > lastDraft.createdAt,
  };
}

export type MailInfo = NonNullable<Awaited<ReturnType<typeof loadMailInfo>>>;

/**
 * True if a follow-up e-mail of the customer arrived after the latest analysis was started (or
 * none was run yet) – the analysis should be run again to consider the whole conversation.
 */
export async function hasUnanalysedFollowUp(db: DbOrTx, inquiryId: string): Promise<boolean> {
  const [inquiry] = await db.select({ lastFollowUpAt: inquiries.lastFollowUpAt }).from(inquiries).where(eq(inquiries.id, inquiryId));
  if (!inquiry?.lastFollowUpAt) return false;
  const [run] = await db
    .select({ createdAt: analysisRuns.createdAt })
    .from(analysisRuns)
    .where(eq(analysisRuns.inquiryId, inquiryId))
    .orderBy(desc(analysisRuns.createdAt))
    .limit(1);
  return !run || inquiry.lastFollowUpAt > run.createdAt;
}
