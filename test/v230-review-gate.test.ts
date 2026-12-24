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

const say = (...a: unknown[]) => process.stdout.write(a.map(String).join(" ") + "\n");
test("E1 compaction: this device's own sync then the history is folded", async () => {
  const A = await device("A", "Phone");
  await on(A, async () => { await A.s.importPack(pack); await A.s.sync("manual"); }); assert.equal(A.s.syncStatus.state, "ok");
  // what line 990 of store.ts does after the 300th commit: the same GitHubSync folds the history (compact rewrites manifest.updatedAt)
  const sy = await load("../src/lib/sync.ts", "A");
  await on(A, async () => { const g2 = new sy.GitHubSync({ owner: "o", repo: "r", token: "t" }); await g2.pullManifest(); const ok = await g2.compact("Phone"); say("   compacted:", ok); });
  await on(A, () => A.behind.forgetLooks());
  const look = await on(A, () => A.behind.lookBehind(A.s, { now: Date.now() + 3 * MIN }));
  say("   E1 look after own sync + compaction:", JSON.stringify(look));
  assert.notEqual((look as any).state, "behind", "folding the history is not another device's sync");
});
test("E2 never synced here (GitHub, seen = 0) and after Re-check everything", async () => {
  const A = await device("A", "Phone"), B = await device("B", "Steam Deck");
  await on(A, async () => { await A.s.importPack(pack); await A.s.sync("manual"); });
  const look0 = await on(B, () => B.behind.lookBehind(B.s, { now: Date.now() + 3 * MIN })); say("   E2 B never synced:", JSON.stringify(look0));
  await on(B, () => B.s.sync("manual")); await on(B, async () => { await B.s.resetSyncState(); B.behind.forgetLooks(); });
  const look1 = await on(B, () => B.behind.lookBehind(B.s, { now: Date.now() + 3 * MIN })); say("   E2 B after resetSyncState:", JSON.stringify(look1));
});
test("E3 the device's own sync lands while the look is on its way", async () => {
  const B = await device("B", "Steam Deck");
  await on(B, async () => { await B.s.importPack(pack); await B.s.sync("manual"); B.behind.forgetLooks(); });
  await on(B, () => B.s.answer(firstCard(B).id, 3, 900));
  // the look's one request is slow; the auto sync (8 s after the last answer) runs meanwhile
  // (2.14.3: every request to GitHub is no-store now, so the look's request is told apart as the first read of the manifest, not by that mark)
  const realFetch = g.fetch; let release: () => void = () => {}; const gate = new Promise<void>((r) => { release = r; }); let first = true;
  g.fetch = async (url: string, init?: RequestInit) => { if (String(url).includes("/contents/manifest.json") && (init as any)?.cache === "no-store" && first) { first = false; await gate; } return realFetch(url, init); };
  const lookP = on(B, () => B.behind.lookBehind(B.s, { now: Date.now() + 3 * MIN, timeoutMs: 5000 }));
  await new Promise((r) => realSetTimeout(r, 30));
  await on(B, () => B.s.sync("auto")); say("   own sync:", B.s.syncStatus.state, B.s.syncStatus.message);
  release(); const look = await lookP; g.fetch = realFetch;
  say("   E3 look:", JSON.stringify(look));
  assert.notEqual((look as any).state, "behind", "this device's own sync landing meanwhile is not another device's");
});
