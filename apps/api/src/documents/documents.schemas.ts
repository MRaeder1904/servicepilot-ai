import { z } from 'zod';
import { paginationQuery } from '../common/validation.js';

export const KNOWLEDGE_CATEGORIES = [
  'KONTAKT',
  'HAUSORDNUNG',
  'SCHADEN',
  'TERMINE',
  'MIETVERHAELTNIS',
  'UNTERLAGEN',
  'ALLGEMEIN',
] as const;
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export const createDocumentSchema = z.object({
  title: z.string().trim().min(3, 'Titel: mindestens 3 Zeichen.').max(160),
  description: z.string().trim().max(1000).default(''),
  category: z.enum(KNOWLEDGE_CATEGORIES, { message: 'Bitte eine gültige Kategorie wählen.' }),
});
export type CreateDocumentDto = z.infer<typeof createDocumentSchema>;

export const updateDocumentSchema = createDocumentSchema.partial();
export type UpdateDocumentDto = z.infer<typeof updateDocumentSchema>;

export const listDocumentsQuery = paginationQuery.extend({
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  search: z.string().trim().max(100).optional(),
});
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuery>;
