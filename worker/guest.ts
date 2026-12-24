// A shared computer (a clinic's PC) signs in to Dragonfruit without anybody typing a Google password on it: the PC shows a code,
// the owner's phone, which is signed in already, says yes. Address: POST /api/google/guest, the wish is in the body ("do").
//
// How it goes
//   1  PC     ask      → a code (8 letters, for the eye and as a QR), a two-digit number, and a secret that only this page knows. Good for two minutes.
//   2  PC     wait     → an open question that stays open up to twenty seconds, again and again, until the phone has said yes.
//   3  phone  look     → what is asking: browser, system, city (read from the PC's open question) and how long ago. Not the number: the owner reads it
//                        on the computer and types it, so a link sent by a stranger is worth nothing. Three wrong numbers and the code is gone.
//                        Needs the phone's shared sign-in (suite.ts).
//   4  phone  yes      → the phone's sign-in is locked again, for this computer alone, and goes straight into the PC's open question as a cookie
//                        that no page can read, that dies with the browser, and that opens only together with the secret of the page that asked. The code is used up.
//   5  PC     key      → an hour's key to the files that his Citrus apps made, for twelve hours at most. Before it hands one over, the service asks Drive whether
//                        this visit's own small file is still there: deleted on the phone means no more keys, whoever asks. Each key renews the cookie's own short life (75 minutes),
//                        so a cookie from a computer that was switched off or left behind is soon worth nothing.
//   6  PC     end      → the cookie goes.
//   The list of computers that are signed in, and ending one from the phone, is not here: it is a small file for each in the owner's own Drive,
//   which the PC's page looks at every half minute and this service before each key (Dragonfruit: src/own/pair.js, src/own/pc.js).
// What is kept
//   Only the code: a fingerprint of it and of its secret, the time and how often it was tried, in the memory of one Durable Object, for two minutes at most and
//   never on a disk. The computer's browser type and city wait there while its question is open (twenty seconds), the yes passes through. No sign-in, address or
//   list is kept. Nothing is logged: the code writes nothing, and Cloudflare's own logs and traces are switched off in wrangler.jsonc.
//   The public privacy page says this ("a short code is kept for a few minutes and then deleted"). Whoever changes it here changes it there first.
// What keeps it safe
//   - A code opens nothing by itself: without the PC's secret nobody can collect the yes, and without a signed-in phone nobody can give one.
//   - The cookie is locked with this Worker's key (another mark than the shared one, so neither opens as the other), HttpOnly, SameSite=Strict.
//     Keys are for drive.file only; if Google would give more, none is handed over (as in suite.ts).
//   - A stranger's code: the phone shows browser and city, and wants the number from the screen of the computer. A stranger's phone saying yes to this PC: the PC shows whose
//     account it is and starts only after a tap (Dragonfruit's side).
//   - The cookie alone gives nothing: "key" also wants the page's secret, which another tab or the next person at the computer does not have.
//   - An hour's key that was handed out lives until its hour is over, so "End it" on the phone is complete after an hour at the latest, and new keys are given for
//     eleven hours, so that twelve is the end. What ends everything at once is Sign out in any Citrus app: Google then takes back the sign-in itself.
import { appOf, enough, enc, kept, sealer, whyOf, APPS } from "./suite";
import { askGoogle, b64u, body, clientId, json, type Fetcher, type GoogleEnv } from "./google";

export const CODE_LIFE = 120_000, VISIT_MAX = 11 * 3600_000, IDLE_MAX = 75 * 60_000, HOLD = 20_000, PATH = "/api/google/guest", COOKIE = "__Host-guest";
const APP = "https://dragonfruit.citrusgrove.dev", ABC = "ABCDEFGHJKMNPQRSTVWXYZ23456789";   // no 0 O 1 I L U: nothing to misread
export interface Yes { blob: string; email: string; visit: string }
export interface Seen { what: string; where: string; ago: number }
type Said = "gone" | "wait" | Yes;

