// v0.12.0 — Claude identity signals: tokenizer generation, signature header, API behaviour, output cap.

import { describe, expect, it } from "vitest";
import { analyzeTokenizerDiff, TOKENIZER_DIFF_REF } from "../identity-signals/tokenizer-diff.js";
import { CLAUDE_TOKENIZER_VECTORS, classifyClaudeTokenizer, claudeTokenizerOf } from "../identity-signals/claude-tokenizer-class.js";
import { decodeSignatureHeader, summarizeSignatureHeaders } from "../identity-signals/claude-signature-header.js";
import {
  BEHAVIOR_TABLE, STAGE1_PROBES, apiIdentityReading, classifyBehaviorResponse, collectClaudeApiBehavior, decideClaudeApiBehavior,
  type BehaviorProbeId,
} from "../identity-signals/claude-api-behavior.js";
import { classifyOutputCapResponse, outputCapContradictsClaim } from "../identity-signals/claude-output-cap.js";
import type { CallLike } from "../identity-signals/common.js";

/** Build probe results whose prompt_tokens reproduce `vector` on top of a reference of `ref` tokens. */
function itemsFor(vector: Readonly<Record<string, number>>, ref = 100) {
  return [
    { probeId: TOKENIZER_DIFF_REF, status: "done", inputTokens: ref },
    ...Object.entries(vector).map(([probeId, d]) => ({ probeId, status: "done", inputTokens: ref + d })),
  ];
}

const err400 = (message: string): CallLike => ({ ok: false, status: 400, json: { type: "error", error: { type: "invalid_request_error", message } } });
const ok200: CallLike = { ok: true, status: 200, json: { content: [{ type: "text", text: "OK" }], stop_reason: "end_turn" } };

describe("tokenizer diff + Claude tokenizer class", () => {
  it("differences cancel a constant relay padding", () => {
    const padded = analyzeTokenizerDiff(itemsFor(CLAUDE_TOKENIZER_VECTORS.new, 2400));
    expect(padded.inflated).toBe(true);
    expect(classifyClaudeTokenizer(padded).tokenizer).toBe("new");
  });

  it("reads the old and new tokenizer exactly", () => {
    expect(classifyClaudeTokenizer(analyzeTokenizerDiff(itemsFor(CLAUDE_TOKENIZER_VECTORS.old))).tokenizer).toBe("old");
    const c = classifyClaudeTokenizer(analyzeTokenizerDiff(itemsFor(CLAUDE_TOKENIZER_VECTORS.new)));
    expect(c).toMatchObject({ tokenizer: "new", evaluated: 16, newHits: 16 });
  });

  it("abstains on constant usage, too few items, no reference or a non-Claude vector", () => {
    const zero = Object.fromEntries(Object.keys(CLAUDE_TOKENIZER_VECTORS.new).map((k) => [k, 0]));
    expect(classifyClaudeTokenizer(analyzeTokenizerDiff(itemsFor(zero))).reason).toBe("all_zero");
    const few = Object.fromEntries(Object.entries(CLAUDE_TOKENIZER_VECTORS.new).slice(0, 5));
    expect(classifyClaudeTokenizer(analyzeTokenizerDiff(itemsFor(few))).reason).toBe("too_few");
    expect(classifyClaudeTokenizer(analyzeTokenizerDiff([{ probeId: "tok_count_num", status: "done", inputTokens: 9 }])).reason).toBe("too_few");
    const other = Object.fromEntries(Object.keys(CLAUDE_TOKENIZER_VECTORS.new).map((k, i) => [k, 100 + i]));
    expect(classifyClaudeTokenizer(analyzeTokenizerDiff(itemsFor(other))).reason).toBe("not_claude");
    expect(classifyClaudeTokenizer(null).reason).toBe("no_diff");
  });

  it("ignores failed probes", () => {
    const items = itemsFor(CLAUDE_TOKENIZER_VECTORS.new).map((it) => (it.probeId === TOKENIZER_DIFF_REF ? { ...it, status: "error" } : it));
    expect(analyzeTokenizerDiff(items).refTokens).toBeNull();
  });

  it("maps models to their tokenizer", () => {
    expect(claudeTokenizerOf("anthropic/claude-opus-4.6")).toBe("old");
    expect(claudeTokenizerOf("anthropic/claude-opus-4.7")).toBe("new");
  });
});

// ── a minimal protobuf writer for synthetic signatures ──
const varint = (n: number): number[] => { const out: number[] = []; do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return out; };
const fBytes = (f: number, bytes: number[]): number[] => [...varint(f * 8 + 2), ...varint(bytes.length), ...bytes];
const fInt = (f: number, v: number): number[] => [...varint(f * 8), ...varint(v)];
const ascii = (s: string): number[] => [...Buffer.from(s, "latin1")];
function signature(model: string | null, envelope: number | null = 2): string {
  const header = [...fBytes(8, ascii("thinking")), ...(model ? fBytes(6, ascii(model)) : []), ...fBytes(3, ascii("account-and-uuid-not-returned"))];
  const body = [...fBytes(1, header), ...fBytes(2, ascii("sealed-ciphertext"))];
  const top = [...(envelope !== null ? fInt(1, envelope) : []), ...fBytes(2, body)];
  return Buffer.from(top).toString("base64");
}

