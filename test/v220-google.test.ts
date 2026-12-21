// 2.2: stay signed in to Google. The Worker's side (worker/google.ts) with Google's token endpoint faked, and the app's
// side (src/lib/google.ts) with the Worker faked. No secret, no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { google, lock, unlock, open, resetLimits, LIMITS, KEEP_MAX_AGE, DEFAULT_CLIENT_ID as WORKER_ID, TOKEN_URL, REVOKE_URL, MAX_BODY, type GoogleEnv } from "../worker/google.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } };
const G = await import("../src/lib/google.ts");

const SITE = "https://yuzu.example";
const env: GoogleEnv = { GOOGLE_CLIENT_SECRET: "test-client-secret" };
const DRIVE = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email";
type Seen = { url: string; form: Record<string, string> };
/** A fake of Google's token endpoint: `answer` decides per request; every request is recorded. */
function fakeGoogle(answer: (s: Seen) => { status: number; json: unknown }, seen: Seen[] = []) {
  return async (url: string, init: RequestInit) => { const s = { url, form: Object.fromEntries(new URLSearchParams(String(init.body))) }; seen.push(s); const a = answer(s); return new Response(JSON.stringify(a.json), { status: a.status, headers: { "content-type": "application/json" } }); };
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new Request(SITE + path, { method: "POST", headers: { "content-type": "application/json", origin: SITE, "x-requested-with": "XmlHttpRequest", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const call = async (req: Request, e: GoogleEnv = env, f = fakeGoogle(() => ({ status: 500, json: {} }))) => { const r = await google(req, e, new URL(req.url).pathname, f); return { http: r.status, j: (await r.json()) as any, cache: r.headers.get("cache-control"), cors: r.headers.get("access-control-allow-origin") }; };
/** A code shaped like Google's. */
const CODE = "4/0AbCdEfGhIjKlMnOpQrStUvWxYz-_123";
beforeEach(() => { resetLimits(); });
const granted = { status: 200, json: { access_token: "at-1", expires_in: 3599, scope: DRIVE, token_type: "Bearer", refresh_token: "rt-SECRET-1" } };

test("the Worker and the app name the same client", () => { assert.equal(WORKER_ID, G.DEFAULT_CLIENT_ID); });

test("ready only with the secret; without it every endpoint says off and Google is never asked", async () => {
  assert.deepEqual((await call(new Request(SITE + "/api/google"), {})).j, { ready: false, client_id: "" });
  assert.deepEqual((await call(new Request(SITE + "/api/google"))).j, { ready: true, client_id: WORKER_ID });
  assert.equal((await call(new Request(SITE + "/api/google"), { GOOGLE_CLIENT_SECRET: "s", GOOGLE_CLIENT_ID: "other.apps.googleusercontent.com" })).j.client_id, "other.apps.googleusercontent.com");
  const seen: Seen[] = [];
  for (const p of ["/api/google/token", "/api/google/refresh", "/api/google/revoke"]) assert.deepEqual((await call(post(p, { code: "c", redirect_uri: SITE, keep: "k1.x" }), {}, fakeGoogle(() => granted, seen))).j, { status: "off" });
  assert.equal(seen.length, 0);
});

test("a code is swapped for the token and a blob that hides the refresh token", async () => {
  const seen: Seen[] = [];
  const r = await call(post("/api/google/token", { code: CODE, flow: "window" }), env, fakeGoogle(() => granted, seen));
  assert.equal(r.http, 200); assert.equal(r.j.status, "ok"); assert.equal(r.j.access_token, "at-1"); assert.equal(r.j.expires_in, 3599); assert.equal(r.j.scope, DRIVE);
  assert.equal(r.cache, "no-store"); assert.equal(r.cors, null, "no CORS headers: other sites can't read the answer");
  assert.match(r.j.keep, /^k1\.[A-Za-z0-9_-]+$/);
  const whole = JSON.stringify(r.j); assert.ok(!whole.includes("rt-SECRET-1")); assert.ok(!whole.includes(btoa("rt-SECRET-1").replace(/=+$/, ""))); assert.ok(!whole.includes("test-client-secret"));
  assert.equal(seen.length, 1); assert.equal(seen[0].url, TOKEN_URL);
  assert.deepEqual(seen[0].form, { code: CODE, client_id: WORKER_ID, client_secret: "test-client-secret", grant_type: "authorization_code", redirect_uri: "postmessage" });
  assert.equal(await unlock(env, r.j.keep), "rt-SECRET-1");
  const again = await call(post("/api/google/token", { code: CODE, flow: "window" }), env, fakeGoogle(() => granted));
  assert.notEqual(again.j.keep, r.j.keep, "a fresh lock every time (random IV)");
});

test("the page that comes back from Google may be the redirect address; another site's may not", async () => {
  const seen: Seen[] = [];
  assert.equal((await call(post("/api/google/token", { code: CODE, flow: "page", redirect_uri: SITE + "/" }), env, fakeGoogle(() => granted, seen))).j.status, "ok");
  assert.equal(seen[0].form.redirect_uri, SITE + "/");
  for (const bad of ["https://evil.example/", SITE + ".evil.example/", SITE + "@evil.example/", "postmessage", SITE, "", 5, undefined]) assert.equal((await call(post("/api/google/token", { code: CODE, flow: "page", redirect_uri: bad }), env, fakeGoogle(() => granted, seen))).http, 400);
  assert.equal(seen.length, 1);
});

test("one code, one try: the flow decides the redirect address, and a mismatch is never tried a second way", async () => {
  const seen: Seen[] = []; const mismatch = fakeGoogle(() => ({ status: 400, json: { error: "redirect_uri_mismatch" } }), seen);
  const win = await call(post("/api/google/token", { code: CODE, flow: "window", redirect_uri: SITE }), env, mismatch);
  assert.equal(win.http, 502); assert.equal(win.j.status, "error"); assert.equal(win.j.why, "redirect_uri_mismatch");
  assert.deepEqual(seen.map((s) => s.form.redirect_uri), ["postmessage"], "the window's address is Google's word for it, whatever the page sent along");
  const page = await call(post("/api/google/token", { code: CODE, flow: "page", redirect_uri: SITE + "/" }), env, mismatch);
  assert.equal(page.j.why, "redirect_uri_mismatch"); assert.equal(seen.length, 2);
  // no flow, or one that doesn't exist: refused before Google hears of it
  for (const flow of [undefined, "", "popup", 1, null]) assert.equal((await call(post("/api/google/token", { code: CODE, flow, redirect_uri: SITE + "/" }), env, mismatch)).http, 400);
  assert.equal(seen.length, 2);
});

test("what is not shaped like a code never reaches Google, and a flood of sign-ins is stopped", async () => {
  const seen: Seen[] = []; const f = fakeGoogle(() => ({ status: 400, json: { error: "invalid_grant" } }), seen);
  for (const code of ["c", "short", "has space in the code 1234567890", "<script>alert(1)</script>aaaaaaaa", "ünïcödé-ünïcödé-ünïcödé", "", 7, null, "x".repeat(3000)]) assert.equal((await call(post("/api/google/token", { code, flow: "window" }), env, f)).http, 400);
  assert.equal(seen.length, 0);
  for (let i = 0; i < LIMITS.token; i++) assert.equal((await call(post("/api/google/token", { code: CODE + i, flow: "window" }), env, f)).j.status, "signin");
  const over = await call(post("/api/google/token", { code: CODE, flow: "window" }), env, f);
  assert.equal(over.http, 429); assert.deepEqual(over.j, { status: "error", why: "busy" });
  assert.equal(seen.length, LIMITS.token, "one call to Google per code, none past the limit");
  resetLimits(); assert.equal((await call(post("/api/google/token", { code: CODE, flow: "window" }), env, fakeGoogle(() => granted))).j.status, "ok");
});

test("Google gave no refresh token: signed in for the hour, and the answer says nothing is kept", async () => {
  const r = await call(post("/api/google/token", { code: CODE, flow: "window" }), env, fakeGoogle(() => ({ status: 200, json: { access_token: "at-1", expires_in: 3599, scope: DRIVE } })));
  assert.equal(r.j.status, "nokeep"); assert.equal(r.j.access_token, "at-1"); assert.equal(r.j.keep, undefined);
});

test("the blob gets a fresh token; a changed blob, or one locked with another secret, is refused without asking Google", async () => {
  const keep = await lock(env, "rt-SECRET-1"); const seen: Seen[] = [];
  const ok = await call(post("/api/google/refresh", { keep }), env, fakeGoogle(() => ({ status: 200, json: { access_token: "at-2", expires_in: 3599, scope: DRIVE } }), seen));
  assert.deepEqual(ok.j, { status: "ok", access_token: "at-2", expires_in: 3599, scope: DRIVE });
  assert.deepEqual(seen[0].form, { refresh_token: "rt-SECRET-1", client_id: WORKER_ID, client_secret: "test-client-secret", grant_type: "refresh_token" });
  const flip = keep.slice(0, -3) + (keep.endsWith("AAA") ? "BBB" : "AAA");
  for (const bad of [flip, keep.slice(0, 20), "k1.", "k2." + keep.slice(3), "", null, 7, "k1." + "A".repeat(5000)]) {
    const r = await call(post("/api/google/refresh", { keep: bad }), env, fakeGoogle(() => granted, seen));
    assert.equal(r.j.status, "signin"); assert.equal(r.j.access_token, undefined);
  }
  assert.equal((await call(post("/api/google/refresh", { keep }), { GOOGLE_CLIENT_SECRET: "rotated" }, fakeGoogle(() => granted, seen))).j.status, "signin");
  assert.equal((await call(post("/api/google/refresh", { keep }), { ...env, GOOGLE_CLIENT_ID: "other.apps.googleusercontent.com" }, fakeGoogle(() => granted, seen))).j.status, "signin", "a blob belongs to one client");
  assert.equal(seen.length, 1);
  // a separate keep key: the client secret can be rotated without signing every device out
  const k2 = await lock({ GOOGLE_CLIENT_SECRET: "old", GOOGLE_KEEP_KEY: "keep-key" }, "rt-2");
  assert.equal(await unlock({ GOOGLE_CLIENT_SECRET: "new", GOOGLE_KEEP_KEY: "keep-key" }, k2), "rt-2");
});

test("invalid_grant (access removed, unused for months, the 7 days of a project in testing) → sign in again; other failures are errors", async () => {
  const keep = await lock(env, "rt-SECRET-1");
  const gone = await call(post("/api/google/refresh", { keep }), env, fakeGoogle(() => ({ status: 400, json: { error: "invalid_grant", error_description: "Token has been expired or revoked." } })));
  assert.equal(gone.http, 200); assert.deepEqual(gone.j, { status: "signin", why: "invalid_grant" });
  const down = await call(post("/api/google/refresh", { keep }), env, fakeGoogle(() => ({ status: 503, json: { error: "backend_error" } })));
  assert.equal(down.http, 502); assert.equal(down.j.status, "error");
  const thrown = await call(post("/api/google/refresh", { keep }), env, async () => { throw new Error("network"); });
  assert.equal(thrown.http, 502); assert.equal(thrown.j.status, "error");
  const newer = await call(post("/api/google/refresh", { keep }), env, fakeGoogle(() => ({ status: 200, json: { access_token: "at-3", expires_in: 3599, scope: DRIVE, refresh_token: "rt-NEW" } })));
  assert.equal(await unlock(env, newer.j.keep), "rt-NEW", "a refresh token Google replaced is locked and handed back");
});

test("a kept sign-in lasts 180 days: an older blob (or one dated in the future) asks for a new sign-in, and renewing does not add time", async () => {
  const seen: Seen[] = []; const f = fakeGoogle(() => ({ status: 200, json: { access_token: "at-2", expires_in: 3599, scope: DRIVE, refresh_token: "rt-NEW" } }), seen);
  const day = 86400000, now = Date.now();
  const old = await lock(env, "rt-OLD", now - KEEP_MAX_AGE - day);
  assert.deepEqual((await call(post("/api/google/refresh", { keep: old }), env, f)).j, { status: "signin", why: "old" });
  assert.deepEqual((await call(post("/api/google/refresh", { keep: await lock(env, "rt-2020", Date.UTC(2020, 0, 1)) }), env, f)).j, { status: "signin", why: "old" });
  assert.deepEqual((await call(post("/api/google/refresh", { keep: await lock(env, "rt-FUTURE", now + 3 * day) }), env, f)).j, { status: "signin", why: "old" });
  assert.equal(seen.length, 0, "Google is not asked for a blob past its time");
  const issued = now - 100 * day; const mid = await lock(env, "rt-MID", issued);
  const r = await call(post("/api/google/refresh", { keep: mid }), env, f);
  assert.equal(r.j.status, "ok"); assert.deepEqual(await open(env, r.j.keep), { r: "rt-NEW", t: issued }, "the 180 days count from the sign-in, not from the last renewal");
  // Google sending the same refresh token back is not a new blob
  const same = await call(post("/api/google/refresh", { keep: mid }), env, fakeGoogle(() => ({ status: 200, json: { access_token: "at-3", expires_in: 3599, scope: DRIVE, refresh_token: "rt-MID" } })));
  assert.equal(same.j.keep, undefined);
});

test("renewals are limited per minute too", async () => {
  const keep = await lock(env, "rt-SECRET-1"); const seen: Seen[] = []; const f = fakeGoogle(() => ({ status: 200, json: { access_token: "at", expires_in: 3599, scope: DRIVE } }), seen);
  for (let i = 0; i < LIMITS.refresh; i++) assert.equal((await call(post("/api/google/refresh", { keep }), env, f)).j.status, "ok");
  assert.equal((await call(post("/api/google/refresh", { keep }), env, f)).http, 429); assert.equal(seen.length, LIMITS.refresh);
});

test("Google taking too long: the Worker gives up and says so, with a time limit on its own call", async () => {
  const keep = await lock(env, "rt-SECRET-1"); let signal: AbortSignal | null | undefined;
  const hung = await call(post("/api/google/refresh", { keep }), env, (_u, init) => { signal = init.signal; return new Promise((_ok, no) => { init.signal?.addEventListener("abort", () => no(new Error("aborted"))); setTimeout(() => no(new Error("test: stands in for the time limit, which is too long to wait for here")), 30); }); });
  assert.ok(signal instanceof AbortSignal, "the call to Google carries a time limit"); assert.equal(hung.http, 502); assert.equal(hung.j.status, "error");
});

test("only Yuzu's own pages may ask: other origins, cross-site fetches, plain forms and other methods are refused", async () => {
  const keep = await lock(env, "rt-SECRET-1"); const seen: Seen[] = []; const f = fakeGoogle(() => granted, seen);
  assert.equal((await call(post("/api/google/refresh", { keep }, { origin: "https://evil.example" }), env, f)).http, 403);
  assert.equal((await call(post("/api/google/refresh", { keep }, { "sec-fetch-site": "cross-site" }), env, f)).http, 403);
  assert.equal((await call(post("/api/google/refresh", { keep }, { "sec-fetch-site": "same-site" }), env, f)).http, 403);
  const noOrigin = new Request(SITE + "/api/google/refresh", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "XmlHttpRequest" }, body: JSON.stringify({ keep }) });
  assert.equal((await call(noOrigin, env, f)).http, 403);
  const noHeader = new Request(SITE + "/api/google/refresh", { method: "POST", headers: { "content-type": "application/json", origin: SITE }, body: JSON.stringify({ keep }) });
  assert.equal((await call(noHeader, env, f)).http, 403);
  assert.equal((await call(post("/api/google/refresh", `keep=${keep}`, { "content-type": "application/x-www-form-urlencoded" }), env, f)).http, 400);
  assert.equal((await call(post("/api/google/refresh", "{not json"), env, f)).http, 400);
  assert.equal((await call(post("/api/google/token", { code: "x".repeat(MAX_BODY), redirect_uri: SITE }), env, f)).http, 400);
  assert.equal((await call(new Request(SITE + "/api/google/refresh"), env, f)).http, 405);
  assert.equal((await call(new Request(SITE + "/api/google", { method: "POST" }), env, f)).http, 405);
  assert.equal((await call(post("/api/google/else", {}), env, f)).http, 404);
  // https only: the same host over http is not Yuzu's page
  assert.equal((await call(post("/api/google/refresh", { keep }, { origin: "http://yuzu.example" }), env, f)).http, 403);
  const plain = new Request("http://yuzu.example/api/google/refresh", { method: "POST", headers: { "content-type": "application/json", origin: "http://yuzu.example", "x-requested-with": "XmlHttpRequest" }, body: JSON.stringify({ keep }) });
  assert.equal((await call(plain, env, f)).http, 403);
  assert.equal((await call(post("/api/google/refresh", { keep }, { origin: "https://yuzu.example:8443" }), env, f)).http, 403);
  assert.equal((await call(post("/api/google/refresh", { keep }, { origin: "null" }), env, f)).http, 403);
  // a body that announces no length is still read no further than the limit
  const stream = new ReadableStream<Uint8Array>({ start(c) { const chunk = new TextEncoder().encode("x".repeat(4096)); for (let i = 0; i < 6; i++) c.enqueue(chunk); c.close(); } });
  const big = new Request(SITE + "/api/google/refresh", { method: "POST", headers: { "content-type": "application/json", origin: SITE, "x-requested-with": "XmlHttpRequest" }, body: stream, duplex: "half" } as RequestInit);
  assert.equal((await call(big, env, f)).http, 400);
  assert.equal(seen.length, 0);
  assert.equal((await call(post("/api/google/refresh", { keep }, { "sec-fetch-site": "same-origin" }), env, f)).j.status, "ok");
});

test("sign out: Google is told to end the grant the blob stands for", async () => {
  const keep = await lock(env, "rt-SECRET-1"); const seen: Seen[] = [];
  assert.deepEqual((await call(post("/api/google/revoke", { keep }), env, fakeGoogle(() => ({ status: 200, json: {} }), seen))).j, { status: "ok" });
  assert.equal(seen[0].url, REVOKE_URL); assert.deepEqual(seen[0].form, { token: "rt-SECRET-1" });
  assert.deepEqual((await call(post("/api/google/revoke", { keep: "k1.nonsense" }), env, fakeGoogle(() => granted, seen))).j, { status: "ok" });
  assert.equal(seen.length, 1);
});

// ---------------------------------------------------------------- the app's side
const TOKEN = "yuzu-google", KEEP = "yuzu-google-keep", READY = "yuzu-google-keep-ready";
const setToken = (access: string, msLeft: number) => { mem[TOKEN] = JSON.stringify({ access, expires: Date.now() + msLeft, email: "amro@example.com", scope: DRIVE }); };
type Hit = { url: string; headers: Record<string, string>; body: any };
/** A fake of the browser's fetch: the Worker's /api/google* and Google's APIs. */
function fakeNet(worker: (path: string, body: any) => unknown, googleApi: (h: Hit) => Response = () => new Response("{}", { status: 200 })) {
  const hits: Hit[] = [];
  (globalThis as any).fetch = async (url: any, init: RequestInit = {}) => {
    const h: Hit = { url: String(url), headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])), body: init.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return String(init.body); } })() : null };
    hits.push(h);
    if (h.url.startsWith("/api/google")) return new Response(JSON.stringify(worker(h.url, h.body)), { status: 200, headers: { "content-type": "application/json" } });
    return googleApi(h);
  };
  return hits;
}
const settle = () => new Promise((r) => setTimeout(r, 5));

