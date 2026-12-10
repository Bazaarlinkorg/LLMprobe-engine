// v0.12.0 — collectIdentitySignals: passive by default (zero requests), active only when asked, chosen by the claim.

import { describe, expect, it } from "vitest";
import { collectIdentitySignals } from "../identity-signals/run.js";
import { describeIdentitySignals } from "../identity-signals/describe.js";
import { CLAUDE_TOKENIZER_VECTORS } from "../identity-signals/claude-tokenizer-class.js";
import { TOKENIZER_DIFF_REF } from "../identity-signals/tokenizer-diff.js";
import { PROBE_SUITE } from "../probe-suite.js";
import { TOKENIZER_DIFF_PROBES } from "../identity-signals/tokenizer-diff.js";
import type { CallLike } from "../identity-signals/common.js";

const items = [
  { probeId: TOKENIZER_DIFF_REF, status: "done", inputTokens: 60 },
  ...Object.entries(CLAUDE_TOKENIZER_VECTORS.old).map(([probeId, d]) => ({ probeId, status: "done", inputTokens: 60 + d })),
];
const ep = { baseUrl: "https://example.invalid/v1", apiKey: "test" };

describe("collectIdentitySignals", () => {
  it("every tokenizer-difference probe exists in the suite", () => {
    const ids = new Set(PROBE_SUITE.map((p) => p.id));
    for (const id of [TOKENIZER_DIFF_REF, ...TOKENIZER_DIFF_PROBES]) expect(ids.has(id)).toBe(true);
  });

  it("passive by default: no request is sent", async () => {
    let calls = 0;
    const send = { openai: async () => { calls++; return { ok: true, status: 200, json: {} } as CallLike; } };
    const s = await collectIdentitySignals(items, { modelId: "claude-opus-4-6", openai: ep, send });
    expect(calls).toBe(0);
    expect(s.claudeTokenizer.tokenizer).toBe("old");
    expect(s.claudeApiBehavior).toBeUndefined();
    expect(describeIdentitySignals(s).join("\n")).toContain("old (4.5 / 4.6 generation)");
  });

  it("Claude claim without an Anthropic endpoint skips the Claude active signals", async () => {
    let calls = 0;
    const s = await collectIdentitySignals(items, {
      active: true, modelId: "claude-opus-4-6", openai: ep,
      send: { openai: async () => { calls++; return { ok: true, status: 200, json: {} }; } },
    });
    expect(calls).toBe(0);
    expect(s.claudeApiBehavior).toBeUndefined();
  });

  it("Claude claim with an Anthropic endpoint: behaviour, output cap and signature header", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const s = await collectIdentitySignals(items, {
      active: true, modelId: "claude-opus-4-6", openai: ep, anthropic: ep,
      send: {
        anthropic: async (body) => {
          seen.push(body);
          if (body.thinking && (body.thinking as { type: string }).type === "between_tools") return { ok: false, status: 400, json: { error: { message: "thinking.type: is not supported for this model" } } };
          if (body.max_tokens === 10_000_000) return { ok: false, status: 400, json: { error: { message: "max_tokens: 10000000 > 128000, which is the maximum allowed number of output tokens for claude-opus-4-6" } } };
          return { ok: true, status: 200, json: { content: [{ type: "text", text: "OK" }] } };
        },
      },
    });
    expect(s.claudeApiBehavior?.status).toBe("ok");
    expect(s.claudeOutputCap).toMatchObject({ kind: "cap", cap: 128000, namedModel: "anthropic/claude-opus-4.6" });
    expect(s.claudeSignatureHeader).toBeNull();
    expect(seen.length).toBeGreaterThanOrEqual(4);
  });

  it("GPT claim runs the GPT probe; Gemini claim runs the two Gemini requests", async () => {
    const gpt = await collectIdentitySignals([], {
      active: true, modelId: "gpt-5.6-sol", openai: ep,
      send: { openai: async () => ({ ok: true, status: 200, json: { choices: [{ message: { content: "x" } }], usage: { completion_tokens: 3 } } }) },
    });
    expect(gpt.openaiIdentity?.outcome).toBe("swallowed");
    const gem = await collectIdentitySignals([], {
      active: true, modelId: "gemini-4-neon", openai: ep,
      send: { openai: async (body) => (body.max_tokens === 65_537 ? { ok: false, status: 400, json: { error: { message: "too large" } } } : { ok: true, status: 200, json: { usage: { prompt_tokens: 7 } } }) },
    });
    expect(gem.geminiActive?.notG4).toEqual(["short_tokens", "output_cap"]);
    expect(gem.geminiJudgement).toMatchObject({ outcome: "other_generation", source: "active" });
  });
});
