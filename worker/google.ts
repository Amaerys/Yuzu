// Stay signed in to Google (2.2): Drive sync renews by itself instead of needing a tap every hour.
// Off until the Worker secret GOOGLE_CLIENT_SECRET is set (the client secret of the OAuth client the app signs in with).
// With it, the app signs in with Google's authorization-code flow and sends the code here; this code swaps it at Google
// for an hour-long access token and a long-lived refresh token. The refresh token never reaches the browser in clear and
// is stored nowhere on Cloudflare: it is encrypted here (AES-GCM, key derived from the secret) and handed back as an
// opaque "keep" blob that the device stores and later sends back for a fresh access token.
// Nothing is logged. Only Yuzu's own pages may call (same https origin, plus a header a cross-site form can't send).
// The sign-in that all the Citrus apps share is next door, with its own rules: worker/suite.ts (/api/google/suite*).
// That keeps other websites out; it does not stop a program that copied a blob from sending it here, so a blob is as
// good as the sign-in itself until it is 180 days old, the grant is removed in the Google account, or the key is changed.

export interface GoogleEnv {
  /** The OAuth client's secret (Google Cloud Console › Clients). The feature is off without it. */
  GOOGLE_CLIENT_SECRET?: string;
  /** The OAuth client id the secret belongs to (defaults to the Citrus apps' shared web client, the app's own default). */
  GOOGLE_CLIENT_ID?: string;
  /** Optional: a separate secret for locking the keep blobs, so the client secret can be rotated without signing every device out. */
  GOOGLE_KEEP_KEY?: string;
}
/** The same public id as DEFAULT_CLIENT_ID in src/lib/google.ts (a test keeps the two equal). */
export const DEFAULT_CLIENT_ID = "753489712404-ra7ahu34gjl305b4ss1765idmqg7am5s.apps.googleusercontent.com";
export const TOKEN_URL = "https://oauth2.googleapis.com/token", REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const MAX_BODY = 8192;
const BLOB = "k1.";
/** A blob is honoured for this long after Google issued its sign-in; then the device is asked for one tap and consent again. */
export const KEEP_MAX_AGE = 180 * 86400000;
/** How long the Worker waits for Google before it gives up (the app then tries again later). */
export const GOOGLE_WAIT = 8000;
/** Per isolate, per minute: sign-ins (each is one call to Google carrying the secret) and renewals. A device renews about once an hour. */
export const LIMITS = { token: 20, refresh: 120, revoke: 20 };
const calls: Record<string, number[]> = {};
function tooMany(kind: keyof typeof LIMITS, now = Date.now()): boolean {
  const a = (calls[kind] = (calls[kind] ?? []).filter((t) => now - t < 60000));
  if (a.length >= LIMITS[kind]) return true;
  a.push(now); return false;
}
/** For the tests: start the per-minute counts again. */
export function resetLimits() { for (const k of Object.keys(calls)) delete calls[k]; }
/** What Google's codes look like (URL-safe characters, a slash after the first digit). Anything else never reaches Google. */
export const CODE = /^[A-Za-z0-9\/_\-.~%+=]{16,2048}$/;

export type KeepStatus = "ok" | "nokeep" | "signin" | "off" | "bad" | "error";
export interface KeepAnswer { status: KeepStatus; access_token?: string; expires_in?: number; scope?: string; keep?: string; why?: string }
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const enc = new TextEncoder(), dec = new TextDecoder();
export const clientId = (env: GoogleEnv) => (env.GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID).trim();
export const b64u = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const unb64u = (s: string) => { const t = atob(s.replace(/-/g, "+").replace(/_/g, "/")); const out = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i); return out; };

/** The key that locks the blobs: HKDF-SHA-256 from the keep secret (or the client secret), bound to the client id. */
async function keyOf(env: GoogleEnv): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(env.GOOGLE_KEEP_KEY || env.GOOGLE_CLIENT_SECRET || ""), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("yuzu-keep-v1"), info: enc.encode(clientId(env)) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** Lock a refresh token into a blob only this Worker (with its secret) can open. */
export async function lock(env: GoogleEnv, refresh: string, now = Date.now()): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(clientId(env)) }, await keyOf(env), enc.encode(JSON.stringify({ r: refresh, t: now }))));
  const all = new Uint8Array(iv.length + ct.length); all.set(iv); all.set(ct, iv.length);
  return BLOB + b64u(all);
}
/** Open a blob. null when it is not ours, was changed, or was locked with another secret. */
export async function unlock(env: GoogleEnv, blob: unknown): Promise<string | null> { return (await open(env, blob))?.r ?? null; }
/** The same, with the time the sign-in was issued (a blob without one counts as too old). */
export async function open(env: GoogleEnv, blob: unknown): Promise<{ r: string; t: number } | null> {
  if (typeof blob !== "string" || !blob.startsWith(BLOB) || blob.length > 4096) return null;
  try {
    const all = unb64u(blob.slice(BLOB.length)); if (all.length < 12 + 17) return null;
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: enc.encode(clientId(env)) }, await keyOf(env), all.slice(12));
    const j = JSON.parse(dec.decode(pt)); return typeof j?.r === "string" && j.r ? { r: j.r, t: Number.isFinite(j.t) ? Number(j.t) : 0 } : null;
  } catch { return null; }
}