test("when to renew: nothing kept → never; lapsed or within five minutes of the hour → now; otherwise five minutes before", () => {
  const now = 1_000_000_000;
  assert.deepEqual(G.renewPlan(null, false, now), { now: false, inMs: null });
  assert.deepEqual(G.renewPlan({ access: "a", expires: now - 1, scope: "" }, false, now), { now: false, inMs: null });
  assert.deepEqual(G.renewPlan(null, true, now), { now: true, inMs: 0 });
  assert.deepEqual(G.renewPlan({ access: "", expires: 0, scope: "" }, true, now), { now: true, inMs: 0 });
  assert.deepEqual(G.renewPlan({ access: "a", expires: now + G.RENEW_EARLY, scope: "" }, true, now), { now: true, inMs: 0 });
  assert.deepEqual(G.renewPlan({ access: "a", expires: now + 3600_000, scope: "" }, true, now), { now: false, inMs: 3600_000 - G.RENEW_EARLY });
});

test("whether the code flow is used follows the Worker's answer for this client, and the last answer stands when it can't be reached", async () => {
  for (const k of Object.keys(mem)) delete mem[k];
  assert.equal(G.keepOn(G.DEFAULT_CLIENT_ID), false, "never asked: the hourly flow, as in 2.1");
  fakeNet(() => ({ ready: true, client_id: G.DEFAULT_CLIENT_ID }));
  assert.equal(await G.checkKeep(), G.DEFAULT_CLIENT_ID); assert.equal(G.keepOn(G.DEFAULT_CLIENT_ID), true); assert.equal(G.keepOn("someone-else"), false); assert.equal(G.keepOn(""), false);
  assert.equal(mem[READY], G.DEFAULT_CLIENT_ID);
  (globalThis as any).fetch = async () => { throw new Error("offline"); };
  assert.equal(await G.checkKeep(), G.DEFAULT_CLIENT_ID);
  fakeNet(() => ({ ready: false, client_id: "" }));
  assert.equal(await G.checkKeep(), ""); assert.equal(G.keepOn(G.DEFAULT_CLIENT_ID), false); assert.equal(mem[READY], undefined);
});

