// 2.10.1: a release is taken whole or not at all. The built service worker (docs/sw.js) is run here against a pretend host
// that, like the real one for about a minute after a release, can hand out an old start page or miss a new file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const docs = path.join(import.meta.dirname, "..", "docs");
const swText = fs.readFileSync(path.join(docs, "sw.js"), "utf8"), page = fs.readFileSync(path.join(docs, "index.html"), "utf8");
const ORIGIN = "https://yuzu.test";

/** One browser with a service worker in it. `serve` is the host: path → body, or null for "not there". */
function browser(serve: (p: string) => string | null, stores = new Map<string, Map<string, string>>()) {
  const keyOf = (r: any) => new URL(typeof r === "string" ? r : r.url, ORIGIN + "/").pathname;
  const fetched: string[] = [];
  const fetch = async (r: any) => { const p = keyOf(r); fetched.push(p); const b = serve(p); return b == null ? new Response("gone", { status: 404 }) : new Response(b, { status: 200 }); };
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      // like the real one: everything or nothing
      addAll: async (reqs: any[]) => { const got: [string, string][] = []; for (const r of reqs) { const res = await fetch(r); if (!res.ok) throw new TypeError("addAll: " + keyOf(r)); got.push([keyOf(r), await res.text()]); } for (const [k, v] of got) m.set(k, v); },
      match: async (r: any) => { const v = m.get(keyOf(r)); return v == null ? undefined : new Response(v); },
      put: async (r: any, res: Response) => { m.set(keyOf(r), await res.text()); },
    };
  };
  const caches = { open, keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n) };
  const on: Record<string, (e: any) => void> = {};
  const self: any = { addEventListener: (t: string, f: (e: any) => void) => { on[t] = f; }, skipWaiting() {}, clients: { claim: async () => {} }, registration: {} };
  vm.runInNewContext(swText, { self, caches, fetch, Request: class { url: string; constructor(u: string) { this.url = new URL(u, ORIGIN + "/").href; } }, Response, URL, location: { origin: ORIGIN }, indexedDB: {}, Promise, console });
  const run = async (type: string) => { let p: Promise<unknown> = Promise.resolve(); on[type]({ waitUntil: (x: Promise<unknown>) => { p = x; } }); await p; };
  return { stores, fetched, install: () => run("install"), activate: () => run("activate") };
}
const real = (p: string) => { const f = path.join(docs, p === "/" ? "index.html" : p.slice(1)); return fs.existsSync(f) ? fs.readFileSync(f, "latin1") : null; };
const names = [...page.matchAll(/assets\/app-[0-9a-f]+\.(?:js|css)/g)].map((m) => m[0]);
const oldPage = page.replace(/app-[0-9a-f]+\.js/, "app-0000000000.js").replace(/app-[0-9a-f]+\.css/, "app-1111111111.css");

test("the build names this release's script and style in the service worker", () => {
  assert.equal(names.length, 2);
  for (const n of names) assert.ok(swText.includes(`"${n}"`) && swText.includes(`"./${n}"`), n);
  assert.ok(!swText.includes("__SHELL__") && !swText.includes("__PRECACHE__"));
});

test("a whole release is taken, every file of it", async () => {
  const b = browser(real); await b.install();
  const [name] = [...b.stores.keys()]; assert.match(name, /^yuzu-\d+\.\d+\.\d+-/);
  const kept = b.stores.get(name)!; assert.ok(kept.size >= 20);
  for (const n of names) assert.ok(kept.has("/" + n), n);
  assert.equal(kept.get("/index.html"), real("/index.html"));
});

test("an old start page beside the new files: nothing is kept, and the version in use stays", async () => {
  const before = new Map([["yuzu-2.0.0-old", new Map([["/index.html", "the version in use"]])]]);
  for (const stale of ["/", "/index.html"]) {
    const b = browser((p) => (p === stale ? oldPage : real(p)), new Map(before));
    await assert.rejects(b.install(), /start page/);
    assert.deepEqual([...b.stores.keys()], ["yuzu-2.0.0-old"], "the half release is thrown away, the old one is untouched");
  }
});

test("one new file not there yet: nothing is kept", async () => {
  const b = browser((p) => (p === "/" + names[0] ? null : real(p)));
  await assert.rejects(b.install());
  assert.equal(b.stores.size, 0);
});

test("a failed try does not stand in the way of the next one", async () => {
  let late = true; const stores = new Map<string, Map<string, string>>();
  const serve = (p: string) => (late && p === "/index.html" ? oldPage : real(p));
  await assert.rejects(browser(serve, stores).install()); assert.equal(stores.size, 0);
  late = false; const b = browser(serve, stores); await b.install(); await b.activate();
  assert.equal(stores.size, 1); assert.ok([...stores.values()][0].get("/index.html")!.includes(names[0]));
});

test("the start page says so and tries again when its own files did not arrive", () => {
  const guard = /<script>\/\* 2\.10\.1[\s\S]+?<\/script>/.exec(page); assert.ok(guard, "the guard is in the page, before the style sheet");
  assert.ok(page.indexOf(guard![0]) < page.indexOf('rel="stylesheet"'));
  const js = guard![0].replace(/^<script>|<\/script>$/g, "");
  const play = (retry: string | null, url: string, drawn = false) => {
    const kept = new Map<string, string>(retry == null ? [] : [["yuzu-retry", retry]]), root = { textContent: "", firstChild: drawn ? {} : null }, window: { yuzuMiss?: number } = {}; let handler: (e: any) => void = () => {}; const timers: number[] = []; let reloads = 0;
    vm.runInNewContext(js, { addEventListener: (_t: string, f: (e: any) => void) => { handler = f; }, sessionStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: unknown) => { kept.set(k, String(v)); } }, window, document: { getElementById: () => root }, setTimeout: (f: () => void, ms: number) => { timers.push(ms); f(); }, location: { reload: () => { reloads++; } } });
    handler({ target: { src: url } }); return { text: root.textContent, count: kept.get("yuzu-retry"), timers, reloads, miss: window.yuzuMiss };
  };
  const first = play(null, ORIGIN + "/assets/app-0000000000.js"); assert.match(first.text, /updating/); assert.equal(first.count, "1"); assert.deepEqual(first.timers, [3000]); assert.equal(first.reloads, 1);
  const third = play("2", ORIGIN + "/assets/app-1111111111.css"); assert.equal(third.count, "3"); assert.deepEqual(third.timers, [9000]);
  const last = play("3", ORIGIN + "/assets/app-0000000000.js"); assert.match(last.text, /could not load/); assert.match(last.text, /safe/); assert.equal(last.reloads, 0);
  const drawn = play(null, ORIGIN + "/assets/app-1111111111.css", true); assert.equal(drawn.text, "", "a page that is already drawn is never written over"); assert.equal(drawn.reloads, 1); assert.equal(drawn.miss, 1);
  const other = play(null, ORIGIN + "/icons/crest.svg"); assert.equal(other.text, ""); assert.equal(other.reloads, 0, "a missing picture is no reason to reload"); assert.equal(other.miss, undefined);
});

test("what Yuzu writes for the other apps carries icon names, not emoji", () => {
  const store = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "store.ts"), "utf8");
  const icons = [...store.matchAll(/icon: "([^"]*)"/g)].map((m) => m[1]); assert.ok(icons.length >= 6); /* 2.19: the practice button is gone, six are left */
  for (const i of icons) assert.match(i, /^[a-z]+$/, i);
});
