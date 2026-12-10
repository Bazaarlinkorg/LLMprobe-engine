// v0.12.0 — verdict rules: legacy (default) changes nothing, shadow only records, new applies.

import { describe, expect, it } from "vitest";
import {
  CLAUDE_IDENTITY_FIT_FLOOR, applyIdentityRules, claudeApiIdentityRule, claudeIdentityRule, geminiIdentityRule, openaiIdentityRule,
  parseIdentityRuleMode, withdrawAccusation, type IdentityRuleInput,
} from "../identity-signals/identity-rules.js";
import type { VerdictResult } from "../identity-verdict.js";

const verdict = (status: VerdictResult["status"], extra: Partial<VerdictResult> = {}): VerdictResult => ({
  status, trueFamily: "anthropic", trueModel: null, spoofMethod: null, confidence: "medium", reasoning: [], ...extra,
});
const v3hAccusation = (model: string): VerdictResult =>
  verdict("clean_match_submodel_mismatch", { trueModel: model, reasoning: [`v3h override: sub-model=${model} ≠ claim → submodel_mismatch`] });

describe("mode switch", () => {
  it("anything but shadow / new is legacy", () => {
    expect(parseIdentityRuleMode(undefined)).toBe("legacy");
    expect(parseIdentityRuleMode(" NEW ")).toBe("new");
    expect(parseIdentityRuleMode("shadow")).toBe("shadow");
    expect(parseIdentityRuleMode("on")).toBe("legacy");
  });

  it("legacy (the default) returns the verdict untouched and an empty trace", () => {
    const v = v3hAccusation("claude-fable-5.1");
    const input: IdentityRuleInput = { verdict: v, claimedModel: "claude-haiku-4-5", claimClusterFit: { fit: -3.1 }, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: "old" } };
    const r = applyIdentityRules(input);
    expect(r.verdict).toBe(v);
    expect(r.trace).toEqual([]);
  });

  it("shadow records what the rule would do without changing the verdict; new applies it", () => {
    const v = v3hAccusation("claude-fable-5.1");
    const input: IdentityRuleInput = { verdict: v, claimedModel: "claude-haiku-4-5", claimClusterFit: { fit: -3.1 }, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: null } };
    const shadow = applyIdentityRules(input, { claude: "shadow" });
    expect(shadow.verdict).toBe(v);
    expect(shadow.trace).toEqual([{ rule: "claude_identity_rule", mode: "shadow", applied: false, from: "clean_match_submodel_mismatch", to: "clean_match_family_only" }]);
    const applied = applyIdentityRules(input, { claude: "new" });
    expect(applied.verdict?.status).toBe("clean_match_family_only");
    expect(applied.trace[0].applied).toBe(true);
  });
});

describe("claude_identity_rule", () => {
  it("R1: withdraws a V3H accusation on a low claim fit or a tokenizer clash, keeps a well-fitting one", () => {
    const base = { verdict: v3hAccusation("claude-fable-5.1"), claimedModel: "anthropic/claude-opus-4.5" };
    expect(claudeIdentityRule({ ...base, claimClusterFit: { fit: CLAUDE_IDENTITY_FIT_FLOOR - 0.1 } })?.verdict.status).toBe("clean_match_family_only");
    expect(claudeIdentityRule({ ...base, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: "old" } })?.verdict.status).toBe("clean_match_family_only");
    expect(claudeIdentityRule({ ...base, claimClusterFit: { fit: -1.5 }, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: "new" } })).toBeNull();
  });

  it("R1 only touches V3H-sourced accusations", () => {
    const v = verdict("clean_match_submodel_mismatch", { trueModel: "x" });
    expect(claudeIdentityRule({ verdict: v, claimedModel: "claude-opus-4-5", claimClusterFit: { fit: -5 } })).toBeNull();
  });

  it("R2: a cross-family accusation on a Claude claim with an exact Claude tokenizer is withdrawn", () => {
    const hit = claudeIdentityRule({ verdict: verdict("plain_mismatch", { trueFamily: "openai" }), claimedModel: "claude-sonnet-4-6", claudeIdentity: { accusedModel: null, tokenizer: "old" } });
    expect(hit?.verdict).toMatchObject({ status: "clean_match_family_only", trueFamily: "anthropic" });
  });

  it("R3: a match whose tokenizer generation contradicts the claim becomes family-only; it never accuses", () => {
    const hit = claudeIdentityRule({ verdict: verdict("clean_match"), claimedModel: "claude-opus-4-5", claudeIdentity: { accusedModel: null, tokenizer: "new" } });
    expect(hit?.verdict.status).toBe("clean_match_family_only");
    expect(claudeIdentityRule({ verdict: verdict("clean_match"), claimedModel: "claude-opus-4-7", claudeIdentity: { accusedModel: null, tokenizer: "new" } })).toBeNull();
  });
});