test("a lapsed sign-in is renewed without a window, the store is told once, and calls made together share one request", async () => {
  for (const k of Object.keys(mem)) delete mem[k];
  let told = 0; G.onRenewed(() => { told++; });
  assert.equal(await G.renewSilently(), null, "nothing kept: nothing asked");
  setToken("old", -1000); mem[KEEP] = "k1.blob";
  const hits = fakeNet((path, body) => { assert.equal(path, "/api/google/refresh"); assert.deepEqual(body, { keep: "k1.blob" }); return { status: "ok", access_token: "fresh", expires_in: 3599, scope: DRIVE }; });
  const [a, b] = await Promise.all([G.renewSilently(), G.renewSilently()]);
  assert.equal(a?.access, "fresh"); assert.equal(b, a); assert.equal(hits.length, 1);
  assert.equal(hits[0].headers["x-requested-with"], "XmlHttpRequest"); assert.equal(hits[0].headers["content-type"], "application/json");
  assert.equal(G.tokenValid(), true); assert.equal(G.savedToken()?.email, "amro@example.com", "who is signed in is kept");
  assert.equal(told, 1);
  await G.renewSilently(); assert.equal(told, 1, "renewing a token that had not lapsed is nobody's news");
  assert.equal(G.keepsSignedIn(), true);
});

