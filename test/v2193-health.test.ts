// 2.19.3: on the Check deck screen the lines of "Missing pictures and sounds" broke in the middle of words, because the
// whole list was allowed to break anywhere. Only the file name (which has no spaces) may; the card text wraps at words.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/css/zz-history.css", import.meta.url), "utf8");
const health = readFileSync(new URL("../src/ui/Health.tsx", import.meta.url), "utf8");
const settings = readFileSync(new URL("../src/ui/Settings.tsx", import.meta.url), "utf8");

test("in the lists of missing files only the file name breaks anywhere", () => {
  for (const [name, src] of [["Health.tsx", health], ["Settings.tsx", settings]] as const) {
    assert.doesNotMatch(src, /<ul[^>]*wordBreak:\s*"break-all"/, name + ": no list breaks in mid-word as a whole");
    assert.match(src, /<b className="health-file"[^>]*>\{(m|x)\.name\}<\/b>/, name + ": the file name carries its own class");
  }
  assert.match(css, /\.health-list \.health-file\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.health-list li\s*\{[^}]*overflow-wrap:\s*break-word/, "a single very long word still cannot push the page wide");
  assert.doesNotMatch(css, /\.health-list( li)?\s*\{[^}]*word-break:\s*break-all/);
});

// 2.19.3 also: what the start screen and the early list do with things that point somewhere the first screen does not have.
const app = readFileSync(new URL("../src/ui/App.tsx", import.meta.url), "utf8");
const storeSrc = readFileSync(new URL("../src/lib/store.ts", import.meta.url), "utf8");
test("the start screen names a Smart list by its name, and the early list leaves out a card whose card type is unknown", () => {
  assert.match(app, /const quickName = \(p: string, view\?: string\) => \(view === "smart" \? \(store\.settings\.smart \?\? \[\]\)\.find\(\(x\) => x\.id === p\)\?\.name \?\? ""/);
  assert.match(app, /quickName\(store\.quick!\.path, store\.quick!\.view\)/);
  assert.match(storeSrc, /!notes\.has\(c\.nid\) \|\| !ntKnown\.has\(notes\.get\(c\.nid\)!\.ntid\)/);
});
