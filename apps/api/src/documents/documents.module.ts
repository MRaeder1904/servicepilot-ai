import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { AppConfig } from '../config/app-config.js';
import { DocumentProcessingService } from './document-processing.service.js';
import { ChunksController, DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { FileStorageService } from './file-storage.service.js';
import { ProcessingWorker } from './processing.worker.js';

@Module({
  imports: [
    MulterModule.registerAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        // In-memory upload; content is validated (type + magic bytes) before it is stored.
        limits: { fileSize: config.env.UPLOAD_MAX_BYTES, files: 1, fields: 10 },
        defParamCharset: 'utf8',
      }),
    }),
  ],
  controllers: [DocumentsController, ChunksController],
  providers: [DocumentsService, DocumentProcessingService, FileStorageService, ProcessingWorker],
  exports: [DocumentsService, DocumentProcessingService],
})
export class DocumentsModule {}