test("Google wants a new sign-in: the blob is forgotten and the tap applies again; a Worker that can't be reached changes nothing", async () => {
  for (const k of Object.keys(mem)) delete mem[k];
  setToken("old", -1000); mem[KEEP] = "k1.blob";
  (globalThis as any).fetch = async () => { throw new Error("offline"); };
  assert.equal(await G.renewSilently(), null); assert.equal(mem[KEEP], "k1.blob");
  const hits = fakeNet(() => ({ status: "signin", why: "invalid_grant" }), () => new Response("{}", { status: 401 }));
  assert.equal(await G.renewSilently(), null, "half a minute's pause after a failure"); assert.equal(hits.length, 0);
  // a real call that meets a 401 does not wait for the pause: it asks once more, and Google's "sign in again" ends the keeping
  await assert.rejects(() => G.gfetch("https://www.googleapis.com/drive/v3/about", {}, { access: "old", expires: Date.now() + 3600_000, scope: DRIVE }, 1), (e: any) => e instanceof G.GoogleError && e.auth);
  assert.equal(mem[KEEP], undefined, "forgotten"); assert.equal(G.keepsSignedIn(), false);
  assert.ok(hits.some((h) => h.url === "/api/google/refresh"));
});

test("a Drive call with a lapsed token renews first; a 401 renews once and repeats the call; without a blob everything is as before", async () => {
  for (const k of Object.keys(mem)) delete mem[k];
  setToken("old", -1000); mem[KEEP] = "k1.blob"; let n = 0;
  let hits = fakeNet(() => ({ status: "ok", access_token: "fresh" + ++n, expires_in: 3599, scope: DRIVE }), (h) => new Response("{}", { status: h.headers.authorization === "Bearer old" ? 401 : 200 }));
  await G.gfetch("https://www.googleapis.com/drive/v3/about", {}, { access: "old", expires: Date.now() + 3600_000, scope: DRIVE }, 1);
  assert.deepEqual(hits.map((h) => h.url.startsWith("/api") ? "renew" : h.headers.authorization), ["Bearer old", "renew", "Bearer fresh1"]);
  setToken("old", -1000);
  hits = fakeNet(() => ({ status: "ok", access_token: "fresh" + ++n, expires_in: 3599, scope: DRIVE }), (h) => new Response("{}", { status: 200 }));
  const r = await G.gfetch("https://www.googleapis.com/drive/v3/about");
  assert.equal(r.status, 200); assert.deepEqual(hits.map((h) => h.url.startsWith("/api") ? "renew" : h.headers.authorization), ["renew", "Bearer fresh2"]);
  // Google keeps refusing even the fresh token: one renewal, then the usual "needs a tap"
  hits = fakeNet(() => ({ status: "ok", access_token: "fresh" + ++n, expires_in: 3599, scope: DRIVE }), () => new Response("{}", { status: 401 }));
  await assert.rejects(() => G.gfetch("https://www.googleapis.com/drive/v3/about", {}, G.savedToken(), 1), (e: any) => e instanceof G.GoogleError && e.status === 401);
  assert.equal(hits.filter((h) => h.url.startsWith("/api")).length, 1);
  // no blob: exactly 2.1
  for (const k of Object.keys(mem)) delete mem[k];
  setToken("old", -1000);
  hits = fakeNet(() => { throw new Error("the Worker must not be asked"); }, () => new Response("{}", { status: 401 }));
  await assert.rejects(() => G.gfetch("https://www.googleapis.com/drive/v3/about", {}, G.savedToken(), 1), (e: any) => e instanceof G.GoogleError && e.auth);
  assert.equal(hits.length, 1); assert.equal(hits[0].headers.authorization, "Bearer old");
  assert.equal(G.savedToken()?.access, "", "the lapsed token is dropped, who is signed in is kept");
});

