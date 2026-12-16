// The last 25 problems Yuzu ran into on this device (2.0), for Settings › Diagnostics and the report to send Claude.
// Messages and the top of the stack only; no card text, no tokens.
export interface Logged { at: number; where: string; message: string; stack?: string; v: string }
declare const __VERSION__: string;
const KEY = "yuzu-errlog";
export function readErrors(): Logged[] { try { const l = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } }
export function logError(where: string, e: unknown) {
  try {
    const message = String((e as any)?.message ?? e).slice(0, 300); if (/ResizeObserver loop|^Script error\.?$/.test(message)) return;
    const stack = typeof (e as any)?.stack === "string" ? (e as any).stack.split("\n").slice(0, 5).map((l: string) => l.trim().replace(/https?:\/\/[^/\s)]+/g, "")).join("\n").slice(0, 600) : undefined;
    const l = readErrors(); const last = l[0];
    if (last && last.message === message && Date.now() - last.at < 2000) return; // the same error firing in a loop counts once
    l.unshift({ at: Date.now(), where, message, stack, v: typeof __VERSION__ === "string" ? __VERSION__ : "" });
    localStorage.setItem(KEY, JSON.stringify(l.slice(0, 25)));
  } catch { /* storage full or blocked: nothing to do */ }
}
export function clearErrors() { try { localStorage.removeItem(KEY); } catch { /* fine */ } }
