import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { ApiErrorBody } from './models';

/** Normalised error for UI code (German message from the API, or a generic fallback). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof HttpErrorResponse) {
    const body = err.error as Partial<ApiErrorBody> | null;
    if (err.status === 0) return new ApiError(0, 'NETWORK', 'Der Server ist nicht erreichbar. Bitte prüfen Sie Ihre Verbindung.');
    if (body && typeof body === 'object' && body.code) {
      return new ApiError(err.status, body.code, body.message ?? 'Unbekannter Fehler.', body.details);
    }
    return new ApiError(err.status, 'HTTP_' + err.status, 'Die Anfrage ist fehlgeschlagen.');
  }
  return new ApiError(0, 'UNKNOWN', 'Ein unerwarteter Fehler ist aufgetreten.');
}

/** Maps errors to ApiError and sends the user to the login page if the session ended. */
export const apiErrorInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return next(req).pipe(
    catchError((err: unknown) => {
      const apiError = toApiError(err);
      const isAuthCall = req.url.startsWith('/api/auth/');
      if (apiError.status === 401 && !isAuthCall && auth.user()) {
        auth.sessionExpired();
        void router.navigate(['/login'], { queryParams: { abgelaufen: 1, ziel: router.url } });
      }
      return throwError(() => apiError);
    }),
  );
};
