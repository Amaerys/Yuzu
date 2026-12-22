// 1.16: which of the device's voices reads a language, and how fast. Natural and online voices first (Edge's
// "Microsoft … Online (Natural)", Chrome's "Google Deutsch"), the user's own pick remembered per language on this device,
// and a robotic voice (eSpeak on Linux, Firefox on the Steam Deck) only when nothing better is there.
const has = () => typeof speechSynthesis !== "undefined";
const prefix = (lang: string) => lang.slice(0, 2).toLowerCase();
const langOf = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace("_", "-");
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* fine */ } };

/** How good a voice sounds, from its name: higher is better. */
export function voiceScore(v: SpeechSynthesisVoice): number {
  const n = v.name.toLowerCase(); let s = 0;
  if (/natural|neural|wavenet|premium|enhanced/.test(n)) s += 40;
  if (/online/.test(n) || v.localService === false) s += 20;
  if (/^google/.test(n)) s += 25;
  if (/microsoft|apple|siri/.test(n)) s += 8;
  if (/espeak|robot|festival|pico|mbrola/.test(n)) s -= 40;
  if (langOf(v) === "de-de") s += 2; // Germany's German before Austria's and Switzerland's unless the user picks one
  return s;
}
/** A voice that sounds robotic (the user is told how to get a better one). */
export const robotic = (v: SpeechSynthesisVoice | undefined | null) => !v || voiceScore(v) < 5;

/** The device's voices for a language, best first. */
export function voicesFor(lang: string): SpeechSynthesisVoice[] {
  if (!has()) return [];
  const p = prefix(lang); let all: SpeechSynthesisVoice[] = []; try { all = speechSynthesis.getVoices?.() ?? []; } catch { /* fine */ }
  return all.filter((v) => langOf(v).startsWith(p)).sort((a, b) => voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name));
}
/** The voice the user picked for a language on this device ("" = Yuzu picks the best one). */
export const pickedVoice = (lang: string) => get("yuzu-voice-" + prefix(lang)) ?? "";
export function pickVoice(lang: string, name: string) { put("yuzu-voice-" + prefix(lang), name || null); }
/** A voice that is fetched from the internet as it speaks (Edge's "Online (Natural)" voices, Chrome's "Google Deutsch"). */
export const onlineVoice = (v: SpeechSynthesisVoice | undefined | null) => !!v && (v.localService === false || /\bonline\b/i.test(v.name));
/** The best voice for `lang` that is kept on the device (works with no connection), if there is one. */
export function localVoiceFor(lang: string): SpeechSynthesisVoice | undefined { return voicesFor(lang).find((v) => !onlineVoice(v)); }
const offline = () => { try { return typeof navigator !== "undefined" && navigator.onLine === false; } catch { return false; } };
/** The voice that reads `lang`: the user's pick if the device still has it, else the best one there is.
 *  2.4: with no connection, a voice kept on the device goes first: an online voice says nothing then, and hear-it cards were silent. */
export function voiceFor(lang: string): SpeechSynthesisVoice | undefined {
  const list = voicesFor(lang); const want = pickedVoice(lang);
  const usual = (want && list.find((v) => v.name === want)) || list[0];
  if (usual && offline() && onlineVoice(usual)) return localVoiceFor(lang) ?? usual;
  return usual;
}
let toldSilent = false;
/** Say once (per start of the app) that nothing can be heard: the screens listen for "yuzu-voice-silent". */
export function tellSilent(lang: string): void { if (toldSilent) return; toldSilent = true; try { window.dispatchEvent(new CustomEvent("yuzu-voice-silent", { detail: { lang } })); } catch { /* no window: nothing to tell */ } }
/** Reading speed, 0.6 to 1.4 (1 = the voice's normal pace), this device only. */
export function voiceSpeed(): number { const v = Number(get("yuzu-voice-speed")); return Number.isFinite(v) && v >= 0.5 && v <= 1.5 ? v : 1; }
export function setVoiceSpeed(v: number) { put("yuzu-voice-speed", String(Math.round(v * 100) / 100)); }
/** The rate to give an utterance: the language's usual pace times the user's speed; `slow` is a learner's pace. */
export function rateFor(lang: string, slow = false): number { return (slow ? 0.7 : lang.startsWith("en") ? 1.02 : 0.95) * voiceSpeed(); }
/** Set voice, language and rate on an utterance. */
export function dress(u: SpeechSynthesisUtterance, lang: string, slow = false) { u.lang = lang; u.rate = rateFor(lang, slow); const v = voiceFor(lang); if (v) u.voice = v; return u; }
/** Run `fn` when the device's voice list changes (Chrome and Edge fill it in a moment after start). */
export function onVoices(fn: () => void): () => void {
  if (!has()) return () => {};
  try { speechSynthesis.addEventListener?.("voiceschanged", fn); } catch { /* fine */ }
  return () => { try { speechSynthesis.removeEventListener?.("voiceschanged", fn); } catch { /* fine */ } };
}