describe("signature header", () => {
  it("reads the model id of the 4.5 – 5.0 generations", () => {
    expect(decodeSignatureHeader(signature("claude-opus-4-5-20251101", null))).toEqual({ envelope: null, model: "claude-opus-4-5-20251101", compact: false });
    expect(decodeSignatureHeader(signature("claude-fable-5", 4))).toEqual({ envelope: 4, model: "claude-fable-5", compact: false });
  });

  it("recognises the compact header of the newest generation", () => {
    expect(decodeSignatureHeader(signature(null))).toEqual({ envelope: 2, model: null, compact: true });
  });

  it("never returns anything but the three fields and rejects junk", () => {
    const h = decodeSignatureHeader(signature("claude-opus-4-6"));
    expect(Object.keys(h!).sort()).toEqual(["compact", "envelope", "model"]);
    expect(decodeSignatureHeader("not a signature")).toBeNull();
    expect(decodeSignatureHeader(Buffer.from("hello world, this is text").toString("base64"))).toBeNull();
    expect(decodeSignatureHeader(signature("../etc/passwd"))?.model).toBeNull();
  });

  it("summarises canonical ids", () => {
    const s = summarizeSignatureHeaders([signature("claude-opus-4-5-20251101"), signature(null), "garbage!!"]);
    expect(s).toMatchObject({ n: 3, unreadable: 1, compact: 1, models: ["anthropic/claude-opus-4.5"] });
    expect(summarizeSignatureHeaders([])).toBeNull();
  });
});

describe("Claude API behaviour", () => {
  it("classifies named, generic, masked, accepted, unavailable and refused answers", () => {
    expect(classifyBehaviorResponse("forced_tool", err400("claude-opus-5-5 does not support forced tool_choice"))).toEqual({ kind: "named", model: "anthropic/claude-opus-5.5" });
    expect(classifyBehaviorResponse("forced_tool", err400("'claude-haiku-4-5-20251001' does not support x"))).toEqual({ kind: "named", model: "anthropic/claude-haiku-4.5" });
    expect(classifyBehaviorResponse("forced_tool", err400("tool_choice is not supported on anthropic/claude-opus-5.5-20260921."))).toEqual({ kind: "named", model: "anthropic/claude-opus-5.5" });
    expect(classifyBehaviorResponse("between_tools", err400("thinking.type: is not supported for this model")).kind).toBe("generic");
    expect(classifyBehaviorResponse("forced_tool", err400('tool_choice type "tool" and "any" are not supported for this model')).kind).toBe("generic_v1");
    expect(classifyBehaviorResponse("forced_tool", err400("Upstream request failed (request id: 1)")).kind).toBe("masked");
    expect(classifyBehaviorResponse("forced_tool", ok200).kind).toBe("accepted");
    expect(classifyBehaviorResponse("forced_tool", { ok: false, status: 404, json: null }).kind).toBe("unavailable");
    expect(classifyBehaviorResponse("forced_tool", { ok: true, status: 200, json: { stop_reason: "refusal" } }).kind).toBe("refused");
    expect(classifyBehaviorResponse("forced_tool", null).kind).toBe("error");
  });

  it("a relay routing error that echoes the requested name is not a named answer", () => {
    expect(classifyBehaviorResponse("forced_tool", err400('Model "claude-sonnet-4-5" is not supported by any configured account')).kind).toBe("rejected_other");
  });

  it("decides each of the five newest models from their stage-1 pattern or names", () => {
    expect(decideClaudeApiBehavior({ between_tools: { kind: "generic" }, forced_tool: { kind: "generic_v1" } }).decided).toBe("anthropic/claude-fable-5.1");
    // The 5.0-and-older generations answer stage 1 identically: the pattern narrows, it does not decide.
    const older = decideClaudeApiBehavior({ between_tools: { kind: "generic" }, forced_tool: { kind: "accepted" } });
    expect(older.decided).toBeNull();
    expect(older.candidates).toContain("anthropic/claude-opus-4.6");
    const fable51 = decideClaudeApiBehavior({ between_tools: { kind: "generic" }, forced_tool: { kind: "generic_v1" }, temperature: { kind: "accepted" } });
    expect(fable51.candidates).toContain("anthropic/claude-fable-5.1");
    const sonnet = decideClaudeApiBehavior({ between_tools: { kind: "accepted" }, forced_tool: { kind: "masked" } });
    expect(sonnet).toMatchObject({ decided: "anthropic/claude-sonnet-5.5", strength: "pattern" });
    const haiku = decideClaudeApiBehavior({ between_tools: { kind: "masked" }, forced_tool: { kind: "accepted" }, temperature: { kind: "masked" } });
    expect(haiku.decided).toBe("anthropic/claude-haiku-5.5");
    const named = decideClaudeApiBehavior({ between_tools: { kind: "named", model: "anthropic/claude-fable-5.2" } });
    expect(named).toMatchObject({ decided: "anthropic/claude-fable-5.2", strength: "named", conflict: false });
  });

  it("two different names are a conflict; nothing rejected means the relay drops parameters", () => {
    expect(decideClaudeApiBehavior({ between_tools: { kind: "named", model: "anthropic/claude-opus-5.5" }, forced_tool: { kind: "named", model: "anthropic/claude-fable-5.2" } }).conflict).toBe(true);
    const s = decideClaudeApiBehavior({ between_tools: { kind: "accepted" }, forced_tool: { kind: "accepted" } });
    expect(s).toMatchObject({ sanitized: true, decided: null, informative: 0 });
  });

  it("no table model accepts both stage-1 requests (the both_accepted early stop relies on it)", () => {
    for (const row of Object.values(BEHAVIOR_TABLE)) {
      expect(STAGE1_PROBES.every((p) => row[p].includes("accepted"))).toBe(false);
    }
  });

  it("collect: stops after stage 1 when it decides, when both are accepted, on refusal and on a dead endpoint", async () => {
    const run = (answers: Partial<Record<BehaviorProbeId, CallLike | null>>) => {
      const sent: BehaviorProbeId[] = [];
      return collectClaudeApiBehavior(async (p) => { sent.push(p); return answers[p] ?? ok200; }).then((s) => ({ s, sent }));
    };
    const named = await run({ between_tools: err400("claude-opus-5-5 does not support between_tools") });
    expect(named.sent).toEqual(["between_tools", "forced_tool"]);
    expect(named.s.decided).toBe("anthropic/claude-opus-5.5");
    const both = await run({});
    expect(both.s.stop).toBe("both_accepted");
    expect(both.sent).toHaveLength(2);
    const refused = await run({ between_tools: { ok: true, status: 200, json: { stop_reason: "refusal" } } });
    expect(refused.s.status).toBe("refused");
    expect(refused.sent).toHaveLength(1);
    const dead = await run({ between_tools: { ok: false, status: 503, json: null } });
    expect(dead.s.status).toBe("endpoint_error");
    const stage2 = await run({ between_tools: err400("thinking.type: is not supported for this model") });
    expect(stage2.s.stage2).toBe(true);
    expect(stage2.sent).toHaveLength(5);
  });

  it("collect: respects the stage budget", async () => {
    let t = 0;
    const s = await collectClaudeApiBehavior(async () => { t += 14_500; return err400("thinking.type: is not supported for this model"); }, { now: () => t });
    expect(s.stop).toBe("budget");
    expect(s.calls).toBe(1);
  });

  it("apiIdentityReading: withdraw when the API contradicts the fingerprint, accuse only on a name", () => {
    const signal = { ...decideClaudeApiBehavior({ forced_tool: { kind: "named", model: "anthropic/claude-fable-5.2" } }), status: "ok" as const, stage2: false, calls: 2 };
    const r = apiIdentityReading({ claudeApiBehavior: signal }, "claude-fable-5-2", "anthropic/claude-opus-5.5");
    expect(r).toMatchObject({ apiModel: "anthropic/claude-fable-5.2", claimMatch: true, fingerprintMatch: false, wouldWithdraw: true, wouldAccuse: false });
    const other = apiIdentityReading({ claudeApiBehavior: signal }, "claude-opus-5-5", null);
    expect(other?.wouldAccuse).toBe(true);
  });
});

