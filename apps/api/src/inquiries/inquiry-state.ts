import { eq } from 'drizzle-orm';
import { conflict, notFound } from '../common/errors.js';
import type { DbOrTx } from '../database/database.module.js';
import { inquiries } from '../database/schema.js';

export const INQUIRY_DONE_MESSAGE = 'Die Anfrage ist erledigt. Öffnen Sie sie wieder, um weiterzuarbeiten.';

/**
 * Locks the inquiry row (inside a transaction) and refuses changes to a DONE inquiry: a closed
 * inquiry is read-only until a person reopens it (or the customer writes again).
 */
export async function lockOpenInquiry(tx: DbOrTx, inquiryId: string) {
  const [inquiry] = await tx
    .select({ id: inquiries.id, status: inquiries.status, source: inquiries.source, referenceNumber: inquiries.referenceNumber })
    .from(inquiries)
    .where(eq(inquiries.id, inquiryId))
    .for('update');
  if (!inquiry) throw notFound('Anfrage nicht gefunden.');
  if (inquiry.status === 'DONE') throw conflict('INQUIRY_DONE', INQUIRY_DONE_MESSAGE);
  return inquiry;
}

/** Status of an inquiry that is (re)opened, derived from its reply draft. */
export function openStatus(draftStatus: 'DRAFT' | 'APPROVED' | null | undefined): 'NEW' | 'IN_REVIEW' | 'APPROVED' {
  if (!draftStatus) return 'NEW';
  return draftStatus === 'APPROVED' ? 'APPROVED' : 'IN_REVIEW';
}
