import { eq } from 'drizzle-orm';
import type { DbOrTx } from '../database/database.module.js';
import { inquiryEmails, users } from '../database/schema.js';

/** E-mail origin of an inquiry and the state of the reply draft in the mailbox (null = not from e-mail). */
export async function loadMailInfo(db: DbOrTx, inquiryId: string) {
  const [row] = await db
    .select({
      fromAddress: inquiryEmails.fromAddress,
      fromName: inquiryEmails.fromName,
      replyToAddress: inquiryEmails.replyToAddress,
      replyToName: inquiryEmails.replyToName,
      originalSubject: inquiryEmails.originalSubject,
      receivedAt: inquiryEmails.receivedAt,
      mailbox: inquiryEmails.mailbox,
      attachmentCount: inquiryEmails.attachmentCount,
      truncated: inquiryEmails.truncated,
      draftSavedAt: inquiryEmails.draftSavedAt,
      draftSavedRevision: inquiryEmails.draftSavedRevision,
      draftSavedByName: users.displayName,
      draftFolder: inquiryEmails.draftFolder,
    })
    .from(inquiryEmails)
    .leftJoin(users, eq(users.id, inquiryEmails.draftSavedBy))
    .where(eq(inquiryEmails.inquiryId, inquiryId));
  return row ?? null;
}

export type MailInfo = NonNullable<Awaited<ReturnType<typeof loadMailInfo>>>;
