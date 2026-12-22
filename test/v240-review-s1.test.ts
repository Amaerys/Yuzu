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


const bigPack = (n: number) => ({ yuzu_pack: 1, id: "big", category: "G::Big", cards: Array.from({ length: n }, (_, i) => ({ id: "k" + i, front: "f" + i, back: "b" + i })) });

test("S1: a shard empties on A; B and a fresh C must not get the deleted cards back", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, async () => { await A.s.importPack(bigPack(600)); await A.s.sync("manual"); }); assert.equal(A.s.syncStatus.state, "ok", A.s.syncStatus.message);
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.cards.size, 600);
  const m0 = await rJson("manifest.json"); const shards0 = Object.keys(m0.files).filter((p) => /^(notes|cards)\//.test(p)).length;
  // delete all but 3 notes on A: most shards empty
  const keep = new Set([...A.s.notes.keys()].slice(0, 3)); const del = [...A.s.notes.keys()].filter((k) => !keep.has(k));
  await on(A, async () => { for (let i = 0; i < del.length; i += 100) await A.s.deleteNotes(del.slice(i, i + 100)); await A.s.sync("manual"); }); assert.equal(A.s.syncStatus.state, "ok", A.s.syncStatus.message);
  const m1 = await rJson("manifest.json"); const shards1 = Object.keys(m1.files).filter((p) => /^(notes|cards)\//.test(p));
  console.log("shards before", shards0, "after", shards1.length, "A cards", A.s.cards.size);
  // every emptied shard is gone from the repository itself
  for (const p of Object.keys(m0.files)) if (!(p in m1.files)) { const real = m0.stored?.[p] ?? p; assert.equal(await rGet(real), null, p + " still in the repository"); }
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message); assert.equal(B.s.cards.size, 3); assert.equal(B.s.notes.size, 3);
  const C = await device("C", "Laptop"); await on(C, () => C.s.sync("manual")); assert.equal(C.s.syncStatus.state, "ok", C.s.syncStatus.message);
  assert.equal(C.s.cards.size, 3, "fresh device: cards"); assert.equal(C.s.notes.size, 3);
  // B answers, pushes; A pulls: still 3
  await on(B, async () => { await B.s.answer(firstCard(B).id, 3, 1000); await B.s.sync("manual"); }); await on(A, () => A.s.sync("manual")); await on(C, () => C.s.sync("manual"));
  assert.equal(A.s.cards.size, 3); assert.equal(C.s.cards.size, 3); assert.equal(C.s.reviews.length, 1);
});

test("S2: improve.json holding an entry without a time (a newer Yuzu's): a later change of a mark here still reaches the repository", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, async () => { await A.s.importPack(pack); await A.s.sync("manual"); }); await on(B, () => B.s.sync("manual"));
  const nid = [...B.s.notes.keys()][0]; const T = Date.now() + 10;
  await newerWrites({ "improve.json": JSON.stringify({ [nid]: { r: ["wrong"], t: "fix it", m: T }, _future: { v: 2 } }) }, () => {});
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message);
  assert.deepEqual((B.s.improve as any)._future, { v: 2 });
  await new Promise((r) => realSetTimeout(r, 30));
  await on(B, async () => { await B.s.markImprove([nid], ["unclear"], "changed on the Steam Deck"); await B.s.sync("manual"); }); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message);
  const i2 = await rJson("improve.json");
  console.log("S2 repository improve:", JSON.stringify(i2[nid]), "| B:", JSON.stringify(B.s.improve[nid]));
  assert.equal(i2[nid].t, "changed on the Steam Deck", "the changed mark was uploaded");
});

test("S3: a backup round trip keeps an improve entry without a time", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, async () => { await A.s.importPack(pack); await A.s.sync("manual"); }); await on(B, () => B.s.sync("manual"));
  const nid = [...B.s.notes.keys()][0]; const T = Date.now() + 10;
  await newerWrites({ "improve.json": JSON.stringify({ [nid]: { r: ["wrong"], t: "fix it", m: T }, _future: { v: 2 } }), "hooks.json": JSON.stringify({ [nid]: { t: "hook", m: T }, _f: { v: 1 } }) }, () => {});
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message);
  const file = JSON.parse(JSON.stringify(await on(B, () => B.s.backup())));
  console.log("S3 backup improve keys", Object.keys(file.improve), "hooks keys", Object.keys(file.hooks));
  const C = await device("C", "Laptop", { backend: "github", owner: "", repo: "", token: "", auto: false });
  await on(C, () => C.s.restore(file));
  console.log("S3 restored improve keys", Object.keys(C.s.improve), "hooks keys", Object.keys(C.s.hooks));
  assert.deepEqual((C.s.improve as any)._future, { v: 2 });
});

test("S4: a deck option of a newer Yuzu longer than 4,000 characters survives this device changing another option of that deck", async () => {
  gh = fakeGitHub();
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, async () => { await A.s.importPack(pack); await A.s.setDeckOpts("G::M", { playInOrder: true }); await A.s.sync("manual"); }); await on(B, () => B.s.sync("manual"));
  const st = await rJson("settings.json"); const T = Date.now() + 10; const big = "x".repeat(5000);
  st.deckOpts["G::M"] = { ...st.deckOpts["G::M"], futureBig: big, futureSmall: "s" }; st.stamps = { ...(st.stamps ?? {}), "deckOpts.G::M": T }; st.updatedAt = T;
  await newerWrites({ "settings.json": JSON.stringify(st) }, () => {});
  await on(B, () => B.s.sync("manual"));
  console.log("S4 after pull on B: small", (B.s.settings.deckOpts as any)["G::M"].futureSmall, "big length", (B.s.settings.deckOpts as any)["G::M"].futureBig?.length);
  await new Promise((r) => realSetTimeout(r, 30));
  await on(B, async () => { await B.s.setDeckOpts("G::M", { stopAtChapter: true }); await B.s.sync("manual"); });
  const s2 = await rJson("settings.json"); console.log("S4 repository after B pushed: small", s2.deckOpts["G::M"].futureSmall, "big length", s2.deckOpts["G::M"].futureBig?.length);
  assert.equal(s2.deckOpts["G::M"].futureBig?.length, 5000);
});
