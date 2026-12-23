// One Google sign-in for all the Citrus apps: the Worker's side (worker/suite.ts). Google faked, no network, no secret.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { suite, seal, unseal, resetSuiteLimits, APPS, ALL, COOKIE, MARK, HOST, LIMITS } from "../worker/suite.ts";
import { google, lock, KEEP_MAX_AGE, REVOKE_URL, type GoogleEnv } from "../worker/google.ts";

const HOME = `https://${HOST}`, ZEST = "https://zest.citrusgrove.dev", OPUS = "https://opus.citrusgrove.dev", CODE = "4/0AbCdEfGhIjKlMnOpQrStUvWxYz-_123", V = "v".repeat(64);
const A = "https://www.googleapis.com/auth/", env: GoogleEnv = { GOOGLE_CLIENT_SECRET: "test-client-secret" };
const AUD = "753489712404-ra7ahu34gjl305b4ss1765idmqg7am5s.apps.googleusercontent.com";
const idt = (o: object = {}) => `h.${Buffer.from(JSON.stringify({ aud: AUD, sub: "1", email: "me@example.com", ...o })).toString("base64url")}.s`;
type Form = Record<string, string>; let seen: { url: string; form: Form }[] = [];
type Ans = (f: Form, url: string) => { status: number; json: any };
const honest: Ans = (f, url) => (url === REVOKE_URL ? { status: 200, json: {} } : { status: 200, json: { access_token: "at-1", expires_in: 3599, scope: f.scope ?? ALL.join(" "), ...(f.code ? { refresh_token: "rt-SECRET", id_token: idt() } : {}) } });
const fake = (a: Ans) => async (url: string, init: RequestInit) => { const form = Object.fromEntries(new URLSearchParams(String(init.body))); seen.push({ url, form }); const r = a(form, url); return new Response(JSON.stringify(r.json), { status: r.status }); };
interface O { body?: unknown; cookie?: string; host?: string; site?: string; xrw?: boolean; method?: string }
const ask = async (path: string, origin: string, o: O = {}, a: Ans = honest, e = env) => {
  const method = o.method ?? "POST", req = new Request((o.host ?? HOME) + "/api/google/suite" + path, { method, headers: { "content-type": "application/json", ...(origin ? { origin } : {}), "sec-fetch-site": o.site ?? (origin === HOME ? "same-origin" : "same-site"), ...(o.xrw === false ? {} : { "x-requested-with": "x" }), ...(o.cookie ? { cookie: o.cookie } : {}) }, ...(method === "POST" ? { body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? {}) } : {}) });
  const r = await suite(req, e, new URL(req.url).pathname, fake(a)), t = await r.text(); return { http: r.status, j: t ? JSON.parse(t) : null, h: r.headers, set: r.headers.getSetCookie(), raw: t };
};
const K = { r: "rt-SECRET", t: Date.now(), id: "id-1", sub: "1", email: "me@example.com" };
const ck = async (k: Partial<typeof K> = {}, mark = k.id ?? K.id) => `${COOKIE}=${await seal(env, { ...K, ...k })}${mark ? `; ${MARK}=${mark}` : ""}`;
beforeEach(() => { resetSuiteLimits(); seen = []; });

