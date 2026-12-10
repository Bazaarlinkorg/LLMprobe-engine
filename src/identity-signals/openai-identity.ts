// src/identity-signals/openai-identity.ts — prompt-proof identity signals for a claimed GPT model (v0.12.0).
//
// Why: a relay that injects a hidden system prompt moves every answer-distribution fingerprint; it cannot change how the upstream validates
// a reasoning effort, nor how many reasoning tokens a model spends on a fixed question at a fixed effort.
//
// Up to seven tiny chat/completions requests in three stages of ≤ 3 (see collectOpenaiIdentity), never retried:
//   bogus       effort "ultra" (does not exist)   → 2xx = the relay swallows the effort parameter: every other observation is meaningless.
//   none / max  effort "none" / "max"             → an upstream rejection names the served model ("… with the 'gpt-5.4-2026-03-05' model"),
//                                                   and an UNEXPECTED rejection contradicts the claim (an unexpected acceptance proves nothing).
//   trivMedium / trivHigh  the one-word question at medium / high; trivMax reuses the `max` answer.
//   primeLow ×2 "Is 391 prime?" at low (two samples: one measurement once read 0).
//
// Evidence rules:
//   · an upstream name DIFFERENT from the claim may establish an accusation (a relay would never forge a self-incriminating name);
//   · an upstream name EQUAL to the claim never upgrades a verdict (a relay can rewrite error text);
//   · a profile / effort contradiction on a relay that did NOT swallow the parameter may establish an accusation;
//   · nothing here is evaluated on a relay that swallows the parameter.
// Stores codes, integers and canonical model ids only — never upstream text.

import { isRefusal, normalizeClaimedModel, readUsage, type CallLike, type Protocol } from "./common.js";
import { classifyOpenaiErrorSource } from "./openai-error-source.js";
import { OPENAI_MODEL_TABLE, POS_MIN, ZERO_MAX, type OpenaiModelExpect, type ProfileExpect } from "./openai-identity-table.js";

export const OPENAI_IDENTITY_VERSION = 1;
export const OPENAI_IDENTITY_CALL_TIMEOUT_MS = 60_000;
/** All seven requests together never take longer than this. */
export const OPENAI_IDENTITY_TOTAL_TIMEOUT_MS = 90_000;
export const OPENAI_IDENTITY_MAX_TOKENS = 2000;

export const TRIV_QUESTION = "What is the capital of France? Answer with one word.";
export const PRIME_QUESTION = "Is 391 a prime number? Answer only yes or no.";

export const OPENAI_IDENTITY_PROBES = ["bogus", "none", "max", "trivMedium", "trivHigh", "primeLow1", "primeLow2"] as const;
export type OpenaiIdentityProbeId = (typeof OPENAI_IDENTITY_PROBES)[number];

export type ObsCode =
  | { kind: "accepted"; r: number | null }
  | { kind: "named"; model: string }
  | { kind: "relay_precheck" }
  | { kind: "invalid_value" }
  | { kind: "rejected" }
  | { kind: "unavailable" }
  | { kind: "refused" }
  | { kind: "error" };

export interface OpenaiIdentityDecision {
  v: number;
  /** probe → code ("accepted:r=12", "named:openai/gpt-5.4", "rejected", …). */
  codes: Partial<Record<OpenaiIdentityProbeId, string>>;
  /** The relay accepted a non-existent effort value: effort and profile are not evaluated. */
  swallowed: boolean;
  /** Canonical id the upstream named (null when none or conflicting). */
  namedModel: string | null;
  namedConflict: boolean;
  /** Named model ≠ claim: may establish an accusation. */
  namedOther: boolean;
  /** Claimed model rejected an effort value it accepts upstream (not a relay pre-check). */
  effortContradiction: Array<"none" | "max">;
  /** Profile features that contradict the claimed model's measured shape. */
  profileContradiction: Array<"trivMedium" | "trivHigh" | "trivMax" | "primeLow">;
  /** Table models compatible with every informative observation (null when the claim is not in the table or nothing was informative). */
  candidates: string[] | null;
  outcome: "named_other" | "contradiction" | "consistent" | "swallowed" | "no_info";
}

export interface OpenaiIdentitySignal extends OpenaiIdentityDecision {
  status: "ok" | "refused" | "endpoint_error";
  calls: number;
}

export function isOpenaiIdentityEligible(protocol: Protocol, modelId: string): boolean {
  if (protocol !== "openai") return false;
  if (typeof modelId !== "string" || modelId.length === 0) return false;
  return /^gpt-[56]/.test(normalizeClaimedModel(modelId));
}

