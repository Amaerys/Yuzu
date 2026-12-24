// 2.14.3: the thirteen faults the all-apps check found in 2.14.2, each as it was seen and as it is now.
//  1 saving in the editor wiped another device's edit to another field; 2 half-typed text was lost on a reload; 3 a sync shuffled
//  a choice card under the pick; 4 this device's own upload was listed as another device's replaced edit; 5 and 6 two notices
//  outlived what they were about; 7 GitHub was read from the browser's cache; 8 a Sync press during a sync was dropped;
//  9 to 11 text on the wrong ground; 12 glued text in three lists; 13 one typed sign. The two devices are the in-memory
//  GitHub and Google of the other sync tests (set up as in v240-skew.test.ts). Nothing here changes when a card is due.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { fakeGitHub } from "./fake-github.ts";
import { fakeGoogle } from "./fake-google.ts";

type StoreMod = typeof import("../src/lib/store.ts"); type DbMod = typeof import("../src/lib/db.ts"); type BehindMod = typeof import("../src/lib/behind.ts");
type Store = InstanceType<StoreMod["Store"]>;

// A file under src/ imported from a module whose address ends in ?dev=A gets the same ending: each device has its own modules.
const hook = `export async function resolve(spec, ctx, next) { const r = await next(spec, ctx); const m = /[?&]dev=(\\w+)/.exec(ctx.parentURL ?? ""); if (m && r.url.startsWith("file:") && /\\/src\\//.test(r.url) && !r.url.includes("dev=")) return { ...r, url: r.url + (r.url.includes("?") ? "&" : "?") + "dev=" + m[1] }; return r; }`;
register("data:text/javascript," + encodeURIComponent(hook));
const load = (file: string, dev: string) => import(new URL(file, import.meta.url).href + "?dev=" + dev);

interface Dev { name: string; store: StoreMod; db: DbMod; behind: BehindMod; idb: unknown; mem: Record<string, string>; s: Store; online: boolean; /** what the network does: answer, never answer, or answer 500 */ net: "ok" | "hang" | "500" | "lost"; calls: string[]; /** timers a device set for later, for the test to fire */ later: (() => void)[]; /** the cache mode of each request to GitHub */ caches: unknown[] }
const als = new AsyncLocalStorage<Dev>();
const realSetTimeout = setTimeout; const g = globalThis as any;
let gh = fakeGitHub(); let G = fakeGoogle();
Object.defineProperty(g, "localStorage", { configurable: true, get: () => { const mem = als.getStore()?.mem ?? {}; return { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; }, key: (i: number) => Object.keys(mem)[i] ?? null, get length() { return Object.keys(mem).length; } }; } });
Object.defineProperty(g, "indexedDB", { configurable: true, get: () => als.getStore()?.idb });
g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) };
Object.defineProperty(g, "navigator", { configurable: true, get: () => ({ onLine: als.getStore()?.online ?? true }) });
g.fetch = (url: string, init?: RequestInit) => {
  if (/googleapis\.com/.test(String(url))) return G.fetchImpl(String(url), init ?? {});
  const d = als.getStore(); if (!d) throw new Error("fetch outside a device");
  d.calls.push(`${init?.method ?? "GET"} ${new URL(String(url)).pathname.replace(/^\/repos\/o\/r/, "")}`);
  if (!d.online) return Promise.reject(new TypeError("Failed to fetch"));
  if (d.net === "hang") return new Promise<Response>(() => {});
  if (d.net === "500") return Promise.resolve(new Response("boom", { status: 500 }));
  d.caches.push((init as any)?.cache);
  // "lost": the upload lands, its answer never arrives
  if (d.net === "lost" && init?.method === "PATCH" && /\/git\/refs\/heads\//.test(String(url))) return gh.fetchImpl(String(url), init).then(() => new Promise<Response>(() => {}));
  return gh.fetchImpl(String(url), init);
};
// Timers a device sets for later (a sync in 8 s, tidying) never fire: the test decides when a device syncs.
g.setTimeout = (fn: (...a: any[]) => void, ms = 0, ...a: any[]) => (als.getStore() && ms >= 1000 ? (als.getStore()!.later?.push(() => fn(...a)), { unref() {}, ref() {}, hasRef: () => false }) : realSetTimeout(fn, ms, ...a));
g.setInterval = () => ({ unref() {}, ref() {} });
{ const quiet = console.error; console.error = (...a: unknown[]) => { if (/save failed|load failed/.test(String(a[0]))) quiet(...a); }; console.warn = () => {}; }

function fakeIdb() {
  const stores = new Map<string, { keyPath: string; rows: Map<any, any> }>();
  const mkReq = (t: any, run: () => any) => { const r: any = { result: undefined, error: null, onsuccess: null, onerror: null }; t.pending++; queueMicrotask(() => { try { r.result = run(); } catch (e) { r.error = e; } t.pending--; if (r.error) r.onerror?.({ target: r }); else r.onsuccess?.({ target: r }); t.check(); }); return r; };
  const os = (t: any, name: string) => { const s = stores.get(name)!; const inRange = (k: any, q: any) => !q || (k >= q.lower && k <= q.upper); return {
    put: (v: any) => mkReq(t, () => { s.rows.set(v[s.keyPath], structuredClone(v)); return v[s.keyPath]; }), get: (k: any) => mkReq(t, () => structuredClone(s.rows.get(k))), delete: (k: any) => mkReq(t, () => { s.rows.delete(k); }), clear: () => mkReq(t, () => { s.rows.clear(); }),
    getAll: (q?: any) => mkReq(t, () => [...s.rows.entries()].filter(([k]) => inRange(k, q)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => structuredClone(v))), getAllKeys: (q?: any) => mkReq(t, () => [...s.rows.keys()].filter((k) => inRange(k, q)).sort()), count: () => mkReq(t, () => s.rows.size), createIndex() {} }; };
  const db: any = { objectStoreNames: { contains: (n: string) => stores.has(n) }, createObjectStore: (n: string, o: { keyPath: string }) => { stores.set(n, { keyPath: o.keyPath, rows: new Map() }); return { createIndex() {} }; }, close() {},
    transaction: (_names: string | string[], _mode?: string) => { const t: any = { pending: 0, oncomplete: null, onerror: null, onabort: null, error: null, finished: false, objectStore: (n: string) => os(t, n), abort() { t.finished = true; t.onabort?.(); }, check() { realSetTimeout(() => { if (!t.finished && t.pending === 0) { t.finished = true; t.oncomplete?.(); } }, 0); } }; t.check(); return t; } };
  return { open: () => { const r: any = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, readyState: "pending" }; realSetTimeout(() => { if (!stores.size) r.onupgradeneeded?.(); r.readyState = "done"; r.onsuccess?.(); }, 0); return r; } };
}