describe("claude_api_identity_rule", () => {
  const signal = (codes: Record<string, string>, decided: string) => ({ status: "ok" as const, codes, decided, strength: "named" as const, conflict: false });
  it("withdraws a V3H accusation when the upstream named the claimed model and nothing else", () => {
    const hit = claudeApiIdentityRule({
      verdict: v3hAccusation("claude-opus-5.5"), claimedModel: "claude-fable-5-2",
      claudeApiIdentity: { signal: signal({ between_tools: "named:anthropic/claude-fable-5.2", forced_tool: "named:anthropic/claude-fable-5.2" }, "anthropic/claude-fable-5.2") },
    });
    expect(hit?.verdict.status).toBe("clean_match_family_only");
  });

  it("does nothing on a pattern, another name, or no probe", () => {
    const v = v3hAccusation("claude-opus-5.5");
    expect(claudeApiIdentityRule({ verdict: v, claimedModel: "claude-fable-5-2", claudeApiIdentity: { signal: { ...signal({}, "anthropic/claude-fable-5.2"), strength: "pattern" as never } } })).toBeNull();
    expect(claudeApiIdentityRule({ verdict: v, claimedModel: "claude-fable-5-2", claudeApiIdentity: { signal: signal({ a: "named:anthropic/claude-opus-5.5" }, "anthropic/claude-opus-5.5") } })).toBeNull();
    expect(claudeApiIdentityRule({ verdict: v, claimedModel: "claude-fable-5-2" })).toBeNull();
  });
});

describe("openai_identity_rule", () => {
  const gptVerdict = (status: VerdictResult["status"], trueModel: string | null = null) => verdict(status, { trueFamily: "openai", trueModel });
  it("stands down entirely when the GPT probe was not enabled", () => {
    expect(openaiIdentityRule({ verdict: gptVerdict("clean_match_submodel_mismatch", "GPT 5.4"), claimedModel: "gpt-5.6-sol" })).toBeNull();
  });

  it("O1: withdraws an unsupported accusation, replaces it with an upstream name, keeps a contradiction", () => {
    const v = gptVerdict("clean_match_submodel_mismatch", "GPT 5.4");
    expect(openaiIdentityRule({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: null } })?.verdict.status).toBe("clean_match_family_only");
    expect(openaiIdentityRule({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "consistent", namedModel: null, candidates: [] } } })?.verdict.status).toBe("clean_match_family_only");
    const named = openaiIdentityRule({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "named_other", namedModel: "openai/gpt-5.5", candidates: null } } });
    expect(named?.verdict).toMatchObject({ status: "clean_match_submodel_mismatch", trueModel: "GPT 5.5" });
    expect(openaiIdentityRule({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "contradiction", namedModel: null, candidates: [] } } })).toBeNull();
  });

  it("O2: a match becomes an accusation only with a named model; an unnamed contradiction becomes family-only", () => {
    const m = gptVerdict("clean_match");
    expect(openaiIdentityRule({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "named_other", namedModel: "openai/gpt-5.4", candidates: null } } })?.verdict.status).toBe("clean_match_submodel_mismatch");
    expect(openaiIdentityRule({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "contradiction", namedModel: null, candidates: ["openai/gpt-6-sol"] } } })?.verdict.trueModel).toBe("GPT 6 Sol");
    expect(openaiIdentityRule({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "contradiction", namedModel: null, candidates: ["openai/gpt-6-sol", "openai/gpt-6.2-sol"] } } })?.verdict.status).toBe("clean_match_family_only");
    expect(openaiIdentityRule({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "consistent", namedModel: "openai/gpt-5.6-sol", candidates: [] } } })).toBeNull();
  });
});

describe("gemini_identity_rule", () => {
  it("only adds accusations to match / family-only / ambiguous verdicts", () => {
    const fam = verdict("clean_match_family_only", { trueFamily: "google" });
    expect(geminiIdentityRule({ verdict: fam, claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "other_generation", observedFamily: "google", observedModel: null, source: "tokenizer" } })?.verdict.status).toBe("clean_match_submodel_mismatch");
    expect(geminiIdentityRule({ verdict: verdict("ambiguous"), claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "other_family", observedFamily: "openai", observedModel: null, source: "tokenizer" } })?.verdict).toMatchObject({ status: "plain_mismatch", trueFamily: "openai" });
    expect(geminiIdentityRule({ verdict: verdict("plain_mismatch"), claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "consistent", observedFamily: "google", observedModel: null, source: "tokenizer" } })).toBeNull();
    expect(geminiIdentityRule({ verdict: fam, claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "consistent", observedFamily: "google", observedModel: null, source: "tokenizer" } })).toBeNull();
  });
});

describe("withdrawAccusation", () => {
  it("returns the same object when nothing accuses", () => {
    const v = verdict("clean_match");
    expect(withdrawAccusation(v, "x")).toBe(v);
  });
});
