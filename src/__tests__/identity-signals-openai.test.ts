// v0.12.0 — GPT identity probe: upstream-named errors, reasoning profile, swallowed-parameter detection.

import { describe, expect, it } from "vitest";
import { canonicalFromSnapshot, classifyOpenaiErrorSource } from "../identity-signals/openai-error-source.js";
import {
  buildOpenaiIdentityBody, canonicalOfKey, classifyOpenaiIdentityResponse, collectOpenaiIdentity, decideOpenaiIdentity, isOpenaiIdentityEligible,
  reasoningOf, type ObsCode, type OpenaiIdentityProbeId,
} from "../identity-signals/openai-identity.js";
import type { CallLike } from "../identity-signals/common.js";

const err = (message: string, raw?: string): unknown => ({ error: { message, ...(raw ? { metadata: { raw } } : {}) } });
const answer = (reasoning: number | null, completion = 5): CallLike => ({
  ok: true, status: 200,
  json: { choices: [{ message: { content: "Paris" }, finish_reason: "stop" }], usage: { completion_tokens: completion, ...(reasoning !== null ? { completion_tokens_details: { reasoning_tokens: reasoning } } : {}) } },
});
const rejected = (message: string): CallLike => ({ ok: false, status: 400, json: err(message) });

describe("OpenAI error source", () => {
  it("only the upstream's own sentence names the served model", () => {
    expect(classifyOpenaiErrorSource(err("Unsupported value: 'max' is not supported with the 'gpt-5.4-2026-03-05' model. Supported values are: low."))).toEqual({ kind: "upstream_named", model: "openai/gpt-5.4" });
    expect(classifyOpenaiErrorSource(err("Provider returned error", "… is not supported with the 'gpt-5.4-mini-2026-03-17' model."))).toEqual({ kind: "upstream_named", model: "openai/gpt-5.4-mini" });
    expect(classifyOpenaiErrorSource(err('gpt-6.1-sol does not support reasoning effort "none"; use low')).kind).toBe("relay_precheck");
    expect(classifyOpenaiErrorSource(err("Invalid option: expected one of low|medium|high")).kind).toBe("invalid_value");
    expect(classifyOpenaiErrorSource(err("Reasoning is mandatory for this endpoint and cannot be disabled.")).kind).toBe("rejected_generic");
    expect(classifyOpenaiErrorSource(err("Upstream request failed")).kind).toBe("masked");
    expect(classifyOpenaiErrorSource(err("something else")).kind).toBe("rejected_other");
    expect(canonicalFromSnapshot("GPT-5.4-2026-03-05")).toBe("openai/gpt-5.4");
  });
});

