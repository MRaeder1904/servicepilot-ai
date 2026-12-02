/**
 * Values of `reasoning.effort` in the OpenAI Responses API (SDK type `ReasoningEffort`).
 * Not every model accepts every value; an unsupported value is rejected by the API (HTTP 400).
 */
export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
