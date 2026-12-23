// One sign-in for all the Citrus apps, Yuzu's own side (src/lib/quiet.js, google.ts). Google and the Worker faked, no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const box = new Map<string, string>(), asked: { url: string; body: any }[] = []; let cookie = "", answer: any = { status: "signin", why: "none" }, left = "";
const place = { hostname: "yuzu.citrusgrove.dev", origin: "https://yuzu.citrusgrove.dev", pathname: "/", search: "", hash: "", assign: (u: string) => { left = u; } };
const set = (k: string, v: unknown) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
set("localStorage", { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => { box.set(k, String(v)); }, removeItem: (k: string) => { box.delete(k); } });
set("location", place); set("window", globalThis); set("parent", globalThis); set("addEventListener", () => {}); set("removeEventListener", () => {});
set("history", { replaceState: (_: unknown, __: string, u: string) => { const x = new URL(u, place.origin); place.search = x.search; place.hash = x.hash; } });
set("document", { get cookie() { return cookie; }, set cookie(c: string) { const v = c.split(";")[0]; cookie = v.endsWith("=") ? "" : v; }, visibilityState: "visible", addEventListener() {}, createElement: () => ({ addEventListener() {}, remove() {}, setAttribute() {} }), body: { append() {} } });
set("navigator", { onLine: true });
set("fetch", async (url: string, o: any) => { asked.push({ url: String(url), body: o?.body }); return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } }); });
const G = await import("../src/lib/google"), Q = await import("../src/lib/quiet.js");
const KEY = { status: "ok", access_token: "at-1", expires_in: 3599, scope: G.SCOPE, email: "me@example.com" };
beforeEach(() => { box.clear(); asked.length = 0; cookie = ""; left = ""; place.search = place.hash = ""; answer = { status: "signin", why: "none" }; G.resetRenewState(); Q.quietReset(); });

test("another app is signed in on this device: a tap connects at once", async () => {
  answer = KEY; const t = await G.signIn(G.DEFAULT_CLIENT_ID); assert.equal(t.access, "at-1"); assert.equal(G.savedToken()!.email, "me@example.com"); assert.equal(left, ""); assert.ok(G.tokenValid());
});
test("the hour is over: renewed by itself while the shared sign-in is there, and only then", async () => {
  box.set("yuzu-google", JSON.stringify({ access: "old", expires: 1, email: "me@example.com", scope: G.SCOPE })); assert.equal(G.keepsSignedIn(), false); assert.equal(await G.renewSilently(), null); assert.equal(asked.length, 0);
  cookie = "citrus_on=id1"; answer = KEY; assert.equal(G.keepsSignedIn(), true); assert.equal((await G.renewSilently())!.access, "at-1"); assert.ok(G.tokenValid());
});
test("its own older kept sign-in still renews, and Sign out ends both", async () => {
  box.set("yuzu-google", JSON.stringify({ access: "old", expires: 1, email: "me@example.com", scope: G.SCOPE })); box.set("yuzu-google-keep", "k1.x"); cookie = "citrus_on=id1"; answer = KEY; await G.renewSilently(); assert.ok(asked[0].url.endsWith("/refresh"));
  G.signOut(); assert.equal(G.savedToken(), null); assert.equal(G.keepBlob(), null); await new Promise((r) => setTimeout(r, 20)); assert.ok(asked.some((x) => x.url.endsWith("/suite/end"))); assert.ok(asked.some((x) => x.url.endsWith("/revoke")));
});
test("an answer for somebody else is not touched by the shared part", () => { place.search = "?do=quiz"; assert.equal(G.takeSignInReturn(), null); assert.equal(place.search, "?do=quiz"); });
test("a client id of his own keeps the old way", () => { assert.equal(G.familySignIn("x.apps.googleusercontent.com"), false); });
test("nobody is: Google's page for all the apps, and back with the answer", async () => {
  G.signIn(G.DEFAULT_CLIENT_ID).catch(() => {}); await new Promise((r) => setTimeout(r, 50)); const q = new URL(left).searchParams; assert.equal(q.get("response_type"), "code"); assert.equal(q.get("access_type"), "offline"); assert.match(q.get("scope")!, /calendar/); assert.equal(q.get("redirect_uri"), "https://yuzu.citrusgrove.dev/");
  place.search = `?code=4/abc&state=${q.get("state")}`; answer = { ...KEY, access_token: "at-2" }; const heard = new Promise<any>((r) => G.onLateToken(r)); assert.equal(G.takeSignInReturn(), null); assert.equal(place.search, ""); assert.equal((await heard).access, "at-2"); assert.ok(asked.some((x) => x.url.endsWith("/suite/start")));
});
