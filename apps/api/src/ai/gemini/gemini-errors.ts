import { ApiError } from '@google/genai';
import { AiProviderError } from '../ai.types.js';

/**
 * Maps errors of the @google/genai SDK to stable error codes with German, user-facing messages.
 * The SDK throws `ApiError` (HTTP status + JSON error body as message) for HTTP errors and plain
 * errors (AbortError/TimeoutError, fetch failures) for timeouts and network problems.
 */
export function mapGeminiError(err: unknown): AiProviderError {
  if (err instanceof AiProviderError) return err;

  if (err instanceof ApiError) {
    const s = err.status;
    // Invalid keys may be reported as HTTP 400 with the reason API_KEY_INVALID.
    if (s === 401 || s === 403 || (s === 400 && /API_KEY_INVALID/.test(err.message)))
      return new AiProviderError(
        'PROVIDER_AUTH',
        'Der KI-Anbieter hat die Anfrage abgelehnt (API-Schlüssel ungültig oder ohne Berechtigung).',
        s,
      );
    if (s === 404)
      return new AiProviderError(
        'PROVIDER_MODEL_NOT_FOUND',
        'Das konfigurierte Modell ist beim KI-Anbieter nicht verfügbar.',
        s,
      );
    if (s === 429)
      return new AiProviderError(
        'PROVIDER_RATE_LIMITED',
        'Das Anfragelimit bzw. das kostenlose Kontingent des KI-Anbieters ist erreicht. Bitte später erneut versuchen (Limits sind in Google AI Studio einsehbar).',
        s,
      );
    if (s === 408 || s === 504)
      return new AiProviderError('PROVIDER_TIMEOUT', 'Der KI-Anbieter hat nicht rechtzeitig geantwortet.', s);
    if (s >= 500)
      return new AiProviderError(
        'PROVIDER_UNAVAILABLE',
        'Der KI-Anbieter ist derzeit nicht verfügbar. Bitte später erneut versuchen.',
        s,
      );
    return new AiProviderError(
      'PROVIDER_BAD_REQUEST',
      `Der KI-Anbieter hat die Anfrage als ungültig abgelehnt (HTTP ${s}).`,
      s,
    );
  }

  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  if (name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|aborted/i.test(message)) {
    return new AiProviderError('PROVIDER_TIMEOUT', 'Der KI-Anbieter hat nicht rechtzeitig geantwortet.');
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|network/i.test(message)) {
    return new AiProviderError('PROVIDER_UNREACHABLE', 'Der KI-Anbieter ist nicht erreichbar (Netzwerkfehler).');
  }
  return new AiProviderError('PROVIDER_ERROR', 'Unerwarteter Fehler beim KI-Anbieter.');
}
