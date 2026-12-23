// 2.9: the hand-over from Citrus. What arrives is plain text from outside (a file on Drive, or a link anyone could write):
// only a well-formed card for Yuzu is taken, and nothing in it can become markup. The lines are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOutboxItem, parseOutboxFile, parseOutboxHash, outboxPack, outboxHtml, outboxStatus, OUTBOX_KEEP_MS } from "../src/lib/outbox.ts";

const item = (over: Record<string, unknown> = {}, data: Record<string, unknown> = {}) => ({ id: "k3f9ab", to: "yuzu", type: "card", at: "2026-12-23T14:05:00Z", date: "2026-12-23", data: { front: "der Arzt", back: "the doctor", lang: "de", ...data }, raw: "card der Arzt = the doctor", ...over });
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

test("a card for Yuzu is taken as it is", () => {
  const c = parseOutboxItem(item())!; assert.deepEqual({ id: c.id, front: c.front, back: c.back, lang: c.lang }, { id: "k3f9ab", front: "der Arzt", back: "the doctor", lang: "de" });
  assert.equal(c.at, Date.parse("2026-12-23T14:05:00Z"));
  assert.equal(parseOutboxItem(item({}, { back: undefined }))!.back, "", "the back may be missing");
  assert.equal(parseOutboxItem(item({}, { lang: "x; drop" }))!.lang, undefined, "a language that is not a language code is left out");
});

test("anything else is left alone", () => {
  for (const bad of [null, 5, "x", [], item({ to: "zest" }), item({ type: "deck" }), item({ id: "a b" }), item({ id: "../x" }), item({ id: "" }), item({ id: 7 }), item({ data: null }), item({ data: [] }), item({}, { front: "" }), item({}, { front: "   " }), item({}, { front: 12 }), item({}, { front: "x".repeat(2001) }), item({}, { back: "y".repeat(4001) }), item({}, { back: { html: "<b>" } })])
    assert.equal(parseOutboxItem(bad), null, JSON.stringify(bad)?.slice(0, 60));
});

test("the file: only Citrus's outbox, only Yuzu's items, each once", () => {
  const file = { app: "citrus", kind: "outbox", contract: 1, items: [item({ id: "aaa1" }), item({ id: "bbb2", to: "zest", type: "meal" }), item({ id: "aaa1" }), { nonsense: true }, item({ id: "ccc3" }, { front: "die Lunge" })] };
  assert.deepEqual(parseOutboxFile(file).map((c) => c.id), ["aaa1", "ccc3"]);
  assert.deepEqual(parseOutboxFile({ ...file, app: "someone" }), []); assert.deepEqual(parseOutboxFile({ ...file, kind: "plan" }), []); assert.deepEqual(parseOutboxFile({ ...file, items: "x" }), []); assert.deepEqual(parseOutboxFile(null), []);
});

test("the link carries one item after #item=, and a broken one carries nothing", () => {
  const c = parseOutboxHash("#item=" + b64url(item({ id: "lnk7" }, { front: "Über die Brücke", back: "over the bridge" })))!;
  assert.equal(c.id, "lnk7"); assert.equal(c.front, "Über die Brücke");
  assert.equal(parseOutboxHash("#x=1&item=" + b64url(item()))?.id, "k3f9ab");
  for (const bad of ["", "#", "#item=", "#item=%%%", "#item=" + b64url({ to: "yuzu" }), "#item=" + Buffer.from("{not json").toString("base64"), "#item=" + b64url(item({ to: "broom" })), "#other=" + b64url(item())]) assert.equal(parseOutboxHash(bad), null, bad.slice(0, 30));
  assert.equal(parseOutboxHash("#item=" + "A".repeat(12001)), null, "nothing longer than a card needs is read");
});