test("signing out forgets the blob and asks the Worker to end the grant", async () => {
  for (const k of Object.keys(mem)) delete mem[k];
  setToken("live", 3600_000); mem[KEEP] = "k1.blob";
  const hits = fakeNet(() => ({ status: "ok" }));
  G.signOut(); await settle();
  assert.equal(mem[KEEP], undefined); assert.equal(G.savedToken(), null);
  assert.deepEqual(hits.map((h) => [h.url, h.body]), [["/api/google/revoke", { keep: "k1.blob" }]]);
  const none = fakeNet(() => ({ status: "ok" })); G.signOut(); await settle(); assert.equal(none.length, 0, "nothing kept: the Worker is not asked");
});

// ---------------------------------------------------------------- 2.2 review fixes, the app's side
const BACK = "yuzu-google-back", EVENT = "yuzu-google-event";
const wipe = () => { for (const k of Object.keys(mem)) delete mem[k]; G.resetRenewState(); };
const never = () => new Promise<Response>(() => {});

test("a Worker that never answers: the renewal gives up after its time limit, keeps the blob, and the next ask returns at once", async () => {
  wipe(); setToken("old", -1000); mem[KEEP] = "k1.blob";
  const was = { ...G.WAIT }; G.WAIT.renew = 40; G.WAIT.renewInTap = 40;
  let asked = 0; let signal: unknown; (globalThis as any).fetch = (_u: any, init: RequestInit = {}) => { asked++; signal = init.signal; return never(); };
  const hold = setTimeout(() => {}, 5000); // keeps the test alive while the app's own (unref'd) clocks run
  try {
    const t0 = Date.now(); const [a, b] = await Promise.all([G.renewSilently(), G.renewSilently()]);
    assert.equal(a, null); assert.equal(b, null); assert.ok(Date.now() - t0 < 2000, "it settles"); assert.equal(asked, 1);
    assert.ok(signal instanceof AbortSignal, "the request itself is given the limit too");
    assert.equal(mem[KEEP], "k1.blob", "a slow Worker is 'not now', not 'sign in again'");
    const t1 = Date.now(); assert.equal(await G.renewSilently(), null); assert.ok(Date.now() - t1 < 50, "no second wait: the tap that follows can open Google's window"); assert.equal(asked, 1);
    // the ready check and a Drive call behind a hanging renewal end the same way
    const hang = (globalThis as any).fetch; fakeNet(() => ({ ready: true, client_id: G.DEFAULT_CLIENT_ID })); await G.checkKeep(); (globalThis as any).fetch = hang;
    G.WAIT.ready = 40; const t2 = Date.now(); assert.equal(await G.checkKeep(), G.DEFAULT_CLIENT_ID, "the last answer stands"); assert.ok(Date.now() - t2 < 2000);
    // a Drive call behind a hanging renewal is not held up for ever: it goes on with what it has (Google then says 401: "needs a tap")
    G.resetRenewState(); (globalThis as any).fetch = (u: any) => (String(u).startsWith("/api/") ? never() : Promise.resolve(new Response("{}", { status: 401 })));
    const t3 = Date.now(); await assert.rejects(() => G.gfetch("https://www.googleapis.com/drive/v3/about", {}, G.savedToken(), 1), (e: any) => e instanceof G.GoogleError && e.auth); assert.ok(Date.now() - t3 < 2000);
  } finally { clearTimeout(hold); Object.assign(G.WAIT, was); }
});

