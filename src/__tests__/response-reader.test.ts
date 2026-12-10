// v0.12.0 — a 200 answer that streams although stream:false was requested is still read.

import { describe, expect, it } from "vitest";
import { ResponseReadError, collapseSseBody, parseChatBody, readChatJson } from "../response-reader.js";

const sse = (...chunks: unknown[]) => chunks.map((c) => `data: ${typeof c === "string" ? c : JSON.stringify(c)}`).join("\n\n") + "\n\n";

describe("response reader", () => {
  it("passes plain JSON through", () => {
    expect(parseChatBody('{"choices":[{"message":{"content":"hi"}}]}')).toEqual({ choices: [{ message: { content: "hi" } }] });
  });

  it("collapses an OpenAI chat stream; usage from the last chunk that has one", () => {
    const body = sse(
      { choices: [{ delta: { role: "assistant" } }] },
      { choices: [{ delta: { content: "Hel" } }] },
      { choices: [{ delta: { content: "lo" } }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 2 } },
      "[DONE]",
    );
    expect(parseChatBody(body)).toEqual({ choices: [{ message: { content: "Hello" } }], usage: { prompt_tokens: 12, completion_tokens: 2 } });
  });

  it("collapses an Anthropic Messages stream", () => {
    const body = [
      "event: message_start", `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 30, output_tokens: 1 } } })}`,
      "event: content_block_delta", `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "O" } })}`,
      `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "K" } })}`,
      `data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 2 } })}`,
    ].join("\n");
    const out = collapseSseBody(body);
    expect(out?.choices[0].message.content).toBe("OK");
    expect(out?.usage).toMatchObject({ prompt_tokens: 30, completion_tokens: 2 });
  });

  it("collapses an OpenAI Responses stream", () => {
    const body = sse(
      { type: "response.output_text.delta", delta: "Pa" },
      { type: "response.output_text.delta", delta: "ris" },
      { type: "response.completed", response: { usage: { input_tokens: 9, output_tokens: 3 } } },
    );
    const out = collapseSseBody(body);
    expect(out?.choices[0].message.content).toBe("Paris");
    expect(out?.usage).toMatchObject({ prompt_tokens: 9, completion_tokens: 3 });
  });

  it("unreadable bodies throw a fixed message that never echoes the body", async () => {
    const secretish = "<html>gateway error for account 12345</html>";
    expect(() => parseChatBody(secretish)).toThrow(ResponseReadError);
    await expect(readChatJson({ text: async () => secretish })).rejects.toThrow("response could not be read");
    try { parseChatBody(secretish); } catch (e) { expect((e as Error).message).not.toContain("12345"); }
    expect(collapseSseBody("data: not json\n\n")).toBeNull();
  });
});
