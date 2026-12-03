import { z } from 'zod';
import { paginationQuery } from '../common/validation.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const createInquirySchema = z.object({
  subject: z.string().trim().min(3, 'Betreff: mindestens 3 Zeichen.').max(200),
  message: z.string().trim().min(10, 'Nachricht: mindestens 10 Zeichen.').max(8000),
  customerName: optionalText(120),
  building: optionalText(120),
  unit: optionalText(60),
  sampleKey: optionalText(40),
});
export type CreateInquiryDto = z.infer<typeof createInquirySchema>;

export const listInquiriesQuery = paginationQuery.extend({
  /** OPEN = everything except DONE (default view of the list). */
  status: z.enum(['OPEN', 'NEW', 'IN_REVIEW', 'APPROVED', 'DONE']).optional(),
  search: z.string().trim().max(100).optional(),
});
export type ListInquiriesQuery = z.infer<typeof listInquiriesQuery>;

export const closeInquirySchema = z.object({
  /** ANSWERED: a reply was approved (and sent by a person); NO_ANSWER: nothing to answer (e.g. thanks, advertising). */
  resolution: z.enum(['ANSWERED', 'NO_ANSWER']),
  note: optionalText(500),
});
export type CloseInquiryDto = z.infer<typeof closeInquirySchema>;

const expectedRevision = z.number().int().min(1);

export const saveDraftSchema = z.object({
  text: z.string().max(10000, 'Der Entwurf ist zu lang (max. 10.000 Zeichen).'),
  expectedRevision,
});
export type SaveDraftDto = z.infer<typeof saveDraftSchema>;

export const revisionActionSchema = z.object({ expectedRevision });
export type RevisionActionDto = z.infer<typeof revisionActionSchema>;

export const adoptAnalysisSchema = z.object({
  analysisId: z.uuid(),
  /** Required (true) when the current draft is already approved. */
  reopenApproved: z.boolean().default(false),
  expectedRevision: expectedRevision.optional(),
});
export type AdoptAnalysisDto = z.infer<typeof adoptAnalysisSchema>;

export const feedbackSchema = z.object({
  rating: z.enum(['HELPFUL', 'NOT_HELPFUL']),
  comment: z.string().trim().max(1000).optional().nullable(),
});
export type FeedbackDto = z.infer<typeof feedbackSchema>;
