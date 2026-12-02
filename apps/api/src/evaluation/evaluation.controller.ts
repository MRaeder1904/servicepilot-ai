import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { uuidParam } from '../common/validation.js';
import { DatasetService } from './dataset.service.js';
import { EvaluationService } from './evaluation.service.js';

const startSchema = z.object({ split: z.enum(['DEV', 'TEST', 'ALL']).default('TEST') });
const listSchema = z.object({ mode: z.enum(['DEMO', 'REAL']).optional() });
const score = z.number().int().min(1).max(5);
const ratingSchema = z.object({
  correctness: score,
  completeness: score,
  groundedness: score,
  clarity: score,
  comment: z.string().trim().max(1000).optional().nullable(),
});

@ApiTags('Auswertung')
@ApiCookieAuth()
@Roles('ADMIN')
@Controller('evaluation')
export class EvaluationController {
  constructor(
    private readonly evaluation: EvaluationService,
    private readonly dataset: DatasetService,
  ) {}

  @Get('dataset')
  @ApiOperation({ summary: 'Evaluationsdatensatz (Version, Aufteilung, Fälle mit Referenzen).' })
  datasetSummary() {
    return this.dataset.summary();
  }

  @Get('runs')
  @ApiOperation({ summary: 'Evaluationsläufe, optional nach Modus gefiltert.' })
  list(@Query({ schema: listSchema }) query: z.infer<typeof listSchema>) {
    return this.evaluation.list(query.mode);
  }

  @Post('runs')
  @ApiOperation({ summary: 'Evaluation im aktuellen Modus starten (läuft im Hintergrund).' })
  start(@Body({ schema: startSchema }) body: z.infer<typeof startSchema>, @CurrentUser() user: AuthUser) {
    return this.evaluation.start(body.split, user.id);
  }

  @Get('runs/:id')
  @ApiOperation({ summary: 'Lauf mit Kennzahlen und Einzelergebnissen.' })
  get(@Param('id', { schema: uuidParam }) id: string) {
    return this.evaluation.get(id);
  }

  @Put('results/:id/rating')
  @ApiOperation({ summary: 'Manuelle Bewertung (1–5) eines Einzelergebnisses speichern.' })
  rate(
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: ratingSchema }) body: z.infer<typeof ratingSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.evaluation.rate(id, body, user.id);
  }
}