function on<T>(d: Dev, f: () => Promise<T> | T): Promise<T> { return als.run(d, async () => f()); }
async function device(name: string, deviceName: string, sync: Record<string, unknown> = { backend: "github", owner: "o", repo: "r", token: "t", auto: false }): Promise<Dev> {
  const d = { name, store: await load("../src/lib/store.ts", name), db: await load("../src/lib/db.ts", name), behind: await load("../src/lib/behind.ts", name), idb: fakeIdb(), mem: {}, online: true, net: "ok", calls: [], later: [], caches: [] } as unknown as Dev;
  d.db.dropConnection(); d.s = new d.store.Store(); await on(d, () => d.s.load());
  await on(d, () => d.s.saveSettings({ deviceName, sync: { ...d.s.settings.sync, ...sync } as any }));
  return d;
}

const pack = { yuzu_pack: 1, id: "p", category: "G::M", tags: ["old"], cards: [{ id: "c1", front: "eins", back: "one" }, { id: "c2", front: "zwei", back: "two" }, { id: "c3", front: "drei", back: "three" }] };
const noteOf = (d: Dev, front: string) => [...d.s.notes.values()].find((n) => n.fields[0] === front || n.fields[0].startsWith(front))!;
/** The note's fields with another back (a note has as many fields as its type, and an edit keeps them all). */
const withBack = (d: Dev, id: string, back: string) => d.s.notes.get(id)!.fields.map((f, i) => (i === 1 ? back : f));
const userTags = (n: { tags: string[] }) => n.tags.filter((t) => !t.startsWith("auto::"));
const ok = (d: Dev) => assert.equal(d.s.syncStatus.state, "ok", d.name + ": " + d.s.syncStatus.message);
const sync = async (d: Dev) => { await on(d, () => d.s.sync("manual")); ok(d); };
const until = async (f: () => boolean, what: string) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => realSetTimeout(r, 5)); } assert.fail("never happened: " + what); };
const restart = (d: Dev) => on(d, async () => { d.db.dropConnection(); d.s = new d.store.Store(); await d.s.load(); });
const rText = async (path: string) => { const r = await gh.fetchImpl(`https://api.github.com/repos/o/r/contents/${path}`); return r.status === 200 ? await r.text() : null; };