test("start: the code goes to Google with the secret, the verifier and the app's own address; the lasting part only into the cookie", async () => {
  const r = await ask("/start", OPUS, { body: { code: CODE, verifier: V, redirect_uri: "https://evil.example/" } });
  assert.equal(r.j.status, "ok"); assert.equal(r.j.email, "me@example.com"); assert.ok(!r.raw.includes("rt-SECRET")); assert.ok(!r.raw.includes("s1."));
  assert.equal(seen[0].form.redirect_uri, OPUS + "/"); assert.equal(seen[0].form.code_verifier, V); assert.equal(seen[0].form.client_secret, "test-client-secret");
  const [c, m] = r.set; for (const a of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/;"]) assert.ok(c.includes(a), a); assert.ok(c.startsWith("__Host-suite=s1.") && !/domain=/i.test(c)); assert.ok(!c.includes("rt-SECRET"));
  assert.ok(m.startsWith("citrus_on=") && m.includes("Domain=citrusgrove.dev") && m.includes("Secure")); const k = await unseal(env, c.split(";")[0].slice(COOKIE.length + 1)); assert.equal(k!.r, "rt-SECRET"); assert.equal(m.split(/[=;]/)[1], k!.id);
  assert.equal(r.h.get("access-control-allow-origin"), OPUS); assert.equal(r.h.get("cache-control"), "no-store");
});
test("each app gets its own part; no answer carries the lasting token", async () => {
  const cookie = await ck(); for (const [o, scopes] of Object.entries(APPS)) { const r = await ask("", o, { cookie }); assert.equal(r.j.status, "ok", o); assert.equal(r.j.scope, scopes.join(" ")); assert.ok(!r.raw.includes("rt-")); assert.equal(r.h.get("access-control-allow-origin"), o); }
  assert.ok(!APPS[ZEST].includes(A + "calendar"));
});
test("a token for something nobody asked for is thrown away; too little too", async () => {
  const cookie = await ck(); for (const scope of [ALL.join(" ") + " " + A + "gmail.readonly", A + "drive", "", A + "userinfo.email"]) assert.deepEqual((await ask("", ZEST, { cookie }, () => ({ status: 200, json: { access_token: "x", scope } }))).j, { status: "signin", why: "scope" }, scope);
  assert.equal((await ask("", ZEST, { cookie }, () => ({ status: 200, json: { access_token: "x", scope: ALL.join(" ") } }))).j.status, "ok", "the whole sign-in is fine");
});
test("strangers: refused, no CORS header, Google not asked", async () => {
  const cookie = await ck();
  for (const p of ["", "/start", "/end"]) for (const o of ["https://evil.example", "http://zest.citrusgrove.dev", "https://zest.citrusgrove.dev.evil.example", "https://new.citrusgrove.dev", "https://citrusgrove.dev", "https://zest.citrusgrove.dev:8443", "https://ZEST.citrusgrove.dev", "https://zest.citrusgrove.dev/", "null", "constructor", "__proto__", ""]) { const r = await ask(p, o, { cookie, body: { code: CODE, verifier: V, id: "id-1" } }); assert.equal(r.http, 403, p + o); assert.equal(r.h.get("access-control-allow-origin"), null); assert.equal(r.set.length, 0); }
  for (const x of [{ xrw: false }, { site: "cross-site" }, { site: "none" }, { host: "https://yuzu.someone.workers.dev" }, { host: "http://yuzu.citrusgrove.dev" }]) assert.equal((await ask("", ZEST, { cookie, ...x })).http, 403, JSON.stringify(x));
  for (const m of ["GET", "PUT", "DELETE"]) assert.equal((await ask("", ZEST, { cookie, method: m })).http, 405); assert.equal((await ask("/other", ZEST, { cookie })).http, 404); assert.equal(seen.length, 0);
  const pre = await ask("/start", ZEST, { method: "OPTIONS" }); assert.equal(pre.http, 204); assert.equal(pre.h.get("access-control-allow-origin"), ZEST); assert.equal((await ask("/start", "https://evil.example", { method: "OPTIONS" })).h.get("access-control-allow-origin"), null);
});
test("planted, copied and changed cookies", async () => {
  const good = await ck(); const twice = await ask("", ZEST, { cookie: `${await ck({ r: "rt-THEIRS" })}; ${good}` }); assert.equal(twice.j.why, "twice"); assert.ok(twice.set.every((c) => c.includes("Max-Age=0")));
  const own = await ask("", ZEST, { cookie: `${COOKIE}=${await lock(env, "rt-FROM-YUZU-PAGE")}; ${MARK}=id-1` }); assert.equal(own.j.why, "changed", "Yuzu's own blob, which its page can read, does not open here");
  assert.equal((await ask("", ZEST, { cookie: good.replace("s1.", "s1.A") })).j.why, "changed"); assert.equal((await ask("", ZEST, { cookie: good }, honest, { GOOGLE_CLIENT_SECRET: "another" })).j.why, "changed"); assert.equal(seen.length, 0);
});
test("without its marker the cookie opens nothing, and stays so that the sign-out can be finished", async () => {
  const bare = await ck({}, ""); for (const cookie of [bare, `${bare}; ${MARK}=id-2`, `${bare}; ${MARK}=`]) { const r = await ask("", ZEST, { cookie }); assert.deepEqual(r.j, { status: "signin", why: "ended" }); assert.equal(r.set.length, 0); } assert.equal(seen.length, 0);
  const e = await ask("/end", OPUS, { cookie: bare, body: { id: "id-1" } }); assert.equal(e.j.status, "ok"); assert.ok(e.set.every((c) => c.includes("Max-Age=0"))); assert.deepEqual(seen.map((s) => [s.url, s.form.token]), [[REVOKE_URL, "rt-SECRET"]]);
});
test("sign out: a late one leaves a newer sign-in alone; Google away means asked again", async () => {
  const cookie = await ck(); const late = await ask("/end", OPUS, { cookie, body: { id: "id-0" } }); assert.equal(late.j.why, "newer"); assert.equal(late.set.length, 0); assert.equal(seen.length, 0);
  const away = await ask("/end", OPUS, { cookie, body: { id: "id-1" } }, () => ({ status: 503, json: {} })); assert.equal(away.http, 502); assert.equal(away.set.length, 0);
  assert.equal((await ask("/end", OPUS, { cookie, body: { id: "id-1" } }, () => ({ status: 400, json: { error: "invalid_token" } }))).j.status, "ok", "already ended at Google"); assert.equal((await ask("/end", OPUS, { body: { id: "x" } })).j.status, "ok", "nothing there");
});
test("an app can't move the others to another account", async () => {
  const other: Ans = (f) => ({ status: 200, json: { access_token: "at-2", scope: ALL.join(" "), refresh_token: "rt-THEIRS", id_token: idt({ sub: "2", email: "other@example.com" }) } });
  const r = await ask("/start", ZEST, { cookie: await ck(), body: { code: CODE, verifier: V } }, other); assert.equal(r.j.status, "hour"); assert.equal(r.j.why, "account"); assert.equal(r.set.length, 0);
  const x = await ask("/start", ZEST, { body: { code: CODE, verifier: V, expect: "Me@Example.com " } }, other); assert.deepEqual(x.j, { status: "other", email: "other@example.com" }); assert.equal(x.set.length, 0);
  assert.equal((await ask("/start", ZEST, { body: { code: CODE, verifier: V, expect: "OTHER@example.com" } }, other)).set.length, 2);
  for (const id_token of [idt({ aud: "someone-else" }), "x", undefined]) { const n = await ask("/start", ZEST, { body: { code: CODE, verifier: V } }, () => ({ status: 200, json: { access_token: "a", scope: ALL.join(" "), refresh_token: "rt", id_token } })); assert.equal(n.j.status, "hour"); assert.equal(n.set.length, 0, "nobody known: not kept"); }
});
test("ended at Google or too old: cleared; a hiccup: kept", async () => {
  const cookie = await ck(); const g = await ask("", ZEST, { cookie }, () => ({ status: 400, json: { error: "invalid_grant" } })); assert.equal(g.j.why, "invalid_grant"); assert.equal(g.set.length, 0, "a newer sign-in from another window stays");
  assert.equal((await ask("", ZEST, { cookie: await ck({ t: Date.now() - KEEP_MAX_AGE - 1000 }) })).j.why, "old"); assert.equal((await ask("", ZEST, { cookie: await ck({ t: Date.now() + 9e8 }) })).j.why, "old");
  const h = await ask("", ZEST, { cookie }, () => ({ status: 500, json: {} })); assert.equal(h.j.status, "error"); assert.equal(h.set.length, 0);
});
test("a new lasting token from Google is kept under the same sign-in", async () => {
  const r = await ask("", ZEST, { cookie: await ck() }, (f) => ({ status: 200, json: { access_token: "a", scope: f.scope, refresh_token: "rt-NEXT" } })); const k = await unseal(env, r.set[0].split(";")[0].slice(COOKIE.length + 1)); assert.equal(k!.r, "rt-NEXT"); assert.equal(k!.id, "id-1"); assert.equal(k!.t, K.t); assert.ok(!r.raw.includes("rt-"));
});
test("too little and too much are told apart at the sign-in", async () => {
  const say = async (scope: string) => (await ask("/start", OPUS, { body: { code: CODE, verifier: V } }, () => ({ status: 200, json: { access_token: "a", scope, refresh_token: "r", id_token: idt() } }))).j; assert.deepEqual(await say(A + "drive"), { status: "scope", why: "less" }); assert.deepEqual(await say(ALL.join(" ") + " " + A + "contacts"), { status: "scope", why: "more" });
});
test("nonsense never reaches Google; limits; off without the secret", async () => {
  for (const body of ["", "[]", "{", { code: 5, verifier: V }, { code: "short", verifier: V }, { code: CODE + "\n&x=1", verifier: V }, { code: CODE }, { code: CODE, verifier: "short" }, "x".repeat(9000)]) assert.equal((await ask("/start", ZEST, { body })).http, 400); assert.equal(seen.length, 0);
  for (let i = 0; i < LIMITS.start; i++) await ask("/start", ZEST, { body: { code: CODE, verifier: V } }); assert.equal((await ask("/start", ZEST, { body: { code: CODE, verifier: V } })).http, 429); assert.equal((await ask("", ZEST, { cookie: await ck() })).j.status, "ok");
  assert.deepEqual((await ask("", ZEST, {}, honest, {})).j, { status: "off" });
});
test("the ready question can ask Google whether the secret is right, without a sign-in", async () => {
  const say = async (error: string) => (await (await google(new Request(HOME + "/api/google?check=1"), env, "/api/google", fake(() => ({ status: 400, json: { error } })))).json()) as any;
  assert.equal((await say("temporarily")).secret, "unknown"); assert.equal((await say("invalid_grant")).secret, "ok"); const n = seen.length; assert.equal((await say("invalid_client")).secret, "ok", "remembered for ten minutes"); assert.equal(seen.length, n);
});

test("token: Google won't narrow the key? It is asked again without the list, once", async () => {
  for (const no of ["invalid_scope", "invalid_request"]) { seen = [];
    const r = await ask("", ZEST, { cookie: await ck(), body: {} }, (f) => (f.scope ? { status: 400, json: { error: no } } : { status: 200, json: { access_token: "at-2", expires_in: 3599, scope: ALL.join(" ") } }));
    assert.equal(r.j.status, "ok", no); assert.equal(r.j.access_token, "at-2"); assert.equal(seen.length, 2); }
  seen = []; const r = await ask("", ZEST, { cookie: await ck(), body: {} }, () => ({ status: 400, json: { error: "invalid_grant" } })); assert.equal(r.j.why, "invalid_grant"); assert.equal(seen.length, 1);
});

test("Dragonfruit only ever gets a key to its own files", async () => {
  const D = "https://dragonfruit.citrusgrove.dev", all = (f: Form) => ({ status: 200, json: { access_token: "at-3", expires_in: 3599, scope: f.scope && !f.wide ? f.scope : ALL.join(" ") } });
  let r = await ask("", D, { cookie: await ck(), body: {} }, all); assert.equal(r.j.status, "ok"); assert.equal(seen[0].form.scope, `${A}drive.file ${A}userinfo.email`); assert.ok(!/auth\/drive( |$)|calendar/.test(r.j.scope));
  r = await ask("", D, { cookie: await ck(), body: {} }, () => ({ status: 200, json: { access_token: "at-WIDE", expires_in: 3599, scope: ALL.join(" ") } })); assert.equal(r.j.status, "signin"); assert.ok(!r.raw.includes("at-WIDE"));
});
