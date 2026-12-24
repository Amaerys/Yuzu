// Yuzu's Worker. Everything but /api/* is the built site in docs/, served by Cloudflare straight from assets
// (run_worker_first in wrangler.jsonc), so this code never sits between a card and the screen.
// /api/google*: stay signed in to Google (2.2, worker/google.ts). Off until the secret GOOGLE_CLIENT_SECRET is set.
// 2.18.1: the answer check by an AI model (/api/grade, 2.0.1) is gone. Yuzu calls no AI model anywhere, and no key for one is read.
import { google, type GoogleEnv } from "./google";
import { suite } from "./suite";

export interface Env extends GoogleEnv {
  ASSETS: Fetcher;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/api/google/suite" || url.pathname.startsWith("/api/google/suite/")) return suite(req, env, url.pathname);
    if (url.pathname === "/api/google" || url.pathname.startsWith("/api/google/")) return google(req, env, url.pathname);
    if (url.pathname.startsWith("/api/")) return json({ status: "bad" }, 404);
    return env.ASSETS.fetch(req); // not reached for site files (they're served first); kept so nothing 404s by mistake
  },
} satisfies ExportedHandler<Env>;
