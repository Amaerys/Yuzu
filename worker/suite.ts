// One Google sign-in for all the Citrus apps (exact https origins in APPS below). Sign in once in any of them; the others,
// and that one an hour later, get their next hour's token from here without a window or a tap.
//
// How it goes
//   An app sends the whole page to Google (authorization code, PKCE, offline access, a random state) with its OWN address as
//   the return address, and posts the code it comes back with to /api/google/suite/start. This code adds the client secret,
//   swaps it at Google, and locks the refresh token (AES-GCM, a key derived from the secret) into a cookie. Afterwards
//   /api/google/suite answers with a token for one hour.
// What is stored where
//   Nothing on the server, nothing logged. The locked refresh token is only in `__Host-suite`: HttpOnly (no script can read it),
//   Secure, SameSite=Strict, sent to this address alone. A browser refuses a copy set by another subdomain; a request that
//   carries the name twice is refused here. No page ever sees the refresh token or the locked cookie.
//   `citrus_on` is a plain marker for the apps ("there is a shared sign-in"), holding a random id that is also inside the
//   locked cookie. Both must be there and agree. So an app can end the sign-in on this device at once, also offline, by changing
//   the marker to "out.<id>"; /end then finishes it at Google, asked by whichever app is opened next, until it answers.
// Who may ask
//   The Origin must be on the list, plus a header that forces the browser's preflight question, which only the list passes.
//   Each app gets the scopes it needs (that limits accidents, not an attacker inside an app). By itself an app does not move the
//   others to another Google account; one that has been broken into could (end the sign-in, then start one with its own code), so
//   every app also compares the address in the answer with the one it already belongs to.
//   What a listed app can do with this: get an hour's token at any time while the sign-in lives. So a retired app leaves the
//   list in the same release, no abandoned subdomain stays up, and no page that runs strangers' code may ever be put on it.
import { CODE, GOOGLE_WAIT, KEEP_MAX_AGE, REVOKE_URL, askGoogle, b64u, body, clientId, json, unb64u, type Fetcher, type GoogleEnv } from "./google";

export const HOST = "yuzu.citrusgrove.dev", DOMAIN = "citrusgrove.dev";
export const COOKIE = "__Host-suite", MARK = "citrus_on";
const A = "https://www.googleapis.com/auth/";
const DRIVE = A + "drive", FILE = A + "drive.file", HIDDEN = A + "drive.appdata", CALENDAR = A + "calendar", EMAIL = A + "userinfo.email";
/** What Google is asked for at the one sign-in: together, what the apps need. Google may also name these its own way. */
export const ALL = ["openid", EMAIL, DRIVE, FILE, HIDDEN, CALENDAR];
/** Holds notes about patients: it never gets a key that opens more than its own files, not even when Google would give one. */
const NARROW = `https://dragonfruit.${DOMAIN}`;
const HARMLESS = new Set([...ALL, "email", "profile", A + "userinfo.profile"]);
/** The apps, each with the scopes it needs to work (and is given). */
export const APPS: Record<string, string[]> = Object.fromEntries(([
  ...["opus", "citrus", "sudachi", "broom", "vehicular", "sinset"].map((n) => [n, [DRIVE, CALENDAR, EMAIL]]),
  ...["zest", "mylibrary", "lime", "yuzu"].map((n) => [n, [DRIVE, EMAIL]]),
  ["sinus", [DRIVE, HIDDEN, EMAIL]],
  ["dragonfruit", [FILE, EMAIL]],
] as [string, string[]][]).map(([n, s]) => [`https://${n}.${DOMAIN}`, s]));

export type SuiteStatus = "ok" | "hour" | "signin" | "other" | "scope" | "off" | "bad" | "error";
export interface SuiteAnswer { status: SuiteStatus; access_token?: string; expires_in?: number; scope?: string; email?: string; why?: string }
/** What the cookie holds: the refresh token, when it was issued, the marker's id, and whose Google account it is. */
interface Kept { r: string; t: number; id: string; sub: string; email: string }

