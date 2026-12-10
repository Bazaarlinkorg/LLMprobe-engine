// src/identity-signals/transport.ts — sends one identity request and returns a CallLike (v0.12.0).
// Never throws, never retries. The body text is parsed for codes by the classifiers and then dropped.

import type { CallLike } from "./common.js";
import { parseChatBody } from "../response-reader.js";

export interface Endpoint {
  baseUrl: string;
  apiKey: string;
}

async function send(url: string, headers: Record<string, string>, body: Record<string, unknown>, timeoutMs: number): Promise<CallLike> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs))),
    });
    const text = await res.text().catch(() => "");
    let json: unknown | null = null;
    try { json = parseChatBody(text); } catch { json = null; }
    return { ok: res.ok, status: res.status, json };
  } catch (e) {
    return { ok: false, status: null, json: null, error: (e as Error)?.name === "TimeoutError" ? "timeout" : "network" };
  }
}

/** POST {baseUrl}/chat/completions with a Bearer key (OpenAI-compatible). */
export function sendOpenaiChat(ep: Endpoint, body: Record<string, unknown>, timeoutMs: number): Promise<CallLike> {
  return send(`${ep.baseUrl.replace(/\/$/, "")}/chat/completions`, { Authorization: `Bearer ${ep.apiKey}` }, body, timeoutMs);
}

/** POST {baseUrl}/messages with an x-api-key (Anthropic Messages API; baseUrl usually ends with /v1). */
export function sendAnthropicMessages(ep: Endpoint, body: Record<string, unknown>, headers: Record<string, string>, timeoutMs: number): Promise<CallLike> {
  return send(
    `${ep.baseUrl.replace(/\/$/, "")}/messages`,
    { "x-api-key": ep.apiKey, "anthropic-version": "2023-06-01", ...headers },
    body,
    timeoutMs,
  );
}
