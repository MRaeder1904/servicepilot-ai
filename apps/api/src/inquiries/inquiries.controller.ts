import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { uuidParam } from '../common/validation.js';
import { AnalysisRunsService } from './analysis-runs.service.js';
import { DraftsService } from './drafts.service.js';
import {
  adoptAnalysisSchema,
  closeInquirySchema,
  createInquirySchema,
  feedbackSchema,
  listInquiriesQuery,
  revisionActionSchema,
  saveDraftSchema,
} from './inquiries.schemas.js';
import { InquiriesService } from './inquiries.service.js';

@ApiTags('Anfragen')
@ApiCookieAuth()
@Roles('SUPPORT', 'ADMIN')
@Controller('inquiries')
export class InquiriesController {
  constructor(
    private readonly inquiries: InquiriesService,
    private readonly runs: AnalysisRunsService,
    private readonly drafts: DraftsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Anfragen auflisten (paginiert, filterbar).' })
  list(@Query({ schema: listInquiriesQuery }) query: z.infer<typeof listInquiriesQuery>) {
    return this.inquiries.list(query);
  }

  @Post()
  @ApiOperation({ summary: 'Neue Kundenanfrage dauerhaft speichern.' })
  create(@Body({ schema: createInquirySchema }) body: z.infer<typeof createInquirySchema>, @CurrentUser() user: AuthUser) {
    return this.inquiries.create(body, user);
  }

  @Get('samples')
  @ApiOperation({ summary: 'Vorbereitete Demo-Anfragen (nur Eingaben, keine Referenzlösungen).' })
  samples() {
    return this.inquiries.samples();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Anfrage mit Entwurf, letzter Analyse, Quellen und Freigaben.' })
  detail(@Param('id', { schema: uuidParam }) id: string, @CurrentUser() user: AuthUser) {
    return this.inquiries.detail(id, user);
  }

  @Post(':id/close')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anfrage als erledigt markieren (beantwortet oder ohne Antwort). Es wird nichts versendet.' })
  close(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: closeInquirySchema }) body: z.infer<typeof closeInquirySchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inquiries.close(id, body, user);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @ApiOperation({ summary: 'Erledigte Anfrage wieder öffnen.' })
  reopenInquiry(@Param('id', { schema: uuidParam }) id: string, @CurrentUser() user: AuthUser) {
    return this.inquiries.reopen(id, user);
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Änderungsereignisse zur Anfrage.' })
  async history(@Param('id', { schema: uuidParam }) id: string) {
    await this.inquiries.exists(id);
    return this.audit.listFor('inquiry', id);
  }

  @Post(':id/analyses')
  @ApiOperation({
    summary: 'KI-Analyse starten (synchron).',
    description:
      'Legt einen Analyselauf an und führt ihn aus. Bei Anbieterfehlern ist status=FAILED mit errorCode gesetzt; im REAL-Modus gibt es keinen Rückfall auf simulierte Ergebnisse.',
  })
  analyze(@Param('id', { schema: uuidParam }) id: string, @CurrentUser() user: AuthUser) {
    return this.runs.run(id, user);
  }

  @Get(':id/analyses')
  @ApiOperation({ summary: 'Alle Analyseläufe der Anfrage.' })
  async analyses(@Param('id', { schema: uuidParam }) id: string) {
    await this.inquiries.exists(id);
    return this.runs.listForInquiry(id);
  }

  @Put(':id/draft')
  @ApiOperation({ summary: 'Entwurf speichern (mit Revisionsprüfung, 409 bei Konflikt).' })
  saveDraft(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: saveDraftSchema }) body: z.infer<typeof saveDraftSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.drafts.save(id, body, user);
  }

  @Post(':id/draft/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Genau die angegebene Revision freigeben (interne Bestätigung, kein Versand).' })
  approve(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: revisionActionSchema }) body: z.infer<typeof revisionActionSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.drafts.approve(id, body, user);
  }

  @Post(':id/draft/reopen')
  @HttpCode(200)
  @ApiOperation({ summary: 'Freigegebenen Entwurf erneut zur Bearbeitung öffnen.' })
  reopen(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: revisionActionSchema }) body: z.infer<typeof revisionActionSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.drafts.reopen(id, body, user);
  }

  @Post(':id/draft/adopt')
  @HttpCode(200)
  @ApiOperation({ summary: 'Entwurf ausdrücklich durch das Ergebnis einer Analyse ersetzen.' })
  adopt(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: adoptAnalysisSchema }) body: z.infer<typeof adoptAnalysisSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.drafts.adopt(id, body, user);
  }

  @Get(':id/draft/revisions')
  @ApiOperation({ summary: 'Gespeicherte Revisionen des Entwurfs.' })
  revisions(@Param('id', { schema: uuidParam }) id: string) {
    return this.drafts.revisions(id);
  }
}

@ApiTags('Anfragen')
@ApiCookieAuth()
@Roles('SUPPORT', 'ADMIN')
@Controller('analyses')
export class AnalysesController {
  constructor(private readonly runs: AnalysisRunsService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Analyse mit Quellen, geprüften Zitaten und Hinweisen.' })
  get(@Param('id', { schema: uuidParam }) id: string, @CurrentUser() user: AuthUser) {
    return this.runs.getView(id, user.id);
  }

  @Get(':id/raw')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Rohausgabe des Modells und Retrieval-Details (nur ADMIN, für Auswertung).' })
  raw(@Param('id', { schema: uuidParam }) id: string) {
    return this.runs.getRaw(id);
  }

  @Put(':id/feedback')
  @ApiOperation({ summary: 'Feedback zur KI-Analyse speichern (je Benutzer eines).' })
  feedback(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: feedbackSchema }) body: z.infer<typeof feedbackSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.runs.saveFeedback(id, body, user);
  }
}
