import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOptions } from "../src/lib/mcq";

test("choice options never show raw HTML; a block inside an option moves to its explanation", () => {
  const o = parseOptions("Buch<div class='mp-regel' style='font-size:14px'><b>Regel:</b> Practise ü, ö.</div>\n*Licht || ich-<b>Laut</b>\nx &lt; 5 &amp; y\nx < 5");
  assert.deepEqual(o.map((x) => x.text), ["Buch", "Licht", "x < 5 & y", "x < 5"]);
  assert.equal(o[0].why, "Regel: Practise ü, ö.");
  assert.equal(o[1].why, "ich-Laut");
});
test("story flags in options still work", () => {
  const o = parseOptions(`*Mephisto trägt sie <span hidden data-yuzu-set="lantern=mephisto"></span> || Er hebt sie auf`);
  assert.equal(o[0].text, "Mephisto trägt sie"); assert.deepEqual(o[0].set, { lantern: "mephisto" });
});
