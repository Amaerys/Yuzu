// 2.3: "Sync first?" before a study session (src/lib/behind.ts). Two devices, each a real Store with its own database and its own
// copy of the app's modules, sync through the in-memory GitHub of the other sync tests. The look is one request; the device is
// told it is behind only when another device has synced since it last did, and stays silent whenever it could be in the way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { AsyncLocalStorage } from "node:async_hooks";
import { fakeGitHub } from "./fake-github.ts";

type StoreMod = typeof import("../src/lib/store.ts"); type DbMod = typeof import("../src/lib/db.ts"); type BehindMod = typeof import("../src/lib/behind.ts");
type Store = InstanceType<StoreMod["Store"]>;

// A file under src/ imported from a module whose address ends in ?dev=A gets the same ending: each device has its own modules.
const hook = `export async function resolve(spec, ctx, next) { const r = await next(spec, ctx); const m = /[?&]dev=(\\w+)/.exec(ctx.parentURL ?? ""); if (m && r.url.startsWith("file:") && /\\/src\\//.test(r.url) && !r.url.includes("dev=")) return { ...r, url: r.url + (r.url.includes("?") ? "&" : "?") + "dev=" + m[1] }; return r; }`;
register("data:text/javascript," + encodeURIComponent(hook));
const load = (file: string, dev: string) => import(new URL(file, import.meta.url).href + "?dev=" + dev);

interface Dev { name: string; store: StoreMod; db: DbMod; behind: BehindMod; idb: unknown; mem: Record<string, string>; s: Store; online: boolean; /** what the network does: answer, never answer, or answer 500 */ net: "ok" | "hang" | "500"; calls: string[] }
const als = new AsyncLocalStorage<Dev>();
const realSetTimeout = setTimeout; const g = globalThis as any;
const gh = fakeGitHub();
Object.defineProperty(g, "localStorage", { configurable: true, get: () => { const mem = als.getStore()?.mem ?? {}; return { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } }; } });
Object.defineProperty(g, "indexedDB", { configurable: true, get: () => als.getStore()?.idb });
g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) };
Object.defineProperty(g, "navigator", { configurable: true, get: () => ({ onLine: als.getStore()?.online ?? true }) });
g.fetch = (url: string, init?: RequestInit) => {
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
async function device(name: "A" | "B" | "C", deviceName: string, sync: Record<string, unknown> = { backend: "github", owner: "o", repo: "r", token: "t", auto: false }): Promise<Dev> {
  const d = { name, store: await load("../src/lib/store.ts", name), db: await load("../src/lib/db.ts", name), behind: await load("../src/lib/behind.ts", name), idb: fakeIdb(), mem: {}, online: true, net: "ok", calls: [] } as unknown as Dev;
  d.db.dropConnection(); d.s = new d.store.Store(); await on(d, () => d.s.load());
  await on(d, () => d.s.saveSettings({ deviceName, sync: { ...d.s.settings.sync, ...sync } as any }));
  return d;
}
const MIN = 60_000;
const pack = { yuzu_pack: 1, id: "p", category: "G::M", cards: [{ id: "c1", front: "eins", back: "one" }, { id: "c2", front: "zwei", back: "two" }, { id: "c3", front: "drei", back: "three" }] };
const firstCard = (d: Dev) => [...d.s.cards.values()].sort((a, b) => (a.id < b.id ? -1 : 1))[0];

test("the other device answered and synced: this one is told so, with one request, and after syncing it is not", async () => {
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, async () => { await A.s.importPack(pack); await A.s.sync("manual"); }); assert.equal(A.s.syncStatus.state, "ok", A.s.syncStatus.message);
  await on(B, () => B.s.sync("manual")); assert.equal(B.s.syncStatus.state, "ok", B.s.syncStatus.message); assert.equal(B.s.cards.size, 3);

  // right after its own sync nothing is looked at
  assert.equal(await on(B, () => B.behind.whyNoLook(B.s)), "just synced");
  B.calls.length = 0; assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s)), { state: "skip", why: "just synced" }); assert.equal(B.calls.length, 0, "no request");

  // some minutes on and nobody has synced: one request, nothing to ask
  let later = Date.now() + 3 * MIN;
  B.calls.length = 0; assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later })), { state: "same" });
  assert.deepEqual(B.calls, ["GET /contents/manifest.json"], "one small request");
  // (a look that found nothing new is good for a couple of minutes)
  B.calls.length = 0; assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later })), { state: "skip", why: "just synced" }); assert.equal(B.calls.length, 0);

  // the phone answers a card and syncs
  const cid = firstCard(A).id; const before = Date.now();
  await on(A, async () => { await A.s.answer(cid, 3, 1200); await A.s.sync("manual"); }); assert.equal(A.s.syncStatus.state, "ok", A.s.syncStatus.message);
  await on(B, () => B.behind.forgetLooks()); later = Date.now() + 3 * MIN;
  B.calls.length = 0; const look = await on(B, () => B.behind.lookBehind(B.s, { now: later }));
  assert.equal(look.state, "behind"); assert.equal((look as any).device, "Phone"); assert.ok((look as any).at >= before - 1000 && (look as any).at <= Date.now() + 1000, "the time the phone synced");
  assert.deepEqual(B.calls, ["GET /contents/manifest.json"], "one small request");
  assert.equal(B.behind.behindLine(look as any, B.s.settings.deviceName, (look as any).at + 20 * MIN), "Phone synced 20 minutes ago.");
  assert.equal(B.s.reviews.length, 0, "the look pulls nothing by itself");

  // "Sync first": the answer is here, and the next look finds nothing
  const r = await on(B, () => B.behind.syncFirst(B.s)); assert.equal(r.ok, true, r.message);
  assert.equal(B.s.reviews.length, 1); assert.equal(B.s.cards.get(cid)!.reps, 1);
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s)), { state: "skip", why: "just synced" });
  await on(B, () => B.behind.forgetLooks());
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: Date.now() + 3 * MIN })), { state: "same" });

  // this device has answers of its own that are not sent yet, and nobody else synced: that is not "behind"
  await on(B, async () => { await B.s.answer(firstCard(B).id, 3, 900); B.behind.forgetLooks(); });
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: Date.now() + 3 * MIN })), { state: "same" });
  // and the phone, which sent the last sync itself, is not told about its own
  await on(A, () => A.behind.forgetLooks());
  assert.deepEqual(await on(A, () => A.behind.lookBehind(A.s, { now: Date.now() + 3 * MIN })), { state: "same" });
});