test("his words become card text, never markup", () => {
  assert.equal(outboxHtml(`<img src=x onerror="alert(1)"> & 'quotes'\nline two`), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;quotes&#39;<br>line two");
  const pack = outboxPack([parseOutboxItem(item({ id: "xss1" }, { front: "<script>alert(1)</script>", back: "<b>bold</b>" }))!]);
  assert.equal(pack.cards[0].id, "cx-xss1"); assert.equal(pack.cards[0].category, "Inbox"); assert.equal(pack.cards[0].type, "basic");
  assert.doesNotMatch(pack.cards[0].front + pack.cards[0].back, /<(?!br>)/, "no tag but a line break");
  assert.equal(outboxPack([parseOutboxItem(item({}, { back: undefined }))!]).cards[0].back, "…", "a card with no back still has an answer side");
});

test("the status file says what was taken, for 60 days, and what Yuzu accepts", () => {
  const now = Date.parse("2026-12-23T16:00:00Z");
  const st = outboxStatus({ a1: { s: "done", at: now - 1000 }, b2: { s: "no", at: now - 1000, why: "Yuzu could not make a card from it" }, old: { s: "done", at: now - OUTBOX_KEEP_MS - 1 } }, "https://yuzu.example/", now);
  assert.equal(st.contract, 1); assert.deepEqual(st.accepts, ["card"]); assert.deepEqual(Object.keys(st.taken).sort(), ["a1", "b2"]);
  assert.deepEqual(st.taken.a1, { s: "done", url: "https://yuzu.example/?do=open&id=Inbox" }); assert.deepEqual(st.taken.b2, { s: "no", why: "Yuzu could not make a card from it" });
});

test("no emoji on Yuzu's own screens (decks and the icons sent to the hub aside)", async () => {
  const fs = await import("node:fs"); const path = await import("node:path"); const root = new URL("../src/ui/", import.meta.url);
  const emoji = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{2604}\u{260E}\u{2611}\u{2614}\u{2615}\u{2618}\u{261D}\u{2620}\u{2622}\u{2623}\u{2626}\u{262A}\u{262E}\u{262F}\u{2638}-\u{263A}\u{2640}\u{2642}\u{2648}-\u{2653}\u{265F}\u{2660}\u{2663}\u{2665}\u{2666}\u{2668}\u{267B}\u{267E}\u{267F}\u{2692}-\u{2697}\u{2699}\u{269B}\u{269C}\u{26A0}\u{26A1}\u{26A7}\u{26AA}\u{26AB}\u{26B0}\u{26B1}\u{26BD}\u{26BE}\u{26C4}\u{26C5}\u{26C8}\u{26CE}\u{26CF}\u{26D1}\u{26D3}\u{26D4}\u{26E9}\u{26EA}\u{26F0}-\u{26F5}\u{26F7}-\u{26FA}\u{26FD}\u{2702}\u{2705}\u{2708}-\u{270D}\u{270F}\u{2728}\u{274C}\u{274E}\u{2753}-\u{2755}\u{2757}\u{2763}\u{2764}\u{2795}-\u{2797}\u{27B0}\u{27BF}\u{FE0F}]/u;
  const found: string[] = [];
  for (const f of fs.readdirSync(root)) { if (!/\.(tsx|ts)$/.test(f)) continue; const t = fs.readFileSync(path.join(root.pathname, f), "utf8"); t.split("\n").forEach((line, i) => { if (emoji.test(line)) found.push(`${f}:${i + 1}`); }); }
  assert.deepEqual(found, []);
});

test("an arrangement of Today read from storage is made whole", async () => {
  const { cleanArr, TODAY_PARTS } = await import("../src/ui/TodayArrange.tsx");
  assert.deepEqual(cleanArr(null), { order: [...TODAY_PARTS], hide: [] });
  const a = cleanArr({ order: ["rings", "nonsense", "rings", 4, "pinned"], hide: ["doors", "doors", "x", null] });
  assert.deepEqual(a.order.slice(0, 2), ["rings", "pinned"]); assert.equal(a.order.length, TODAY_PARTS.length); assert.equal(new Set(a.order).size, TODAY_PARTS.length); assert.deepEqual(a.hide, ["doors"]);
  assert.deepEqual(cleanArr("x"), { order: [...TODAY_PARTS], hide: [] }); assert.deepEqual(cleanArr({ order: "x", hide: 3 }), { order: [...TODAY_PARTS], hide: [] });
});