/** Per isolate, per minute. An app renews about once an hour. */
export const LIMITS = { start: 20, token: 240, end: 40 };
const calls: Record<string, number[]> = {};
function tooMany(kind: keyof typeof LIMITS, now = Date.now()): boolean {
  const a = (calls[kind] = (calls[kind] ?? []).filter((t) => now - t < 60000));
  if (a.length >= LIMITS[kind]) return true;
  a.push(now); return false;
}
export function resetSuiteLimits() { for (const k of Object.keys(calls)) delete calls[k]; }

export const enc = new TextEncoder(), dec = new TextDecoder(); const V = "s1.";
/** Its own key, so a blob of Yuzu's own sign-in (which Yuzu's page can read) never opens here. */
async function key(env: GoogleEnv): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(env.GOOGLE_KEEP_KEY || env.GOOGLE_CLIENT_SECRET || ""), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("citrus-suite-v1"), info: enc.encode(clientId(env)) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** The same kind of lock for a neighbour (guest.ts), with its own mark and key: a blob of one never opens as the other. */
export function sealer(mark: string, salt: string) {
  const k = async (env: GoogleEnv) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode(salt), info: enc.encode(clientId(env)) }, await crypto.subtle.importKey("raw", enc.encode(env.GOOGLE_KEEP_KEY || env.GOOGLE_CLIENT_SECRET || ""), "HKDF", false, ["deriveKey"]), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const ad = (env: GoogleEnv) => enc.encode(mark + clientId(env));
  return {
    async seal(env: GoogleEnv, v: unknown): Promise<string> { const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: ad(env) }, await k(env), enc.encode(JSON.stringify(v)))), all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12); return mark + b64u(all); },
    async open(env: GoogleEnv, blob: string): Promise<unknown> { if (!blob.startsWith(mark) || blob.length > 3800) return null; try { const all = unb64u(blob.slice(mark.length)); if (all.length < 29) return null; return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: ad(env) }, await k(env), all.slice(12)))); } catch { return null; } },
  };
}
export async function seal(env: GoogleEnv, k: Kept): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(V + clientId(env)) }, await key(env), enc.encode(JSON.stringify(k))));
  const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12); return V + b64u(all);
}
export async function unseal(env: GoogleEnv, blob: string): Promise<Kept | null> {
  if (!blob.startsWith(V) || blob.length > 3800) return null;
  try {
    const all = unb64u(blob.slice(V.length)); if (all.length < 12 + 17) return null;
    const j = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: enc.encode(V + clientId(env)) }, await key(env), all.slice(12))));
    return typeof j?.r === "string" && j.r && typeof j.id === "string" && j.id && typeof j.sub === "string" && j.sub && Number.isFinite(j.t) ? { r: j.r, t: j.t, id: j.id, sub: j.sub, email: typeof j.email === "string" ? j.email : "" } : null;
  } catch { return null; }
}

// ── cookies
const SEC = KEEP_MAX_AGE / 1000;
const setBoth = (blob: string, id: string) => [`${COOKIE}=${blob}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SEC}`, `${MARK}=${id}; Domain=${DOMAIN}; Path=/; Secure; SameSite=Lax; Max-Age=${SEC}`];
const DROP = [`${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`, `${MARK}=; Domain=${DOMAIN}; Path=/; Secure; SameSite=Lax; Max-Age=0`];
const named = (req: Request, name: string) => (req.headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c.startsWith(name + "=")).map((c) => c.slice(name.length + 1));
/** The shared sign-in of this browser. `why` says what was wrong with it; `dead`: it can never work again, so clear it. */
export async function kept(req: Request, env: GoogleEnv): Promise<{ k: Kept | null; why: string; dead: boolean }> {
  const all = named(req, COOKIE);
  if (!all.length) return { k: null, why: "none", dead: false };
  if (all.length > 1) return { k: null, why: "twice", dead: true };
  const k = await unseal(env, all[0]);
  if (!k) return { k: null, why: "changed", dead: true };
  if (Date.now() - k.t > KEEP_MAX_AGE || k.t > Date.now() + 86400000) return { k: null, why: "old", dead: true };
  if (!named(req, MARK).includes(k.id)) return { k: null, why: "ended", dead: false };   // an app signed out here, perhaps without a connection. The cookie stays, so that /end can still tell Google
  return { k, why: "", dead: false };
}