/** Only Yuzu's own pages: the browser's Origin must be exactly this site over https, a cross-site fetch is refused, and the custom header rules out plain forms. */
function ownPage(req: Request): boolean {
  const o = req.headers.get("origin"); if (!o) return false;
  try { const from = new URL(o), here = new URL(req.url); if (from.protocol !== "https:" || here.protocol !== "https:" || from.origin !== here.origin) return false; } catch { return false; }
  const site = req.headers.get("sec-fetch-site"); if (site && site !== "same-origin") return false;
  return !!req.headers.get("x-requested-with");
}
export async function body(req: Request): Promise<Record<string, unknown> | null> {
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return null;
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return null;
  // read no further than the limit, also when no length was announced
  const reader = req.body?.getReader(); if (!reader) return null;
  const parts: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > MAX_BODY) { try { await reader.cancel(); } catch { /* fine */ } return null; } parts.push(value); }
  const all = new Uint8Array(n); { let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } }
  const text = dec.decode(all);
  try { const j = JSON.parse(text); return j && typeof j === "object" && !Array.isArray(j) ? j : null; } catch { return null; }
}
/** Ask Google's token endpoint. → the parsed answer and whether Google said yes. Never throws for an answer Google gave. */
export async function askGoogle(f: Fetcher, form: Record<string, string>): Promise<{ ok: boolean; j: any }> {
  const r = await f(TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(GOOGLE_WAIT) });
  let j: any = null; try { j = await r.json(); } catch { /* no body */ }
  return { ok: r.ok && !!j?.access_token, j };
}
const tokenOut = (j: any) => ({ access_token: String(j.access_token), expires_in: Number(j.expires_in) || 3600, scope: typeof j.scope === "string" ? j.scope : "" });

/** The page flow's redirect address: a page of this site (the sign-in page that comes back), never another host. */
function ownRedirect(req: Request, uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length > 300) return false;
  const origin = new URL(req.url).origin; if (!uri.startsWith(origin + "/")) return false;
  try { return new URL(uri).origin === origin; } catch { return false; }
}

async function exchange(req: Request, env: GoogleEnv, f: Fetcher): Promise<Response> {
  const b = await body(req); if (!b) return json({ status: "bad" } satisfies KeepAnswer, 400);
  const code = b.code, flow = b.flow;
  if (typeof code !== "string" || !CODE.test(code)) return json({ status: "bad", why: "code" } satisfies KeepAnswer, 400);
  // One code, one try, one redirect address: which one is decided by the flow the app used, never by trial and error
  // (a second try could find the code already spent, and doubles the calls that carry the secret).
  //   window: Google's window hands the code to the page by postMessage; Google's name for that address is "postmessage".
  //   page:   Google sent the browser back to a page of this site; the address must be the very one the app gave Google.
  let redirect_uri: string;
  if (flow === "window") redirect_uri = "postmessage";
  else if (flow === "page" && ownRedirect(req, b.redirect_uri)) redirect_uri = b.redirect_uri;
  else return json({ status: "bad", why: "flow" } satisfies KeepAnswer, 400);
  if (tooMany("token")) return json({ status: "error", why: "busy" } satisfies KeepAnswer, 429);
  const g = await askGoogle(f, { code, client_id: clientId(env), client_secret: env.GOOGLE_CLIENT_SECRET!, grant_type: "authorization_code", redirect_uri });
  if (!g.ok) return json({ status: g.j?.error === "invalid_grant" ? "signin" : "error", why: typeof g.j?.error === "string" ? g.j.error.slice(0, 60) : "" } satisfies KeepAnswer, g.j?.error === "invalid_grant" ? 200 : 502);
  const refresh = typeof g.j.refresh_token === "string" ? g.j.refresh_token : "";
  if (!refresh) return json({ status: "nokeep", ...tokenOut(g.j) } satisfies KeepAnswer); // signed in for the hour, but Google gave nothing to keep
  return json({ status: "ok", ...tokenOut(g.j), keep: await lock(env, refresh) } satisfies KeepAnswer);
}

