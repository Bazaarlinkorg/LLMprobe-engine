// src/identity-signals/describe.ts — human-readable lines for the CLI summary (v0.12.0). Pure.

import type { IdentitySignals } from "./run.js";

export function describeIdentitySignals(s: IdentitySignals): string[] {
  const out: string[] = [];
  const ct = s.claudeTokenizer;
  if (ct.tokenizer) out.push(`Claude tokenizer : ${ct.tokenizer === "old" ? "old (4.5 / 4.6 generation)" : "new (4.7 and later)"} — ${ct.tokenizer === "old" ? ct.oldHits : ct.newHits}/${ct.evaluated} exact`);
  const gt = s.geminiTokenizer;
  if (gt.cls) out.push(`Tokenizer class  : ${gt.cls === "g4" ? "Gemini 4" : gt.cls === "g3" ? "Gemini 3.x" : gt.cls}${gt.sub ? ` (${gt.sub.replace(/_/g, " / ")})` : ""} — ${gt.hits}/${gt.evaluated}`);
  const b = s.claudeApiBehavior;
  if (b) {
    const what = b.status !== "ok" ? b.status : b.conflict ? "conflicting names" : b.decided ? `${b.decided} (${b.strength})` : b.sanitized ? "relay drops parameters — no reading" : "undecided";
    out.push(`Claude API check : ${what}`);
  }
  const cap = s.claudeOutputCap;
  if (cap && (cap.kind === "cap" || cap.kind === "accepted")) out.push(`Claude out cap   : ${cap.kind === "cap" ? `${cap.cap}${cap.namedModel ? ` (${cap.namedModel})` : ""}` : "accepted (5.x generation)"}`);
  const h = s.claudeSignatureHeader;
  if (h) out.push(`Signature header : ${h.models.length ? h.models.join(", ") : h.compact ? "compact (newest generation)" : "unreadable"}`);
  const o = s.openaiIdentity;
  if (o) out.push(`GPT identity     : ${o.status !== "ok" ? o.status : o.outcome}${o.namedModel ? ` — upstream named ${o.namedModel}` : ""}`);
  const ga = s.geminiActive;
  if (ga && ga.status === "ok") out.push(`Gemini active    : short=${ga.shortTokens ?? "?"} tokens, cap=${ga.cap ?? "?"}${ga.notG4.length ? " → not Gemini 4" : ""}`);
  const gj = s.geminiJudgement;
  if (gj && gj.outcome !== "no_info") out.push(`Gemini identity  : ${gj.outcome.replace(/_/g, " ")}${gj.observedModel ? ` (${gj.observedModel})` : ""}`);
  return out.length ? ["Identity signals:", ...out.map((l) => `  ${l}`)] : [];
}
