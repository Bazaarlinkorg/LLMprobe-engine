// src/identity-signals/common.ts — shared helpers of the identity signals (v0.12.0).
//
// Pure, zero I/O, never throws. Only fixed codes, integers and canonical model ids ever leave these helpers —
// upstream error text is read for a pattern and discarded.

/** The outcome of one raw request, as every identity probe sees it. */
export interface CallLike {
  ok: boolean;
  /** HTTP status, null when no response came back (timeout, network error). */
  status: number | null;
  /** Parsed JSON body, null when the body was not JSON. */
  json: unknown | null;
  /** Transport error of a call that got no HTTP answer (read only to recognise a timeout). */
  error?: string | null;
}

/** The protocol an endpoint is addressed with. */
export type Protocol = "openai" | "anthropic";

/** Lower-case, provider prefix and `-latest` / `-YYYYMMDD` suffix dropped, dots → dashes
 *  ("anthropic/claude-opus-5.5" → "claude-opus-5-5"). */
export function normalizeClaimedModel(modelId: string): string {
  const lower = modelId.trim().toLowerCase();
  const bare = lower.includes("/") ? lower.slice(lower.lastIndexOf("/") + 1) : lower;
  return bare.replace(/-latest$/, "").replace(/-\d{8}$/, "").replace(/\./g, "-");
}

/** "claude-opus-5-5", "anthropic/claude-opus-4.5", "claude-haiku-4-5-20251001", "claude-opus-5-some-suffix"
 *  → "anthropic/claude-<line>-<major>[.<minor>]"; null when not a Claude id. */
export function canonicalClaudeId(id: string | null | undefined): string | null {
  if (!id) return null;
  const s = id.toLowerCase().trim().replace(/^.*\//, "");
  const m = /^(claude-[a-z]+)-(\d{1,2})(?:[-.](\d{1,2}))?(?!\d)/.exec(s);
  return m ? `anthropic/${m[1]}-${m[2]}${m[3] !== undefined ? "." + m[3] : ""}` : null;
}

/** "claude-opus-4-5-20251101" → "anthropic/claude-opus-4.5"; "claude-sonnet-5" → "anthropic/claude-sonnet-5". Strict: the whole string must be a model id. */
export function headerModelToCanonical(model: string | null | undefined): string | null {
  if (!model) return null;
  const noDate = model.replace(/-\d{8}$/, "");
  const m = /^(claude-[a-z]+)-(\d+)(?:-(\d+))?$/.exec(noDate);
  if (!m) return null;
  return `anthropic/${m[1]}-${m[2]}${m[3] !== undefined ? "." + m[3] : ""}`;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Policy wording in an error TYPE. */
const POLICY_TYPE_RE = /policy|safety|content_filter|moderation|refus|violation/i;
/** Exact upstream refusal phrases (public error formats). */
const EXACT_REFUSAL_RE = [
  /unable to respond to this request, which appears to violate our usage polic/i,
  /your prompt was flagged as potentially violating our usage polic/i,
  /content management polic|content filtering polic/i,
  /requires moderation and your input was flagged/i,
];
/** A policy phrase that is not one of the exact ones is still read as a refusal on any status. */
const STRONG_POLICY_RE = /terms of service|usage polic|content polic/i;

/** Did the MODEL (or a moderation layer) refuse? A refusal stops every further identity request of the run.
 *  A relay's own 4xx / 5xx for a parameter is NOT a refusal — it is the very signal these probes read. */
export function isRefusal(res: CallLike | null): boolean {
  if (!res) return false;
  const json = res.json;
  if (isRecord(json)) {
    if (json.stop_reason === "refusal") return true;
    const choice = Array.isArray(json.choices) && isRecord(json.choices[0]) ? json.choices[0] : null;
    if (choice && choice.finish_reason === "content_filter") return true;
  }
  const status = res.status;
  if (status === null || status < 400 || status >= 500) return false;
  const err = isRecord(json) && isRecord(json.error) ? json.error : null;
  if (!err) return false;
  const t = typeof err.type === "string" ? err.type : typeof err.code === "string" ? err.code : "";
  if (POLICY_TYPE_RE.test(t)) return true;
  const msg = typeof err.message === "string" ? err.message : "";
  if (msg === "") return false;
  return EXACT_REFUSAL_RE.some((re) => re.test(msg)) || STRONG_POLICY_RE.test(msg);
}

/** Every message string an error body carries: `error.message` and, when a gateway wraps the upstream body, `error.metadata.raw`. */
export function errorTexts(json: unknown): string[] {
  if (!isRecord(json) || !isRecord(json.error)) return [];
  const e = json.error;
  const out: string[] = [];
  if (typeof e.message === "string") out.push(e.message);
  const raw = isRecord(e.metadata) ? e.metadata.raw : undefined;
  if (typeof raw === "string") out.push(raw);
  return out;
}

/** Non-negative integer or null. */
export function nonNeg(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

/** `usage` of an OpenAI- or Anthropic-shaped body: completion / reasoning / prompt tokens (null when missing). */
export function readUsage(json: unknown): { completion: number | null; reasoning: number | null; prompt: number | null } {
  const usage = isRecord(json) && isRecord(json.usage) ? json.usage : null;
  if (!usage) return { completion: null, reasoning: null, prompt: null };
  const completion = nonNeg(usage.completion_tokens) ?? nonNeg(usage.output_tokens);
  const details = isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : null;
  const reasoning = details ? nonNeg(details.reasoning_tokens) : null;
  return { completion, reasoning, prompt: nonNeg(usage.prompt_tokens) ?? nonNeg(usage.input_tokens) };
}

export { isRecord };
