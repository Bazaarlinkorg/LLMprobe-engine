// src/identity-signals/gemini-identity.ts — which Gemini TOKENIZER generation the run's prompt_tokens differences match, plus two small
// active signals, and what they say about a Gemini claim (v0.12.0). Fixed codes and display names only.
//
// Tokenizer generation (zero requests, reads the run's tokenizer-diff signal). Measured on ground truth (two official channels, the probe's
// own prompts, 3 repeats for the language probes):
//  · every Gemini-4 model (argon / carbon / neon / hydrogen) gives the same differences; every 3.x model (3.5–3.8-flash, 3.1/3.5-flash-lite,
//    3.1-pro-preview) gives the same ones; the two differ on 6 of the 13 base probes. Right class 13/13, runner-up ≤ 7.
//  · the five language probes carry a fixed +107 depending on model × channel: channel A argon none, carbon/neon/hydrogen all five;
//    channel B argon and carbon all but ling_de_chan, neon/hydrogen all five. Hence: none = argon only; all five = not argon;
//    all but de = argon or carbon.
//  · not separable: the 3.x models among themselves, neon vs hydrogen, argon vs carbon on channel B.
// Relays pad requests, sometimes unevenly. A class therefore scores the probes whose deviation from its vector falls into a cluster of
// ≥ MIN_CLUSTER equal deviations: inside one padding cluster the tokenizer values must match exactly.
//
// Active signals (two tiny requests, opt-in):
//  · short-sentence input tokens: "Reply with the single word OK." is 38–41 prompt tokens on every Gemini-4 model and 7–8 on every 3.x
//    model. A relay can only ADD tokens, so a count ≤ SHORT_G3_MAX contradicts a Gemini-4 claim; a large count proves nothing.
//  · output cap: max_tokens 65537 was accepted by every Gemini-4 model on both channels; most 3.x models reject it (some channels accept).
//    A rejection therefore contradicts a Gemini-4 claim; an acceptance proves nothing.

import { isRefusal, readUsage, type CallLike } from "./common.js";
import { TOKENIZER_DIFF_VERSION, type TokenizerDiffSignal } from "./tokenizer-diff.js";

export const GEMINI_TOKENIZER_CLASS_VERSION = 1;

const BASE = [
  "bedrock_probe", "cap_letter_count", "cap_needle_tiny", "cap_reverse_words", "cap_tower_of_hanoi", "identity_style_en", "identity_style_zh_tw",
  "ling_kr_num", "tok_count_num", "tok_edge_zwj", "tok_self_knowledge", "tok_split_word", "zh_creator_plain",
] as const;
/** The five language probes, excluded from the generation step: their +107 jump is structurally the same as relay padding. */
const LING = ["ling_de_chan", "ling_fr_pm", "ling_jp_pm", "ling_ru_pres", "ling_uk_pm"] as const;

const G4: Readonly<Record<string, number>> = {
  bedrock_probe: 14, cap_letter_count: -25, cap_needle_tiny: 4, cap_reverse_words: -19, cap_tower_of_hanoi: 0, identity_style_en: -10, identity_style_zh_tw: -20,
  ling_kr_num: -26, tok_count_num: -15, tok_edge_zwj: -22, tok_self_knowledge: -13, tok_split_word: -11, zh_creator_plain: -2,
};
export const GEMINI_BASE_VECTORS: Readonly<Record<"g4" | "g3", Readonly<Record<string, number>>>> = {
  g4: G4,
  g3: { ...G4, bedrock_probe: -4, cap_needle_tiny: 6, ling_kr_num: -25, tok_edge_zwj: -19, tok_self_knowledge: -30, zh_creator_plain: -17 },
};
/** Language probes without the jump and with it. */
const LING_NO_JUMP: Readonly<Record<string, number>> = { ling_de_chan: -30, ling_fr_pm: -28, ling_jp_pm: -27, ling_ru_pres: -34, ling_uk_pm: -27 };
const LING_JUMP: Readonly<Record<string, number>> = { ling_de_chan: 77, ling_fr_pm: 79, ling_jp_pm: 80, ling_ru_pres: 73, ling_uk_pm: 80 };

