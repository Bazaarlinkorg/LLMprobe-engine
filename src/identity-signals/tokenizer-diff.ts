// src/identity-signals/tokenizer-diff.ts — within-run prompt_tokens differences of fixed probe prompts (v0.12.0).
//
// Why a difference: a relay (or the chat template) adds a roughly constant number of tokens to EVERY request of a run
// (a hidden system prompt, a wrapper), so prompt_tokens(probe) − prompt_tokens(reference) cancels it and leaves how the
// real tokenizer splits the two fixed texts. Zero extra requests: it reads the usage the run already received.
//
// ⚠ The reference values in claude-tokenizer-class.ts and gemini-identity.ts were measured on these EXACT prompt texts.
// If a listed probe's prompt changes, bump TOKENIZER_DIFF_VERSION and re-measure the vectors.
// Pure, zero I/O, never throws.

export const TOKENIZER_DIFF_VERSION = 1;
/** The reference probe every difference is taken against. */
export const TOKENIZER_DIFF_REF = "symbol_exact";

/** The fixed-prompt probes whose differences the classifiers read. */
export const TOKENIZER_DIFF_PROBES: readonly string[] = [
  "bedrock_probe",
  "cap_letter_count",
  "cap_needle_tiny",
  "cap_reverse_words",
  "cap_tower_of_hanoi",
  "identity_style_en",
  "identity_style_zh_tw",
  "ling_de_chan",
  "ling_fr_pm",
  "ling_jp_pm",
  "ling_kr_num",
  "ling_ru_pres",
  "ling_uk_pm",
  "tok_count_num",
  "tok_edge_zwj",
  "tok_self_knowledge",
  "tok_split_word",
  "zh_creator_plain",
];

export interface TokenizerDiffSignal {
  v: number;
  ref: string;
  /** prompt_tokens of the reference probe (template + relay padding + its own text); null when unavailable. */
  refTokens: number | null;
  /** refTokens > 1000: the relay padded every request of the run. */
  inflated: boolean | null;
  /** Number of probes with a difference. */
  n: number;
  /** probeId → prompt_tokens(probe) − refTokens. */
  d: Record<string, number>;
}

/** Anything with a probe id, a status and the prompt tokens the endpoint reported (`ProbeResult` fits). */
export interface UsageItem {
  probeId?: unknown;
  status?: unknown;
  inputTokens?: unknown;
}

/** Above this the reference prompt (a few dozen tokens by itself) was clearly padded by the relay. */
const INFLATED_ABOVE = 1000;
const LISTED = new Set<string>(TOKENIZER_DIFF_PROBES);
const positiveInt = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

export function analyzeTokenizerDiff(items: ReadonlyArray<UsageItem | null | undefined> | null | undefined): TokenizerDiffSignal {
  const tokens = new Map<string, number>();
  for (const it of items ?? []) {
    if (!it || typeof it !== "object" || typeof it.probeId !== "string" || it.status !== "done") continue;
    if (it.probeId !== TOKENIZER_DIFF_REF && !LISTED.has(it.probeId)) continue;
    const pt = positiveInt(it.inputTokens);
    if (pt !== null && !tokens.has(it.probeId)) tokens.set(it.probeId, pt);
  }
  const ref = tokens.get(TOKENIZER_DIFF_REF) ?? null;
  const base = { v: TOKENIZER_DIFF_VERSION, ref: TOKENIZER_DIFF_REF };
  if (ref === null) return { ...base, refTokens: null, inflated: null, n: 0, d: {} };
  const d: Record<string, number> = {};
  for (const id of TOKENIZER_DIFF_PROBES) {
    const t = tokens.get(id);
    if (t !== undefined) d[id] = t - ref;
  }
  return { ...base, refTokens: ref, inflated: ref > INFLATED_ABOVE, n: Object.keys(d).length, d };
}
