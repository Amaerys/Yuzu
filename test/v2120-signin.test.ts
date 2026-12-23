// 2.12: the family's sign-in in Yuzu, with Yuzu's own earlier sign-in kept as the way back until the new one has finished here once.
// Google and the Worker are faked; no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const box = new Map<string, string>(), asked: { url: string }[] = []; let cookie = "", answer: any = { status: "signin", why: "none" }, left = "", frames = 0;
const heard: Record<string, ((e: any) => void)[]> = {};
const place = { hostname: "yuzu.citrusgrove.dev", origin: "https://yuzu.citrusgrove.dev", pathname: "/", search: "", hash: "", assign: (u: string) => { left = u; } };
const set = (k: string, v: unknown) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
set("localStorage", { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => { box.set(k, String(v)); }, removeItem: (k: string) => { box.delete(k); } });
set("location", place); set("window", globalThis); set("parent", globalThis);
set("addEventListener", (t: string, f: (e: any) => void) => { (heard[t] ??= []).push(f); }); set("removeEventListener", (t: string, f: (e: any) => void) => { heard[t] = (heard[t] ?? []).filter((x) => x !== f); });
set("history", { replaceState: (_: unknown, __: string, u: string) => { const x = new URL(u, place.origin); place.search = x.search; place.hash = x.hash; } });
set("document", { get cookie() { return cookie; }, set cookie(c: string) { const v = c.split(";")[0]; cookie = v.endsWith("=") ? "" : v; }, visibilityState: "visible", addEventListener() {}, createElement: () => { frames++; return { addEventListener() {}, remove() {}, setAttribute() {} }; }, body: { append() {} } });
set("navigator", { onLine: true });
set("fetch", async (url: string) => { asked.push({ url: String(url) }); return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } }); });
const G = await import("../src/lib/google"), Q = await import("../src/lib/quiet.js");
const KEY = { status: "ok", access_token: "at-1", expires_in: 3599, scope: G.SCOPE, email: "me@example.com" };
const ID = G.DEFAULT_CLIENT_ID, tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
beforeEach(async () => { for (const f of heard.pageshow ?? []) f({ persisted: true }); await tick(5); /* the tap of the test before is over */ box.clear(); asked.length = 0; cookie = ""; left = ""; frames = 0; place.search = place.hash = ""; answer = { status: "signin", why: "none" }; for (const k of Object.keys(heard)) delete heard[k]; G.resetRenewState(); Q.quietReset(); });
/** A tap that leaves for Google; → the state it left with. */
async function leave() { const p = G.signIn(ID); p.catch(() => {}); await tick(); assert.match(left, /^https:\/\/accounts\.google\.com\//); return { p, state: new URL(left).searchParams.get("state")! }; }

test("a first tap goes the family's way", async () => {
  assert.equal(G.familySignIn(ID), true); assert.equal(G.earlierWay(), false); assert.equal(G.sharedProved(), false);
  const { state } = await leave(); assert.ok(state.length > 10); assert.equal(JSON.parse(box.get("citrus.signin.back")!).state, state);
});

test("Google's screen was left with the back button: said in a sentence, and the next taps use Yuzu's own sign-in", async () => {
  const { p } = await leave(); for (const f of heard.pageshow ?? []) f({ persisted: true });
  await assert.rejects(p, (e: any) => /closed before it finished/.test(e.message) && /earlier sign-in/.test(e.message) && e.auth === true);
  assert.equal(G.earlierWay(), true); assert.equal(G.familySignIn(ID), false, "the tap is Yuzu's own again");
  assert.equal(G.earlierWay(Date.now() + 25 * 3600000), false, "for a day, then the family's way is tried again");
});

test("the page came back without an answer (Google did not know the address): seen at the start, once for each try", async () => {
  const { state } = await leave(); assert.equal(G.earlierWay(), false);
  assert.equal(G.takeSignInReturn(), null); assert.equal(G.earlierWay(), true); assert.equal(G.familySignIn(ID), false);
  // a day later the same old try does not switch it on again
  box.set("yuzu-signin-earlier", JSON.stringify({ at: Date.now() - 26 * 3600000, state })); assert.equal(G.earlierWay(), false);
  assert.equal(G.takeSignInReturn(), null); assert.equal(G.earlierWay(), false); assert.equal(G.familySignIn(ID), true);
});

test("Google answered no: the earlier way, and the sentence says so", async () => {
  const { state } = await leave(); place.search = `?error=server_error&state=${state}`;
  const said = new Promise<string>((r) => G.onSignInFailed(r)); assert.equal(G.takeSignInReturn(), null);
  assert.match(await said, /earlier sign-in/); assert.equal(G.earlierWay(), true); assert.equal(place.search, "", "the answer is off the address");
});

test("it finished once: proved, and from then on a stumble never switches back", async () => {
  const first = await leave(); place.search = `?code=4/abcdefghijklmnop&state=${first.state}`; answer = KEY;
  const got = new Promise<any>((r) => G.onLateToken(r)); assert.equal(G.takeSignInReturn(), null); assert.equal((await got).access, "at-1");
  assert.equal(G.sharedProved(), true); assert.equal(G.earlierWay(), false);
  for (const f of heard.pageshow ?? []) f({ persisted: true }); await tick(5); // (in a browser the page had left; here the first tap is ended by hand)
  answer = { status: "signin", why: "none" }; left = ""; const again = await leave(); for (const f of heard.pageshow ?? []) f({ persisted: true });
  await assert.rejects(again.p, (e: any) => !/earlier sign-in/.test(e.message)); assert.equal(G.earlierWay(), false); assert.equal(G.familySignIn(ID), true);
});

test("offline is no reason to switch", async () => {
  set("navigator", { onLine: false }); await assert.rejects(G.signIn(ID), (e: any) => /offline/i.test(e.message) && !/earlier sign-in/.test(e.message)); set("navigator", { onLine: true });
  assert.equal(G.earlierWay(), false);
});

test("the earlier way does not stop the shared sign-in from renewing the hour, and never opens Google's hidden frame", async () => {
  box.set("yuzu-signin-earlier", JSON.stringify({ at: Date.now(), state: "s" })); box.set("yuzu-google", JSON.stringify({ access: "old", expires: 1, email: "me@example.com", scope: G.SCOPE }));
  cookie = "citrus_on=id1"; answer = KEY; assert.equal((await G.renewSilently())!.access, "at-1"); assert.ok(asked.every((a) => a.url.endsWith("/api/google/suite")));
  G.resetRenewState(); Q.quietReset(); box.set("yuzu-google", JSON.stringify({ access: "old", expires: 1, email: "me@example.com", scope: G.SCOPE }));
  cookie = "citrus_on=id1"; answer = { status: "error", why: "busy" }; assert.equal(await G.renewSilently(), null); assert.equal(frames, 0, "no frame");
});

test("a client id of his own, or another address, never takes the family's way", () => {
  assert.equal(G.familySignIn("x.apps.googleusercontent.com"), false);
  place.hostname = "localhost"; assert.equal(G.familySignIn(ID), false); place.hostname = "yuzu.citrusgrove.dev";
});