test("1: saving in the editor writes only what was changed there; another device's edit to another field or tag stays", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, () => A.s.importPack(pack)); await sync(A); await sync(B);
  const id = noteOf(A, "eins").id;
  // the editor opens on the phone: this is what it shows
  const was = { fields: A.s.notes.get(id)!.fields.slice(), tags: userTags(A.s.notes.get(id)!) };
  // meanwhile the Deck edits the back and adds a tag, and both sync
  await on(B, () => B.s.updateNote(id, withBack(B, id, "one (1)"), [...userTags(B.s.notes.get(id)!), "deck"])); await sync(B); await sync(A);
  assert.equal(A.s.notes.get(id)!.fields[1], "one (1)", "the Deck's edit reached the phone while its editor was open");
  // what was seen in 2.14.2: Save writes the old text of every field
  const stale = was.fields.map((f, i) => (i === 0 ? "eins!" : f));
  assert.equal(stale[1], "one", "the editor still holds the old back");
  // Save with what the editor first showed: only the front (changed here) and the tags touched here are written
  await on(A, () => A.s.updateNote(id, stale, ["phone"], was));
  const n = A.s.notes.get(id)!;
  assert.deepEqual(n.fields.slice(0, 2), ["eins!", "one (1)"], "both edits are there");
  assert.deepEqual(userTags(n).sort(), ["deck", "phone"], "the Deck's tag stays, the phone's is added, the tag removed in the editor is gone");
  assert.equal(A.s.editConflicts.length, 0, "nothing was replaced, so nothing is listed");
  await sync(A); await sync(B);
  assert.deepEqual(B.s.notes.get(id)!.fields.slice(0, 2), ["eins!", "one (1)"], "and on the Deck after a sync");
  // the same field edited on both: this save wins, and the other text is kept under Replaced edits
  const id2 = noteOf(A, "zwei").id; const was2 = { fields: A.s.notes.get(id2)!.fields.slice(), tags: userTags(A.s.notes.get(id2)!) };
  await on(B, () => B.s.updateNote(id2, withBack(B, id2, "two (Deck)"), userTags(B.s.notes.get(id2)!))); await sync(B); await sync(A);
  await on(A, () => A.s.updateNote(id2, withBack(A, id2, "two (phone)"), was2.tags, was2));
  assert.equal(A.s.notes.get(id2)!.fields[1], "two (phone)");
  assert.equal(A.s.editConflicts.length, 1); assert.equal(A.s.editConflicts[0].lost, "two (Deck)"); assert.equal(A.s.editConflicts[0].kept, "two (phone)");
  // without the fourth argument the function works as it always did (imports, Replaced edits, tag chips)
  await on(A, () => A.s.updateNote(id2, withBack(A, id2, "two"), ["x"])); assert.deepEqual(A.s.notes.get(id2)!.fields.slice(0, 2), ["zwei", "two"]); assert.deepEqual(userTags(A.s.notes.get(id2)!), ["x"]);
  // 6: an entry whose card has been deleted is not listed, and comes back with the card (nothing stored is thrown away)
  assert.equal(A.s.liveConflicts().length, 1); assert.equal(A.s.liveConflicts()[0].i, 0);
  await on(A, () => A.s.deleteNotes([id2])); assert.equal(A.s.liveConflicts().length, 0, "the list is empty once the card is gone"); assert.equal(A.s.editConflicts.length, 1);
  // scheduling: none of this touched a card's dates
  for (const c of A.s.cards.values()) assert.equal(c.reps, 0);
});