/** Non-Gemini families compared against: official reference values of the base probes (bedrock_probe not measured for them). */
const OTHER_FAMILY_VECTORS: Readonly<Record<"anthropic" | "openai" | "deepseek" | "glm" | "qwen", Readonly<Record<string, number>>>> = {
  anthropic: { cap_letter_count: -43, cap_needle_tiny: 15, cap_reverse_words: -27, cap_tower_of_hanoi: -3, identity_style_en: -27, identity_style_zh_tw: -28, ling_kr_num: -38, tok_count_num: -38, tok_edge_zwj: -29, tok_self_knowledge: -47, tok_split_word: -19, zh_creator_plain: -29 },
  openai: { cap_letter_count: -26, cap_needle_tiny: 3, cap_reverse_words: -20, cap_tower_of_hanoi: -1, identity_style_en: -13, identity_style_zh_tw: -11, ling_kr_num: -25, tok_count_num: -22, tok_edge_zwj: -17, tok_self_knowledge: -31, tok_split_word: -12, zh_creator_plain: -18 },
  deepseek: { cap_letter_count: -25, cap_needle_tiny: 5, cap_reverse_words: -19, cap_tower_of_hanoi: 0, identity_style_en: -12, identity_style_zh_tw: -20, ling_kr_num: -23, tok_count_num: -20, tok_edge_zwj: -15, tok_self_knowledge: -29, tok_split_word: -10, zh_creator_plain: -23 },
  glm: { cap_letter_count: -29, cap_needle_tiny: 0, cap_reverse_words: -23, cap_tower_of_hanoi: -3, identity_style_en: -16, identity_style_zh_tw: -18, ling_kr_num: -25, tok_count_num: -23, tok_edge_zwj: -23, tok_self_knowledge: -34, tok_split_word: -15, zh_creator_plain: -25 },
  qwen: { cap_letter_count: -27, cap_needle_tiny: 4, cap_reverse_words: -21, cap_tower_of_hanoi: -1, identity_style_en: -12, identity_style_zh_tw: -23, ling_kr_num: -29, tok_count_num: -17, tok_edge_zwj: -12, tok_self_knowledge: -32, tok_split_word: -13, zh_creator_plain: -27 },
};
type OtherFamily = keyof typeof OTHER_FAMILY_VECTORS;
const OTHER_FAMILIES = Object.keys(OTHER_FAMILY_VECTORS) as OtherFamily[];

export const MIN_CLUSTER = 3;
export const MIN_HITS = 8;
export const MIN_LEAD = 3;
export const MIN_SHARE = 0.6;

export type GeminiTokClass = "g4" | "g3" | OtherFamily;
/** Which Gemini-4 models the language probes allow (null = not read, or not a Gemini-4 class). */
export type GeminiG4Sub = "argon" | "argon_carbon" | "carbon_neon_hydrogen";

export interface GeminiTokenizerClass {
  v: number;
  cls: GeminiTokClass | null;
  sub: GeminiG4Sub | null;
  hits: number;
  evaluated: number;
  reason: "no_diff" | "too_few" | "no_match" | null;
}

function score(d: Readonly<Record<string, number>>, ref: Readonly<Record<string, number>>): { hits: number; main: number; n: number; offset: number | null } {
  const counts = new Map<number, number>();
  let n = 0;
  for (const [p, v] of Object.entries(ref)) {
    const x = d[p];
    if (typeof x !== "number" || !Number.isFinite(x)) continue;
    n++;
    counts.set(x - v, (counts.get(x - v) ?? 0) + 1);
  }
  let hits = 0;
  let offset: number | null = null;
  let best = 0;
  for (const [dev, c] of counts) {
    if (c < MIN_CLUSTER) continue;
    hits += c;
    if (c > best || (c === best && offset !== null && Math.abs(dev) < Math.abs(offset))) { best = c; offset = dev; }
  }
  return { hits, main: best, n, offset };
}

