// Yuzu's Worker. Everything but /api/* is the built site in docs/, served by Cloudflare straight from assets
// (run_worker_first in wrangler.jsonc), so this code never sits between a card and the screen.
// /api/google/guest (24/12/2026): a clinic's PC signs in to Dragonfruit with a code that the owner's phone approves (worker/guest.ts).
// /api/google*: stay signed in to Google (2.2, worker/google.ts). Off until the secret GOOGLE_CLIENT_SECRET is set.
// 2.18.1: the answer check by an AI model (/api/grade, 2.0.1) is gone. Yuzu calls no AI model anywhere, and no key for one is read.
import { DurableObject } from "cloudflare:workers";
import { google, type GoogleEnv } from "./google";
import { suite } from "./suite";
import { Desk, PATH as GUEST, guest, type Yes } from "./guest";

export interface Env extends GoogleEnv {
  ASSETS: Fetcher;
  /** Codes of shared computers, in memory only (worker/guest.ts). */
  GUESTS: DurableObjectNamespace<Guests>;
}

/** One per code. Its storage is never used: worker/guest.ts says what is kept, and for how long. */
export class Guests extends DurableObject {
  private d = new Desk();
  open(h: string) { return this.d.open(h); } wait(h: string, what: string, where: string) { return this.d.wait(h, what, where); } look() { return this.d.look(); } yes(n: number, y: Yes) { return this.d.yes(n, y); } drop(h: string) { return this.d.drop(h); }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/api/google/suite" || url.pathname.startsWith("/api/google/suite/")) return suite(req, env, url.pathname);
    if (url.pathname === GUEST) return guest(req, env, (n) => env.GUESTS.get(env.GUESTS.idFromName(n)));
    if (url.pathname === "/api/google" || url.pathname.startsWith("/api/google/")) return google(req, env, url.pathname);
    if (url.pathname.startsWith("/api/")) return json({ status: "bad" }, 404);
    return env.ASSETS.fetch(req); // not reached for site files (they're served first); kept so nothing 404s by mistake
  },
} satisfies ExportedHandler<Env>;
