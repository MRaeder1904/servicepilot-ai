/**
 * Thinking levels of Gemini 3.x and later models (`thinkingConfig.thinkingLevel`).
 * Which levels a model accepts is model-specific (see the Gemini thinking docs); leaving the
 * setting empty uses the model's default. Kept in its own file so the environment schema can
 * import it without loading the SDK.
 */
export const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const;
export type GeminiThinkingLevel = (typeof THINKING_LEVELS)[number];