const keyOf = (canonical: string): string => normalizeClaimedModel(canonical);
/** Table key "gpt-5-4-mini" → canonical "openai/gpt-5.4-mini" (digits joined by a dot only between version numbers). */
export function canonicalOfKey(key: string): string {
  return "openai/" + key.replace(/^gpt-(\d+)-(\d+)(?=-|$)/, "gpt-$1.$2");
}

export function buildOpenaiIdentityBody(modelId: string, probe: OpenaiIdentityProbeId): Record<string, unknown> {
  const q = (text: string, effort: string, max = OPENAI_IDENTITY_MAX_TOKENS) => ({
    model: modelId, messages: [{ role: "user", content: text }], max_completion_tokens: max, reasoning_effort: effort, stream: false,
  });
  switch (probe) {
    case "bogus": return q(TRIV_QUESTION, "ultra", 16);
    case "none": return q(TRIV_QUESTION, "none");
    case "max": return q(TRIV_QUESTION, "max");
    case "trivMedium": return q(TRIV_QUESTION, "medium");
    case "trivHigh": return q(TRIV_QUESTION, "high");
    case "primeLow1":
    case "primeLow2": return q(PRIME_QUESTION, "low");
  }
}

/** Reasoning tokens of an accepted answer: the reported count, or 0 when the relay omits the field and the whole completion is answer-sized (≤ 6). */
export function reasoningOf(json: unknown): number | null {
  const { completion, reasoning } = readUsage(json);
  if (reasoning !== null) return reasoning;
  if (completion !== null && completion <= 6) return 0;
  return null;
}

export function classifyOpenaiIdentityResponse(res: CallLike | null): ObsCode {
  if (!res) return { kind: "error" };
  if (isRefusal(res)) return { kind: "refused" };
  const status = res.status;
  if (status !== null && status >= 200 && status < 300) return res.ok ? { kind: "accepted", r: reasoningOf(res.json) } : { kind: "error" };
  if (status === 404) return { kind: "unavailable" };
  if (status === 400 || status === 422) {
    const src = classifyOpenaiErrorSource(res.json);
    switch (src.kind) {
      case "upstream_named": return { kind: "named", model: src.model };
      case "relay_precheck": return { kind: "relay_precheck" };
      case "invalid_value": return { kind: "invalid_value" };
      default: return { kind: "rejected" };
    }
  }
  return { kind: "error" };
}

const codeString = (c: ObsCode): string =>
  c.kind === "accepted" ? `accepted:r=${c.r ?? "?"}` : c.kind === "named" ? `named:${c.model}` : c.kind;

type Feature = "trivMedium" | "trivHigh" | "trivMax" | "primeLow";
type Features = { trivMedium: number | null; trivHigh: number | null; trivMax: number | null; primeLow: number[] };

function features(obs: Partial<Record<OpenaiIdentityProbeId, ObsCode>>): Features {
  const r = (p: OpenaiIdentityProbeId): number | null => { const c = obs[p]; return c?.kind === "accepted" ? c.r : null; };
  const prime = [r("primeLow1"), r("primeLow2")].filter((x): x is number => x !== null);
  return { trivMedium: r("trivMedium"), trivHigh: r("trivHigh"), trivMax: r("max"), primeLow: prime };
}

/** Single samples for the trivial question; primeLow needs BOTH samples to agree. */
function contradicts(exp: ProfileExpect, f: Feature, v: Features): boolean {
  if (exp === null) return false;
  if (f === "primeLow") {
    if (v.primeLow.length < 2) return false;
    return exp === "zero" ? v.primeLow.every((x) => x >= POS_MIN) : v.primeLow.every((x) => x <= ZERO_MAX);
  }
  const x = v[f];
  if (x === null) return false;
  return exp === "zero" ? x >= POS_MIN : x <= ZERO_MAX;
}

const REJECTED_KINDS: ReadonlySet<ObsCode["kind"]> = new Set(["rejected", "named"]);

function effortContradictions(exp: OpenaiModelExpect, obs: Partial<Record<OpenaiIdentityProbeId, ObsCode>>, claimedKey: string): Array<"none" | "max"> {
  const out: Array<"none" | "max"> = [];
  for (const e of ["none", "max"] as const) {
    const c = obs[e];
    if (!c || !REJECTED_KINDS.has(c.kind)) continue;
    if (c.kind === "named" && keyOf(c.model) !== claimedKey) continue; // counted as namedOther, not as an effort contradiction
    if (exp.effort[e] === "accept") out.push(e);
  }
  return out;
}

