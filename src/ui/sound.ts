import { dress } from "../lib/voices";
// Card sounds: one shared <audio> element, tap-to-play buttons inside the card's shadow root,
// and Anki-style autoplay (question sounds on the front; on the back only the answer's own sounds).
let player: HTMLAudioElement | null = null;
let queue: string[] = [];
let rate = 1;
let current: HTMLElement | null = null;

function el() {
  if (!player) {
    player = new Audio(); player.preload = "auto";
    player.addEventListener("ended", () => { mark(null); playNext(); });
    player.addEventListener("error", () => { mark(null); playNext(); });
  }
  return player;
}
function mark(b: HTMLElement | null) { current?.classList.remove("playing"); current = b; b?.classList.add("playing"); }
/** "tts:<lang>:<text>" is spoken by the device's own voice (German words without a recording). */
function speakNext(spec: string) {
  const [, lang, ...rest] = spec.split(":"); const text = decodeURIComponent(rest.join(":"));
  try { if (typeof speechSynthesis === "undefined") throw 0; speechSynthesis.cancel(); const u = dress(new SpeechSynthesisUtterance(text), lang || "de-DE");
    u.onend = () => { mark(null); playNext(); }; u.onerror = () => { mark(null); playNext(); }; speechSynthesis.speak(u); } catch { mark(null); playNext(); }
}
function playNext() {
  const next = queue.shift(); if (!next) return;
  if (next.startsWith("tts:")) { speakNext(next); return; }
  const a = el(); a.src = next; try { a.defaultPlaybackRate = rate; a.playbackRate = rate; } catch { /* plays at its own speed */ } a.play().catch(() => { /* autoplay blocked until the first tap: the buttons still work */ });
}

export function stopSounds() { queue = []; if (player) { player.pause(); player.removeAttribute("src"); } try { if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); } catch { /* fine */ } mark(null); }

/** Play these sound URLs one after another (replacing what is playing). `speed` below 1 slows a recording down (its pitch is kept). */
export function playSounds(urls: string[], first?: HTMLElement, speed = 1) { stopSounds(); rate = speed; queue = [...urls]; playNext(); if (first) mark(first); }
/** 2.7: play it again, and slower: the same sounds asked for a second time within six seconds play at three-quarter speed,
 *  a third time at normal speed again. A beginner's ear needs the slow pass; the device voice already did this, recordings did not. */
export function replaySounds(urls: string[], first?: HTMLElement, now = Date.now()) {
  const key = urls.join("\n"); const slow = key === lastKey && now - lastAt < 6000 && !lastSlow; lastKey = key; lastAt = now; lastSlow = slow;
  playSounds(urls, first, slow ? 0.75 : 1); return slow;
}
let lastKey = "", lastAt = 0, lastSlow = false;

/** Wire the play buttons in a rendered card; returns the URLs autoplay would use for this side. */
export function wireSounds(root: ShadowRoot, side: "front" | "back"): string[] {
  const buttons = [...root.querySelectorAll<HTMLElement>("button.yz-sound[data-src]")];
  for (const b of buttons) b.addEventListener("click", (e) => { e.stopPropagation(); replaySounds([b.dataset.src!], b); });
  const answer = root.querySelector("#answer");
  const own = side === "back" && answer ? buttons.filter((b) => answer.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) : buttons;
  return own.map((b) => b.dataset.src!);
}

/** All sound URLs on the card (for "replay"). */
export function cardSounds(root: ShadowRoot | null | undefined): string[] {
  return root ? [...root.querySelectorAll<HTMLElement>("button.yz-sound[data-src]")].map((b) => b.dataset.src!) : [];
}

/** True while a card sound or the card's own spoken word (autoplay) is still going. */
export function soundsBusy(): boolean {
  let tts = false; try { tts = typeof speechSynthesis !== "undefined" && (speechSynthesis.speaking || speechSynthesis.pending); } catch { /* fine */ }
  return queue.length > 0 || (!!player && !player.paused && !!player.getAttribute("src")) || tts;
}
/** Resolves once the card's own sounds have finished (or after `maxMs`), so hands-free never talks over them. */
export function whenSoundsDone(maxMs = 8000): Promise<void> {
  const end = Date.now() + maxMs;
  return new Promise((resolve) => { const tick = () => (!soundsBusy() || Date.now() > end ? resolve() : setTimeout(tick, 120)); tick(); });
}