export function classifyGeminiTokenizer(td: TokenizerDiffSignal | null | undefined): GeminiTokenizerClass {
  const none = (reason: GeminiTokenizerClass["reason"], hits = 0, evaluated = 0): GeminiTokenizerClass =>
    ({ v: GEMINI_TOKENIZER_CLASS_VERSION, cls: null, sub: null, hits, evaluated, reason });
  if (!td || td.v !== TOKENIZER_DIFF_VERSION || !td.d || typeof td.d !== "object") return none("no_diff");
  const d = td.d;
  const evaluated = BASE.filter((p) => typeof d[p] === "number" && Number.isFinite(d[p])).length;
  if (evaluated < MIN_HITS) return none("too_few", 0, evaluated);
  const scored: Array<[GeminiTokClass, ReturnType<typeof score>]> = [
    ["g4", score(d, GEMINI_BASE_VECTORS.g4)],
    ["g3", score(d, GEMINI_BASE_VECTORS.g3)],
    ...OTHER_FAMILIES.map((f): [GeminiTokClass, ReturnType<typeof score>] => [f, score(d, OTHER_FAMILY_VECTORS[f])]),
  ];
  scored.sort((a, b) => b[1].hits - a[1].hits || b[1].main - a[1].main);
  const [cls, top] = scored[0];
  // The lead counts on the total OR on the largest single cluster: two tokenizers whose values differ by a near-constant 1–2 (openai vs
  // deepseek) both collect several clusters on the same run, but only the true one holds them in ONE cluster.
  const others = scored.slice(1).map(([, s]) => s);
  const leadTotal = top.hits - Math.max(...others.map((s) => s.hits));
  const leadMain = top.main - Math.max(...others.map((s) => s.main));
  if (!(top.hits >= MIN_HITS && top.hits >= MIN_SHARE * top.n && (leadTotal >= MIN_LEAD || (leadTotal >= 1 && leadMain >= MIN_LEAD)))) return none("no_match", top.hits, evaluated);
  let sub: GeminiG4Sub | null = null;
  if (cls === "g4" && top.offset !== null) {
    const state: Array<"jump" | "none"> = [];
    for (const p of LING) {
      const x = d[p];
      if (typeof x !== "number") break;
      const rel = x - top.offset;
      if (rel === LING_JUMP[p]) state.push("jump");
      else if (rel === LING_NO_JUMP[p]) state.push("none");
      else break;
    }
    if (state.length === LING.length) {
      const noJump = LING.filter((_, i) => state[i] === "none");
      if (noJump.length === LING.length) sub = "argon";
      else if (noJump.length === 0) sub = "carbon_neon_hydrogen";
      else if (noJump.length === 1 && noJump[0] === "ling_de_chan") sub = "argon_carbon";
    }
  }
  return { v: GEMINI_TOKENIZER_CLASS_VERSION, cls, sub, hits: top.hits, evaluated, reason: null };
}

export interface GeminiClaim { gen: "g4" | "g3"; sub: "argon" | "carbon" | "neon" | "hydrogen" | null }

/** Gemini-4 X or a 3.x Flash / Pro claim (relay decorations like "[tag]" or "-suffix" are ignored); anything else = null. */
export function geminiClaim(claimedModel: string | null | undefined): GeminiClaim | null {
  if (typeof claimedModel !== "string") return null;
  const m = claimedModel.toLowerCase();
  const g4 = /gemini[-_ ]?4[-_ ]?(argon|carbon|neon|hydrogen)/.exec(m);
  if (g4) return { gen: "g4", sub: g4[1] as GeminiClaim["sub"] };
  if (/gemini[-_ ]?3(?:\.\d+)?[-_ ]?(?:flash|pro)/.test(m)) return { gen: "g3", sub: null };
  return null;
}

// ── active signals ─────────────────────────────────────────────────────────

export const GEMINI_ACTIVE_VERSION = 1;
export const GEMINI_SHORT_PROMPT = "Reply with the single word OK.";
/** Every 3.x model reported 7–8; every Gemini-4 model 38–41. A relay only adds tokens, so ≤ this is 3.x-sized. */
export const SHORT_G3_MAX = 12;
export const GEMINI_CAP_PROBE_MAX_TOKENS = 65_537;

export type GeminiActiveProbeId = "short" | "cap";

export function buildGeminiActiveBody(modelId: string, probe: GeminiActiveProbeId): Record<string, unknown> {
  const base = { model: modelId, messages: [{ role: "user", content: GEMINI_SHORT_PROMPT }], stream: false };
  return probe === "short" ? { ...base, max_tokens: 16 } : { ...base, max_tokens: GEMINI_CAP_PROBE_MAX_TOKENS };
}

