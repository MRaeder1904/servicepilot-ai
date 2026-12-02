import { Module } from '@nestjs/common';
import { AiModule } from './ai/ai.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { EvaluationModule } from './evaluation/evaluation.module.js';
import { InquiriesModule } from './inquiries/inquiries.module.js';
import { MailModule } from './mail/mail.module.js';
import { SystemModule } from './system/system.module.js';

/**
 * Modular monolith. Infrastructure: Config, Database, Audit, AI providers.
 * Domains: Auth, Documents (knowledge base + processing), Inquiries (analysis, drafts,
 * approvals, feedback), Mail (mailbox import, reply drafts), Evaluation, System.
 */
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    AuditModule,
    AiModule,
    AuthModule,
    DocumentsModule,
    InquiriesModule,
    MailModule,
    EvaluationModule,
    SystemModule,
  ],
})
export class AppModule {}
