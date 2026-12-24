// 2.18: the waiting scenes (ui/Waiting.tsx). Never the same scene twice in a row; words from the device are taken only when clean;
// each scene draws what it promises; nothing is drawn in the first half second.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mem: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } };
const W = await import("../src/ui/Waiting.tsx");

test("a different scene each time, and all six come up", () => {
  const seen = new Set<string>(); let last = "";
  for (let i = 0; i < 300; i++) { const s = W.pickScene(); assert.notEqual(s, last, "never the same twice in a row"); last = s; seen.add(s); }
  assert.equal(seen.size, 6); assert.deepEqual([...seen].sort(), [...W.WAIT_SCENES].sort());
});
test("words kept on the device are used only when they are clean nouns with an article and a short meaning", () => {
  delete mem[W.WORDS_KEY]; const own = W.waitNouns(); assert.ok(own.length >= 12 && own.every((n) => ["der", "die", "das"].includes(n.a) && n.de && n.en), "Yuzu's own list, each with a sentence");
  mem[W.WORDS_KEY] = JSON.stringify([["Hund", "der", "dog"], ["<b>x</b>", "die", "bad"], ["Katze", "the", "cat"], ["Haus", "das", "house"], ["Blume", "die", "flower"], ["Wort", "das", "x".repeat(60)], "junk", ["klein", "der", "not a noun"]]);
  assert.deepEqual(W.waitNouns().map((n) => `${n.a} ${n.w}`), ["der Hund", "das Haus", "die Blume"]);
  mem[W.WORDS_KEY] = JSON.stringify([["Hund", "der", "dog"]]); assert.equal(W.waitNouns(), own.length ? W.waitNouns() : own); assert.ok(W.waitNouns().length >= 12, "fewer than three kept words: Yuzu's own list");
  mem[W.WORDS_KEY] = "not json"; assert.ok(W.waitNouns().length >= 12);
  delete mem[W.WORDS_KEY];
});
test("each scene draws what it promises, and nothing is drawn in the first half second", () => {
  const html = (p: object) => renderToStaticMarkup(createElement(W.Waiting, p as any));
  assert.equal(html({ progress: 0.5 }), "", "the first render (before half a second has passed) is empty");
  for (const scene of W.WAIT_SCENES) { const h = html({ scene, instant: true, progress: 0.5, at: 1 }); assert.ok(h.includes(`data-scene="${scene}"`), scene); assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(h), scene + ": no emoji"); }
  assert.match(html({ scene: "sunrise", instant: true, progress: 0.5 }), /translateY\(22px\)/, "the sun stands where the progress is");
  assert.match(html({ scene: "sunrise", instant: true, progress: 1 }), /translateY\(0px\)/);
  assert.match(html({ scene: "lemon", instant: true, progress: 0.25 }), /rotate\(180deg\)/, "the fruit has rolled as far as the work has come");
  assert.match(html({ scene: "plane", instant: true, progress: 0.4 }), /width:40%/);
  const q = html({ scene: "article", instant: true, at: 0 }), a = html({ scene: "article", instant: true, at: 1 });
  assert.match(q, /der, die or das\?/); assert.ok(!/wait-chip on/.test(q), "the question shows no answer"); assert.match(a, /wait-chip on yz-g-[mfn]/, "the answer marks one article");
  assert.match(html({ scene: "word", instant: true, at: 0 }), /What does it mean\?/);
  const s0 = html({ scene: "strip", instant: true, at: 0 }), s1 = html({ scene: "strip", instant: true, at: 1 });
  assert.match(s0, /Which rhythm is this\?/); assert.match(s0, /<path d="M0/); assert.match(s1, /Sinus rhythm/); assert.match(s1, /schematic/);
});