// ── answers
function out(app: string, a: SuiteAnswer, status = 200, cookies: string[] = []): Response {
  const r = json(a, status), h = new Headers(r.headers);
  if (app) { h.set("access-control-allow-origin", app); h.set("access-control-allow-credentials", "true"); }
  h.append("vary", "Origin"); for (const c of cookies) h.append("set-cookie", c);
  return new Response(r.body, { status, headers: h });
}
/** The asking app's origin when it is on the list and this really is the suite's own address, else "". */
export function appOf(req: Request): string {
  const o = req.headers.get("origin") ?? ""; if (!Object.hasOwn(APPS, o)) return "";
  try { const u = new URL(req.url); if (u.protocol !== "https:" || u.host !== HOST) return ""; } catch { return ""; }
  const site = req.headers.get("sec-fetch-site"); return site && site !== "same-site" && site !== "same-origin" ? "" : o;
}
const words = (s: unknown) => String(s ?? "").split(/\s+/).filter(Boolean);
/** Enough for this app, and nothing that was never asked for. (Google may answer with the whole sign-in instead of the app's part.) */
export const enough = (scope: unknown, app: string) => { const got = words(scope); return got.every((x) => HARMLESS.has(x) && !(app === NARROW && /auth\/(drive|drive\.appdata|calendar)$/.test(x))) && APPS[app].every((x) => got.includes(x) || (x === EMAIL && got.includes("email"))); };
export const whyOf = (j: any) => (typeof j?.error === "string" ? j.error.replace(/[^\w.-]/g, "").slice(0, 60) : "");
/** Whose account: from the id_token that came straight from Google over TLS in this very answer (so its signature needs no check). */
function whose(idToken: unknown, env: GoogleEnv): { sub: string; email: string } | null {
  try { const j = JSON.parse(dec.decode(unb64u(String(idToken).split(".")[1]))); return j.aud === clientId(env) && typeof j.sub === "string" && j.sub ? { sub: j.sub, email: typeof j.email === "string" ? j.email : "" } : null; } catch { return null; }
}

/** Google sent the app back with a code: swap it, keep the lasting part in the cookie, hand over the hour's token. */
async function start(req: Request, env: GoogleEnv, f: Fetcher, app: string): Promise<Response> {
  const b = await body(req); if (!b) return out(app, { status: "bad" }, 400);
  const { code, verifier, expect } = b;
  if (typeof code !== "string" || !CODE.test(code)) return out(app, { status: "bad", why: "code" }, 400);
  if (typeof verifier !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) return out(app, { status: "bad", why: "verifier" }, 400);
  if (tooMany("start")) return out(app, { status: "error", why: "busy" }, 429);
  // the return address is the asking app's own, never one from the request body
  const g = await askGoogle(f, { code, code_verifier: verifier, client_id: clientId(env), client_secret: env.GOOGLE_CLIENT_SECRET!, grant_type: "authorization_code", redirect_uri: app + "/" });
  if (!g.ok) return whyOf(g.j) === "invalid_grant" ? out(app, { status: "signin", why: "code" }) : out(app, { status: "error", why: whyOf(g.j) }, 502);
  const who = whose(g.j.id_token, env);
  if (typeof expect === "string" && expect && who?.email && who.email.toLowerCase() !== expect.trim().toLowerCase()) return out(app, { status: "other", email: who.email });
  if (!enough(g.j.scope, app)) return out(app, { status: "scope", why: words(g.j.scope).every((x) => HARMLESS.has(x)) ? "less" : "more" });
  const hour: SuiteAnswer = { status: "hour", access_token: String(g.j.access_token), expires_in: Number(g.j.expires_in) || 3600, scope: words(g.j.scope).join(" "), email: who?.email ?? "" };
  if (typeof g.j.refresh_token !== "string" || !g.j.refresh_token || !who) return out(app, hour);   // signed in, but nothing to keep
  const now = await kept(req, env);
  if (now.k && now.k.sub !== who.sub) return out(app, { ...hour, why: "account" });                 // the others stay with the account they have
  const id = b64u(crypto.getRandomValues(new Uint8Array(12)));
  return out(app, { ...hour, status: "ok" }, 200, setBoth(await seal(env, { r: g.j.refresh_token, t: Date.now(), id, sub: who.sub, email: who.email }), id));
}

