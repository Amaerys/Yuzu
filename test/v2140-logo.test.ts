// 2.14: the logo at the top of Today plays its act, the name goes to the top of the page. The act itself is played in the
// app's own check; here: the file is only drawing code, and the page gives it its two buttons.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const src = path.join(import.meta.dirname, "..", "src");
const read = (...p: string[]) => fs.readFileSync(path.join(src, ...p), "utf8");

test("the act is drawing code only: no network, no storage, nothing kept", () => {
  const js = read("lib", "logoplay.js");
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|import\(|eval\(|new Function|localStorage|sessionStorage|indexedDB|document\.cookie|navigator\.|location\.|postMessage|document\.write|outerHTML|insertAdjacentHTML/.test(js));
  assert.equal((js.match(/innerHTML/g) ?? []).length, 1, "one place builds markup, from the act's own shapes");
  assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(js), "no address but the SVG namespace");
  assert.match(js, /pointer-events:none/); assert.match(js, /prefers-reduced-motion: reduce/); assert.match(js, /effects === 'off'/);
  assert.match(js, /export function startLogoPlay/); assert.match(js, /export function playLogo/); assert.match(js, /export function stopLogo/);
});

test("Today's brand holds the two buttons, with the mark and the name inside, and the app starts the act once", () => {
  const today = read("ui", "Today.tsx"), main = read("main.tsx");
  assert.match(today, /<button type="button" data-lp="logo" aria-label="Play the Yuzu logo"><YuzuMark size=\{32\} \/><\/button>/);
  assert.match(today, /<h1><button type="button" data-lp="name" aria-label="Yuzu, home"><span>Yuzu<\/span><\/button><\/h1>/);
  assert.equal((main.match(/startLogoPlay\(/g) ?? []).length, 1); assert.match(main, /startLogoPlay\(\{ home: \(\) => \{\}, atHome: \(\) => true \}\)/);
});

test("the two buttons look like the brand did: unset, pressable 44 px high, and the still logo hides while the act plays", () => {
  const css = read("css", "zz-v28-logo.css");
  assert.match(css, /button\[data-lp\]\[data-lp\]\[data-lp\]\[data-lp\] \{ all: unset;/); assert.match(css, /height: 44px/);
  assert.match(css, /html\[data-lp-on\] \[data-lp="logo"\] svg \{ opacity: 0 !important; \}/);
  const built = fs.readdirSync(path.join(src, "css")).filter((f) => f.endsWith(".css")).sort(); assert.equal(built[built.length - 1], "zz-v28-logo.css", "it is joined after every other sheet, so the reset wins");
});