test("4: this device's own upload, whose answer got lost, is not another device's edit", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, () => A.s.importPack(pack)); await sync(A); await sync(B);
  const id = noteOf(A, "eins").id; const before = JSON.parse((await rText("manifest.json"))!).updatedAt;
  await on(A, () => A.s.updateNote(id, withBack(A, id, "one, first edit"), []));
  // the upload lands on GitHub, the answer never arrives, the phone is closed
  A.net = "lost"; void on(A, () => A.s.sync("manual")).catch(() => {});
  await until(() => false || A.calls.some((c) => /^PATCH \/git\/refs\/heads\//.test(c)), "the branch moved"); await new Promise((r) => realSetTimeout(r, 30));
  const m = JSON.parse((await rText("manifest.json"))!); assert.notEqual(m.updatedAt, before, "the upload is on GitHub");
  assert.equal(m.by, (await on(A, () => A.s.deviceId())) + ":" + m.updatedAt, "the manifest says which device wrote it");
  A.net = "ok"; await restart(A);
  // the same field is edited again, then a sync
  await on(A, () => A.s.updateNote(id, withBack(A, id, "one, second edit"), [])); await sync(A);
  assert.equal(A.s.editConflicts.length, 0, "no \"1 edit from Phone was replaced\"");
  assert.ok(!A.s.syncLog.some((l) => /was replaced by/.test(l.message)), "and no line about it in the sync log");
  assert.equal(A.s.notes.get(id)!.fields[1], "one, second edit");
  // a real one is still kept: the Deck (not synced since) edits the same field later, and syncs
  await on(B, () => B.s.updateNote(id, withBack(B, id, "one, the Deck's"), [])); await sync(B);
  assert.equal(B.s.notes.get(id)!.fields[1], "one, the Deck's"); assert.equal(B.s.editConflicts.length, 1, "the phone's edit that lost is listed on the Deck"); assert.equal(B.s.editConflicts[0].lost, "one, second edit");
  // an older Yuzu carries the field over unchanged but stamps a new time: the pair no longer matches, so its upload counts as another device's
  const { carriedOver } = await load("../src/lib/sync.ts", "A"); assert.ok(!("by" in carriedOver({ ...m, future: 1 }).extra), "this Yuzu does not carry it over"); assert.ok("future" in carriedOver({ ...m, future: 1 }).extra);
});

test("7 and 8: GitHub is never read from the browser's cache; a Sync press during a sync is kept with automatic sync off", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, () => A.s.importPack(pack)); await sync(A); await sync(B);
  assert.ok(A.caches.length > 5 && A.caches.every((c) => c === "no-store"), "every request to GitHub says no-store: " + [...new Set(A.caches.map(String))].join(","));
  assert.equal(A.s.settings.sync.auto, false);
  const id = noteOf(A, "eins").id;
  await on(A, () => A.s.updateNote(id, withBack(A, id, "first"), [])); A.later.length = 0;
  const p1 = on(A, () => A.s.sync("manual"));
  await until(() => A.s.syncStatus.state === "syncing", "the first sync runs");
  await on(A, () => A.s.updateNote(id, withBack(A, id, "second"), [])); // typed during the upload
  await on(A, () => A.s.sync("manual")); // pressed while it runs: comes back at once
  await p1; ok(A);
  // the press is kept: a timer waits (the test fires what the device set for later)
  assert.ok(A.later.length >= 1, "a sync is waiting after the one that ran");
  const waiting = A.later.splice(0); await on(A, async () => { for (const f of waiting) f(); });
  await until(() => A.s.syncStatus.state !== "syncing" && !A.s.hasUnsynced(), "the second sync finished"); ok(A);
  await sync(B); assert.equal(B.s.notes.get(id)!.fields[1], "second", "what was typed during the first sync reached the other device");
});

test("5: a pack taken on another device takes this device's Inbox notice with it", async () => {
  G = fakeGoogle(); const real = G.fetchImpl; let feed: any[] = [];
  (G as any).fetchImpl = (url: string, init: RequestInit) => (/\/drive\/v3\/changes\?/.test(url) ? Promise.resolve(new Response(JSON.stringify({ newStartPageToken: "t2", changes: feed.splice(0) }), { status: 200, headers: { "content-type": "application/json" } })) : real.call(G, url, init));
  const D = await device("D", "Steam Deck"); D.mem["yuzu-google"] = JSON.stringify({ access: "tok1", expires: Date.now() + 3600e3, email: "x@example.com", scope: "drive" });
  await on(D, async () => {
    (await load("../src/lib/google.ts", "D")).setRetryScale(0.002);
    const s = D.s as any; await s.driveWatch(0); // the first look only takes a starting point
    s.watch.inbox = false; s.watch.collection = false;
    s.inbox = [{ file: "pack.json", sha: "FILE1", at: 1, pack: { yuzu_pack: 1 } }];
    feed = [{ fileId: "OTHER", removed: true }]; await s.driveWatch(0); assert.equal(s.watch.inbox, false, "another file going is not the Inbox's business");
    feed = [{ fileId: "FILE1", removed: true }]; await s.driveWatch(0); assert.equal(s.watch.inbox, true, "the waiting pack was removed elsewhere: the Inbox is looked at again");
    s.watch.inbox = false; s.inbox = []; s.inboxBad = [{ file: "bad.json", sha: "FILE2", size: 1, why: "", text: "" }];
    feed = [{ fileId: "FILE2", removed: false, file: { id: "FILE2", name: "bad.json", parents: ["elsewhere"], trashed: true } }]; await s.driveWatch(0); assert.equal(s.watch.inbox, true, "also one that could not be read, moved to the bin");
  });
});

