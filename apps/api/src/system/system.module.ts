import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { EvaluationModule } from '../evaluation/evaluation.module.js';
import { SystemController } from './system.controller.js';

@Module({
  imports: [AnalysisModule, EvaluationModule],
  controllers: [SystemController],
})
export class SystemModule {}
