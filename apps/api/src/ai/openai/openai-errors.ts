import { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from 'openai';
import { AiProviderError } from '../ai.types.js';

const TIMEOUT_MESSAGE = 'Der KI-Anbieter hat nicht rechtzeitig geantwortet.';

/** Maps OpenAI SDK/network errors to stable error codes with German, user-facing messages. */
export function mapOpenAiError(err: unknown): AiProviderError {
  if (err instanceof AiProviderError) return err;

  // Order matters: the timeout error is a subclass of the connection error,
  // and both are subclasses of APIError (without HTTP status).
  if (err instanceof APIConnectionTimeoutError || err instanceof APIUserAbortError) {
    return new AiProviderError('PROVIDER_TIMEOUT', TIMEOUT_MESSAGE);
  }
  if (err instanceof APIConnectionError) {
    return new AiProviderError('PROVIDER_UNREACHABLE', 'Der KI-Anbieter ist nicht erreichbar (Netzwerkfehler).');
  }

  if (err instanceof APIError && typeof err.status === 'number') {
    const s = err.status;
    const code = err.code ? `, ${err.code}` : '';
    if (s === 401 || s === 403)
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
        err.code === 'insufficient_quota' || err.code === 'credit_balance_exhausted'
          ? 'Das Guthaben/Kontingent beim KI-Anbieter ist aufgebraucht (Abrechnung der OpenAI-API-Organisation prüfen).'
          : 'Das Anfragelimit des KI-Anbieters ist erreicht. Bitte später erneut versuchen.',
        s,
      );
    if (s === 408 || s === 504) return new AiProviderError('PROVIDER_TIMEOUT', TIMEOUT_MESSAGE, s);
    if (s >= 500)
      return new AiProviderError(
        'PROVIDER_UNAVAILABLE',
        'Der KI-Anbieter ist derzeit nicht verfügbar. Bitte später erneut versuchen.',
        s,
      );
    return new AiProviderError(
      'PROVIDER_BAD_REQUEST',
      `Der KI-Anbieter hat die Anfrage als ungültig abgelehnt (HTTP ${s}${code}).`,
      s,
    );
  }

  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  if (name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|aborted/i.test(message)) {
    return new AiProviderError('PROVIDER_TIMEOUT', TIMEOUT_MESSAGE);
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|network/i.test(message)) {
    return new AiProviderError('PROVIDER_UNREACHABLE', 'Der KI-Anbieter ist nicht erreichbar (Netzwerkfehler).');
  }
  return new AiProviderError('PROVIDER_ERROR', 'Unerwarteter Fehler beim KI-Anbieter.');
}