describe("Claude output cap", () => {
  it("reads the limit and the dated name", () => {
    const s = classifyOutputCapResponse(err400("max_tokens: 10000000 > 64000, which is the maximum allowed number of output tokens for claude-haiku-4-5-20251001"));
    expect(s).toMatchObject({ kind: "cap", cap: 64000, namedModel: "anthropic/claude-haiku-4.5", candidates: ["anthropic/claude-haiku-4.5"] });
    expect(outputCapContradictsClaim(s, "anthropic/claude-sonnet-5.5")).toBe(true);
    expect(outputCapContradictsClaim(s, "anthropic/claude-haiku-4.5")).toBe(false);
  });

  it("a masked model name keeps the limit; a masked error carries nothing", () => {
    const s = classifyOutputCapResponse(err400("ValidationException: max_tokens: 10000000 > 128000, which is the maximum allowed number of output tokens for ***.claude"));
    expect(s).toMatchObject({ kind: "cap", cap: 128000, namedModel: null });
    expect(s.candidates).toContain("anthropic/claude-opus-4.6");
    expect(outputCapContradictsClaim(s, "anthropic/claude-opus-4.5")).toBe(true);
    const masked = classifyOutputCapResponse(err400("Upstream request failed"));
    expect(masked.kind).toBe("masked");
    expect(outputCapContradictsClaim(masked, "anthropic/claude-opus-4.5")).toBeNull();
  });

  it("acceptance means the 5.x generation", () => {
    const s = classifyOutputCapResponse(ok200);
    expect(s.kind).toBe("accepted");
    expect(outputCapContradictsClaim(s, "anthropic/claude-opus-4.5")).toBe(true);
    expect(outputCapContradictsClaim(s, "anthropic/claude-opus-5.5")).toBe(false);
  });
});