test("never in the way: offline, a slow or broken network, sync off, the question turned off, a sync or an import running", async () => {
  const B = await device("B", "Steam Deck"); const later = () => Date.now() + 3 * MIN;
  await on(B, () => B.s.sync("manual")); await on(B, () => B.behind.forgetLooks());

  // offline: no request
  B.online = false; B.calls.length = 0;
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later() })), { state: "skip", why: "offline" }); assert.equal(B.calls.length, 0);
  B.online = true;

  // the network does not answer: the look gives up in time, and the next starts are left alone for a while
  B.net = "hang"; const t0 = Date.now();
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { timeoutMs: 80, now: later() })), { state: "unknown", why: "timeout" });
  assert.ok(Date.now() - t0 < 600, "gave up in time");
  B.calls.length = 0; assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later() })), { state: "skip", why: "look failed lately" }); assert.equal(B.calls.length, 0);
  assert.equal(await on(B, () => B.behind.whyNoLook(B.s, Date.now() + B.behind.QUIET_MS + 4 * MIN)), null, "and tried again later");

  // the network answers with an error: the same
  await on(B, () => B.behind.forgetLooks()); B.net = "500";
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later() })), { state: "unknown", why: "error" });
  assert.equal(await on(B, () => B.behind.whyNoLook(B.s, later())), "look failed lately");
  B.net = "ok"; await on(B, () => B.behind.forgetLooks());

  // a sync is running: it is waited for, not asked about
  const st = B.s.syncStatus; B.s.syncStatus = { state: "syncing", message: "Syncing…", at: Date.now() };
  assert.equal(await on(B, () => B.behind.whyNoLook(B.s, later())), "syncing");
  assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later() })), { state: "syncing" });
  assert.equal(await on(B, () => B.behind.waitForSync(B.s, 150)), false, "still running after the wait");
  realSetTimeout(() => { B.s.syncStatus = { state: "ok", message: "Up to date", at: Date.now() }; }, 120);
  assert.equal(await on(B, () => B.behind.waitForSync(B.s, 900)), true);
  B.s.syncStatus = st;

  // the question turned off in Settings
  await on(B, () => B.s.saveSettings({ sync: { ...B.s.settings.sync, ask: false } as any }));
  B.calls.length = 0; assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later() })), { state: "skip", why: "turned off" }); assert.equal(B.calls.length, 0);
  await on(B, () => B.s.saveSettings({ sync: { ...B.s.settings.sync, ask: true } as any }));
  assert.equal(await on(B, () => B.behind.whyNoLook(B.s, later())), null);

  // sync not set up
  await on(B, () => B.s.saveSettings({ sync: { ...B.s.settings.sync, token: "" } as any }));
  B.calls.length = 0; assert.deepEqual(await on(B, () => B.behind.lookBehind(B.s, { now: later() })), { state: "skip", why: "sync off" }); assert.equal(B.calls.length, 0);
});