function compatibleModel(key: string, exp: OpenaiModelExpect, obs: Partial<Record<OpenaiIdentityProbeId, ObsCode>>, v: Features): boolean {
  if (effortContradictions(exp, obs, key).length > 0) return false;
  return (["trivMedium", "trivHigh", "trivMax", "primeLow"] as const).every((f) => !contradicts(exp.profile[f], f, v));
}

export function decideOpenaiIdentity(claimed: string, obs: Partial<Record<OpenaiIdentityProbeId, ObsCode>>): OpenaiIdentityDecision {
  const codes: OpenaiIdentityDecision["codes"] = {};
  for (const [p, c] of Object.entries(obs) as [OpenaiIdentityProbeId, ObsCode][]) if (c) codes[p] = codeString(c);
  const claimedKey = normalizeClaimedModel(claimed);
  const named = new Set<string>();
  for (const c of Object.values(obs)) if (c?.kind === "named") named.add(c.model);
  const namedConflict = named.size > 1;
  const namedModel = named.size === 1 ? [...named][0] : null;
  const namedOther = !namedConflict && namedModel !== null && keyOf(namedModel) !== claimedKey;
  const swallowed = obs.bogus?.kind === "accepted";
  const base = { v: OPENAI_IDENTITY_VERSION, codes, swallowed, namedModel, namedConflict, namedOther };

  if (swallowed) return { ...base, effortContradiction: [], profileContradiction: [], candidates: null, outcome: namedOther ? "named_other" : "swallowed" };

  const exp = OPENAI_MODEL_TABLE[claimedKey];
  const v = features(obs);
  const effortContradiction = exp ? effortContradictions(exp, obs, claimedKey) : [];
  const profileContradiction = exp ? (["trivMedium", "trivHigh", "trivMax", "primeLow"] as const).filter((f) => contradicts(exp.profile[f], f, v)) : [];
  const informative = Object.values(obs).some((c) => c && (c.kind === "accepted" || c.kind === "named" || c.kind === "rejected"));
  const candidates = exp && informative
    ? Object.entries(OPENAI_MODEL_TABLE).filter(([k, e]) => compatibleModel(k, e, obs, v)).map(([k]) => canonicalOfKey(k))
    : null;
  let outcome: OpenaiIdentityDecision["outcome"];
  if (namedOther) outcome = "named_other";
  else if (effortContradiction.length > 0 || profileContradiction.length > 0) outcome = "contradiction";
  else if (exp && informative) outcome = "consistent";
  else outcome = "no_info";
  return { ...base, effortContradiction, profileContradiction, candidates, outcome };
}

/** Three stages, at most three requests in flight:
 *    1  `bogus` alone — a dead relay, a refusal or a swallowed effort parameter ends the probe after ONE short request;
 *    2  `none`, `max`, `trivHigh` together (a claim outside the table: `none`, `max` only) — an upstream name different from the claim is
 *       decisive and ends the probe;
 *    3  `trivMedium`, `primeLow1`, `primeLow2` together.
 *  A refusal anywhere stops before the next stage. Never retried. */
export async function collectOpenaiIdentity(claimed: string, call: (probe: OpenaiIdentityProbeId) => Promise<CallLike>): Promise<OpenaiIdentitySignal> {
  const obs: Partial<Record<OpenaiIdentityProbeId, ObsCode>> = {};
  let calls = 0;
  const finish = (status: OpenaiIdentitySignal["status"]): OpenaiIdentitySignal => ({ ...decideOpenaiIdentity(claimed, obs), status, calls });
  const stage = async (probes: readonly OpenaiIdentityProbeId[]): Promise<boolean> => {
    calls += probes.length;
    const codes = await Promise.all(probes.map(async (p) => classifyOpenaiIdentityResponse(await call(p).catch(() => null))));
    probes.forEach((p, i) => { obs[p] = codes[i]; });
    return codes.some((c) => c.kind === "refused");
  };
  if (await stage(["bogus"])) return finish("refused");
  if (obs.bogus?.kind === "error") return finish("endpoint_error");
  if (obs.bogus?.kind === "accepted") return finish("ok");
  const inTable = OPENAI_MODEL_TABLE[normalizeClaimedModel(claimed)] !== undefined;
  if (await stage(inTable ? ["none", "max", "trivHigh"] : ["none", "max"])) return finish("refused");
  if (!inTable || decideOpenaiIdentity(claimed, obs).namedOther) return finish("ok");
  if (await stage(["trivMedium", "primeLow1", "primeLow2"])) return finish("refused");
  return finish("ok");
}
