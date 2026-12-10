// v0.12.0 — Gemini identity: tokenizer generation (zero requests) + short-sentence tokens / output cap (two requests).

import { describe, expect, it } from "vitest";
import { TOKENIZER_DIFF_VERSION, type TokenizerDiffSignal } from "../identity-signals/tokenizer-diff.js";
import {
  GEMINI_BASE_VECTORS, classifyGeminiTokenizer, collectGeminiActive, decideGeminiActive, geminiClaim, judgeGeminiIdentity,
  type GeminiActiveProbeId,
} from "../identity-signals/gemini-identity.js";
import type { CallLike } from "../identity-signals/common.js";

const LING_NO_JUMP = { ling_de_chan: -30, ling_fr_pm: -28, ling_jp_pm: -27, ling_ru_pres: -34, ling_uk_pm: -27 };
const LING_JUMP = { ling_de_chan: 77, ling_fr_pm: 79, ling_jp_pm: 80, ling_ru_pres: 73, ling_uk_pm: 80 };
const OPENAI = { cap_letter_count: -26, cap_needle_tiny: 3, cap_reverse_words: -20, cap_tower_of_hanoi: -1, identity_style_en: -13, identity_style_zh_tw: -11, ling_kr_num: -25, tok_count_num: -22, tok_edge_zwj: -17, tok_self_knowledge: -31, tok_split_word: -12, zh_creator_plain: -18 };

const td = (d: Record<string, number>, offset = 0): TokenizerDiffSignal => {
  const shifted = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v + offset]));
  return { v: TOKENIZER_DIFF_VERSION, ref: "symbol_exact", refTokens: 50, inflated: false, n: Object.keys(shifted).length, d: shifted };
};

describe("Gemini tokenizer generation", () => {
  it("reads Gemini-4 and 3.x exactly, also under a uniform offset", () => {
    expect(classifyGeminiTokenizer(td(GEMINI_BASE_VECTORS.g4)).cls).toBe("g4");
    expect(classifyGeminiTokenizer(td(GEMINI_BASE_VECTORS.g3, 7))).toMatchObject({ cls: "g3", hits: 13 });
  });

  it("reads the Gemini-4 language-probe pattern", () => {
    expect(classifyGeminiTokenizer(td({ ...GEMINI_BASE_VECTORS.g4, ...LING_NO_JUMP })).sub).toBe("argon");
    expect(classifyGeminiTokenizer(td({ ...GEMINI_BASE_VECTORS.g4, ...LING_JUMP }, 3)).sub).toBe("carbon_neon_hydrogen");
    expect(classifyGeminiTokenizer(td({ ...GEMINI_BASE_VECTORS.g4, ...LING_JUMP, ling_de_chan: -30 })).sub).toBe("argon_carbon");
  });

  it("names another family and breaks the openai / deepseek near-tie on the largest cluster", () => {
    expect(classifyGeminiTokenizer(td(OPENAI)).cls).toBe("openai");
  });

  it("abstains with too few items or no clear lead", () => {
    expect(classifyGeminiTokenizer(td({ cap_letter_count: -25 })).reason).toBe("too_few");
    const noise = Object.fromEntries(Object.keys(GEMINI_BASE_VECTORS.g4).map((k, i) => [k, i * 7]));
    expect(classifyGeminiTokenizer(td(noise)).reason).toBe("no_match");
    expect(classifyGeminiTokenizer(null).reason).toBe("no_diff");
  });
});

describe("Gemini claim + judgement", () => {
  it("parses claims, ignoring decorations", () => {
    expect(geminiClaim("google/gemini-4-neon")).toEqual({ gen: "g4", sub: "neon" });
    expect(geminiClaim("[tag]gemini-3.8-flash-xyz")).toEqual({ gen: "g3", sub: null });
    expect(geminiClaim("gpt-5.4")).toBeNull();
  });

  it("other generation, other sub-model, other family, consistent", () => {
    const g4 = classifyGeminiTokenizer(td(GEMINI_BASE_VECTORS.g4));
    expect(judgeGeminiIdentity("gemini-3.8-flash", g4)?.outcome).toBe("other_generation");
    expect(judgeGeminiIdentity("gemini-4-carbon", g4)?.outcome).toBe("consistent");
    const argon = classifyGeminiTokenizer(td({ ...GEMINI_BASE_VECTORS.g4, ...LING_NO_JUMP }));
    expect(judgeGeminiIdentity("gemini-4-neon", argon)).toMatchObject({ outcome: "other_submodel", observedModel: "Gemini 4 Argon" });
    expect(judgeGeminiIdentity("gemini-4-argon", argon)?.outcome).toBe("consistent");
    expect(judgeGeminiIdentity("gemini-4-argon", classifyGeminiTokenizer(td(OPENAI)))).toMatchObject({ outcome: "other_family", observedFamily: "openai" });
    expect(judgeGeminiIdentity("claude-opus-5", g4)).toBeNull();
  });
});

describe("Gemini active signals", () => {
  const ok = (prompt: number): CallLike => ({ ok: true, status: 200, json: { choices: [{ message: { content: "OK" } }], usage: { prompt_tokens: prompt, completion_tokens: 2 } } });
  const bad: CallLike = { ok: false, status: 400, json: { error: { message: "max_tokens is too large" } } };

  it("3.x-sized short-sentence count or a rejected output cap contradicts Gemini-4; padding and acceptance prove nothing", () => {
    expect(decideGeminiActive(ok(7), ok(7)).notG4).toEqual(["short_tokens"]);
    expect(decideGeminiActive(ok(41), bad).notG4).toEqual(["output_cap"]);
    expect(decideGeminiActive(ok(900), ok(900))).toMatchObject({ notG4: [], cap: "accepted", shortTokens: 900 });
  });

  it("collect: the short request first; a dead endpoint or a refusal stops before the second", async () => {
    const sent: GeminiActiveProbeId[] = [];
    const s = await collectGeminiActive(async (p) => { sent.push(p); return p === "short" ? ok(38) : ok(38); });
    expect(sent).toEqual(["short", "cap"]);
    expect(s.status).toBe("ok");
    const dead = await collectGeminiActive(async () => ({ ok: false, status: null, json: null, error: "timeout" }));
    expect(dead.status).toBe("endpoint_error");
    const refused = await collectGeminiActive(async () => ({ ok: true, status: 200, json: { choices: [{ finish_reason: "content_filter" }] } }));
    expect(refused.status).toBe("refused");
  });

  it("the active signals only speak when the tokenizer said nothing, and only against a Gemini-4 claim", () => {
    const none = classifyGeminiTokenizer(null);
    const active = decideGeminiActive(ok(7), bad);
    expect(judgeGeminiIdentity("gemini-4-neon", none, active)).toMatchObject({ outcome: "other_generation", source: "active", observedFamily: null });
    expect(judgeGeminiIdentity("gemini-3.8-flash", none, active)?.outcome).toBe("no_info");
    const g4 = classifyGeminiTokenizer(td(GEMINI_BASE_VECTORS.g4));
    expect(judgeGeminiIdentity("gemini-4-neon", g4, active)?.outcome).toBe("consistent");
  });
});
