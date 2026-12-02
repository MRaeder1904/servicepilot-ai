import { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/http-exception.filter.js';
import { createValidationPipe } from './common/validation.js';

/** HTTP setup shared by main.ts and the e2e/integration tests. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  const express = app.getHttpAdapter().getInstance() as Express;
  // Behind the nginx reverse proxy (Docker): use X-Forwarded-For from private networks only.
  express.set('trust proxy', 'loopback, uniquelocal');
  express.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-origin' } }));
  app.use(cookieParser());
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
}
