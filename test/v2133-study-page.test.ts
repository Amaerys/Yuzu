// 2.13.3: two faults seen at phone size with a long case. Every card opens at its top, and the short message about missed
// steps no longer sits over the card. (Played in the app as well: a long case, its steps, and the cards after it.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const src = path.join(import.meta.dirname, "..", "src");
const study = fs.readFileSync(path.join(src, "ui", "Study.tsx"), "utf8"), engines = fs.readFileSync(path.join(src, "ui", "Engines.tsx"), "utf8"), css = fs.readFileSync(path.join(src, "css", "zz-v27.css"), "utf8");

test("a short message stays long enough to read: a word as before, a sentence longer, never over four seconds", () => {
  const body = /export const flashMs = \(msg: string\): number => ([^;]+);/.exec(study); assert.ok(body, "flashMs is there");
  const flashMs = new Function("msg", "return " + body![1]) as (m: string) => number;
  assert.equal(flashMs("Starred"), 1400); assert.equal(flashMs(""), 1400);
  const missed = flashMs("2 missed steps will come back as cards of their own"); assert.ok(missed > 2400 && missed < 4000, String(missed));
  assert.equal(flashMs("x".repeat(900)), 4000);
  assert.match(study, /setTimeout\(\(\) => setToast\(""\), flashMs\(msg\)\)/);
});

test("on a phone the message sits over the top bar and lets taps through; wide screens keep their place", () => {
  const rule = /@media \(max-width: 1099px\) \{\s*\.study \.toast \{([^}]*)\}/.exec(css); assert.ok(rule, "the phone rule is there");
  for (const need of ["bottom: auto", "top: calc(6px + var(--safe-t))", "pointer-events: none", "max-width: calc(100vw - 104px)"]) assert.ok(rule![1].includes(need), need);
  const wide = fs.readFileSync(path.join(src, "css", "zz-v21.css"), "utf8"); assert.match(wide, /@media \(min-width: 1100px\) \{\s*body:has\(\.study\) \.kit-snack, \.study \.toast \{ bottom: auto; top: calc\(58px \+ var\(--safe-t\)\); \}/);
});

test("the page that scrolls is put back to its top for each new card, and a case's next step brings its top into view", () => {
  assert.match(study, /useLayoutEffect\(\(\) => \{ const b = bodyRef\.current; if \(b\) b\.scrollTop = 0; \}, \[cardKey\]\);/);
  assert.match(engines, /if \(up < 0\) body\.scrollTop \+= up - 8;\s*\}, \[view\]\);/);
  assert.match(engines, /<div ref=\{box\} className="game scene"/);
});
