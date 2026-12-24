// 2.19: "Needs a fix or an idea", the one way Yuzu reaches Claude. A line (and a picture, if wanted) goes to a folder on the
// owner's own Drive; nothing in Yuzu calls Claude and nothing comes back by itself. The sheet, the list and the sending are the
// shared part (feedback.js, the same in every app); this file only hands it Yuzu's Google sign-in, its colours and the open page.
import { createFeedback, fixRow } from "./feedback.js";
import { gfetch, keepsSignedIn, savedToken, tokenValid } from "./google";
declare const __VERSION__: string;

let made = false;
/** Once, when the library is in. Lines typed while signed out or offline wait on this device and go by themselves later. */
export function startFeedback(screen: () => string): void {
  if (made || typeof document === "undefined" || typeof localStorage === "undefined") return; made = true;
  try {
    createFeedback({
      key: "yuzu-feedback", app: "yuzu", name: "Yuzu", version: typeof __VERSION__ === "string" ? __VERSION__ : "", screen,
      signedIn: () => !!savedToken() && (tokenValid() || keepsSignedIn()),
      api: async (url: string, opts: any = {}) => {
        const { raw, timeout: _t, ...init } = opts; const r = await gfetch(url, init);
        if (r.status === 404) throw Object.assign(new Error("Not found on Drive"), { status: 404 });
        return raw ? r.arrayBuffer() : r.status === 204 ? null : r.json();
      },
      look: { bg: "var(--ink-2)", in: "var(--ink-3)", text: "var(--text)", dim: "var(--muted)", line: "var(--line)", go: "var(--accent)", on: "var(--on-accent)", r: "14px" },
    });
  } catch { made = false; /* a browser without what it needs: Settings then shows no entry */ }
}
export { fixRow };
