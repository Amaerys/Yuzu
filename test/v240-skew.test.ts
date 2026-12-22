// 2.4: two devices on different Yuzu versions (version skew). This Yuzu plays the OLDER device: a newer Yuzu's data is written
// straight into the in-memory GitHub (and Drive) of the other sync tests, the way a later release would leave it.
//  - what a newer Yuzu added that this one has no name for (a setting, a deck option, a field of an entry, a manifest field, a
//    whole file) survives this device pulling, changing something and pushing, and a backup and its restore;
//  - a HIGHER data-format number stops this device before it downloads, merges, uploads or deletes anything: it says
//    "Your other device has a newer Yuzu. Update Yuzu here, then sync." once, keeps the line up across a restart, keeps studying,
//    and is not told it is "behind"; a backup file from a newer format is refused;
//  - the same carry-over and stop in the Drive push.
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

interface Dev { name: string; store: StoreMod; db: DbMod; behind: BehindMod; idb: unknown; mem: Record<string, string>; s: Store; online: boolean; /** what the network does: answer, never answer, or answer 500 */ net: "ok" | "hang" | "500"; calls: string[] }
const als = new AsyncLocalStorage<Dev>();
const realSetTimeout = setTimeout; const g = globalThis as any;
let gh = fakeGitHub(); let G = fakeGoogle();
Object.defineProperty(g, "localStorage", { configurable: true, get: () => { const mem = als.getStore()?.mem ?? {}; return { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } }; } });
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
  return gh.fetchImpl(String(url), init);
};
// Timers a device sets for later (a sync in 8 s, tidying) never fire: the test decides when a device syncs.
g.setTimeout = (fn: (...a: any[]) => void, ms = 0, ...a: any[]) => (als.getStore() && ms >= 1000 ? { unref() {}, ref() {}, hasRef: () => false } : realSetTimeout(fn, ms, ...a));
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
  const d = { name, store: await load("../src/lib/store.ts", name), db: await load("../src/lib/db.ts", name), behind: await load("../src/lib/behind.ts", name), idb: fakeIdb(), mem: {}, online: true, net: "ok", calls: [] } as unknown as Dev;
  d.db.dropConnection(); d.s = new d.store.Store(); await on(d, () => d.s.load());
  await on(d, () => d.s.saveSettings({ deviceName, sync: { ...d.s.settings.sync, ...sync } as any }));
  return d;
}

const pack = { yuzu_pack: 1, id: "p", category: "G::M", cards: [{ id: "c1", front: "eins", back: "one" }, { id: "c2", front: "zwei", back: "two" }, { id: "c3", front: "drei", back: "three" }] };
const firstCard = (d: Dev) => [...d.s.cards.values()].sort((a, b) => (a.id < b.id ? -1 : 1))[0];
const NEWER = "Your other device has a newer Yuzu. Update Yuzu here, then sync.";
const NEWER_BACKUP = "This backup was made by a newer Yuzu. Update Yuzu here, then restore it.";

// ---- the newer Yuzu: it writes straight into the repository
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const API = "https://api.github.com/repos/o/r";
const rGet = async (path: string): Promise<string | null> => { const r = await gh.fetchImpl(`${API}/contents/${path}`); return r.status === 200 ? await r.text() : null; };
const rPut = async (path: string, text: string) => { const r = await gh.fetchImpl(`${API}/contents/${path}`, { method: "PUT", body: JSON.stringify({ content: Buffer.from(text).toString("base64") }) }); assert.equal(r.status, 200); };
const rJson = async (path: string) => JSON.parse((await rGet(path))!);
/** Change files as a newer Yuzu would and write a manifest that lists them. `files`: path → new text (null: leave). */
async function newerWrites(files: Record<string, string>, manifest: (m: any) => void) {
  const m = await rJson("manifest.json");
  for (const [p, text] of Object.entries(files)) { await rPut(p, text); m.files[p] = sha(text); }
  m.updatedAt = Date.now() + 5; m.device = "Tablet"; manifest(m); await rPut("manifest.json", JSON.stringify(m));
}

