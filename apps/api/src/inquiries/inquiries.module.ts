import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { EvaluationModule } from '../evaluation/evaluation.module.js';
import { AnalysisRunsService } from './analysis-runs.service.js';
import { DraftsService } from './drafts.service.js';
import { AnalysesController, InquiriesController } from './inquiries.controller.js';
import { InquiriesService } from './inquiries.service.js';

@Module({
  imports: [AnalysisModule, EvaluationModule],
  controllers: [InquiriesController, AnalysesController],
  providers: [InquiriesService, AnalysisRunsService, DraftsService],
})
export class InquiriesModule {}