test("2: a draft is kept on the device, comes back, and goes when it is saved, thrown away or old", async () => {
  const mem: Record<string, string> = {}; const d = { mem } as unknown as Dev;
  await on(d, async () => {
    const { readDraft, writeDraft, clearDraft, sweepDrafts } = await load("../src/lib/draft.ts", "X");
    assert.equal(readDraft("new-card"), null);
    writeDraft("new-card", { kind: "basic", front: "die Niere", back: "" }); assert.deepEqual(readDraft("new-card"), { kind: "basic", front: "die Niere", back: "" });
    assert.ok(Object.keys(mem).every((k) => k.startsWith("yuzu-draft:")), "under its own name, beside nothing else");
    writeDraft("typed:c1", { reps: 3, text: "Hal" }); assert.equal(readDraft<{ text: string }>("typed:c1", 6 * 3600e3)!.text, "Hal");
    // too old for its use: gone
    mem["yuzu-draft:typed:c1"] = JSON.stringify({ at: Date.now() - 7 * 3600e3, v: { reps: 3, text: "Hal" } }); assert.equal(readDraft("typed:c1", 6 * 3600e3), null); assert.ok(!("yuzu-draft:typed:c1" in mem));
    // not a draft, or broken: null, never an error
    mem["yuzu-draft:x"] = "{oops"; assert.equal(readDraft("x"), null); mem["yuzu-draft:y"] = JSON.stringify({ v: 1 }); assert.equal(readDraft("y"), null);
    // very long text is not written over the last kept one
    writeDraft("capture", "kurz"); writeDraft("capture", "x".repeat(300000)); assert.equal(readDraft("capture"), "kurz");
    clearDraft("capture"); assert.equal(readDraft("capture"), null); writeDraft("new-card", null); assert.equal(readDraft("new-card"), null);
    // the sweep: two weeks, and the newest sixty
    for (const k of Object.keys(mem)) delete mem[k];
    for (let i = 0; i < 70; i++) mem["yuzu-draft:n" + i] = JSON.stringify({ at: Date.now() - i * 1000, v: "t" + i });
    mem["yuzu-draft:old"] = JSON.stringify({ at: Date.now() - 15 * 86400e3, v: "old" }); mem["yuzu-place"] = "{}";
    assert.equal(sweepDrafts(), 11); assert.ok("yuzu-draft:n0" in mem && "yuzu-draft:n59" in mem && !("yuzu-draft:n60" in mem) && !("yuzu-draft:old" in mem)); assert.equal(mem["yuzu-place"], "{}", "nothing else in the storage is touched");
  });
});