async function refresh(req: Request, env: GoogleEnv, f: Fetcher): Promise<Response> {
  const b = await body(req); if (!b) return json({ status: "bad" } satisfies KeepAnswer, 400);
  const kept = await open(env, b.keep);
  if (!kept) return json({ status: "signin", why: "keep" } satisfies KeepAnswer); // not ours, changed, or locked with a secret since replaced: sign in again
  // A sign-in is kept for 180 days at most: a copied blob is not a key for ever, and the owner sees Google's consent twice a year.
  if (Date.now() - kept.t > KEEP_MAX_AGE || kept.t > Date.now() + 86400000) return json({ status: "signin", why: "old" } satisfies KeepAnswer);
  if (tooMany("refresh")) return json({ status: "error", why: "busy" } satisfies KeepAnswer, 429);
  const token = kept.r;
  const g = await askGoogle(f, { refresh_token: token, client_id: clientId(env), client_secret: env.GOOGLE_CLIENT_SECRET!, grant_type: "refresh_token" });
  if (!g.ok) {
    // invalid_grant: access was removed in the Google account, the token went unused for six months, or the Google project is
    // in "Testing" (then Google ends it after 7 days). The app goes back to asking for a tap.
    if (g.j?.error === "invalid_grant") return json({ status: "signin", why: "invalid_grant" } satisfies KeepAnswer);
    return json({ status: "error", why: typeof g.j?.error === "string" ? g.j.error.slice(0, 60) : "" } satisfies KeepAnswer, 502);
  }
  const next = typeof g.j.refresh_token === "string" && g.j.refresh_token && g.j.refresh_token !== token ? await lock(env, g.j.refresh_token, kept.t) : undefined; // Google rarely sends a new one; keep it when it does (the 180 days still count from the sign-in)
  return json({ status: "ok", ...tokenOut(g.j), ...(next ? { keep: next } : {}) } satisfies KeepAnswer);
}

async function revoke(req: Request, env: GoogleEnv, f: Fetcher): Promise<Response> {
  const b = await body(req); if (!b) return json({ status: "bad" } satisfies KeepAnswer, 400);
  const token = await unlock(env, b.keep); if (!token) return json({ status: "ok" } satisfies KeepAnswer); // nothing of ours to end
  if (tooMany("revoke")) return json({ status: "error", why: "busy" } satisfies KeepAnswer, 429);
  try { await f(REVOKE_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(), signal: AbortSignal.timeout(GOOGLE_WAIT) }); } catch { /* the device forgets its blob either way */ }
  return json({ status: "ok" } satisfies KeepAnswer);
}

/** Does Google accept the secret? Asked with a code that can't exist: "invalid_grant" means the secret is right, "invalid_client" that it is not. At most once in ten minutes. */
let checked: { at: number; say: string } | null = null;
async function secretWorks(env: GoogleEnv, f: Fetcher): Promise<string> {
  if (checked && Date.now() - checked.at < 600000) return checked.say;
  let say = "unknown";
  try { const g = await askGoogle(f, { code: "4/0-not-a-code-only-a-question", client_id: clientId(env), client_secret: env.GOOGLE_CLIENT_SECRET!, grant_type: "authorization_code", redirect_uri: "postmessage" }); say = g.j?.error === "invalid_grant" ? "ok" : g.j?.error === "invalid_client" || g.j?.error === "unauthorized_client" ? "wrong" : "unknown"; } catch { /* unknown */ }
  if (say !== "unknown") checked = { at: Date.now(), say };
  return say;
}

/**
 * /api/google          GET  → { ready, client_id }: whether the secret is in  (the app then uses the code flow for this client id); ?check asks Google whether the secret is right
 * /api/google/token    POST { code, flow: "window" } | { code, flow: "page", redirect_uri } → { status: "ok", access_token, expires_in, scope, keep }
 * /api/google/refresh  POST { keep } → { status: "ok", access_token, expires_in, scope } | { status: "signin" }
 * /api/google/revoke   POST { keep } → { status: "ok" } (sign out: Google forgets the grant)
 */
export async function google(req: Request, env: GoogleEnv, path: string, f: Fetcher = (u, i) => fetch(u, i)): Promise<Response> {
  const ready = !!env.GOOGLE_CLIENT_SECRET;
  if (path === "/api/google") {
    if (req.method !== "GET") return json({ status: "bad" }, 405);
    const check = ready && new URL(req.url).searchParams.has("check") ? { secret: await secretWorks(env, f) } : {};
    return json({ ready, client_id: ready ? clientId(env) : "", ...check });
  }
  if (path !== "/api/google/token" && path !== "/api/google/refresh" && path !== "/api/google/revoke") return json({ status: "bad" }, 404);
  if (req.method !== "POST") return json({ status: "bad" } satisfies KeepAnswer, 405);
  if (!ownPage(req)) return json({ status: "bad" } satisfies KeepAnswer, 403);
  if (!ready) return json({ status: "off" } satisfies KeepAnswer);
  try { return await (path === "/api/google/token" ? exchange(req, env, f) : path === "/api/google/refresh" ? refresh(req, env, f) : revoke(req, env, f)); }
  catch { return json({ status: "error" } satisfies KeepAnswer, 502); }
}