test("what a newer Yuzu added survives this device pulling, changing something and pushing, and a backup and its restore", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, async () => { await A.s.importPack(pack); await A.s.setDeckOpts("G::M", { playInOrder: true }); await A.s.sync("manual"); }); assert.equal(A.s.syncStatus.state, "ok", A.s.syncStatus.message);
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message);
  const format = B.store.DEFAULT_SETTINGS ? (await load("../src/lib/sync.ts", "B")).DATA_FORMAT : 0;
  assert.equal((await rJson("manifest.json")).format, format, "this Yuzu writes the format number it knows into the manifest");

  // The tablet runs a later Yuzu (same data format, more in it): a new setting, a new deck option on Mephisto's deck, a new field
  // in entries this Yuzu rebuilds, a new part of two small files, a new manifest field, a whole new file.
  const st = await rJson("settings.json"); const T = Date.now() + 10; const nid = [...B.s.notes.keys()][0];
  st.futureSetting = { level: 3, list: ["a", "b"] };
  st.deckOpts["G::M"] = { ...st.deckOpts["G::M"], futureOpt: "wide", futureObj: { deep: [1, 2] } };
  st.mastery = { ...st.mastery, futureLevel: 365 };
  st.explains = { [nid]: { t: "because", at: 5, by: "the tablet" } };
  st.limitsBefore = { newPerDay: 20, maxReviewsPerDay: 0, decks: {}, futurePart: true };
  st.stamps = { ...(st.stamps ?? {}), futureSetting: T, "deckOpts.G::M": T, mastery: T, ["explains." + nid]: T, limitsBefore: T }; st.updatedAt = T;
  const improve = { [nid]: { r: ["wrong"], t: "fix it", m: T, futureField: "kept" }, _future: { v: 2 } };
  const tombs = { ...((await rGet("tombstones.json")) ? await rJson("tombstones.json") : {}), "x:future": { at: 1 } };
  const extra = JSON.stringify({ hello: "from a newer Yuzu" });
  await newerWrites({ "settings.json": JSON.stringify(st), "improve.json": JSON.stringify(improve), "tombstones.json": JSON.stringify(tombs), "future/extra.json": extra }, (m) => { m.futureField = { x: 1 }; });

  // This device pulls it, changes another option of the same deck, answers a card and pushes.
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message);
  assert.equal((B.s.settings.deckOpts as any)["G::M"].futureOpt, "wide", "the option came in");
  await on(B, async () => { await B.s.setDeckOpts("G::M", { stopAtChapter: true }); await B.s.saveSettings({ dailyGoal: 77 }); await B.s.answer(firstCard(B).id, 3, 1000); await B.s.sync("manual"); });
  assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message);
  const check = async (who: string) => {
    const s2 = await rJson("settings.json"); const m2 = await rJson("manifest.json");
    assert.deepEqual(s2.futureSetting, { level: 3, list: ["a", "b"] }, who + ": the new setting");
    assert.equal(s2.deckOpts["G::M"].futureOpt, "wide", who + ": the new deck option"); assert.deepEqual(s2.deckOpts["G::M"].futureObj, { deep: [1, 2] });
    assert.equal(s2.deckOpts["G::M"].playInOrder, true); assert.equal(s2.deckOpts["G::M"].stopAtChapter, true, "and this device's own change of the same deck");
    assert.equal(s2.mastery.futureLevel, 365, who + ": a new field beside the three levels"); assert.equal(s2.explains[nid].by, "the tablet"); assert.equal(s2.limitsBefore.futurePart, true);
    assert.equal(s2.dailyGoal, 77);
    assert.deepEqual(m2.futureField, { x: 1 }, who + ": the new manifest field"); assert.equal(m2.format, format);
    assert.equal(m2.files["future/extra.json"], sha(extra), who + ": the new file is still listed"); assert.equal(await rGet("future/extra.json"), extra, who + ": and still there, untouched");
    const i2 = await rJson("improve.json"); assert.equal(i2[nid].futureField, "kept"); assert.deepEqual(i2._future, { v: 2 }, who + ": a part of improve.json without a time");
    assert.deepEqual((await rJson("tombstones.json"))["x:future"], { at: 1 }, who + ": an entry of the deletions file that is not a time");
  };
  await check("after the Steam Deck pushed");
  assert.equal(B.s.reviews.length, 1); assert.ok((await rJson("manifest.json")).device === "Steam Deck");

  // The phone (also this Yuzu) pulls, changes something and pushes: still all there.
  await on(A, async () => { await A.s.sync("manual"); await A.s.saveSettings({ dailyGoal: 78 }); await A.s.answer(firstCard(A).id, 3, 900); await A.s.sync("manual"); });
  assert.equal(A.s.syncStatus.state, "ok", A.s.syncStatus.message);
  const s3 = await rJson("settings.json"); assert.equal(s3.dailyGoal, 78); s3.dailyGoal = 77; // (only this moved)
  await rGet("manifest.json"); assert.equal(s3.deckOpts["G::M"].futureOpt, "wide"); assert.deepEqual(s3.futureSetting, { level: 3, list: ["a", "b"] });
  assert.deepEqual((await rJson("manifest.json")).futureField, { x: 1 }); assert.equal(await rGet("future/extra.json"), extra);

  // A backup file made here carries them and the format number; restored on a fresh device they are there too.
  const file = JSON.parse(JSON.stringify(await on(B, () => B.s.backup())));
  assert.equal(file.format, format); assert.equal(file.settings.deckOpts["G::M"].futureOpt, "wide"); assert.deepEqual(file.settings.futureSetting, { level: 3, list: ["a", "b"] });
  const C = await device("C", "Laptop", { backend: "github", owner: "", repo: "", token: "", auto: false });
  await on(C, () => C.s.restore(file));
  assert.equal((C.s.settings.deckOpts as any)["G::M"].futureOpt, "wide", "restored: the new deck option"); assert.deepEqual((C.s.settings as any).futureSetting, { level: 3, list: ["a", "b"] });
  assert.equal((C.s.settings.mastery as any).futureLevel, 365); assert.equal(C.s.cards.size, 3); assert.equal(C.s.reviews.length, 1);
});

