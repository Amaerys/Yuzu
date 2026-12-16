// 2.0.1: the optional "Check with AI" button on typed answers. Off unless switched on in Settings → Language and voice.
// Yuzu's own check (typed.ts) always decides first and works offline; this only adds a second opinion on a tap.
// The browser talks only to Yuzu's own Worker (/api/grade), which holds the Anthropic key; no key is ever in the app.
const KEY = "yuzu-aicheck";
export const aiCheckOn = (): boolean => { try { return localStorage.getItem(KEY) === "on"; } catch { return false; } };
export const setAiCheck = (on: boolean) => { try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* fine */ } };

export type AiResult =
  | { status: "ok"; verdict: "right" | "close" | "wrong"; note: string }
  | { status: "off" | "limit" | "declined" | "error" | "bad" | "offline" };

/** Whether the Worker has its key. null when it can't be reached (offline, or the page isn't served by the Worker). */
export async function aiReady(): Promise<boolean | null> {
  try { const r = await fetch("/api/grade", { cache: "no-store" }); if (!r.ok) return null; const j = await r.json(); return typeof j?.ready === "boolean" ? j.ready : null; } catch { return null; }
}

/** One check. Never throws: anything that goes wrong comes back as a status, and the card keeps Yuzu's own verdict. */
export async function askAi(input: { q: string; accept: string[]; typed: string; lang: string }, signal?: AbortSignal): Promise<AiResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { status: "offline" };
  const timeout = AbortSignal.timeout?.(25_000); const sig = signal && timeout && "any" in AbortSignal ? (AbortSignal as any).any([signal, timeout]) : signal ?? timeout;
  try {
    const r = await fetch("/api/grade", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input), signal: sig });
    const j = await r.json().catch(() => null) as AiResult | null;
    return j && typeof j.status === "string" ? j : { status: "error" };
  } catch { return { status: signal?.aborted ? "error" : navigator.onLine === false ? "offline" : "error" }; }
}

/** What the card says after a check, in one line. */
export function aiLine(r: AiResult): { mark: "ok" | "near" | "no" | "muted"; text: string } {
  if (r.status === "ok") return r.verdict === "right" ? { mark: "ok", text: "✓ AI: counts as right" + (r.note ? `. ${r.note}` : "") }
    : r.verdict === "close" ? { mark: "near", text: "≈ AI: close" + (r.note ? `. ${r.note}` : "") }
    : { mark: "no", text: "✗ AI: not right" + (r.note ? `. ${r.note}` : "") };
  const why = r.status === "off" ? "The AI check isn't working: the API key is missing from Cloudflare or was refused."
    : r.status === "limit" ? "Today's AI checks are used up."
    : r.status === "declined" ? "The AI couldn't check this one."
    : r.status === "offline" ? "You're offline, so the AI check can't run."
    : "The AI check didn't work just now.";
  return { mark: "muted", text: why + " Yuzu's own check still counts." };
}