test("the Worker says off (the secret was taken out): the blob is forgotten, nothing asks again, and 'tap to sync' can show", async () => {
  wipe(); setToken("old", -1000); mem[KEEP] = "k1.blob"; mem[READY] = G.DEFAULT_CLIENT_ID;
  const hits = fakeNet(() => ({ status: "off" }));
  assert.equal(await G.renewSilently(), null); assert.equal(mem[KEEP], undefined); assert.equal(G.keepsSignedIn(), false); assert.equal(G.keepOn(G.DEFAULT_CLIENT_ID), false);
  for (let i = 0; i < 5; i++) await G.renewSilently();
  assert.equal(hits.length, 1, "one call, not one a minute");
  // the ready check finding the secret gone does the same
  wipe(); mem[KEEP] = "k1.blob"; mem[READY] = G.DEFAULT_CLIENT_ID; fakeNet(() => ({ ready: false, client_id: "" }));
  assert.equal(await G.checkKeep(), ""); assert.equal(mem[KEEP], undefined);
  // …and a Worker that can't be reached leaves the blob alone
  wipe(); mem[KEEP] = "k1.blob"; mem[READY] = G.DEFAULT_CLIENT_ID; (globalThis as any).fetch = async () => { throw new Error("offline"); };
  await G.checkKeep(); assert.equal(mem[KEEP], "k1.blob");
});

