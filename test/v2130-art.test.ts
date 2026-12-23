// 2.13: the drawn art (Seventies print) in Yuzu. The drawings file is handed over and never edited; Yuzu only places pictures.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PRINT, printSvg, signSvg, keyOf } from "../src/lib/seventies.js";
import { Art } from "../src/ui/Art.tsx";

const ui = path.join(import.meta.dirname, "..", "src", "ui");
const read = (f: string) => fs.readFileSync(path.join(ui, f), "utf8");

test("every picture Yuzu places exists in the drawings file", () => {
  const used = new Set<string>();
  for (const f of ["Today.tsx", "Levels.tsx", "Study.tsx", "Inbox.tsx", "Duplicates.tsx"]) {
    const s = read(f);
    for (const m of s.matchAll(/<Art k="([a-z]+)"/g)) used.add(m[1]);
    for (const m of s.matchAll(/<Art k=\{[^}]*\}/g)) for (const q of m[0].matchAll(/"([a-z]+)"/g)) used.add(q[1]);
    const map = /const TIP_ART[^=]*= \{([^}]*)\}/.exec(s); if (map) for (const q of map[1].matchAll(/: "([a-z]+)"/g)) used.add(q[1]);
  }
  used.delete(""); assert.ok(used.size >= 12, [...used].join(" "));
  for (const k of used) assert.ok(Object.hasOwn(PRINT, k), "no drawing for " + k);
});

test("a picture is plain shapes: no script, no link, no handler, nothing loaded from elsewhere", () => {
  for (const k of Object.keys(PRINT)) {
    const svg = printSvg(k, { size: 24 });
    assert.match(svg, /^<svg class="art print" viewBox="0 0 48 48" width="24" height="24" focusable="false" aria-hidden="true">(<path [^>]*\/>)+<\/svg>$/, k);
    assert.ok(!/script|href|url\(|\son[a-z]+=|<image|<foreignObject|<use/i.test(svg), k);
  }
});

test("Art: beside words it is hidden from screen readers; alone it carries its label; an unknown key draws nothing", () => {
  const quiet = renderToStaticMarkup(createElement(Art, { k: "moon" }));
  assert.match(quiet, /^<span class="art-box" data-art="moon" style="width:28px;height:28px"><svg [^>]*aria-hidden="true">/);
  const named = renderToStaticMarkup(createElement(Art, { k: "trophy", size: 56, label: 'Nine of ten "right" <b>', block: true }));
  assert.match(named, /class="art-box art-block"/); assert.match(named, /role="img" aria-label="Nine of ten &quot;right&quot; &lt;b>"/);
  assert.equal(renderToStaticMarkup(createElement(Art, { k: "nothing-like-this" })), "");
  assert.equal(renderToStaticMarkup(createElement(Art, { k: "constructor" })), "", "a name from Object's own shelf is no drawing");
});

test("a saved emoji is shown through the map and never rewritten; an unknown one is a plain dot", () => {
  assert.equal(keyOf("🔥"), "fire"); assert.equal(keyOf("no emoji"), "");
  assert.equal(signSvg("🔥"), printSvg("fire")); assert.equal(signSvg("🦄"), printSvg("dot")); assert.equal(signSvg("speak"), printSvg("mic"), "a name from the hub's list");
});

test("the dark looks get the five lighter inks, and Paper the print's own", () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "css", "zz-v27.css"), "utf8");
  assert.match(css, /:root \{ --art-n: #8f4a39; --art-m: #b9415d; --art-b: #c25a38; --art-d: #64945f; --art-t: #4d9f94; \}/);
  assert.match(css, /:root\[data-ui="paper"\] \{ --art-n: #6b2f26; --art-m: #a12b45; --art-b: #a8442a; --art-d: #4c7a4a; --art-t: #3f8f86; \}/);
});

test("no typed player sign anywhere in Yuzu's own code: phones turn them into colour emoji (the drawings file aside)", () => {
  const src = path.join(import.meta.dirname, "..", "src"), found: string[] = [];
  const walk = (dir: string) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) walk(p); else if (/\.(tsx?|jsx?|html)$/.test(f.name) && f.name !== "seventies.js") fs.readFileSync(p, "utf8").split("\n").forEach((line, i) => { if (/[\u25b6\u25c0\u23e9-\u23fa]/.test(line)) found.push(`${path.relative(src, p)}:${i + 1}`); }); } };
  walk(src); assert.deepEqual(found, []);
  for (const k of ["play", "prev", "next"]) assert.ok(Object.hasOwn(PRINT, k), k);
});
