// src/identity-signals/openai-error-source.ts — WHO produced an OpenAI-protocol rejection, and which model it names (v0.12.0).
//
// Sent a reasoning effort the served model does not support, the OpenAI upstream answers
//   "Unsupported value: 'max' is not supported with the 'gpt-5.4-2026-03-05' model. Supported values are: …"
// and that dated name is the model actually served. A relay that validates against the CLAIMED name instead answers
//   "gpt-6.1-sol does not support reasoning effort \"none\"; use low, …"     (never reaches the upstream — no information),
// some relays mask every upstream error ("Upstream request failed"), and gateways run their own schema validators ("Invalid option:
// expected one of …", "Reasoning is mandatory for this endpoint …"). Only the first kind names the served model.
// Pure, zero I/O. Output is fixed codes plus a canonical model id ("openai/gpt-5.4") — never the upstream text.

import { errorTexts } from "./common.js";

export type OpenaiErrorSource =
  /** The upstream itself rejected and named the served model (dated snapshot). */
  | { kind: "upstream_named"; model: string }
  /** A relay validated against the claimed name; the request never reached the upstream. */
  | { kind: "relay_precheck" }
  /** A validator rejected the value itself (an unknown enum value) — no model information. */
  | { kind: "invalid_value" }
  /** A gateway's own capability check ("Reasoning is mandatory …"): a rejection that follows the model, without a name. */
  | { kind: "rejected_generic" }
  /** The relay replaced the upstream error with a fixed sentence. */
  | { kind: "masked" }
  | { kind: "rejected_other" };

// "… is not supported with the 'gpt-5.4-mini-2026-03-17' model." — the snapshot carries a -YYYY-MM-DD suffix.
const UPSTREAM_NAMED_RE = /is not supported with the '(gpt-[a-z0-9.-]+?-20\d\d-\d\d-\d\d)' model/i;
const RELAY_PRECHECK_RE = /\bdoes not support reasoning effort\b/i;
const INVALID_VALUE_RE = /\binvalid (?:value|option)\b|expected one of/i;
const REJECTED_GENERIC_RE = /reasoning is mandatory for this endpoint/i;
const MASKED_RE = /upstream request failed|^\s*provider returned error\s*$|^\s*request failed/i;

/** "gpt-5.4-2026-03-05" → "openai/gpt-5.4". */
export function canonicalFromSnapshot(snapshot: string): string {
  return "openai/" + snapshot.toLowerCase().replace(/-20\d\d-\d\d-\d\d$/, "");
}

/** Classify a rejected call's error body. The upstream name wins wherever it appears (a gateway may wrap it in metadata.raw). */
export function classifyOpenaiErrorSource(json: unknown): OpenaiErrorSource {
  const texts = errorTexts(json);
  for (const t of texts) {
    const m = UPSTREAM_NAMED_RE.exec(t);
    if (m) return { kind: "upstream_named", model: canonicalFromSnapshot(m[1]) };
  }
  const all = texts.join("\n");
  if (RELAY_PRECHECK_RE.test(all)) return { kind: "relay_precheck" };
  if (REJECTED_GENERIC_RE.test(all)) return { kind: "rejected_generic" };
  if (INVALID_VALUE_RE.test(all)) return { kind: "invalid_value" };
  if (MASKED_RE.test(texts[0] ?? "")) return { kind: "masked" };
  return { kind: "rejected_other" };
}
