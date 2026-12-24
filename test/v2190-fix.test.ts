// 2.19: "Needs a fix or an idea". The shared part's own tests need a browser; these hold what Yuzu leans on.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { clean, cleanItem, merge, TITLE } from "../src/lib/feedback.js";

test("a line is kept whole, cut to size, and a broken one is dropped", () => {
  assert.equal(TITLE, "Needs a fix or an idea");
  const x = cleanItem({ id: "fabc123", at: 5, text: "  The counter jumps \u0001 here  ", screen: "Study", version: "2.19.0", device: "touch 400x800", state: "nonsense" });
  assert.equal(x.text, "The counter jumps   here"); assert.equal(x.state, "open"); assert.equal(x.u, 5);
  assert.equal(cleanItem({ id: "x", text: "too short an id" }), null); assert.equal(cleanItem(null), null);
  assert.equal(cleanItem({ id: "fabc123", at: 1, text: "y".repeat(5000) }).text.length, 4000);
});

test("two copies become one: newest words, newest mark, deleted stays deleted", () => {
  const a = { items: [{ id: "fone-1", at: 1, u: 1, text: "old words", state: "open", stateAt: 0 }, { id: "ftwo-2", at: 2, u: 2, text: "gone later", state: "open", stateAt: 0 }] };
  const b = { items: [{ id: "fone-1", at: 1, u: 9, text: "new words", state: "open", stateAt: 0 }], gone: { "ftwo-2": Date.now() } };
  const read = { items: [{ id: "fone-1", at: 1, u: 1, text: "old words", state: "done", stateAt: 50, doneIn: "2.20.0" }] };
  for (const m of [merge(merge(a, b), read), merge(read, merge(b, a))]) {
    assert.equal(m.items.length, 1); assert.equal(m.items[0].text, "new words"); assert.equal(m.items[0].state, "done"); assert.equal(m.items[0].doneIn, "2.20.0");
    assert.ok(m.gone["ftwo-2"] > 0);
  }
  assert.deepEqual(clean({ items: "nonsense" }), { items: [], gone: {} });
});

test("nothing in Yuzu calls an AI model, and the practice prompt is gone", () => {
  for (const f of ["src/ui/Practice.tsx", "src/lib/roleplay.ts", "src/lib/aicheck.ts", "worker/grade.ts"]) assert.equal(existsSync(new URL("../" + f, import.meta.url)), false, f);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((k) => /anthropic|openai/i.test(k)), false);
  const fb = readFileSync(new URL("../src/lib/feedback.js", import.meta.url), "utf8");
  assert.deepEqual([...new Set(fb.match(/https:\/\/[a-z0-9.-]+/g))].sort(), ["https://www.googleapis.com"], "the shared part talks to Drive only");
});
