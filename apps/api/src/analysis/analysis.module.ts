import { Module } from '@nestjs/common';
import { RetrievalService } from '../retrieval/retrieval.service.js';
import { AnalysisEngine } from './analysis-engine.service.js';

@Module({
  providers: [AnalysisEngine, RetrievalService],
  exports: [AnalysisEngine, RetrievalService],
})
export class AnalysisModule {}
