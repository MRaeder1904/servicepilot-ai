import { createHash } from 'node:crypto';
import { simpleParser, type AddressObject, type EmailAddress, type ParsedMail } from 'mailparser';
import MailComposer from 'nodemailer/lib/mail-composer';

const PARSER_OPTIONS = { skipImageLinks: true, skipTextLinks: true, skipTextToHtml: true };

/**
 * Parses a raw message. mailparser converts HTML to text only for single-part HTML mails, so
 * for HTML with attachments (typical for photos of a damage) the HTML is converted here –
 * with mailparser's own conversion including its limits for length and nesting depth.
 */
export async function parseMail(source: Buffer): Promise<ParsedMail> {
  const mail = await simpleParser(source, PARSER_OPTIONS);
  if (!mail.text?.trim() && typeof mail.html === 'string' && mail.html.trim()) {
    const htmlOnly = Buffer.from(
      `Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(mail.html).toString('base64')}`,
    );
    mail.text = (await simpleParser(htmlOnly, PARSER_OPTIONS)).text;
  }
  return mail;
}

/** Same limits as for inquiries entered in the form (see inquiries.schemas.ts). */
export const MAX_SUBJECT_LENGTH = 200;
export const MAX_MESSAGE_LENGTH = 8000;
/** Larger messages are left unread in the mailbox and reported (e.g. many photos attached). */
export const MAX_MESSAGE_BYTES = 20 * 1024 * 1024;

export const EMPTY_BODY_TEXT = '(Die E-Mail enthält keinen Text.)';

/** Why a message was not taken over as an inquiry. */
export type SkipReason = 'AUTO_REPLY' | 'BULK' | 'OWN_ADDRESS' | 'NO_SENDER';

export interface MailAddress {
  address: string;
  name: string | null;
}

/** Everything that is stored from an incoming e-mail. */
export interface IncomingMail {
  messageKey: string;
  messageId: string | null;
  references: string[];
  from: MailAddress;
  replyTo: MailAddress | null;
  /** Subject for the inquiry (whitespace collapsed, shortened if necessary). */
  subject: string;
  /** Subject as received, used for the reply ("Re: …"). */
  originalSubject: string;
  message: string;
  truncated: boolean;
  receivedAt: Date | null;
  attachmentCount: number;
}

function headerText(mail: ParsedMail, name: string): string {
  const value: unknown = mail.headers.get(name);
  if (typeof value === 'string') return value.trim().toLowerCase();
  if (value && typeof value === 'object' && 'value' in value && typeof value.value === 'string') {
    return value.value.trim().toLowerCase();
  }
  return '';
}

/** Presence check on the raw header lines (mailparser files List-* headers under "list"). */
const hasHeader = (mail: ParsedMail, name: string) => mail.headerLines.some((h) => h.key === name);

function firstAddress(obj: AddressObject | undefined): MailAddress | null {
  const entry: EmailAddress | undefined = obj?.value.find((v) => !!v.address);
  if (!entry?.address) return null;
  return { address: entry.address.trim(), name: entry.name.trim() || null };
}

/**
 * Messages that are not inquiries of a person: auto replies and delivery reports (would
 * otherwise create inquiries from out-of-office notes and could cause reply loops), mailing
 * lists/bulk mail and messages sent from the service mailbox itself.
 */
export function skipReason(mail: ParsedMail, ownAddress: string): SkipReason | null {
  const from = firstAddress(mail.from);
  if (!from) return 'NO_SENDER';
  if (from.address.toLowerCase() === ownAddress.trim().toLowerCase()) return 'OWN_ADDRESS';
  const autoSubmitted = headerText(mail, 'auto-submitted');
  if (
    (autoSubmitted && autoSubmitted !== 'no') ||
    hasHeader(mail, 'x-autoreply') ||
    hasHeader(mail, 'x-autorespond') ||
    headerText(mail, 'content-type') === 'multipart/report' ||
    /^(mailer-daemon|postmaster)@/i.test(from.address)
  ) {
    return 'AUTO_REPLY';
  }
  if (['bulk', 'junk', 'list', 'auto_reply'].includes(headerText(mail, 'precedence')) || hasHeader(mail, 'list-id')) {
    return 'BULK';
  }
  return null;
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function shorten(text: string, max: number): { text: string; truncated: boolean } {
  return text.length <= max ? { text, truncated: false } : { text: `${text.slice(0, max - 1).trimEnd()}…`, truncated: true };
}

/** Normalises the body: unified line breaks, no trailing spaces, at most one empty line in a row. */
export function normalizeBody(text: string | undefined): string {
  const normalized = (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return normalized || EMPTY_BODY_TEXT;
}

/**
 * Maps a parsed e-mail to the stored inquiry data. The text is taken as data like any
 * inquiry from the form (HTML-only mails are converted to text by mailparser); attachments
 * are not processed, only counted.
 */
export function toIncomingMail(mail: ParsedMail, raw: Buffer, receivedAt: Date | null): IncomingMail {
  const from = firstAddress(mail.from);
  if (!from) throw new Error('E-Mail ohne Absender');
  const originalSubject = collapse(mail.subject ?? '');
  const subject = shorten(originalSubject || '(ohne Betreff)', MAX_SUBJECT_LENGTH).text;
  const body = shorten(normalizeBody(mail.text), MAX_MESSAGE_LENGTH);
  const messageId = mail.messageId?.trim() || null;
  const references = mail.references === undefined ? [] : Array.isArray(mail.references) ? mail.references : [mail.references];
  return {
    messageKey: messageId ?? `sha256:${createHash('sha256').update(raw).digest('hex')}`,
    messageId,
    references,
    from,
    replyTo: firstAddress(mail.replyTo),
    subject,
    originalSubject,
    message: body.text,
    truncated: body.truncated,
    receivedAt: receivedAt ?? mail.date ?? null,
    attachmentCount: mail.attachments.filter((a) => !a.related).length,
  };
}

/** "Re: <subject>" – an existing "Re:"/"AW:" prefix is kept instead of being doubled. */
export function replySubject(originalSubject: string): string {
  const subject = collapse(originalSubject);
  if (!subject) return 'Ihre Anfrage';
  return /^(re|aw)\s*:/i.test(subject) ? subject : `Re: ${subject}`;
}

export interface ReplyDraftInput {
  from: MailAddress;
  to: MailAddress;
  originalSubject: string;
  originalMessageId: string | null;
  originalReferences: string[];
  /** Exactly the approved text. */
  text: string;
}

/**
 * Builds the reply as a MIME message for the drafts folder. Only composes the message –
 * there is no transport: a person sends the draft from their e-mail program.
 */
export async function buildReplyDraft(input: ReplyDraftInput): Promise<{ raw: Buffer; messageId: string }> {
  const references = input.originalMessageId ? [...input.originalReferences, input.originalMessageId] : undefined;
  const node = new MailComposer({
    from: { name: input.from.name ?? '', address: input.from.address },
    to: { name: input.to.name ?? '', address: input.to.address },
    subject: replySubject(input.originalSubject),
    inReplyTo: input.originalMessageId ?? undefined,
    references,
    date: new Date(),
    text: input.text,
  }).compile();
  const messageId = node.messageId();
  return { raw: await node.build(), messageId };
}