test("a token good for a minute or less is no renewal: nobody is told, nothing loops, and the pause applies", async () => {
  wipe(); setToken("old", -1000); mem[KEEP] = "k1.blob"; let told = 0; G.onRenewed(() => { told++; });
  const hits = fakeNet(() => ({ status: "ok", access_token: "brief", expires_in: 60, scope: DRIVE }));
  assert.equal(await G.renewSilently(), null); assert.equal(G.tokenValid(), false); assert.equal(G.savedToken()?.access, "old", "the useless token is not kept");
  assert.equal(told, 0); assert.equal(mem[KEEP], "k1.blob");
  for (let i = 0; i < 20; i++) await G.renewSilently();
  assert.equal(hits.length, 1);
});

test("the store hears whether a sync asked for the renewal itself (then no extra sync is needed)", async () => {
  wipe(); setToken("old", -1000); mem[KEEP] = "k1.blob"; const seen: boolean[] = []; G.onRenewed((_t, byCaller) => { seen.push(byCaller); });
  fakeNet(() => ({ status: "ok", access_token: "fresh", expires_in: 3599, scope: DRIVE }));
  await G.renewSilently(); assert.deepEqual(seen, [true]);
});

test("after failures the clock waits longer each time, up to a quarter of an hour", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 50].map(G.renewRetryMs), [60000, 120000, 240000, 480000, 900000, 900000, 900000]);
  assert.equal(G.renewRetryMs(0), 60000);
});

/** A pretend address bar. */
function at(search: string, hash = "") {
  const loc = { origin: "https://yuzu.example", pathname: "/", search, hash, href: "https://yuzu.example/" + search + hash };
  const moved: string[] = []; (globalThis as any).location = loc; (globalThis as any).history = { replaceState: (_s: unknown, _t: string, url: string) => { moved.push(url); loc.search = ""; loc.hash = ""; } };
  return moved;
}

