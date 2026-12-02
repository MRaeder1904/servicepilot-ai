import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { DatasetService } from './dataset.service.js';
import { EvaluationController } from './evaluation.controller.js';
import { EvaluationService } from './evaluation.service.js';

@Module({
  imports: [AnalysisModule],
  controllers: [EvaluationController],
  providers: [DatasetService, EvaluationService],
  exports: [DatasetService, EvaluationService],
})
export class EvaluationModule {}
