// src/identity-signals/openai-identity-table.ts — measured per-model expectations for the GPT identity probe (v0.12.0).
// Ground truth: two independent gateways pinned to the official upstream, plus one further line; 2–3 repeats per cell.
// Only the directions that NEVER had a counter-example in the measurements are encoded; everything that varied is `null` (= not used).

/** How the upstream answers a reasoning effort value. Only an UNEXPECTED REJECTION is evidence: gateways map unsupported values to
 *  supported ones (both gateways answered 200 to `max` on gpt-5.4), so an unexpected acceptance carries no information. */
export type EffortExpect = "accept" | "reject";

/** Reasoning tokens on a fixed question at a fixed effort: "zero" = always ≤ ZERO_MAX, "pos" = always ≥ POS_MIN in every measurement. */
export type ProfileExpect = "zero" | "pos" | null;

export const ZERO_MAX = 2;
export const POS_MIN = 8;

export interface OpenaiModelExpect {
  effort: { none: EffortExpect; max: EffortExpect };
  /** Profile group label (documentation + stored signal). */
  group: "G1" | "G1L" | "G2" | "G2b" | "G3" | "G4" | "G5";
  profile: { trivMedium: ProfileExpect; trivHigh: ProfileExpect; trivMax: ProfileExpect; primeLow: ProfileExpect };
}

const G1 = { trivMedium: "zero", trivHigh: "zero", trivMax: "zero", primeLow: "pos" } as const;
const G1L = { trivMedium: "zero", trivHigh: "zero", trivMax: null, primeLow: "zero" } as const;
const G2 = { trivMedium: "zero", trivHigh: "zero", trivMax: "pos", primeLow: null } as const;
const G2B = { trivMedium: "zero", trivHigh: "zero", trivMax: "pos", primeLow: "zero" } as const;
const G3 = { trivMedium: "zero", trivHigh: null, trivMax: "pos", primeLow: "pos" } as const;
const G5 = { trivMedium: "pos", trivHigh: "pos", trivMax: "pos", primeLow: null } as const;
/** 5.x below 5.6: identified first by the effort table (they reject `max`) and the upstream name. When a gateway maps `max` to a supported
 *  value the answer still reasons (18–62 tokens in all 18 samples), and the prime question at low always reasons (20–74, 21 samples).
 *  medium / high on the trivial question varied (0 seen), so they are not used. */
const G4 = { trivMedium: null, trivHigh: null, trivMax: "pos", primeLow: "pos" } as const;

const OLD = { none: "accept", max: "reject" } as const;
const BOTH = { none: "accept", max: "accept" } as const;
const MANDATORY = { none: "reject", max: "accept" } as const;

/** Keyed by normalizeClaimedModel() ids ("gpt-5-4-mini"). Models not listed get only the upstream-name check. */
export const OPENAI_MODEL_TABLE: Readonly<Record<string, OpenaiModelExpect>> = {
  "gpt-5-2": { effort: OLD, group: "G4", profile: G4 },
  "gpt-5-4": { effort: OLD, group: "G4", profile: G4 },
  "gpt-5-4-mini": { effort: OLD, group: "G4", profile: G4 },
  "gpt-5-5": { effort: OLD, group: "G4", profile: G4 },
  "gpt-5-6-sol": { effort: BOTH, group: "G1", profile: G1 },
  "gpt-5-6-terra": { effort: BOTH, group: "G1", profile: G1 },
  "gpt-6-1-terra": { effort: BOTH, group: "G1", profile: G1 },
  "gpt-5-6-luna": { effort: BOTH, group: "G1L", profile: G1L },
  "gpt-6-sol": { effort: BOTH, group: "G2", profile: G2 },
  "gpt-6-2-sol": { effort: MANDATORY, group: "G2b", profile: G2B },
  "gpt-6-2-astra": { effort: MANDATORY, group: "G2b", profile: G2B },
  "gpt-6-astra": { effort: MANDATORY, group: "G3", profile: G3 },
  "gpt-6-1-sol": { effort: MANDATORY, group: "G3", profile: G3 },
  "gpt-6-luna": { effort: BOTH, group: "G5", profile: G5 },
};
