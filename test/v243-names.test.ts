// 2.4.3: the Worker is named "yuzu" now, the Citrus link goes to Citrus's own address, and the old change of the sync owner
// (Amaerys to Yuzu-cards, 02/11/2026) happens once per device instead of at every start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ownerMoveOnce, ownerBackOnce } from "../src/lib/store.ts";

const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("the owner is moved once, and an owner set afterwards is left alone", () => {
  assert.deepEqual(ownerMoveOnce("Amaerys", false), { owner: "Yuzu-cards", moved: true });
  assert.deepEqual(ownerMoveOnce("amaerys", false), { owner: "Yuzu-cards", moved: true });
  assert.deepEqual(ownerMoveOnce("Amaerys", true), { owner: "Amaerys", moved: false }, "the day the repositories go back to Amaerys, the setting holds");
  assert.deepEqual(ownerMoveOnce("Yuzu-cards", false), { owner: "Yuzu-cards", moved: false });
  assert.deepEqual(ownerMoveOnce("", false), { owner: "", moved: false });
});
test("the deploy names the Worker yuzu, and nothing in the source points at the retired addresses", () => {
  const w = read("wrangler.jsonc"); assert.match(w, /"name":\s*"yuzu"/); assert.doesNotMatch(w, /"name":\s*"citrus-yuzu"/);
  for (const f of ["src/ui/Today.tsx", "src/lib/store.ts", "src/lib/google.ts", "src/ui/App.tsx"]) assert.doesNotMatch(read(f), /github\.io/, f);
  assert.match(read("src/ui/Today.tsx"), /https:\/\/citrus\.citrusgrove\.dev\//);
});

test("back to Amaerys, once per device", () => {
  assert.deepEqual(ownerBackOnce("Yuzu-cards", false), { owner: "Amaerys", moved: true });
  assert.deepEqual(ownerBackOnce("yuzu-cards", true), { owner: "yuzu-cards", moved: false });
  assert.deepEqual(ownerBackOnce("someone-else", false), { owner: "someone-else", moved: false });
  // a device that never ran the first move: Amaerys -> Yuzu-cards -> Amaerys in one start, ending where the repositories are
  const a = ownerMoveOnce("Amaerys", false); assert.equal(ownerBackOnce(a.owner, false).owner, "Amaerys");
});
