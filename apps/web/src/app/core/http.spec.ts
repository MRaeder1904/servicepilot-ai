import { HttpErrorResponse } from '@angular/common/http';
import { toApiError } from './http';

describe('toApiError', () => {
  it('uses code and German message from the API error body', () => {
    const err = new HttpErrorResponse({
      status: 409,
      error: { statusCode: 409, code: 'REVISION_CONFLICT', message: 'Der Entwurf wurde zwischenzeitlich geändert.', details: { currentRevision: 3 } },
    });
    const apiError = toApiError(err);
    expect(apiError.status).toBe(409);
    expect(apiError.code).toBe('REVISION_CONFLICT');
    expect(apiError.message).toContain('zwischenzeitlich');
    expect(apiError.details).toEqual({ currentRevision: 3 });
  });

  it('maps network failures and unknown errors to understandable messages', () => {
    expect(toApiError(new HttpErrorResponse({ status: 0 })).message).toMatch(/nicht erreichbar/);
    expect(toApiError(new HttpErrorResponse({ status: 502, error: '<html>' })).code).toBe('HTTP_502');
    expect(toApiError(new Error('x')).code).toBe('UNKNOWN');
  });
});