test("a higher format number: nothing is pushed, merged or deleted, the line is said once and stays, studying goes on", async () => {
  gh = fakeGitHub();
  const A = await device("D", "Phone"), B = await device("E", "Steam Deck");
  await on(A, async () => { await A.s.importPack(pack); await A.s.sync("manual"); }); await on(B, () => B.s.sync("manual")); assert.equal(B.s.cards.size, 3);
  const { DATA_FORMAT, GitHubSync, SyncError } = await load("../src/lib/sync.ts", "E");

  // The tablet was updated to a Yuzu with a higher data format: a value this one does not know, and a file it does not know.
  const st = await rJson("settings.json"); const T = Date.now() + 10; st.dueOrder = "future-order"; st.stamps = { ...(st.stamps ?? {}), dueOrder: T }; st.updatedAt = T;
  await newerWrites({ "settings.json": JSON.stringify(st), "future/extra.json": "{}" }, (m) => { m.format = DATA_FORMAT + 1; });
  const before = { ...gh.files() }; const manifestBefore = await rGet("manifest.json");

  // This device has an answer and a deletion to send. It syncs by hand.
  const [c1, c2] = [...B.s.cards.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  B.calls.length = 0;
  await on(B, async () => { await B.s.answer(c1.id, 3, 1000); await B.s.deleteNotes([c2.nid]); await B.s.sync("manual"); });
  assert.equal(B.s.syncStatus.state, "error"); assert.equal(B.s.syncStatus.message, NEWER);
  assert.equal(B.s.newerLine(), NEWER); assert.equal(B.s.newerYuzu?.format, DATA_FORMAT + 1);
  assert.deepEqual(gh.files(), before, "not one file in the repository was written, replaced or deleted"); assert.equal(await rGet("manifest.json"), manifestBefore);
  assert.equal(B.s.settings.dueOrder, "forgotten", "nothing of the newer data was merged (its unknown value was not turned into a default and stamped)");
  assert.equal(B.s.reviews.length, 1, "the answer is kept here"); assert.equal(B.s.hasUnsynced(), true, "and still waits to be sent");
  assert.equal(B.calls.some((c) => c === "PATCH /git/refs/heads/main" || c.startsWith("PUT /contents")), false, "no commit");
  assert.equal(B.calls.filter((c) => c.startsWith("DELETE /git/refs/yuzu/lock")).length >= 1, true, "the sync lock it took was given back");

  // Said once: more syncs (by hand, by themselves) add no second line to the sync log, and one that runs by itself asks nothing.
  await on(B, () => B.s.sync("manual")); B.calls.length = 0; await on(B, () => B.s.sync("auto")); assert.equal(B.calls.length, 0, "a sync that runs by itself does not even ask for half an hour");
  B.calls.length = 0; await on(B, () => B.s.sync("manual")); assert.equal(B.calls.some((c) => /lock|blobs|trees|commits/.test(c)), false, "a tap looks at the manifest alone: no lock, no upload");
  assert.equal(B.s.syncLog.filter((l) => l.message === NEWER).length, 1, "the sentence is in the sync log once");
  assert.deepEqual(gh.files(), before);

  // Not "behind": the look before a study session says "newer", asks nothing and makes no request; the session starts.
  await on(B, () => B.behind.forgetLooks()); B.calls.length = 0;
  assert.equal(await on(B, () => B.behind.whyNoLook(B.s)), "newer Yuzu there");
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: Date.now() + 3 * 60_000 })), { state: "newer" }); assert.equal(B.calls.length, 0);
  // Studying goes on.
  const c3 = [...B.s.cards.values()].find((c) => c.id !== c1.id)!; await on(B, () => B.s.answer(c3.id, 3, 900)); assert.equal(B.s.reviews.length, 2);

  // The line stays after the app is closed and opened again.
  await on(B, async () => { await B.s.flushWrites(); B.db.dropConnection(); B.s = new B.store.Store(); await B.s.load(); });
  assert.equal(B.s.newerLine(), NEWER); assert.equal(B.s.syncStatus.state, "error"); assert.equal(B.s.syncStatus.message, NEWER); assert.equal(B.s.reviews.length, 2);

  // A device that did not know yet finds out from the look before a session: its own state, one request, nothing pulled or sent.
  await on(A, () => A.behind.forgetLooks()); A.calls.length = 0;
  assert.deepEqual(await on(A, () => A.behind.lookBehind(A.s, { now: Date.now() + 3 * 60_000 })), { state: "newer" });
  assert.deepEqual(A.calls, ["GET /contents/manifest.json"]); assert.equal(A.s.newerLine(), NEWER); assert.deepEqual(gh.files(), before);

  // The last line of defence: the push itself refuses, and so does compacting the history.
  const direct = new GitHubSync({ owner: "o", repo: "r", token: "t" }); const remote = await on(B, () => direct.pullManifest());
  await assert.rejects(on(B, () => direct.push({ "settings.json": "x" }, () => "{}", remote, "Steam Deck")), (e: unknown) => e instanceof SyncError && (e as any).kind === "newer" && (e as Error).message === NEWER);
  assert.equal(await on(B, () => direct.compact("Steam Deck")), false); assert.equal(await on(B, () => B.s.compactNow()), NEWER); assert.deepEqual(gh.files(), before);

  // Once the format there is one this Yuzu knows (here: the manifest says so again; in life: this device was updated), the next
  // sync by hand goes through, the line goes away, and what waited is sent.
  const m = await rJson("manifest.json"); m.format = DATA_FORMAT; const st2 = await rJson("settings.json"); st2.dueOrder = "due"; await rPut("settings.json", JSON.stringify(st2)); m.files["settings.json"] = sha(JSON.stringify(st2)); await rPut("manifest.json", JSON.stringify(m));
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message);
  assert.equal(B.s.newerLine(), ""); assert.equal(B.s.newerYuzu, null); assert.equal(B.s.hasUnsynced(), false);
  assert.equal(await rGet("future/extra.json"), "{}", "the file it does not know is still there after its push");
  await on(B, async () => { await B.s.flushWrites(); B.db.dropConnection(); B.s = new B.store.Store(); await B.s.load(); }); assert.equal(B.s.newerLine(), "", "and the line stays away after a restart");
});

