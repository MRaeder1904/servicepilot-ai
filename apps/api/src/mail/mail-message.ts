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
  /** In-Reply-To of the message (null if missing). */
  inReplyTo: string | null;
  references: string[];
  from: MailAddress;
  replyTo: MailAddress | null;
  /** Subject for the inquiry (whitespace collapsed, shortened if necessary). */
  subject: string;
  /** Subject as received (whitespace collapsed, at most 998 characters), used for the reply ("Re: …"). */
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
  // 998 = maximum line length of an e-mail header (RFC 5322)
  const originalSubject = shorten(collapse(mail.subject ?? ''), 998).text;
  const subject = shorten(originalSubject || '(ohne Betreff)', MAX_SUBJECT_LENGTH).text;
  const body = shorten(normalizeBody(mail.text), MAX_MESSAGE_LENGTH);
  const messageId = mail.messageId?.trim() || null;
  const references = mail.references === undefined ? [] : Array.isArray(mail.references) ? mail.references : [mail.references];
  return {
    messageKey: messageId ?? `sha256:${createHash('sha256').update(raw).digest('hex')}`,
    messageId,
    inReplyTo: mail.inReplyTo?.trim() || null,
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

/** Reference of an inquiry in reply subjects, e.g. "[ANF-1007]". */
export const referenceToken = (referenceNumber: number) => `[ANF-${referenceNumber}]`;

/** Reference number from a subject such as "Re: Wasserfleck [ANF-1007]" (null if there is none). */
export function referenceNumberInSubject(subject: string): number | null {
  const match = /\[ANF-(\d{1,9})\]/i.exec(subject);
  return match ? Number(match[1]) : null;
}

/**
 * Subject of a reply in a conversation: "Re: <subject> [ANF-n]". The reference lets a later
 * answer of the customer be matched to the inquiry even if their mail program drops the
 * In-Reply-To/References headers.
 */
export function threadReplySubject(subject: string, referenceNumber: number): string {
  const base = replySubject(subject);
  const token = referenceToken(referenceNumber);
  return base.toUpperCase().includes(token.toUpperCase()) ? base : `${base} ${token}`;
}

/** Message-IDs an incoming message refers to (In-Reply-To first, then References, newest first). */
export function referencedMessageIds(mail: Pick<IncomingMail, 'inReplyTo' | 'references'>): string[] {
  const ids = [mail.inReplyTo, ...[...mail.references].reverse()].filter((id): id is string => !!id?.trim());
  return [...new Set(ids.map((id) => id.trim()))].slice(0, 50);
}

/** Keeps the References header short in long conversations (first message + the latest ones). */
export function replyReferences(references: string[], messageId: string | null): string[] {
  const chain = messageId ? [...references, messageId] : [...references];
  return chain.length <= 20 ? chain : [chain[0]!, ...chain.slice(-19)];
}

export interface ReplyDraftInput {
  from: MailAddress;
  to: MailAddress;
  subject: string;
  /** Message-ID of the message that is answered (the latest e-mail of the customer). */
  inReplyTo: string | null;
  references: string[];
  /** Exactly the approved text. */
  text: string;
}

/**
 * Builds the reply as a MIME message for the drafts folder. Only composes the message –
 * there is no transport: a person sends the draft from their e-mail program.
 */
export async function buildReplyDraft(input: ReplyDraftInput): Promise<{ raw: Buffer; messageId: string }> {
  const node = new MailComposer({
    from: { name: input.from.name ?? '', address: input.from.address },
    to: { name: input.to.name ?? '', address: input.to.address },
    subject: input.subject,
    inReplyTo: input.inReplyTo ?? undefined,
    references: input.references.length ? input.references : undefined,
    date: new Date(),
    text: input.text,
  }).compile();
  const messageId = node.messageId();
  return { raw: await node.build(), messageId };
}

/** Upper bound for the conversation text handed to the analysis (the first message is always kept). */
export const MAX_CONVERSATION_LENGTH = 20_000;

const BERLIN = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });

/**
 * Text of all e-mails of the customer for the analysis: the first message unchanged, every
 * follow-up below a dated separator. Own replies are not included – otherwise details from an
 * earlier reply would count as "mentioned in the inquiry" in the detail check. If the
 * conversation is too long, follow-ups in the middle are left out (with a note), the latest kept.
 */
const OMISSION_NOTE_RESERVE = 64;

export function conversationText(messages: { body: string; at: Date }[]): string {
  if (messages.length === 0) return '';
  const [first, ...rest] = messages;
  const parts = rest.map((m) => `--- Weitere Nachricht vom ${BERLIN.format(m.at)} Uhr ---\n${m.body}`);
  // Room for the omission note, so the result never exceeds the limit.
  let length = first!.body.length + OMISSION_NOTE_RESERVE;
  const kept: string[] = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    if (kept.length > 0 && length + parts[i]!.length + 2 > MAX_CONVERSATION_LENGTH) break;
    kept.unshift(parts[i]!);
    length += parts[i]!.length + 2;
  }
  const omitted = parts.length - kept.length;
  const note = omitted > 0 ? [`--- ${omitted === 1 ? '1 ältere Nachricht' : `${omitted} ältere Nachrichten`} ausgelassen ---`] : [];
  return [first!.body, ...note, ...kept].join('\n\n');
}