describe("GPT identity probe", () => {
  it("eligibility: GPT 5/6 claims on the OpenAI protocol only", () => {
    expect(isOpenaiIdentityEligible("openai", "openai/gpt-5.4")).toBe(true);
    expect(isOpenaiIdentityEligible("anthropic", "gpt-5.4")).toBe(false);
    expect(isOpenaiIdentityEligible("openai", "gpt-4o")).toBe(false);
  });

  it("bodies carry the effort and never a safety prompt", () => {
    expect(buildOpenaiIdentityBody("m", "bogus")).toMatchObject({ reasoning_effort: "ultra", max_completion_tokens: 16 });
    expect(buildOpenaiIdentityBody("m", "primeLow1")).toMatchObject({ reasoning_effort: "low" });
    expect(canonicalOfKey("gpt-5-4-mini")).toBe("openai/gpt-5.4-mini");
  });

  it("reasoning tokens: reported count, or 0 for an answer-sized completion without details", () => {
    expect(reasoningOf(answer(12).json)).toBe(12);
    expect(reasoningOf(answer(null, 4).json)).toBe(0);
    expect(reasoningOf(answer(null, 40).json)).toBeNull();
  });

  it("classifies answers", () => {
    expect(classifyOpenaiIdentityResponse(answer(3))).toEqual({ kind: "accepted", r: 3 });
    expect(classifyOpenaiIdentityResponse(rejected("Unsupported value: 'max' is not supported with the 'gpt-5.4-2026-03-05' model."))).toEqual({ kind: "named", model: "openai/gpt-5.4" });
    expect(classifyOpenaiIdentityResponse({ ok: true, status: 200, json: { choices: [{ finish_reason: "content_filter" }] } }).kind).toBe("refused");
  });

  it("a swallowed effort parameter makes everything else meaningless", () => {
    const d = decideOpenaiIdentity("gpt-6-sol", { bogus: { kind: "accepted", r: 0 }, max: { kind: "accepted", r: 0 } });
    expect(d).toMatchObject({ swallowed: true, outcome: "swallowed", candidates: null });
  });

  it("an upstream name different from the claim is named_other; the same name proves nothing new", () => {
    const other = decideOpenaiIdentity("gpt-5.6-sol", { bogus: { kind: "rejected" }, max: { kind: "named", model: "openai/gpt-5.4" } });
    expect(other).toMatchObject({ namedOther: true, outcome: "named_other", namedModel: "openai/gpt-5.4" });
    const same = decideOpenaiIdentity("gpt-5.4", { bogus: { kind: "rejected" }, max: { kind: "named", model: "openai/gpt-5.4" } });
    expect(same.namedOther).toBe(false);
    expect(same.effortContradiction).toEqual([]);
  });

  it("an unexpected rejection or a profile contradiction is a contradiction; the table narrows the candidates", () => {
    const obs: Partial<Record<OpenaiIdentityProbeId, ObsCode>> = {
      bogus: { kind: "rejected" }, none: { kind: "accepted", r: 0 }, max: { kind: "accepted", r: 30 }, trivHigh: { kind: "accepted", r: 0 },
      trivMedium: { kind: "accepted", r: 0 }, primeLow1: { kind: "accepted", r: 0 }, primeLow2: { kind: "accepted", r: 0 },
    };
    // gpt-5.6-sol (G1) never reasons on the trivial question at max, and always reasons on the prime question at low.
    const d = decideOpenaiIdentity("gpt-5.6-sol", obs);
    expect(d.outcome).toBe("contradiction");
    expect(d.profileContradiction).toEqual(expect.arrayContaining(["trivMax", "primeLow"]));
    expect(d.candidates).toContain("openai/gpt-6-sol");
    expect(d.candidates).not.toContain("openai/gpt-5.6-sol");
    const mandatory = decideOpenaiIdentity("gpt-5.6-sol", { bogus: { kind: "rejected" }, none: { kind: "rejected" } });
    expect(mandatory.effortContradiction).toEqual(["none"]);
  });

  it("a measurement that fits the claim is consistent", () => {
    const d = decideOpenaiIdentity("gpt-5.6-sol", {
      bogus: { kind: "rejected" }, none: { kind: "accepted", r: 0 }, max: { kind: "accepted", r: 0 }, trivHigh: { kind: "accepted", r: 0 },
      trivMedium: { kind: "accepted", r: 0 }, primeLow1: { kind: "accepted", r: 30 }, primeLow2: { kind: "accepted", r: 25 },
    });
    expect(d.outcome).toBe("consistent");
    expect(d.candidates).toContain("openai/gpt-5.6-sol");
  });

  it("collect: three stages, stops early on a swallowed parameter, a name, a refusal or a dead endpoint", async () => {
    const run = async (claim: string, answers: Partial<Record<OpenaiIdentityProbeId, CallLike>>) => {
      const sent: OpenaiIdentityProbeId[] = [];
      const s = await collectOpenaiIdentity(claim, async (p) => { sent.push(p); return answers[p] ?? answer(0); });
      return { s, sent };
    };
    const swallowed = await run("gpt-5.6-sol", {});
    expect(swallowed.sent).toEqual(["bogus"]);
    expect(swallowed.s.outcome).toBe("swallowed");
    const full = await run("gpt-5.6-sol", { bogus: rejected("Invalid option: expected one of"), primeLow1: answer(30), primeLow2: answer(30) });
    expect(full.sent).toHaveLength(7);
    expect(full.s.outcome).toBe("consistent");
    const named = await run("gpt-5.6-sol", { bogus: rejected("Invalid option"), max: rejected("Unsupported value: 'max' is not supported with the 'gpt-5.4-2026-03-05' model.") });
    expect(named.sent).toHaveLength(4);
    expect(named.s.outcome).toBe("named_other");
    const outside = await run("gpt-5.3-codex", { bogus: rejected("Invalid option") });
    expect(outside.sent).toEqual(["bogus", "none", "max"]);
    const dead = await run("gpt-5.6-sol", { bogus: { ok: false, status: 502, json: null } });
    expect(dead.s.status).toBe("endpoint_error");
    const refused = await run("gpt-5.6-sol", { bogus: rejected("Invalid option"), none: { ok: true, status: 200, json: { choices: [{ finish_reason: "content_filter" }] } } });
    expect(refused.s.status).toBe("refused");
    expect(refused.sent).toHaveLength(4);
  });
});