/** One object per code, in memory only. It forgets the code when it is used, dropped, or two minutes old. */
export class Desk {
  private a: { h: string; at: number; looks: number; bad: number } | null = null;
  private w: { what: string; where: string; say: (x: Said) => void } | null = null;
  private near: (() => void)[] = [];
  private now: () => number; private hold: number;
  constructor(now: () => number = Date.now, hold = HOLD) { this.now = now; this.hold = hold; }
  private live() { if (this.a && this.now() - this.a.at >= CODE_LIFE) this.forget(); return this.a; }
  private forget() { this.a = null; const w = this.w; this.w = null; w?.say("gone"); }
  open(h: string): boolean { if (this.live()) return false; const a = (this.a = { h, at: this.now(), looks: 0, bad: 0 }); const t: any = setTimeout(() => { if (this.a === a) this.forget(); }, CODE_LIFE); t?.unref?.(); return true; }
  /** the PC's open question */
  async wait(h: string, what: string, where: string): Promise<Said> {
    const a = this.live(); if (!a || !same(a.h, h)) return "gone"; this.w?.say("wait");
    return new Promise<Said>((res) => { const me = { what, where, say: (x: Said) => { clearTimeout(t); if (this.w === me) this.w = null; res(x); } }; const t = setTimeout(() => me.say("wait"), this.hold); this.w = me; this.near.splice(0).forEach((f) => f()); });
  }
  /** the PC asks again a moment after each answer: the phone may come just in between */
  private async there() { if (!this.live()) return null; if (!this.w) await new Promise<void>((r) => { const t = setTimeout(r, Math.min(5000, this.hold)); this.near.push(() => { clearTimeout(t); r(); }); }); return this.live() && this.w; }
  async look(): Promise<Seen | null> { const w = await this.there(), a = this.a; if (!w || !a || ++a.looks > 20) return null; return { what: w.what, where: w.where, ago: Math.max(0, this.now() - a.at) }; }
  /** once: the code is gone with it */
  async yes(n: number, y: Yes): Promise<"ok" | "gone" | "number"> { const w = await this.there(), a = this.a; if (!w || !a || this.w !== w) return "gone"; if (++a.looks > 20) return "gone"; if (n !== numberOf(a.h)) { if (++a.bad >= 3) { this.forget(); return "gone"; } return "number"; } this.a = null; w.say(y); return "ok"; }
  drop(h: string): void { const a = this.live(); if (a && same(a.h, h)) this.forget(); }
}
const same = (a: string, b: string) => { if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
/** How the Worker reaches a desk: by name. In the Worker it is the Durable Object, in a test a Map. */
export type Desks = (name: string) => { open(h: string): Promise<boolean> | boolean; wait(h: string, what: string, where: string): Promise<Said>; look(): Promise<Seen | null>; yes(n: number, y: Yes): Promise<"ok" | "gone" | "number">; drop(h: string): Promise<void> | void };

const hash = async (s: string) => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
const rnd = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));
/** 10 to 99, from the fingerprint, so there is no second thing to keep. It is for the eye, not a secret. */
export const numberOf = (h: string) => { let x = 7; for (const c of h) x = (x * 31 + c.charCodeAt(0)) % 1000003; return 10 + (x % 90); };
/** each letter equally likely: bytes past the last full round are thrown away */
export function newCode(): string { let o = ""; while (o.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 256 - (256 % ABC.length) && o.length < 8) o += ABC[b % ABC.length]; return o; }
const codeOf = (x: unknown) => { const c = String(x ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""); return c.length === 8 && [...c].every((l) => ABC.includes(l)) ? c : ""; };
/** "Chrome on Windows": from the browser's own line, for the eye only */
export function whatIs(ua: string): string { const b = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "A browser", o = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /CrOS/.test(ua) ? "Chromebook" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "a computer"; return `${b} on ${o}`; }
const whereIs = (req: Request) => { const c = (req as any).cf ?? {}; return [c.city, c.country].filter((x) => typeof x === "string" && x).join(", ").replace(/[<>&"]/g, "").slice(0, 60); };
export const masked = (e: string) => { const [a, d] = String(e).split("@"); return d ? (a.length <= 3 ? a[0] + "…" : a.slice(0, 2) + "…" + a.slice(-2)) + "@" + d : ""; };

/** s: the fingerprint of the page's secret, put in when that page collects the yes; v: the visit's file in his Drive */
interface Guest { r: string; until: number; alive: number; email: string; v: string; s?: string }
const lock = sealer("g1.", "citrus-guest-v1");
async function guestOf(req: Request, env: GoogleEnv): Promise<Guest | null> {
  const all = (req.headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c.startsWith(COOKIE + "=")).map((c) => c.slice(COOKIE.length + 1)); if (all.length !== 1) return null;
  const g = (await lock.open(env, all[0])) as Guest | null; return g && typeof g.r === "string" && g.r && Number.isFinite(g.until) && Number.isFinite(g.alive) ? g : null;
}
const cookie = (blob: string) => `${COOKIE}=${blob}; Path=/; Secure; HttpOnly; SameSite=Strict`;   // no Max-Age: it goes with the browser
const DROP = cookie("") + "; Max-Age=0";

/** Per isolate, per minute, like the limits next door. */
export const LIMITS = { ask: 20, wait: 240, look: 30, yes: 20, key: 120, other: 60 };
const calls: Record<string, number[]> = {};
function tooMany(kind: keyof typeof LIMITS, now = Date.now()): boolean { const a = (calls[kind] = (calls[kind] ?? []).filter((t) => now - t < 60000)); if (a.length >= LIMITS[kind]) return true; a.push(now); return false; }
export function resetGuestLimits() { for (const k of Object.keys(calls)) delete calls[k]; }

function out(a: Record<string, unknown>, status = 200, set = ""): Response {
  const r = json(a, status), h = new Headers(r.headers); h.set("access-control-allow-origin", APP); h.set("access-control-allow-credentials", "true"); h.append("vary", "Origin"); if (set) h.append("set-cookie", set); return new Response(r.body, { status, headers: h });
}
const no = (why: string) => out({ status: "no", why });

export async function guest(req: Request, env: GoogleEnv, desks: Desks, f: Fetcher = (u, i) => fetch(u, i), now: () => number = Date.now): Promise<Response> {
  if (appOf(req) !== APP) return json({ status: "bad" }, 403);   // Dragonfruit's page alone, at the service's own address
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": APP, "access-control-allow-credentials": "true", "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type, x-requested-with", "access-control-max-age": "7200", vary: "Origin" } });
  if (req.method !== "POST") return json({ status: "bad" }, 405);
  if (!req.headers.get("x-requested-with")) return json({ status: "bad" }, 403);
  if (!env.GOOGLE_CLIENT_SECRET) return out({ status: "off" });
  const b = await body(req); if (!b) return out({ status: "bad" }, 400);
  const at = async (code: string) => desks(await hash("desk " + code));   // named by a fingerprint, so the code itself stands nowhere
  const doing = String(b.do ?? ""), kind = (Object.hasOwn(LIMITS, doing) ? doing : "other") as keyof typeof LIMITS; if (tooMany(kind)) return out({ status: "error", why: "busy" }, 429);
  try {
    // ── the PC
    if (doing === "ask") {
      const secret = rnd(32), h = await hash(secret);
      for (let i = 0; i < 3; i++) { const code = newCode(); if (await (await at(code)).open(h)) return out({ status: "ok", code, secret, n: numberOf(h), life: CODE_LIFE }); }
      return out({ status: "error", why: "busy" }, 503);
    }
    if (doing === "wait" || doing === "drop") {
      const code = codeOf(b.code); if (!code || typeof b.secret !== "string" || b.secret.length > 100) return no("gone"); const h = await hash(b.secret), d = await at(code);
      if (doing === "drop") { await d.drop(h); return out({ status: "ok" }); }
      const y = await d.wait(h, whatIs(req.headers.get("user-agent") ?? ""), whereIs(req)); if (y === "gone") return no("gone"); if (y === "wait") return out({ status: "wait" });
      const g = (await lock.open(env, y.blob)) as Guest | null; if (!g) return no("gone");
      return out({ status: "ok", email: y.email, visit: y.visit }, 200, cookie(await lock.seal(env, { ...g, s: h } satisfies Guest)));
    }
    if (doing === "end") return out({ status: "ok" }, 200, DROP);
    if (doing === "key") {
      const g = await guestOf(req, env), t = now(); if (!g) return out({ status: "no", why: "none" }, 200, DROP);
      if (!g.s || typeof b.secret !== "string" || b.secret.length > 100 || !same(g.s, await hash(b.secret))) return no("other");   // another tab's or another person's cookie: left as it is
      if (g.until <= t) return out({ status: "no", why: "over" }, 200, DROP); if (g.alive <= t) return out({ status: "no", why: "idle" }, 200, DROP);
      const r = await askGoogle(f, { refresh_token: g.r, client_id: clientId(env), client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: "refresh_token", scope: APPS[APP].join(" ") });
      if (!r.ok) return /^invalid_(grant|scope)$/.test(whyOf(r.j)) ? out({ status: "no", why: "google" }, 200, DROP) : out({ status: "error", why: whyOf(r.j) }, 502);
      if (!enough(r.j.scope, APP)) return no("scope");
      const v = await f(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(g.v)}?fields=id,trashed`, { headers: { Authorization: `Bearer ${r.j.access_token}` } }), there = v.ok ? ((await v.json()) as { trashed?: boolean }) : null;
      if (v.status === 404 || there?.trashed) return out({ status: "no", why: "ended" }, 200, DROP); if (!there) return out({ status: "error", why: "drive" }, 502);
      return out({ status: "ok", access_token: String(r.j.access_token), expires_in: Number(r.j.expires_in) || 3600, email: g.email, until: g.until }, 200, cookie(await lock.seal(env, { ...g, alive: t + IDLE_MAX } satisfies Guest)));
    }
    // ── the phone: only with its own shared sign-in
    if (doing !== "look" && doing !== "yes") return out({ status: "bad" }, 400);
    const { k } = await kept(req, env); if (!k) return no("signin");
    const code = codeOf(b.code); if (!code) return no("code"); const d = await at(code);
    if (doing === "look") { const a = await d.look(); return a ? out({ status: "ok", ...a }) : no("gone"); }
    if (typeof b.visit !== "string" || !/^[\w-]{10,100}$/.test(b.visit)) return out({ status: "bad" }, 400);   // the small file in the owner's Drive that stands for this visit
    const t = now(), blob = await lock.seal(env, { r: k.r, until: t + VISIT_MAX, alive: t + IDLE_MAX, email: k.email, v: b.visit } satisfies Guest);
    const said = await d.yes(Number(b.n), { blob, email: masked(k.email), visit: b.visit }); return said === "ok" ? out({ status: "ok", until: t + VISIT_MAX }) : no(said);
  } catch { return out({ status: "error" }, 502); }
}