test("a backup from a newer format is refused with a sentence; this format's and an older file's are read", async () => {
  gh = fakeGitHub();
  const B = await device("F", "Steam Deck", { backend: "github", owner: "", repo: "", token: "", auto: false });
  const { DATA_FORMAT } = await load("../src/lib/sync.ts", "F");
  await on(B, async () => { await B.s.importPack(pack); await B.s.answer(firstCard(B).id, 3, 1000); });
  const file = JSON.parse(JSON.stringify(await on(B, () => B.s.backup()))); assert.equal(file.format, DATA_FORMAT);
  const quick = JSON.parse(JSON.stringify(await on(B, () => B.s.quickBackup()))); assert.equal(quick.format, DATA_FORMAT);
  const newer = { ...file, format: DATA_FORMAT + 1, settings: { ...file.settings, dueOrder: "future-order" } };
  assert.throws(() => B.s.describeBackupFile(newer), (e: unknown) => (e as Error).message === NEWER_BACKUP);
  const C = await device("G", "Laptop", { backend: "github", owner: "", repo: "", token: "", auto: false });
  await assert.rejects(on(C, () => C.s.restore(newer)), (e: unknown) => (e as Error).message === NEWER_BACKUP);
  assert.equal(C.s.cards.size, 0, "nothing of it came in"); assert.equal(C.s.reviews.length, 0); assert.equal(C.s.settings.dueOrder, "forgotten");
  assert.equal(B.s.describeBackupFile(file).cards, 3);
  const old = { ...file }; delete old.format; assert.equal(B.s.describeBackupFile(old).cards, 3, "a file from before 2.4 carries no number and is read as before");
  await on(C, () => C.s.restore(old)); assert.equal(C.s.cards.size, 3); assert.equal(C.s.reviews.length, 1);
});

