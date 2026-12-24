// 2.19.2: in the Library on a phone the Deck options gear lay over the deck's name. The name's box was allowed to shrink to nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/css/wp11.css", import.meta.url), "utf8");
const tsx = readFileSync(new URL("../src/ui/Library.tsx", import.meta.url), "utf8");

test("the deck header keeps room for the name, and its buttons move as one group", () => {
  assert.doesNotMatch(css, /\.lib-node-head > \.grow\s*\{[^}]*display:\s*contents/, "the name and count line stay one box");
  assert.doesNotMatch(css, /\.lib-node-head[^{]*\{[^}]*flex:\s*1 1 0\b/, "no box that may shrink to nothing");
  assert.match(css, /\.lib-node-head\s*\{[^}]*flex-wrap:\s*wrap/); assert.match(css, /\.lib-node-head > \.grow\s*\{[^}]*flex:\s*1 1 12em/);
  assert.match(css, /\.lib-node-head > \.grow > \*\s*\{[^}]*overflow-wrap:\s*anywhere/, "a long name wraps inside its box");
  const head = tsx.slice(tsx.indexOf('className="row lib-node-head"')); const acts = head.slice(head.indexOf('className="lib-node-acts"'), head.indexOf("plays-in-order"));
  for (const b of ["Deck options", "Rename or move", "More for this deck", 'aria-label="Pin"', "Study</button>"]) assert.ok(acts.includes(b), b + " is inside the group");
});

test("the add buttons are one group that takes its own row on a phone", () => {
  const top = tsx.slice(tsx.indexOf('className="row lib-top"'), tsx.indexOf('className="seg"'));
  const group = top.slice(top.indexOf('className="lib-top-acts"'));
  for (const b of ["＋ Card", "＋ Image", "＋ Text"]) assert.ok(group.includes(b), b);
  assert.ok(!/marginLeft: 6/.test(top), "the gap comes from the group, not from each button");
  assert.match(css, /\.lib-top\s*\{[^}]*margin-bottom:\s*10px/, "room above the tabs");
  assert.match(css, /@media \(max-width: 560px\)\s*\{\s*\.lib-top-acts\s*\{[^}]*flex:\s*1 1 100%/);
});