test("back from Google's page with a code: only this device's own fresh sign-in is taken, and the Worker is told it was the page", async () => {
  wipe(); const hits = fakeNet(() => ({ status: "ok", access_token: "at-page", expires_in: 3599, scope: DRIVE, keep: "k1.new" }));
  // a sign-in left unfinished two hours ago, and some other link with ?code=&state=: nothing is touched
  mem[BACK] = JSON.stringify({ state: "s1", at: Date.now() - 2 * 3600_000, search: "", code: true, redirect: "https://yuzu.example/" });
  let moved = at("?code=4/0AbCdEfGhIjKlMnOp&state=s1");
  assert.equal(G.takeSignInReturn(), null); await settle();
  assert.deepEqual(moved, [], "the address is left as it is"); assert.equal(mem[BACK], undefined, "the stale sign-in is dropped"); assert.equal(hits.length, 0);
  // a fresh sign-in of ours, but the state in the address is someone else's: left alone, still pending
  mem[BACK] = JSON.stringify({ state: "s1", at: Date.now(), search: "?x=1", code: true, redirect: "https://yuzu.example/" });
  moved = at("?code=4/0AbCdEfGhIjKlMnOp&state=other");
  assert.equal(G.takeSignInReturn(), null); await settle();
  assert.deepEqual(moved, []); assert.ok(mem[BACK]); assert.equal(hits.length, 0);
  // ours: the code goes to the Worker once, as the page flow, with the address Google was given
  let got: any = null; G.onLateToken((t) => { got = t; });
  moved = at("?code=4/0AbCdEfGhIjKlMnOp&state=s1");
  assert.equal(G.takeSignInReturn(), null); await settle();
  assert.deepEqual(moved, ["/?x=1"], "the code is wiped from the address"); assert.equal(mem[BACK], undefined);
  assert.deepEqual(hits.map((h) => [h.url, h.body]), [["/api/google/token", { code: "4/0AbCdEfGhIjKlMnOp", flow: "page", redirect_uri: "https://yuzu.example/" }]]);
  assert.equal(mem[KEEP], "k1.new"); assert.equal(got?.access, "at-page"); assert.equal(JSON.parse(mem[EVENT]).what, "page: token");
});

test("a sign-in that brings nothing to keep ends an older kept one, keeps its note, and a failed swap is told to the store", async () => {
  wipe(); mem[KEEP] = "k1.OLD-ACCOUNT"; let fail = ""; G.onSignInFailed((m) => { fail = m; });
  fakeNet(() => ({ status: "nokeep", access_token: "at-b", expires_in: 3599, scope: DRIVE }));
  mem[BACK] = JSON.stringify({ state: "s2", at: Date.now(), search: "", code: true, redirect: "https://yuzu.example/" });
  at("?code=4/0AbCdEfGhIjKlMnOp&state=s2"); G.takeSignInReturn(); await settle();
  assert.equal(G.savedToken()?.access, "at-b"); assert.equal(mem[KEEP], undefined, "the other account's blob can't renew itself back in");
  assert.match(JSON.parse(mem[EVENT]).what, /nothing to keep/, "the note the README points to is not overwritten"); assert.equal(fail, "");
  // the Worker could not swap the code
  wipe(); fakeNet(() => ({ status: "error", why: "invalid_client" }));
  mem[BACK] = JSON.stringify({ state: "s3", at: Date.now(), search: "", code: true, redirect: "https://yuzu.example/" });
  at("?code=4/0AbCdEfGhIjKlMnOp&state=s3"); assert.equal(G.takeSignInReturn(), null); await settle();
  assert.match(fail, /didn't finish/); assert.match(JSON.parse(mem[EVENT]).what, /^page: Google sign-in didn't finish/); assert.equal(G.savedToken(), null);
  // too many sign-ins at once says so
  wipe(); fail = ""; fakeNet(() => ({ status: "error", why: "busy" }));
  mem[BACK] = JSON.stringify({ state: "s4", at: Date.now(), search: "", code: true, redirect: "https://yuzu.example/" });
  at("?code=4/0AbCdEfGhIjKlMnOp&state=s4"); G.takeSignInReturn(); await settle(); assert.match(fail, /Wait a minute/);
  // the hour-long page sign-in (no secret on the Worker) ends a kept one too, and works as in 2.1
  wipe(); mem[KEEP] = "k1.OLD-ACCOUNT"; const hits = fakeNet(() => { throw new Error("the Worker must not be asked"); });
  mem[BACK] = JSON.stringify({ state: "s5", at: Date.now(), search: "" });
  at("", "#access_token=at-hash&expires_in=3599&state=s5&scope=" + encodeURIComponent(DRIVE));
  assert.deepEqual(G.takeSignInReturn(), { ok: true }); assert.equal(G.savedToken()?.access, "at-hash"); assert.equal(mem[KEEP], undefined); assert.equal(hits.length, 0);
  delete (globalThis as any).location; delete (globalThis as any).history;
});
