// src/identity-signals/index.ts — public surface of the identity signals (v0.12.0).
export * from "./common.js";
export * from "./tokenizer-diff.js";
export * from "./claude-tokenizer-class.js";
export * from "./claude-signature-header.js";
export * from "./claude-api-behavior.js";
export * from "./claude-output-cap.js";
export * from "./openai-error-source.js";
export * from "./openai-identity-table.js";
export * from "./openai-identity.js";
export {
  GEMINI_TOKENIZER_CLASS_VERSION, GEMINI_BASE_VECTORS, classifyGeminiTokenizer, geminiClaim, judgeGeminiIdentity,
  GEMINI_ACTIVE_VERSION, GEMINI_SHORT_PROMPT, SHORT_G3_MAX, GEMINI_CAP_PROBE_MAX_TOKENS, buildGeminiActiveBody, decideGeminiActive, collectGeminiActive,
} from "./gemini-identity.js";
export type {
  GeminiTokClass, GeminiG4Sub, GeminiTokenizerClass, GeminiClaim, GeminiIdentityOutcome, GeminiIdentityJudgement, GeminiActiveProbeId, GeminiActiveSignal,
} from "./gemini-identity.js";
export * from "./identity-rules.js";
export * from "./transport.js";
export * from "./run.js";
export * from "./describe.js";
