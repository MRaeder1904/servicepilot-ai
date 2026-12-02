import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { uuidParam } from '../common/validation.js';
import { revisionActionSchema } from '../inquiries/inquiries.schemas.js';
import { MailDraftsService } from './mail-drafts.service.js';
import { MailImportService } from './mail-import.service.js';

@ApiTags('Postfach')
@ApiCookieAuth()
@Roles('SUPPORT', 'ADMIN')
@Controller()
export class MailController {
  constructor(
    private readonly imports: MailImportService,
    private readonly drafts: MailDraftsService,
  ) {}

  @Post('mail/fetch')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ungelesene E-Mails des Postfachs als Anfragen übernehmen.',
    description: 'Übernommene und übersprungene E-Mails werden als gelesen markiert. Es wird nichts versendet.',
  })
  fetch(@CurrentUser() user: AuthUser) {
    return this.imports.fetch(user);
  }

  @Get('mail/status')
  @ApiOperation({ summary: 'Status der Postfach-Anbindung und des letzten Abrufs.' })
  status() {
    return this.imports.status();
  }

  @Post('inquiries/:id/mail-draft')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Freigegebene Antwort als Entwurf im Postfach ablegen (kein Versand).',
    description: 'Legt genau die freigegebene Fassung als Antwort-Entwurf im Entwurfsordner ab. Versendet wird sie von Menschen im E-Mail-Programm.',
  })
  saveDraft(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: revisionActionSchema }) body: z.infer<typeof revisionActionSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.drafts.saveDraft(id, body.expectedRevision, user);
  }
}
