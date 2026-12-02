import { Module } from '@nestjs/common';
import { MailController } from './mail.controller.js';
import { MailDraftsService } from './mail-drafts.service.js';
import { MailImportService } from './mail-import.service.js';
import { MailPoller } from './mail.poller.js';
import { ImapMailbox, MAILBOX } from './mailbox.js';

/** Service mailbox via IMAP: e-mails become inquiries, approved replies become drafts. No sending. */
@Module({
  controllers: [MailController],
  providers: [MailImportService, MailDraftsService, MailPoller, { provide: MAILBOX, useClass: ImapMailbox }],
})
export class MailModule {}
