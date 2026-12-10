// src/identity-signals/run.ts — collects the identity signals of one run (v0.12.0).
//
// Passive (always, zero requests): the tokenizer differences of the probes the run already sent, the Claude tokenizer generation and the
// Gemini tokenizer generation.
// Active (opt-in, `active: true`), chosen by the claim, never retried, a refusal stops all of them:
//   · Claude claim + an Anthropic Messages endpoint: API behaviour (2–5 tiny requests, 15 s budget), output cap (1), one thinking request
//     whose signature header is read;
//   · GPT claim: the GPT identity probe (≤ 7 tiny requests in three stages);
//   · Gemini claim: short-sentence token count and output cap (2).

import { canonicalClaudeId, isRefusal, normalizeClaimedModel, type CallLike } from "./common.js";
import { analyzeTokenizerDiff, type TokenizerDiffSignal, type UsageItem } from "./tokenizer-diff.js";
import { classifyClaudeTokenizer, type ClaudeTokenizerClass } from "./claude-tokenizer-class.js";
import {
  CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS, buildBehaviorRequest, collectClaudeApiBehavior, isClaudeApiBehaviorEligible, type ClaudeApiBehaviorSignal,
} from "./claude-api-behavior.js";
import { buildOutputCapRequest, classifyOutputCapResponse, type ClaudeOutputCapSignal } from "./claude-output-cap.js";
import { summarizeSignatureHeaders, type SignatureHeaderSummary } from "./claude-signature-header.js";
import {
  OPENAI_IDENTITY_CALL_TIMEOUT_MS, OPENAI_IDENTITY_TOTAL_TIMEOUT_MS, buildOpenaiIdentityBody, collectOpenaiIdentity, isOpenaiIdentityEligible,
  type OpenaiIdentitySignal,
} from "./openai-identity.js";
import {
  buildGeminiActiveBody, classifyGeminiTokenizer, collectGeminiActive, geminiClaim, judgeGeminiIdentity,
  type GeminiActiveSignal, type GeminiIdentityJudgement, type GeminiTokenizerClass,
} from "./gemini-identity.js";
import { sendAnthropicMessages, sendOpenaiChat, type Endpoint } from "./transport.js";

export interface IdentitySignals {
  tokenizerDiff: TokenizerDiffSignal;
  claudeTokenizer: ClaudeTokenizerClass;
  geminiTokenizer: GeminiTokenizerClass;
  claudeApiBehavior?: ClaudeApiBehaviorSignal | null;
  claudeOutputCap?: ClaudeOutputCapSignal | null;
  claudeSignatureHeader?: SignatureHeaderSummary | null;
  openaiIdentity?: OpenaiIdentitySignal | null;
  geminiActive?: GeminiActiveSignal | null;
  /** What the Gemini readings say about a Gemini claim (null = not a Gemini claim). */
  geminiJudgement: GeminiIdentityJudgement | null;
}

export interface IdentitySignalOptions {
  /** Send the active identity requests (default false: passive only, zero extra requests). */
  active?: boolean;
  /** The model id sent to the endpoint. */
  modelId: string;
  /** The claim the signals are judged against (defaults to modelId). */
  claimedModel?: string;
  /** OpenAI-compatible endpoint of the run. */
  openai: Endpoint;
  /** Anthropic Messages endpoint (needed for the Claude active signals; absent → they are skipped). */
  anthropic?: Endpoint | null;
  /** Injection point for tests: replaces both senders. */
  send?: {
    openai?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
    anthropic?: (body: Record<string, unknown>, headers: Record<string, string>, timeoutMs: number) => Promise<CallLike>;
  };
}

/** Extract every thinking signature from an Anthropic Messages body. */
function signaturesOf(json: unknown): string[] {
  const out: string[] = [];
  const content = (json as { content?: unknown } | null)?.content;
  if (Array.isArray(content)) {
    for (const b of content) {
      const sig = (b as { signature?: unknown } | null)?.signature;
      if (typeof sig === "string") out.push(sig);
    }
  }
  return out;
}

export async function collectIdentitySignals(results: ReadonlyArray<UsageItem>, opts: IdentitySignalOptions): Promise<IdentitySignals> {
  const claim = opts.claimedModel ?? opts.modelId;
  const tokenizerDiff = analyzeTokenizerDiff(results);
  const claudeTokenizer = classifyClaudeTokenizer(tokenizerDiff);
  const geminiTokenizer = classifyGeminiTokenizer(tokenizerDiff);
  const out: IdentitySignals = { tokenizerDiff, claudeTokenizer, geminiTokenizer, geminiJudgement: judgeGeminiIdentity(claim, geminiTokenizer) };
  if (!opts.active) return out;

  const sendOpenai = opts.send?.openai ?? ((body, t) => sendOpenaiChat(opts.openai, body, t));
  const anth = opts.anthropic ?? null;
  const sendAnth = opts.send?.anthropic ?? (anth ? (body: Record<string, unknown>, h: Record<string, string>, t: number) => sendAnthropicMessages(anth, body, h, t) : null);

  // Claude
  if (canonicalClaudeId(claim) && sendAnth && isClaudeApiBehaviorEligible("anthropic", claim)) {
    const behavior = await collectClaudeApiBehavior((probe, remainingMs) => {
      const { body, headers } = buildBehaviorRequest(opts.modelId, probe);
      return sendAnth(body, headers, Math.min(CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS, remainingMs));
    });
    out.claudeApiBehavior = behavior;
    if (behavior.status === "ok") {
      const capRes = await sendAnth(buildOutputCapRequest(opts.modelId), {}, CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS);
      out.claudeOutputCap = classifyOutputCapResponse(capRes);
      if (out.claudeOutputCap.kind !== "refused") {
        const thinkRes = await sendAnth(
          { model: opts.modelId, max_tokens: 1200, thinking: { type: "enabled", budget_tokens: 1024 }, messages: [{ role: "user", content: "What is 17 * 23? Answer with the number." }] },
          {},
          30_000,
        );
        out.claudeSignatureHeader = isRefusal(thinkRes) || !thinkRes.ok ? null : summarizeSignatureHeaders(signaturesOf(thinkRes.json));
      }
    }
  }

  // GPT
  if (isOpenaiIdentityEligible("openai", claim)) {
    const deadline = Date.now() + OPENAI_IDENTITY_TOTAL_TIMEOUT_MS;
    out.openaiIdentity = await collectOpenaiIdentity(claim, async (probe) => {
      const left = deadline - Date.now();
      if (left < 1000) return { ok: false, status: null, json: null, error: "deadline" };
      return sendOpenai(buildOpenaiIdentityBody(opts.modelId, probe), Math.min(OPENAI_IDENTITY_CALL_TIMEOUT_MS, left));
    }).catch(() => null);
  }

  // Gemini
  if (geminiClaim(claim) || /^gemini/.test(normalizeClaimedModel(claim))) {
    out.geminiActive = await collectGeminiActive((probe) => sendOpenai(buildGeminiActiveBody(opts.modelId, probe), 30_000)).catch(() => null);
    out.geminiJudgement = judgeGeminiIdentity(claim, geminiTokenizer, out.geminiActive);
  }
  return out;
}