test("the cleaners keep what they have no name for, within bounds; what they still put back is a value they cannot work with", async () => {
  const { cleanDeckOpts, cleanDeckStyles, unknownKeys } = await load("../src/lib/deckopts.ts", "F");
  const { sanitizeSettings, mergeSettings, stampChanges } = await load("../src/lib/settingsync.ts", "F");
  const { knownFile, carriedOver, mergeTombstones, mergeStamped, formatOf, isNewerFormat, DATA_FORMAT } = await load("../src/lib/sync.ts", "F");
  const { DEFAULT_SETTINGS } = await load("../src/lib/store.ts", "F");
  const o = cleanDeckOpts({ "G::M": { playInOrder: true, spaceCards: false, futureOpt: "wide", futureObj: { a: [1] }, look: "neon", prevLines: 9, big: "x".repeat(5000), huge: "x".repeat(200_001), fn: undefined } })["G::M"] as any;
  assert.equal(o.futureOpt, "wide"); assert.deepEqual(o.futureObj, { a: [1] }); assert.equal(o.playInOrder, true); assert.equal(o.spaceCards, false);
  assert.equal("look" in o, false, "a value this Yuzu cannot use in an option it knows is still left out (a release that adds one raises the format number)");
  assert.equal(o.prevLines, 3); assert.equal(o.big.length, 5000, "a long value is kept"); assert.equal("huge" in o, false, "bounded: 200,000 characters a key"); 
  const many: Record<string, number> = {}; for (let i = 0; i < 100; i++) many["k" + String(i).padStart(3, "0")] = i;
  assert.equal(Object.keys(unknownKeys(many, [])).length, 40, "bounded: 40 keys");
  assert.equal((cleanDeckStyles({ D: { css: "a{}", at: 3, palette: "x" } }).D as any).palette, "x");
  // settings: a new top-level key and new fields survive the clean-up, a merge from another device and this device's own save
  const base = sanitizeSettings({ ...DEFAULT_SETTINGS, stamps: { "*": 1000 }, updatedAt: 1000 }, DEFAULT_SETTINGS);
  const theirs = { ...base, futureSetting: 5, deckOpts: { D: { playInOrder: true, futureOpt: 1 } }, mastery: { ...base.mastery, futureLevel: 9 }, stamps: { "*": 1000, futureSetting: 2000, "deckOpts.D": 2000, mastery: 2000 }, updatedAt: 2000 };
  let mine: any = sanitizeSettings(mergeSettings(base, theirs).settings, DEFAULT_SETTINGS);
  assert.equal(mine.futureSetting, 5); assert.equal(mine.deckOpts.D.futureOpt, 1); assert.equal(mine.mastery.futureLevel, 9);
  mine = stampChanges(mine, sanitizeSettings({ ...mine, deckOpts: { D: { ...mine.deckOpts.D, stopAtChapter: true } } }, DEFAULT_SETTINGS), 3000, ["deckOpts"]);
  const back: any = sanitizeSettings(mergeSettings(theirs, mine).settings, DEFAULT_SETTINGS);
  assert.deepEqual(back.deckOpts.D, { futureOpt: 1, playInOrder: true, stopAtChapter: true }, "the newer device gets its option back together with the older device's change");
  // files and manifest
  for (const p of ["settings.json", "notetypes.json", "tombstones.json", "mastery.json", "improve.json", "hooks.json", "media.json", "media/index.json", "wants/0a1b2c3d.json", "notes/127.json", "cards/0.json", "reviews/2026-12.json"]) assert.equal(knownFile(p), true, p);
  for (const p of ["future/extra.json", "stories.json", "notes/index.json", "reviews/2026.json", "cards/3.json.bak"]) assert.equal(knownFile(p), false, p);
  const over = carriedOver({ version: 1, files: { "settings.json": "a", "future/x.json": "b" }, stored: { "future/x.json": "future/x.json.gz" }, updatedAt: 1, device: "T", commits: 3, counts: { notes: 1, cards: 1, reviews: 1 }, format: 1, extra: [1], rev: "r" } as any);
  assert.deepEqual(over, { extra: { extra: [1] }, files: { "future/x.json": "b" }, stored: { "future/x.json": "future/x.json.gz" } });
  assert.deepEqual(mergeTombstones({ "n:a": 5, k: 1 } as any, { "n:a": 3, "x:f": { at: 1 }, k: 9 } as any), { "n:a": 5, k: 9, "x:f": { at: 1 } });
  const ms = mergeStamped({ a: { m: 5, r: 1 } } as any, { a: { m: 4, r: 2 }, b: { m: 1, f: "x" }, _meta: { v: 2 } } as any);
  assert.deepEqual(ms.merged, { a: { m: 5, r: 1 }, b: { m: 1, f: "x" }, _meta: { v: 2 } }); assert.equal(ms.changed, true);
  assert.equal(mergeStamped(ms.merged as any, { _meta: { v: 2 } } as any).changed, false);
  assert.equal(formatOf({}), 1); assert.equal(formatOf(null), 1); assert.equal(formatOf({ format: "9" }), 1); assert.equal(formatOf({ format: 3.7 }), 3);
  assert.equal(isNewerFormat({ format: DATA_FORMAT }), false); assert.equal(isNewerFormat({ format: DATA_FORMAT + 1 }), true);
});