test("Google Drive with the hour's pass run out and no staying signed in: nothing is looked at (it would need a tap)", async () => {
  const C = await device("C", "Tablet", { backend: "drive", auto: false });
  assert.equal(await on(C, () => C.behind.whyNoLook(C.s)), "sync off", "not connected at all");
  C.mem["yuzu-google"] = JSON.stringify({ access: "", expires: 0, email: "someone@example.com" });
  assert.equal(await on(C, () => C.s.syncConfigured()), true);
  C.calls.length = 0; assert.deepEqual(await on(C, () => C.behind.lookBehind(C.s, { now: Date.now() + 3 * MIN })), { state: "skip", why: "needs a tap" }); assert.equal(C.calls.length, 0, "no request");
});

test("a sync that does not work is said so, and the session still starts", async () => {
  const B = await device("B", "Steam Deck"); B.online = false;
  const r = await on(B, () => B.behind.syncFirst(B.s)); assert.equal(r.ok, false); assert.match(r.message, /Offline/);
});

test("what the question says: who and when only where the remote told, never a guess", async () => {
  const { behindLine, agoText } = await import("../src/lib/behind.ts"); const now = 1_800_000_000_000;
  assert.equal(behindLine({ device: "Phone", at: now - 20 * MIN }, "Steam Deck", now), "Phone synced 20 minutes ago.");
  assert.equal(behindLine({ device: "Phone", at: now - 30_000 }, "Steam Deck", now), "Phone synced just now.");
  assert.equal(behindLine({ device: "Phone", at: now - 3 * 60 * MIN }, "Steam Deck", now), "Phone synced about 3 hours ago.");
  assert.equal(behindLine({ device: "Phone", at: now - 26 * 60 * MIN }, "Steam Deck", now), "Phone synced yesterday.");
  assert.equal(behindLine({ device: "Phone", at: now - 4 * 24 * 60 * MIN }, "Steam Deck", now), "Phone synced 4 days ago.");
  // two devices with one name, or none: no name is claimed
  assert.equal(behindLine({ device: "steam deck", at: now - 20 * MIN }, "Steam Deck", now), "Another device synced 20 minutes ago.");
  assert.equal(behindLine({ at: now - 20 * MIN }, "Steam Deck", now), "Another device synced 20 minutes ago.");
  // a time ahead of this clock, or none: no time is claimed
  assert.equal(behindLine({ device: "Phone", at: now + 10 * MIN }, "Steam Deck", now), "Phone has synced since this one last did.");
  assert.equal(behindLine({ device: "Phone" }, "Steam Deck", now), "Phone has synced since this one last did.");
  assert.equal(agoText(undefined, now), ""); assert.equal(agoText(now - 89 * MIN, now), "89 minutes ago"); assert.equal(agoText(now - 91 * MIN, now), "about 2 hours ago");
});
