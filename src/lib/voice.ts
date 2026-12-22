// Hands-free review: the card is read aloud, you answer by voice. Uses the browser's own speech (no server, nothing sent anywhere by Yuzu).
export const RATING_WORDS: Record<string, string[]> = { "1": ["again", "forgot", "wrong", "no", "miss"], "2": ["hard", "difficult"], "3": ["good", "okay", "ok", "right", "yes", "correct", "got it", "next"], "4": ["easy", "perfect"] };
export const LETTER_WORDS: Record<string, string[]> = { "0": ["a", "alpha", "option a", "first"], "1": ["b", "bravo", "option b", "second"], "2": ["c", "charlie", "option c", "third"], "3": ["d", "delta", "option d", "fourth"], "4": ["e", "echo", "option e", "fifth"] };
import { htmlText } from "./htmltext";
import { dress, localVoiceFor, onlineVoice, tellSilent } from "./voices";
const w = (): any => (typeof window !== "undefined" ? window : {});
/** The device can read aloud (hands-free also needs it to listen). */
export const canSpeak = () => typeof speechSynthesis !== "undefined" && typeof (w().SpeechSynthesisUtterance) === "function";
export const voiceSupported = () => typeof speechSynthesis !== "undefined" && !!(w().SpeechRecognition || w().webkitSpeechRecognition);

/** What is said for a card side: tags and styles dropped, cloze gaps spoken as "blank". */
export function spokenText(html: string): string {
  // 2.0.6: labels marked "don't say", pictures and drawings are skipped; a block ends with a pause
  const pre = html.replace(/<span class="cloze"[^>]*>\s*\[[^\]]*\]\s*<\/span>/gi, " blank ").replace(/&amp;/g, " and ").replace(/&lt;/g, " less than ").replace(/&gt;/g, " greater than ");
  const t = htmlText(pre, { skipLabels: true, sep: ". " }) || htmlText(pre, { sep: ". " });
  return t.replace(/(\.\s*){2,}/g, ". ").replace(/[\s.]+$/, "").trim();
}
/** The part of a back side after the line that separates it from the question (the whole back when there is none). */
export function backOnly(back: string): string { const m = /<hr[^>]*id=["']?answer["']?[^>]*>/i.exec(back); const part = m ? back.slice(m.index + m[0].length) : back; return spokenText(part) || spokenText(back); }

let current: SpeechSynthesisUtterance | null = null;
export function speaking(): boolean { try { return typeof speechSynthesis !== "undefined" && !!current && (speechSynthesis.speaking || speechSynthesis.pending); } catch { return false; } }
/** Say `text` in `lang` (the device's voice for it); `slow` reads it at a learner's pace.
 *  2.4: when the voice is an online one and it never starts (no connection, or the voice service fails), the line is said
 *  once more with a voice kept on the device; with none there, the app is told once so it can say why nothing is heard. */
export function speak(text: string, lang = "en-US", slow = false, /** a card's own pace on top of the chosen speed (dictation cards ask for 0.85) */ pace?: number): Promise<void> {
  if (!text || typeof speechSynthesis === "undefined") return Promise.resolve();
  return say(text, lang, slow, pace).then((r) => {
    if (r !== "silent") return;
    const local = localVoiceFor(lang); if (!local) { tellSilent(lang); return; }
    return say(text, lang, slow, pace, local).then(() => undefined);
  });
}
/** One try. "silent": an online voice that never began and was not cut off by another line. */
function say(text: string, lang: string, slow: boolean, pace: number | undefined, voice?: SpeechSynthesisVoice): Promise<"done" | "silent"> {
  return new Promise((resolve) => {
    try { speechSynthesis.cancel(); const u = dress(new SpeechSynthesisUtterance(text), lang, slow); if (voice) u.voice = voice; if (pace && Number.isFinite(pace)) u.rate = Math.max(0.3, Math.min(2, u.rate * Math.max(0.5, Math.min(1.5, pace)))); // the voice picked for that language (German read with the English voice is wrong practice)
      let done = false; let watch: ReturnType<typeof setInterval> | undefined; let started = false; let cut = false; const online = onlineVoice(u.voice);
      const finish = () => { if (done) return; done = true; clearInterval(watch); if (current !== u) cut = true; if (current === u) current = null; resolve(online && !started && !cut ? "silent" : "done"); };
      current = u; u.onstart = () => { started = true; }; u.onend = finish; u.onerror = (e: any) => { if (e?.error === "interrupted" || e?.error === "canceled") cut = true; finish(); }; speechSynthesis.speak(u);
      // Some voices (online ones in Edge or Chrome on Linux) can skip the end event: stop waiting once the voice has gone
      // quiet, when another line replaced this one, or after the longest the line could take.
      const t0 = Date.now(); const cap = 2500 + (text.length * 110) / Math.max(0.3, u.rate || 1); let heard = false;
      watch = setInterval(() => { let busy = true; let talking = false; try { talking = speechSynthesis.speaking; busy = talking || speechSynthesis.pending; } catch { /* fine */ } if (busy) heard = true; if (talking) started = true; // (a voice that skips its start event is still heard speaking)
        if (current !== u || (!busy && (heard || Date.now() - t0 > 1500)) || Date.now() - t0 > cap) finish(); }, 300);
    } catch { resolve("done"); }
  });
}
export function stopSpeaking() { try { current = null; if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); } catch { /* fine */ } }

/** Which key's words appear in what was heard (whole words, longest phrase first), or null. */
export function matchWord(heard: string, vocab: Record<string, string[]>): string | null {
  const t = " " + heard.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim() + " ";
  let best: { k: string; len: number } | null = null;
  for (const [k, words] of Object.entries(vocab)) for (const word of words) if (t.includes(" " + word + " ") && (!best || word.length > best.len)) best = { k, len: word.length };
  return best?.k ?? null;
}

let rec: any = null;
export function stopListening() { try { rec?.abort?.(); } catch { /* fine */ } rec = null; }
/** Listen for up to `ms` for one of the words; resolves with its key, or null when nothing matched in time. */
export function listen(vocab: Record<string, string[]>, ms = 9000, lang = "en-US"): Promise<string | null> {
  return new Promise((resolve) => {
    const R = w().SpeechRecognition || w().webkitSpeechRecognition; if (!R) return resolve(null);
    let done = false; let watch: ReturnType<typeof setInterval> | undefined; const finish = (k: string | null) => { if (done) return; done = true; clearTimeout(timer); try { r.abort?.(); } catch { /* fine */ } if (rec === r) rec = null; resolve(k); };
    const r = new R(); rec = r; r.lang = lang; r.interimResults = true; r.continuous = true; r.maxAlternatives = 3;
    r.onresult = (e: any) => { for (let i = e.resultIndex; i < e.results.length; i++) for (let j = 0; j < e.results[i].length; j++) { const k = matchWord(e.results[i][j].transcript, vocab); if (k) return finish(k); } };
    r.onerror = () => finish(null); r.onend = () => { if (!done) { try { r.start(); } catch { finish(null); } } };
    const timer = setTimeout(() => finish(null), ms);
    try { r.start(); } catch { finish(null); }
  });
}
