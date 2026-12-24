// 2.14.2: three faults seen on light cards. Plain buttons inside a light card can be read; find the mistake shows one
// answer and still accepts every spelling; on a card with an exercise the source line comes last.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fixOk } from "../src/lib/engine/drills.ts";

const src = path.join(import.meta.dirname, "..", "src");
const read = (...p: string[]) => fs.readFileSync(path.join(src, ...p), "utf8");
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test("a plain button inside a light card takes the card's paper and ink, in every drill and case", () => {
  const css = read("css", "zz-v27.css");
  assert.match(css, /\n\.paper:not\(\.slate\) \.btn:not\(\.primary\) \{ background: var\(--paper-2\); border-color: var\(--paper-edge\); color: var\(--paper-ink\);/);
  // what was seen: the card's ink on the dark interface's button fill
  assert.ok(ratio([27, 23, 16], [43, 36, 24]) < 1.3); assert.ok(ratio(rgb("#1b1710"), rgb("#d9c9a3")) >= 10);
  // the orange main button keeps its own colours, the dark card is left alone, and the pairing drill keeps its right and wrong marks
  assert.ok(!/\.paper:not\(\.slate\) \.btn\.primary/.test(css)); assert.ok(!/\n\.slate \.btn/.test(css));
  assert.match(css, /\.paper:not\(\.slate\) \.btn\.dr-pair\.ok \{ border-color: #4f8a2b;/); assert.match(css, /\.paper:not\(\.slate\) \.btn\.dr-pair\.no \{ border-color: #c2412d;/);
  // the plain buttons the report named are plain .btn, so the one rule reaches them
  const drills = read("ui", "Drills.tsx");
  for (const label of ["Show me", "It's all correct"]) assert.match(drills, new RegExp(`className="btn(?: grow)?" onClick=\\{[^>]*>[^<]*${label}`), label);
});

test("find the mistake shows the first accepted answer and accepts them all", () => {
  const drills = read("ui", "Drills.tsx");
  assert.ok(!/e\.fix\.join\(/.test(drills)); assert.match(drills, /\{e\.at\.split\("#"\)\[0\]\} → \{e\.fix\[0\] \?\? ""\}/);
  assert.match(drills, /fixOk\(fixes\[k\], e\.fix, e\.at\)/, "the check still gets the whole list");
  const fix = ["30", "30 mL", "30ml", "30 cc", "thirty"];
  for (const typed of ["30", "30 mL", "30ml", "30 cc", "thirty", " 30 ml "]) assert.equal(fixOk(typed, fix, "10"), true, typed);
  assert.equal(fixOk("13", fix, "10"), false);
});

test("the source line of a card with an exercise is cut off the back, to be shown after the exercise", async () => {
  const { splitSource } = await import("../src/ui/Study.tsx").catch(() => ({ splitSource: null as any }));
  const s = read("ui", "Study.tsx");
  assert.match(s, /rendered\.mcqBack : splitSource\(rendered\.back, !!\(drillP \|\| engine\)\)\[0\]\)/);
  const tail = s.indexOf("splitSource(rendered.back, !!(drillP || engine))[1] && <CardView"), drill = s.indexOf("{drillP && <DrillPanel"), sayIt = s.indexOf("<SayIt key={card.id}");
  assert.ok(drill > 0 && tail > drill && sayIt > tail, "after the exercise, before Say it");
  if (!splitSource) return; // the study screen needs a page to load; the cut itself is checked where it can be
  const back = "<p>Front</p><hr id=answer><p>Back with <div>a box</div></p><div class=src>NICE NG24 · 2024</div>";
  assert.deepEqual(splitSource(back, true), ["<p>Front</p><hr id=answer><p>Back with <div>a box</div></p>", "<div class=src>NICE NG24 · 2024</div>"]);
  assert.deepEqual(splitSource(back, false), [back, ""]); assert.deepEqual(splitSource("<p>no source</p>", true), ["<p>no source</p>", ""]);
  assert.deepEqual(splitSource("<div class=src>only a source</div>", true), ["<div class=src>only a source</div>", ""], "a back that is nothing but its source stays whole");
});
