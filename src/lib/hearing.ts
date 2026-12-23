// 2.5.1: listening for a spoken answer, for as long as the learner needs.
//
// Before, the speaking drill listened for 9 seconds at most and stopped at the first pause (the recogniser's first "final"
// result). A beginner who thinks before speaking, or stops between two words, was cut off and the card was marked on the half
// that had been heard. Now listening goes on until Stop is pressed: pauses are kept, a recogniser that ends by itself (Android
// does after every pause, desktop browsers after some silence) is started again and what it had heard is kept, and only a real
// failure (no microphone, not allowed, no connection) or a long safety limit ends it early, still with everything heard so far.
//
// Nothing here touches the page: the recogniser class is passed in, so the logic runs in a test with a fake one.

export type HearWhy = "stopped" | "browser" | "limit" | "error";
export interface HearEnd { /** what was heard, best guess first (up to three readings); empty when nothing was */ alts: string[]; why: HearWhy; /** the recogniser's error name when why is "error" */ error?: string }
export interface Hearing { /** the learner pressed Stop: finish with what was heard */ stop(): void; /** the card moved on: let go of the microphone, the result is not used */ cancel(): void; done: Promise<HearEnd> }
export interface HearOpts { /** called as words arrive: everything settled so far, and the words still being worked out */ onText?: (settled: string, coming: string) => void; /** safety limit, so a forgotten microphone is let go (3 minutes) */ maxMs?: number; now?: () => number; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void }

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/**
 * Add a newly heard piece to what was heard before. Android's recogniser repeats itself in continuous mode ("ich", then
 * "ich bin", then "ich bin müde" as three finished results): a piece that begins with all that was heard replaces it.
 * Nothing else is dropped: a word said twice is two words.
 */
export function mergeHeard(acc: string, piece: string): string {
  const a = acc.trim(), p = piece.trim(); if (!p) return a; if (!a) return p;
  const na = norm(a), np = norm(p); if (!np) return a;
  if (np === na || np.startsWith(na + " ")) return p;
  return a + " " + p;
}

/** Errors after which listening again cannot work: say so instead of trying for ever. */
const FATAL = new Set(["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported", "bad-grammar"]);
const ALTS = 3;

export function startHearing(Recognizer: any, lang: string, opts: HearOpts = {}): Hearing {
  const now = opts.now ?? (() => Date.now()); const setT = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms)); const clearT = opts.clearTimer ?? ((t: unknown) => clearTimeout(t as any));
  const maxMs = opts.maxMs ?? 180000; const t0 = now();
  let acc: string[] = Array(ALTS).fill(""); // settled in earlier runs of the recogniser
  let run: string[] = Array(ALTS).fill(""); let coming = ""; // this run: finished results, and the words not finished yet
  let r: any = null; let finished = false; let stopping = false; let fatal: string | null = null; let startedAt = 0; let quick = 0; let limit: unknown; let grace: unknown;
  let resolve!: (e: HearEnd) => void; const done = new Promise<HearEnd>((res) => { resolve = res; });
  const total = (j: number, withComing: boolean) => { let t = mergeHeard(acc[j], run[j] || run[0]); if (withComing && coming) t = mergeHeard(t, coming); return t; };
  const tell = () => { try { opts.onText?.(total(0, false), coming); } catch { /* the screen's own business */ } };
  const finish = (why: HearWhy) => {
    if (finished) return; finished = true; clearT(limit); clearT(grace);
    // words the recogniser had not finished are still words that were heard
    const alts = [...new Set(Array.from({ length: ALTS }, (_, j) => total(j, true)).map((s) => s.trim()).filter(Boolean))];
    const rr = r; r = null; if (rr) { rr.onresult = rr.onend = rr.onerror = null; try { rr.abort?.(); } catch { /* gone already */ } }
    resolve({ alts, why, ...(why === "error" && fatal ? { error: fatal } : {}) });
  };
  const commit = () => { for (let j = 0; j < ALTS; j++) acc[j] = total(j, true); run = Array(ALTS).fill(""); coming = ""; };
  const begin = () => {
    if (finished) return;
    let rec: any; try { rec = new Recognizer(); } catch { fatal = "unavailable"; finish(acc[0] ? "browser" : "error"); return; }
    r = rec; rec.lang = lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = ALTS;
    rec.onresult = (e: any) => {
      if (rec !== r) return; const next: string[] = Array(ALTS).fill(""); let mid = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i]; const first = String(res[0]?.transcript ?? "");
        if (res.isFinal) for (let j = 0; j < ALTS; j++) next[j] = mergeHeard(next[j], String(res[j]?.transcript ?? first));
        else mid = (mid + " " + first).trim();
      }
      run = next; coming = mid; tell();
    };
    rec.onerror = (e: any) => { if (rec !== r) return; const name = String(e?.error ?? ""); if (FATAL.has(name)) fatal = name; }; // (the end event follows and decides)
    rec.onend = () => {
      if (rec !== r) return; commit(); tell();
      if (stopping) return finish("stopped");
      if (fatal) return finish("error");
      if (now() - t0 >= maxMs) return finish("limit");
      // It ended by itself: a pause, or the browser's own limit. Listen again. A recogniser that ends at once, several times in a
      // row, is not going to listen: stop there with what was heard.
      quick = now() - startedAt < 500 ? quick + 1 : 0; if (quick >= 3) return finish("browser");
      begin();
    };
    startedAt = now();
    try { rec.start(); } catch { r = null; finish(acc[0] ? "browser" : "error"); }
  };
  limit = setT(() => { if (finished) return; stopping = false; commit(); finish("limit"); }, maxMs);
  begin();
  return {
    done,
    stop() {
      if (finished || stopping) return; stopping = true;
      // stop() lets the recogniser finish the words it is working on; if it never answers, what is known is used
      try { r?.stop?.(); } catch { /* ended already */ }
      grace = setT(() => { commit(); finish("stopped"); }, 1500);
    },
    cancel() { if (finished) return; stopping = true; commit(); finish("stopped"); },
  };
}
