// 2.0.1: the optional AI check. The Worker's grading logic, with the Messages API faked (no key, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { gradeWithClaude, parseInput, MODEL } from "../worker/grade.ts";

function fakeClient(reply: (body: any) => { status: number; json: unknown }, seen: any[] = []) {
  return new Anthropic({
    apiKey: "test-key", maxRetries: 0,
    fetch: (async (_url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)); seen.push(body); const r = reply(body); return new Response(JSON.stringify(r.json), { status: r.status, headers: { "content-type": "application/json" } }); }) as any,
  });
}
const msg = (text: string, stop = "end_turn") => ({ status: 200, json: { id: "msg_1", type: "message", role: "assistant", model: MODEL, content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } } });
const input = { q: "die Laterne", accept: ["the lantern"], typed: "lantern", lang: "de-DE" };

test("parseInput trims, caps and rejects empty requests", () => {
  assert.equal(parseInput(null), null);
  assert.equal(parseInput({ typed: "x", accept: [] }), null);
  assert.equal(parseInput({ typed: "  ", accept: ["a"] }), null);
  const p = parseInput({ q: "q".repeat(5000), accept: Array(30).fill("a"), typed: "t".repeat(900), lang: 5 })!;
  assert.equal(p.q.length, 600); assert.equal(p.accept.length, 10); assert.equal(p.typed.length, 200); assert.equal(p.lang, "de");
});

test("asks Haiku at low effort with a JSON schema, no sampling params, and reads the verdict", async () => {
  const seen: any[] = [];
  const r = await gradeWithClaude(fakeClient(() => msg('{"verdict":"right","note":"Article left out but the meaning is the same."}'), seen), input);
  assert.deepEqual(r, { status: "ok", verdict: "right", note: "Article left out but the meaning is the same." });
  const b = seen[0];
  assert.equal(b.model, "claude-haiku-5-5"); assert.equal(b.output_config.effort, "low"); assert.equal(b.output_config.format.type, "json_schema");
  assert.ok(b.max_tokens <= 1024); assert.equal(b.temperature, undefined); assert.equal(b.thinking, undefined);
  assert.match(b.messages[0].content, /<typed>lantern<\/typed>/);
});

test("every failure is a status, never a throw", async () => {
  assert.deepEqual(await gradeWithClaude(fakeClient(() => msg("", "refusal")), input), { status: "declined" });
  assert.deepEqual(await gradeWithClaude(fakeClient(() => msg('{"verdict":"ri', "max_tokens")), input), { status: "error" });
  assert.deepEqual(await gradeWithClaude(fakeClient(() => msg("not json")), input), { status: "error" });
  assert.deepEqual(await gradeWithClaude(fakeClient(() => msg('{"verdict":"maybe","note":""}')), input), { status: "error" });
  assert.deepEqual(await gradeWithClaude(fakeClient(() => ({ status: 401, json: { type: "error", error: { type: "authentication_error", message: "bad key" } } })), input), { status: "off" });
  assert.deepEqual(await gradeWithClaude(fakeClient(() => ({ status: 429, json: { type: "error", error: { type: "rate_limit_error", message: "slow" } } })), input), { status: "limit" });
  assert.deepEqual(await gradeWithClaude(fakeClient(() => ({ status: 500, json: { type: "error", error: { type: "api_error", message: "x" } } })), input), { status: "error" });
});

test("the app side: askAi never throws and aiLine says what happened", async () => {
  const { askAi, aiLine } = await import("../src/lib/aicheck.ts");
  const realFetch = globalThis.fetch; const inp = { q: "", accept: ["a"], typed: "b", lang: "de" };
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({ status: "ok", verdict: "close", note: "Wrong article." }))) as any;
    const r = await askAi(inp); assert.deepEqual(r, { status: "ok", verdict: "close", note: "Wrong article." }); assert.equal(aiLine(r).mark, "near");
    globalThis.fetch = (async () => { throw new TypeError("network down"); }) as any;
    const e = await askAi(inp); assert.equal(e.status, "error"); assert.match(aiLine(e).text, /Yuzu's own check still counts/);
    globalThis.fetch = (async () => new Response("<html>not json</html>", { status: 502 })) as any;
    assert.equal((await askAi(inp)).status, "error");
  } finally { globalThis.fetch = realFetch; }
});
