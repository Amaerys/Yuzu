// 2.8: the place kept across a reload is read with suspicion (it is plain text in the browser's storage) and forgotten after six hours.
import { test } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: (k: string, v: string) => { mem.set(k, String(v)); }, removeItem: (k: string) => { mem.delete(k); } };
const place = await import("../src/ui/place.ts");
const fresh = (raw?: unknown) => { mem.clear(); if (raw !== undefined) mem.set("yuzu-place", typeof raw === "string" ? raw : JSON.stringify(raw)); place._resetPlace(); };

test("what was saved comes back, written at once when the page is going away", () => {
  fresh(); assert.equal(place.loadPlace().tab, undefined);
  place.savePlace({ tab: "library", lib: { view: "decks", path: "German::Kurs", query: "arzt", only: "leech", sort: "due", showCards: true } }, true); place.keepScroll("library", 812.6, true); place.keepScroll("today", 0, true);
  place._resetPlace(); const p = place.loadPlace();
  assert.equal(p.tab, "library"); assert.deepEqual(p.lib, { view: "decks", path: "German::Kurs", query: "arzt", only: "leech", sort: "due", showCards: true }); assert.deepEqual(p.scroll, { library: 813 });
});

test("a place older than six hours, from the future, or unreadable is not used", () => {
  const now = Date.now();
  fresh({ at: now - 7 * 3600e3, tab: "settings" }); assert.equal(place.loadPlace().tab, undefined);
  fresh({ at: now + 3600e3, tab: "settings" }); assert.equal(place.loadPlace().tab, undefined);
  fresh({ at: now - 5 * 3600e3, tab: "settings" }); assert.equal(place.loadPlace().tab, "settings");
  fresh("{not json"); assert.equal(place.loadPlace().tab, undefined);
  fresh("null"); assert.equal(place.loadPlace().tab, undefined); fresh([1, 2]); assert.equal(place.loadPlace().tab, undefined);
});

test("only what the app knows is taken from it", () => {
  fresh({ at: Date.now(), tab: "admin", scroll: { today: "9", library: -4, read: 1e9, progress: 120, nowhere: 5 }, lib: { view: 7, path: "x" }, extra: "<script>" });
  const p = place.loadPlace(); assert.equal(p.tab, undefined); assert.deepEqual(p.scroll, { progress: 120 }); assert.equal(p.lib, undefined); assert.equal((p as any).extra, undefined);
  fresh({ at: Date.now(), lib: { view: "decks", path: "A", query: "q".repeat(500), only: 3, sort: {}, showCards: "yes" } });
  const l = place.loadPlace().lib!; assert.equal(l.query!.length, 200); assert.equal(l.only, null); assert.equal(l.sort, undefined); assert.equal(l.showCards, false);
});

test("clearing forgets it for good (a crash on a restored screen must not come back)", () => {
  fresh(); place.savePlace({ tab: "progress" }, true); place.clearPlace(); assert.equal(place.loadPlace().tab, undefined); assert.equal(mem.has("yuzu-place"), false);
});

test("the screens use it: the tab, the Library's place, a ⋯ on hold rows and the ? help", async () => {
  const fs = await import("node:fs"); const read = (f: string) => fs.readFileSync(new URL("../src/ui/" + f, import.meta.url), "utf8");
  const app = read("App.tsx"), lib = read("Library.tsx"), kit = read("kit.tsx"), opts = read("DeckOptions.tsx");
  assert.match(app, /loadPlace\(\)\.tab \?\? "today"/); assert.match(app, /clearSavedSession\(\); clearPlace\(\);/); assert.match(app, /restoreScroll\(tab\)/);
  assert.match(lib, /savePlace\(\{ lib: libPlace \}\)/); assert.match(lib, /data-testid="node-more"/);
  assert.match(kit, /data-testid="row-more"/); assert.match(kit, /export function Help\(/);
  assert.ok((opts.match(/<Help>/g) ?? []).length >= 18, "deck options keep their explanations behind a ?");
  assert.doesNotMatch(read("Story.tsx"), /hold the deck/);
});