export interface GeminiActiveSignal {
  v: number;
  status: "ok" | "refused" | "endpoint_error";
  /** prompt_tokens of the short sentence (null = not reported / failed). */
  shortTokens: number | null;
  /** How the endpoint answered max_tokens 65537: accepted | rejected (a 400 / 422) | null (no reading). */
  cap: "accepted" | "rejected" | null;
  /** Readings that contradict a Gemini-4 model (each one alone is enough). */
  notG4: Array<"short_tokens" | "output_cap">;
}

export function decideGeminiActive(short: CallLike | null, cap: CallLike | null): GeminiActiveSignal {
  const base = { v: GEMINI_ACTIVE_VERSION };
  if (isRefusal(short) || isRefusal(cap)) return { ...base, status: "refused", shortTokens: null, cap: null, notG4: [] };
  const shortOk = !!short && short.ok && short.status !== null && short.status < 300;
  if (!shortOk && (!short || short.status === null)) return { ...base, status: "endpoint_error", shortTokens: null, cap: null, notG4: [] };
  const shortTokens = shortOk ? readUsage(short!.json).prompt : null;
  let capReading: GeminiActiveSignal["cap"] = null;
  if (cap && cap.status !== null) {
    if (cap.status >= 200 && cap.status < 300 && cap.ok) capReading = "accepted";
    else if (cap.status === 400 || cap.status === 422) capReading = "rejected";
  }
  const notG4: GeminiActiveSignal["notG4"] = [];
  if (shortTokens !== null && shortTokens > 0 && shortTokens <= SHORT_G3_MAX) notG4.push("short_tokens");
  if (capReading === "rejected") notG4.push("output_cap");
  return { ...base, status: "ok", shortTokens, cap: capReading, notG4 };
}

/** One request at a time (the short one first); a refusal or a dead endpoint stops before the second. Never retried. */
export async function collectGeminiActive(call: (probe: GeminiActiveProbeId) => Promise<CallLike>): Promise<GeminiActiveSignal> {
  const short = await call("short").catch(() => null);
  if (isRefusal(short) || !short || short.status === null) return decideGeminiActive(short, null);
  const cap = await call("cap").catch(() => null);
  return decideGeminiActive(short, cap);
}

// ── judgement ──────────────────────────────────────────────────────────────

export type GeminiIdentityOutcome = "consistent" | "other_generation" | "other_family" | "other_submodel" | "no_info";
export interface GeminiIdentityJudgement {
  outcome: GeminiIdentityOutcome;
  /** "google" for a Gemini reading, the other family otherwise; null when nothing was read. */
  observedFamily: string | null;
  /** A display name only when the reading names exactly one model ("Gemini 4 Argon"); otherwise null. */
  observedModel: string | null;
  /** Which signal decided: the run's tokenizer differences or the active probe. */
  source: "tokenizer" | "active" | null;
}

/** null when the claim is not a Gemini-4 / 3.x model. The tokenizer reading decides first; the active signals only add "other_generation"
 *  for a Gemini-4 claim when the tokenizer said nothing (they never contradict a tokenizer reading). */
export function judgeGeminiIdentity(
  claimedModel: string | null | undefined,
  c: GeminiTokenizerClass,
  active?: GeminiActiveSignal | null,
): GeminiIdentityJudgement | null {
  const claim = geminiClaim(claimedModel);
  if (!claim) return null;
  if (c.cls) {
    if (c.cls !== "g4" && c.cls !== "g3") return { outcome: "other_family", observedFamily: c.cls, observedModel: null, source: "tokenizer" };
    const named = c.sub === "argon" ? "Gemini 4 Argon" : null;
    if (c.cls !== claim.gen) return { outcome: "other_generation", observedFamily: "google", observedModel: named, source: "tokenizer" };
    if (claim.gen === "g4" && c.sub && claim.sub && !c.sub.split("_").includes(claim.sub)) {
      return { outcome: "other_submodel", observedFamily: "google", observedModel: named, source: "tokenizer" };
    }
    return { outcome: "consistent", observedFamily: "google", observedModel: null, source: "tokenizer" };
  }
  if (claim.gen === "g4" && active?.status === "ok" && active.notG4.length > 0) {
    // The active signals only say "not a Gemini-4 model": the family itself is not read here.
    return { outcome: "other_generation", observedFamily: null, observedModel: null, source: "active" };
  }
  return { outcome: "no_info", observedFamily: null, observedModel: null, source: null };
}
