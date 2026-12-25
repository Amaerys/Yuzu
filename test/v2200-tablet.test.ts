// 2.20: the tablet layout. Rules for it hold only between 900 and 1699 px wide (or for a finger from 700 px), so the
// phone and the monitor keep their own. These tests read the sources: the layout itself is looked at in a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const css = readFileSync(new URL("../src/css/zz-v27d-tablet.css", import.meta.url), "utf8");
const today = readFileSync(new URL("../src/ui/Today.tsx", import.meta.url), "utf8");
const study = readFileSync(new URL("../src/ui/Study.tsx", import.meta.url), "utf8");
const reader = readFileSync(new URL("../src/reader/TextView.tsx", import.meta.url), "utf8");

test("every tablet rule is fenced: never under 700 px, never from 1700 px", () => {
  const heads = [...css.matchAll(/@media ([^{]+)\{/g)].map((m) => m[1].trim());
  assert.ok(heads.length >= 4);
  for (const h of heads) assert.ok(/\(min-width: 900px\) and \(max-width: (1699\.98|1099\.98)px\)/.test(h) || /^\(pointer: coarse\) and \(min-width: 700px\)$/.test(h), h);
  const outside = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media [^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "").trim();
  assert.equal(outside, "", "no rule stands outside a fence");
  const files = readdirSync(new URL("../src/css/", import.meta.url)).sort();
  assert.equal(files[files.length - 1], "zz-v28-logo.css", "the logo sheet stays last");
});

test("Today: the second column holds what More held, and the fold is used where there is one column", () => {
  assert.match(today, /const two = useMedia\("\(min-width: 900px\) and \(max-width: 1699\.98px\)"\)/);
  assert.match(today, /\{!two && <details className="more-today calm-more"/);
  const side = today.slice(today.indexOf('data-testid="today-side"'));
  for (const part of ["{search}", "{week}", "<Coach rest", "<MoreForToday onStudy={onStudy} />", "{cats}"]) assert.ok(side.slice(0, 700).includes(part), part);
  assert.match(css, /\.today-cols\.calm\.two\s*\{[^}]*grid-template-columns/);
});

test("Study: a larger card on a tall tablet screen, not on the Deck's 800 px, and larger places to press for a finger", () => {
  assert.match(css, /\(min-height: 860px\)\s*\{[^@]*\.study \.study-body \.card-host\s*\{\s*zoom: 1\.3;/);
  assert.match(css, /\.study-meta \.meta-btn\s*\{[^}]*min-height: 42px/);
  assert.match(study, /@media \(pointer: coarse\) and \(min-width: 700px\)\{\.yz-say\{position:relative\}\.yz-say::after\{content:"";position:absolute;inset:-9px -7px/);
});

test("the reader's hint names no keys on glass", () => {
  assert.match(reader, /coarse \? "Tap a word for its meaning\."/);
});