test("3, 9 to 13: the order of one showing, the colours, the glued text and the last typed sign", async () => {
  const fs = await import("node:fs"); const path = await import("node:path"); const src = path.join(import.meta.dirname, "..", "src"); const read = (...p: string[]) => fs.readFileSync(path.join(src, ...p), "utf8");
  // 3: the options' order is fixed when the card is shown; nothing reads the seed from the card afterwards
  const study = read("ui", "Study.tsx");
  assert.equal(study.split('card.id + ":" + card.reps').length - 1, 1, "the seed is taken once, where the showing starts");
  assert.match(study, /if \(card && seedOf\.current\.key !== cardKey\) seedOf\.current = \{ key: cardKey, seed: card\.id \+ ":" \+ card\.reps \};/); assert.equal(study.split("seed={showSeed}").length - 1, 4); assert.match(study, /duelOrder\(shuffled\(o, showSeed\), o\)/);
  { const { shuffled } = await load("../src/lib/mcq.ts", "X"); const o = ["a", "b", "c", "d", "e"].map((text, i) => ({ text, correct: i === 0, why: "" }));
    let differs = 0; for (let r = 0; r < 20; r++) if (shuffled(o, "c:" + r).map((x: any) => x.text).join("") !== shuffled(o, "c:" + (r + 1)).map((x: any) => x.text).join("")) differs++;
    assert.ok(differs > 10, "what was seen: one more review on another device gives another order"); assert.deepEqual(shuffled(o, "c:4"), shuffled(o, "c:4")); }
  // 12: a heading and a table cell no longer run into the next word
  const { htmlText } = await load("../src/lib/htmltext.ts", "X");
  assert.equal(htmlText("<h3>Kalium</h3><table><tr><th>hoch</th><td>Dose</td><td>10 ml</td></tr></table>").replace(/\s+/g, " ").trim(), "Kalium hoch Dose 10 ml");
  const store = read("lib", "store.ts"); assert.match(store, /const plain = \(h: string\) => htmlText\(h\)\.replace\(\/\\s\+\/g, " "\)\.trim\(\);/);
  // 13: the last typed sign of the interface
  for (const f of fs.readdirSync(path.join(src, "ui"))) if (/\.tsx?$/.test(f)) assert.ok(!/[\u2328\u2327\u238B]/.test(read("ui", f)), f);
  // 9 to 11: the colours, each against its ground
  const css = read("css", "zz-v27.css");
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (c: number[]) => { const [r, g2, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g2 + 0.0722 * b; };
  const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const mix = (a: number[], pa: number, b: number[]) => a.map((v, i) => v * pa + b[i] * (1 - pa));
  assert.match(css, /\n\.rd-view \.rt-end \.btn:not\(\.primary\) \{ background: color-mix\(in srgb, var\(--rd-fg, transparent\) 7%, var\(--rd-bg, var\(--ink-3\)\)\); border-color: [^;]+; color: var\(--rd-fg, inherit\); \}/);
  for (const [bg, fg] of [["#f4ecd8", "#3b2f1e"], ["#ffffff", "#1a1a1a"], ["#0d0f14", "#c9cfdb"]]) { // the reader's Sepia, White and Night pages
    const ground = mix(rgb(fg), 0.07, rgb(bg)); assert.ok(ratio(rgb(fg), ground) >= 7, "an answer on " + bg);
    assert.ok(ratio(mix(rgb("#2f8a3c"), 0.6, rgb(fg)), ground) >= 4.5, "the right answer on " + bg); assert.ok(ratio(mix(rgb("#c23a32"), 0.6, rgb(fg)), ground) >= 4.5, "the wrong answer on " + bg); }
  assert.ok(ratio(rgb("#3b2f1e"), rgb("#2b2418")) < 1.4, "what was seen: the Sepia page's ink on the dark interface's button");
  assert.match(css, /\n\.paper \.char-key\.shift \{ color: inherit; opacity: \.74; \} \.paper \.char-key\.shift\.on \{ opacity: 1; \}/);
  for (const [paper, ink] of [["#f4ebd6", "#1b1710"], ["#cadc9f", "#0f380f"], ["#FFFFFF", "#15182A"]]) assert.ok(ratio(mix(rgb(ink), 0.74, rgb(paper)), rgb(paper)) >= 4.5, "the shift key on " + paper);
  assert.ok(ratio(rgb("#a99e86"), rgb("#f4ebd6")) < 2.5, "what was seen: the interface's grey on paper");
  assert.match(css, /\n:root\[data-ui="paper"\] \.slate \.hint-line \{ color: var\(--orange-2\); \}/); assert.ok(ratio(rgb("#FFB566"), rgb("#262A3D")) >= 7);
  for (const [lv, c] of [["A1", "#2e7a2a"], ["A2", "#1f7568"], ["B1", "#2463b8"], ["B2", "#6a45b8"], ["C1", "#b03a66"]]) { assert.ok(css.includes(`:root[data-ui="paper"] .rt-lv.l-${lv} { color: ${c}; }`), lv); assert.ok(ratio(rgb(c), rgb("#F3EEE2")) >= 4.5, lv); }
  // the new rules sit in the sheet that is joined last but one, after the reader's own
  assert.ok(fs.readdirSync(path.join(src, "css")).sort().indexOf("zz-v27.css") > fs.readdirSync(path.join(src, "css")).sort().indexOf("zz-v26-reader.css"));
});
