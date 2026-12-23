// Yuzu's Worker (2.0.1). Everything but /api/* is the built site in docs/, served by Cloudflare straight from assets
// (run_worker_first in wrangler.jsonc), so this code never sits between a card and the screen.
// /api/grade: the optional "Check with AI" button. The Anthropic API key lives only here, as the Worker secret
// ANTHROPIC_API_KEY; the browser never sees it.
// /api/google*: stay signed in to Google (2.2, worker/google.ts). Off until the secret GOOGLE_CLIENT_SECRET is set.
import Anthropic from "@anthropic-ai/sdk";
import { DurableObject } from "cloudflare:workers";
import { gradeWithClaude, parseInput, MAX_BODY, type GradeResult } from "./grade";
import { google, type GoogleEnv } from "./google";
import { suite } from "./suite";

export interface Env extends GoogleEnv {
  ASSETS: Fetcher;
  ANTHROPIC_API_KEY?: string;
  /** Checks a day across all devices (default 300). */
  AI_DAILY_LIMIT?: string;
  GRADE_COUNTER: DurableObjectNamespace<GradeCounter>;
}

/** One counter for the whole site: how many AI checks today (Riyadh time). Keeps the bill small even if the route is found. */
export class GradeCounter extends DurableObject {
  async take(day: string, max: number): Promise<{ ok: boolean; left: number }> {
    const s = this.ctx.storage; const same = (await s.get<string>("day")) === day;
    const used = same ? (await s.get<number>("n")) ?? 0 : 0;
    if (used >= max) return { ok: false, left: 0 };
    await s.put({ day, n: used + 1 });
    return { ok: true, left: max - used - 1 };
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10); // Asia/Riyadh, UTC+3 all year
const limitOf = (env: Env) => { const n = Number(env.AI_DAILY_LIMIT); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 300; };

/** Only Yuzu's own pages may ask: a browser always sends Origin on a POST. */
function sameOrigin(req: Request): boolean {
  const o = req.headers.get("origin"); if (!o) return false;
  try { return new URL(o).host === new URL(req.url).host; } catch { return false; }
}

async function grade(req: Request, env: Env): Promise<Response> {
  if (req.method === "GET") return json({ ready: !!env.ANTHROPIC_API_KEY }); // Settings asks whether the key is in
  if (req.method !== "POST") return json({ status: "bad" }, 405);
  if (!sameOrigin(req)) return json({ status: "bad" }, 403);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return json({ status: "bad" }, 413);
  const text = await req.text(); if (text.length > MAX_BODY) return json({ status: "bad" }, 413);
  let raw: unknown; try { raw = JSON.parse(text); } catch { return json({ status: "bad" }, 400); }
  const inp = parseInput(raw); if (!inp) return json({ status: "bad" }, 400);
  if (!env.ANTHROPIC_API_KEY) return json({ status: "off" } satisfies GradeResult);
  const counter = env.GRADE_COUNTER.get(env.GRADE_COUNTER.idFromName("all"));
  const slot = await counter.take(today(), limitOf(env));
  if (!slot.ok) return json({ status: "limit" } satisfies GradeResult);
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 20_000 });
  return json(await gradeWithClaude(client, inp));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/api/grade") return grade(req, env).catch(() => json({ status: "error" } satisfies GradeResult));
    if (url.pathname === "/api/google/suite" || url.pathname.startsWith("/api/google/suite/")) return suite(req, env, url.pathname);
    if (url.pathname === "/api/google" || url.pathname.startsWith("/api/google/")) return google(req, env, url.pathname);
    if (url.pathname.startsWith("/api/")) return json({ status: "bad" }, 404);
    return env.ASSETS.fetch(req); // not reached for site files (they're served first); kept so nothing 404s by mistake
  },
} satisfies ExportedHandler<Env>;
