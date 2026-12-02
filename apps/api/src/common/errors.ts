import { HttpException, HttpStatus } from '@nestjs/common';

/** Uniform error body: { statusCode, code, message, details? }. Messages are German (shown in UI). */
export class AppError extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super({ statusCode: status, code, message, ...(details === undefined ? {} : { details }) }, status);
  }
}

export const notFound = (message = 'Eintrag nicht gefunden.') =>
  new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', message);

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.BAD_REQUEST, code, message, details);

export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.CONFLICT, code, message, details);

export const forbidden = (message = 'Für diese Aktion fehlt die Berechtigung.') =>
  new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', message);

export const unauthorized = (code = 'UNAUTHENTICATED', message = 'Bitte melden Sie sich an.') =>
  new AppError(HttpStatus.UNAUTHORIZED, code, message);