test("Drive: the push carries a newer Yuzu's manifest field and file, deletes neither, and refuses a higher format", async () => {
  G = fakeGoogle(); const d = { mem: { "yuzu-google": JSON.stringify({ access: "tok1", expires: Date.now() + 3600e3, email: "x@example.com", scope: "drive" }) }, online: true, net: "ok", calls: [] } as unknown as Dev;
  await on(d, async () => {
    const { DriveSync, PATHS, readBackup } = await load("../src/lib/drive.ts", "H"); const { GitHubSync, SyncError, DATA_FORMAT } = await load("../src/lib/sync.ts", "H");
    const { ensureFolders, putFile, listFiles, setRetryScale } = await load("../src/lib/google.ts", "H"); setRetryScale(0.002);
    const snap = (goal: number, withTombs = true) => ({ notetypes: [], notes: [{ id: "n1", ntid: "b", fields: ["a", "b"], tags: [], modified: 5 }], cards: [], reviews: [], settings: { dailyGoal: goal }, ...(withTombs ? { tombstones: { "n:gone": 1 } } : {}) }) as any;
    const push = async (s: InstanceType<typeof DriveSync>, sn: any, dev: string) => { const { hashes, make } = await GitHubSync.shard(sn, new Map()); const remote = await s.pullManifest(); assert.equal((await s.acquireLock(dev, dev)).held, true); const r = await s.push(hashes, make, remote, dev); await s.releaseLock(); return r; };
    await push(new DriveSync({}, "A"), snap(60), "A");
    // the newer Yuzu adds a file and a manifest field
    const cache: Record<string, string> = {}; const folder = await ensureFolders(PATHS.collection, cache);
    const N = new DriveSync(cache, "N"); const m: any = await N.pullManifest(); assert.equal(m.format, DATA_FORMAT);
    await putFile({ parent: folder, name: "future__extra.json", body: "{\"x\":1}", isNew: true });
    const put = async (mm: any) => { const mf = (await listFiles({ parent: folder, name: "manifest.json" }))[0]; mm.rev = "newer." + Math.random().toString(36).slice(2); await putFile({ parent: folder, name: "manifest.json", body: JSON.stringify(mm), id: mf.id, props: { rev: mm.rev } }); };
    m.files["future/extra.json"] = "hash-of-extra"; m.stored["future/extra.json"] = "future__extra.json"; m.futureField = { x: 1 }; m.updatedAt += 5; await put(m);
    // this Yuzu pushes a change, and one that removes a file it knows (the deletions file)
    const res = await push(new DriveSync({}, "B"), snap(61, false), "B");
    assert.equal(res.manifest.files["future/extra.json"], "hash-of-extra"); assert.equal((res.manifest as any).stored["future/extra.json"], "future__extra.json"); assert.deepEqual((res.manifest as any).futureField, { x: 1 });
    const names = (await listFiles({ parent: folder, all: true })).map((f: any) => f.name);
    assert.equal(names.includes("future__extra.json"), true, "the file it does not know is still on Drive"); assert.equal(names.includes("tombstones.json"), false, "a file it knows and no longer has is removed as before");
    const got = await new DriveSync({}, "C").pullChanged(res.manifest, {}); assert.equal("future/extra.json" in got.files, false, "and it does not download it");
    // a higher format: the push refuses before anything is written
    const m2: any = await new DriveSync({}, "N").pullManifest(); m2.format = DATA_FORMAT + 1; await put(m2);
    const before = (await listFiles({ parent: folder, all: true })).map((f: any) => `${f.name}:${f.modifiedTime}`).sort();
    const S = new DriveSync({}, "B"); const { hashes, make } = await GitHubSync.shard(snap(62), new Map()); const remote = await S.pullManifest(); await S.acquireLock("B", "B");
    await assert.rejects(S.push(hashes, make, remote, "B"), (e: unknown) => e instanceof SyncError && (e as any).kind === "newer"); await S.releaseLock();
    const after = (await listFiles({ parent: folder, all: true })).filter((f: any) => f.name !== "lock.json").map((f: any) => `${f.name}:${f.modifiedTime}`).sort();
    assert.deepEqual(after, before.filter((x: string) => !x.startsWith("lock.json:")), "no collection file moved");
    void readBackup;
  });
});
