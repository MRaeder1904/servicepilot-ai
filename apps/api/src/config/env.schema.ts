import { z } from 'zod';
import { THINKING_LEVELS } from '../ai/gemini/thinking-level.js';
import { REASONING_EFFORTS } from '../ai/openai/reasoning-effort.js';

/** Accepts "true"/"false"/"1"/"0" (as typically found in .env files). */
const envBool = z
  .enum(['true', 'false', '1', '0', ''])
  .transform((v) => v === 'true' || v === '1');

/** Optional number: empty string counts as "not set". */
const optionalNumber = z.preprocess(
  (v) => (v === '' || v === undefined ? undefined : v),
  z.coerce.number().nonnegative().optional(),
);

/** Hosts of the local test mailbox (Docker service "mail" or the host machine). */
export const LOCAL_MAIL_HOSTS = new Set(['mail', 'localhost', '127.0.0.1', '::1']);

const optionalString = z.preprocess(
  (v) => (v === '' || v === undefined ? undefined : v),
  z.string().optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL fehlt'),
    UPLOAD_DIR: z.string().default('./storage/uploads'),
    DATA_DIR: z.string().default('../../data'),

    // Betriebsmodus
    AI_MODE: z.enum(['demo', 'real']).default('demo'),
    DEMO_ACCOUNTS_ENABLED: envBool.default(false),
    DEMO_ADMIN_PASSWORD: z.string().min(12).default('Demo-Admin-2026!'),
    DEMO_SUPPORT_PASSWORD: z.string().min(12).default('Demo-Support-2026!'),

    // Sitzungen
    SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
    COOKIE_SECURE: envBool.default(false),
    SWAGGER_ENABLED: envBool.default(true),

    // KI-Anbieter für den Modus "real": gemini (Google, kostenloses Kontingent) oder openai
    AI_PROVIDER: z.enum(['gemini', 'openai']).default('gemini'),

    // Google Gemini (nur bei AI_MODE=real und AI_PROVIDER=gemini erforderlich)
    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
    GEMINI_THINKING_LEVEL: z
      .preprocess((v) => (v === '' ? undefined : v), z.enum(THINKING_LEVELS).optional())
      .optional(),
    GEMINI_EMBEDDING_MODEL: z.string().default('gemini-embedding-2'),
    GEMINI_EMBEDDING_DIMENSIONS: z.coerce.number().int().min(128).max(3072).default(1536),

    // OpenAI (nur bei AI_MODE=real und AI_PROVIDER=openai erforderlich)
    OPENAI_API_KEY: optionalString,
    OPENAI_MODEL: z.string().default('gpt-6-luna'),
    OPENAI_REASONING_EFFORT: z
      .preprocess((v) => (v === '' ? undefined : v), z.enum(REASONING_EFFORTS).optional())
      .optional(),
    OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
    OPENAI_EMBEDDING_DIMENSIONS: z.coerce.number().int().min(128).max(3072).default(1536),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).default(45000),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),

    // Dokumentverarbeitung und Retrieval
    CHUNK_SIZE: z.coerce.number().int().min(200).max(4000).default(900),
    CHUNK_OVERLAP: z.coerce.number().int().min(0).max(1000).default(150),
    RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(20).default(5),
    // Leer = kalibrierter Standard je Embedding-Modell (siehe AppConfig.retrieval)
    RETRIEVAL_MIN_SIMILARITY: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().min(0).max(1).optional()),
    RETRIEVAL_MIN_FTS_RANK: z.coerce.number().min(0).max(1).default(0.15),
    UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
    WORKER_POLL_MS: z.coerce.number().int().min(200).default(1500),
    WORKER_ENABLED: envBool.default(true),

    // E-Mail-Postfach (IMAP): Anfragen abrufen und freigegebene Antworten als Entwurf ablegen.
    // Es wird nie eine E-Mail versendet – das geschieht durch Menschen im E-Mail-Programm.
    MAIL_ENABLED: envBool.default(false),
    MAIL_IMAP_HOST: optionalString,
    MAIL_IMAP_PORT: z.coerce.number().int().min(1).max(65535).default(993),
    // tls = verschlüsselt ab Verbindungsaufbau (993), starttls = Pflicht-Upgrade (143),
    // none = unverschlüsselt (nur für das lokale Testpostfach)
    MAIL_IMAP_SECURITY: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['tls', 'starttls', 'none']).default('tls')),
    MAIL_IMAP_USER: optionalString,
    MAIL_IMAP_PASSWORD: optionalString,
    MAIL_INBOX_FOLDER: z.preprocess((v) => (v === '' ? undefined : v), z.string().default('INBOX')),
    // Leer = Ordner mit der Kennzeichnung \Drafts (bzw. "Drafts"/"Entwürfe"), sonst wird "Drafts" angelegt
    MAIL_DRAFTS_FOLDER: optionalString,
    MAIL_FROM_ADDRESS: optionalString,
    MAIL_FROM_NAME: z.preprocess((v) => (v === '' ? undefined : v), z.string().default('Musterhaus Immobilienverwaltung')),
    // 0 = nur manuell über „Postfach abrufen“; sonst Abruf alle n Sekunden (mindestens 30)
    MAIL_POLL_INTERVAL_SEC: z.coerce.number().int().min(0).max(86400).default(0),
    MAIL_FETCH_LIMIT: z.coerce.number().int().min(1).max(200).default(20),

    // Kostenschätzung: nur mit dokumentierten, konfigurierten Preisen (USD je 1 Mio. Token).
    // Getrennt je Anbieter, damit nie die Preise des falschen Anbieters verwendet werden.
    GEMINI_PRICE_INPUT_PER_MTOK_USD: optionalNumber,
    GEMINI_PRICE_CACHED_INPUT_PER_MTOK_USD: optionalNumber,
    GEMINI_PRICE_OUTPUT_PER_MTOK_USD: optionalNumber,
    GEMINI_PRICE_EMBEDDING_PER_MTOK_USD: optionalNumber,
    GEMINI_PRICE_SOURCE: optionalString,
    OPENAI_PRICE_INPUT_PER_MTOK_USD: optionalNumber,
    OPENAI_PRICE_CACHED_INPUT_PER_MTOK_USD: optionalNumber,
    OPENAI_PRICE_CACHE_WRITE_PER_MTOK_USD: optionalNumber,
    OPENAI_PRICE_OUTPUT_PER_MTOK_USD: optionalNumber,
    OPENAI_PRICE_EMBEDDING_PER_MTOK_USD: optionalNumber,
    OPENAI_PRICE_SOURCE: optionalString,
  })
  .superRefine((env, ctx) => {
    const keyName = env.AI_PROVIDER === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY';
    if (env.AI_MODE === 'real' && !env[keyName]) {
      ctx.addIssue({
        code: 'custom',
        path: [keyName],
        message: `AI_MODE=real mit AI_PROVIDER=${env.AI_PROVIDER} erfordert ${keyName} (siehe .env.example).`,
      });
    }
    if (env.MAIL_ENABLED) {
      for (const key of ['MAIL_IMAP_HOST', 'MAIL_IMAP_USER', 'MAIL_IMAP_PASSWORD', 'MAIL_FROM_ADDRESS'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `MAIL_ENABLED=true erfordert ${key} (siehe .env.example).` });
      }
      if (env.MAIL_IMAP_SECURITY === 'none' && env.MAIL_IMAP_HOST && !LOCAL_MAIL_HOSTS.has(env.MAIL_IMAP_HOST)) {
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_IMAP_SECURITY'],
          message: 'MAIL_IMAP_SECURITY=none (unverschlüsselt) ist nur für das lokale Testpostfach erlaubt – tls oder starttls verwenden.',
        });
      }
      if (env.MAIL_FROM_ADDRESS && !z.email().safeParse(env.MAIL_FROM_ADDRESS).success) {
        ctx.addIssue({ code: 'custom', path: ['MAIL_FROM_ADDRESS'], message: 'MAIL_FROM_ADDRESS ist keine gültige E-Mail-Adresse.' });
      }
    }
    if (env.MAIL_POLL_INTERVAL_SEC > 0 && env.MAIL_POLL_INTERVAL_SEC < 30) {
      ctx.addIssue({ code: 'custom', path: ['MAIL_POLL_INTERVAL_SEC'], message: 'MAIL_POLL_INTERVAL_SEC muss 0 (aus) oder mindestens 30 sein.' });
    }
    if (env.CHUNK_OVERLAP >= env.CHUNK_SIZE / 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHUNK_OVERLAP'],
        message: 'CHUNK_OVERLAP muss kleiner als die Hälfte von CHUNK_SIZE sein.',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Ungültige Konfiguration:\n${details}`);
  }
  return result.data;
}