/** The next hour's token. */
async function token(req: Request, env: GoogleEnv, f: Fetcher, app: string): Promise<Response> {
  if (!(await body(req))) return out(app, { status: "bad" }, 400);
  const { k, why, dead } = await kept(req, env);
  if (!k) return out(app, { status: "signin", why }, 200, dead ? DROP : []);
  if (tooMany("token")) return out(app, { status: "error", why: "busy" }, 429);
  // Only what this app needs. Google's guide does not promise that this can be asked here, so a "no" to it is asked again without (then the key covers the whole sign-in).
  const again = { refresh_token: k.r, client_id: clientId(env), client_secret: env.GOOGLE_CLIENT_SECRET!, grant_type: "refresh_token" };
  let g = await askGoogle(f, { ...again, scope: APPS[app].join(" ") });
  if (!g.ok && /^invalid_(scope|request)$/.test(whyOf(g.j))) g = await askGoogle(f, again);
  if (!g.ok) {
    const e = whyOf(g.j);
    // ended at Google: access removed, unused for months, or the Google project is in "Testing" (then after 7 days)
    // (the cookies are left alone: another window may have signed in again meanwhile; the app clears the marker if it is still this one)
    if (e === "invalid_grant") return out(app, { status: "signin", why: e });
    if (e === "invalid_scope") return out(app, { status: "signin", why: "scope" });
    return out(app, { status: "error", why: e }, 502);
  }
  if (!enough(g.j.scope, app)) return out(app, { status: "signin", why: "scope" });
  const next = typeof g.j.refresh_token === "string" && g.j.refresh_token && g.j.refresh_token !== k.r ? setBoth(await seal(env, { ...k, r: g.j.refresh_token }), k.id) : [];
  return out(app, { status: "ok", access_token: String(g.j.access_token), expires_in: Number(g.j.expires_in) || 3600, scope: words(g.j.scope).join(" "), email: k.email }, 200, next);
}

/** Sign out: ended at Google and cleared here. `id` names the sign-in that was meant, so a late retry never ends a newer one. */
async function end(req: Request, env: GoogleEnv, f: Fetcher, app: string): Promise<Response> {
  const b = await body(req); if (!b) return out(app, { status: "bad" }, 400);
  const all = named(req, COOKIE), k = all.length === 1 ? await unseal(env, all[0]) : null;
  if (k && b.id !== k.id) return out(app, { status: "ok", why: "newer" });
  if (!k) return out(app, { status: "ok", why: "none" }, 200, all.length ? DROP : []);
  if (tooMany("end")) return out(app, { status: "error", why: "busy" }, 429);
  let done = false;
  try { const r = await f(REVOKE_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: k.r }).toString(), signal: AbortSignal.timeout(GOOGLE_WAIT) }); done = r.ok || r.status === 400; /* 400: already ended */ } catch { /* below */ }
  return done ? out(app, { status: "ok" }, 200, DROP) : out(app, { status: "error", why: "google" }, 502);   // the cookie stays for the retry; without its marker it opens nothing
}

/**
 * POST /api/google/suite        {}                          → { status: "ok", access_token, expires_in, scope, email } | { status: "signin", why }
 * POST /api/google/suite/start  { code, verifier, expect? } → { status: "ok" | "hour", access_token, … } | "signin" | "scope" | "other"
 * POST /api/google/suite/end    { id }                      → { status: "ok" }
 */
export async function suite(req: Request, env: GoogleEnv, path: string, f: Fetcher = (u, i) => fetch(u, i)): Promise<Response> {
  const go = path === "/api/google/suite" ? token : path === "/api/google/suite/start" ? start : path === "/api/google/suite/end" ? end : null;
  if (!go) return out("", { status: "bad" }, 404);
  const app = appOf(req);
  if (req.method === "OPTIONS" && app) return new Response(null, { status: 204, headers: { "access-control-allow-origin": app, "access-control-allow-credentials": "true", "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type, x-requested-with", "access-control-max-age": "7200", vary: "Origin" } });
  if (req.method !== "POST") return out("", { status: "bad" }, 405);
  if (!app || !req.headers.get("x-requested-with")) return out("", { status: "bad" }, 403);
  if (!env.GOOGLE_CLIENT_SECRET) return out(app, { status: "off" });
  try { return await go(req, env, f, app); } catch { return out(app, { status: "error" }, 502); }
}
