// Gamepad (Steam Deck, Xbox/PlayStation pads): the standard mapping turned into the same keys and taps the app already
// understands, so mouse, keyboard and pad all work at once with nothing to switch.
//   Study:  A flip / Good · D-pad ← Again ↓ Hard → Good ↑ Easy (the swipe directions) · B leave · X undo · Y card info · Menu card menu · RB later
//           multiple choice (front): D-pad ↑↓ move the highlight over the options, A picks the highlighted one
//           2.5: LB hear it again (the drill's sound, the card's recording, or the line read aloud) · LT / RT previous / next word that has a meaning
//           card menu open, a sheet open or typing a hook: the D-pad moves between its buttons, A presses, B closes it
//   Else:   D-pad / left stick move between buttons · A press · B back · Y the focused row's hold menu · LB / RB previous / next tab
//           Menu start studying · View shortcuts. On a slider ← / → change its value; on a dropdown ← / → step through it, A lists it.
//   Reading (a book, PDF or story open, 2.3): RB / RT / A / D-pad → next page · LB / LT / D-pad ← previous page (held: they repeat)
//           D-pad ↑↓ a few lines (held: it keeps scrolling) · left stick ↑↓ scrolls, faster the further it is pushed · Y contents
//           X listen (PDF: pages) · Menu all commands · B back. With a panel, the find box or a sheet open the pad works that as before.
import { pickSheet, snackbar } from "../ui/kit";
const A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, LT = 6, RT = 7, VIEW = 8, MENU = 9, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;
let running = false; let prev: boolean[] = []; let stickAt = 0;
/** 2.5: what the study screen is asked for by LB and the triggers (the event "yuzu-study-act"). */
export type StudyAct = "hear" | "word+" | "word-";

// ---- 2.3: reading with the pad ---------------------------------------------------------------------------------------------
/** What a pad button does while a book is open. `page`: one page on or back · `step`: a few lines · `cmd`: something the reader opens. */
export type ReadAct = { page: 1 | -1 } | { step: 1 | -1 } | { cmd: "toc" | "aloud" | "all" };
/** What the open book is told (the event "yuzu-read"): a `ReadAct`, `repeat` when a held button turns the page again, or `by` pixels to scroll. */
export type ReadMsg = { page?: 1 | -1; repeat?: boolean; step?: 1 | -1; by?: number; cmd?: "toc" | "aloud" | "all"; /** 2.6: which button it was, for a text that is walked word by word (left out when a held button repeats) */ b?: number };
/** The pad button's meaning in an open book; null for the buttons that keep their usual meaning there (B back, View shortcuts). */
export function readerAct(b: number): ReadAct | null {
  switch (b) {
    case RB: case RT: case RIGHT: case A: return { page: 1 };
    case LB: case LT: case LEFT: return { page: -1 };
    case DOWN: return { step: 1 }; case UP: return { step: -1 };
    case Y: return { cmd: "toc" }; case X: return { cmd: "aloud" }; case MENU: return { cmd: "all" };
    default: return null;
  }
}
/** A held page button turns again after a short wait, then at a calm, even rate (a page has to be seen before the next one comes). */
export const HOLD_FIRST_MS = 480, HOLD_EVERY_MS = 340;
export function holdRepeats(heldMs: number, sinceLastMs: number): boolean { return heldMs >= HOLD_FIRST_MS && sinceLastMs >= HOLD_EVERY_MS; }
/** A held D-pad ↑ / ↓ scrolls on after its first step: pixels for `dtMs` of holding (0 until the hold is long enough to be meant). */
export const HOLD_SCROLL_MS = 260, DPAD_SPEED = 720;
export function dpadScroll(heldMs: number, dtMs: number): number { return heldMs < HOLD_SCROLL_MS ? 0 : (DPAD_SPEED * Math.min(50, Math.max(0, dtMs))) / 1000; }
/** The left stick scrolls the page: nothing inside the dead zone, slowly just past it, up to `STICK_SPEED` pixels a second at the end. Signed pixels for `dtMs`. */
export const STICK_DEAD = 0.18, STICK_SPEED = 1700;
export function stickScroll(ay: number, dtMs: number): number {
  const m = Math.abs(ay); if (!(m > STICK_DEAD)) return 0; const k = Math.min(1, (m - STICK_DEAD) / (1 - STICK_DEAD));
  return (Math.sign(ay) * STICK_SPEED * k * k * Math.min(50, Math.max(0, dtMs))) / 1000;
}
/** The stick pushed clearly sideways (not while it scrolls) turns the page: 1, -1 or 0. */
export function stickPage(ax: number, ay: number): 1 | -1 | 0 { return Math.abs(ax) > 0.8 && Math.abs(ax) > 2 * Math.abs(ay) ? (ax > 0 ? 1 : -1) : 0; }
/** A trigger counts as pressed from half way down (a finger resting on it turns no page). */
export const pressedNow = (i: number, btn: { pressed: boolean; value: number }) => (i === LT || i === RT ? btn.value > 0.5 : btn.pressed);
/** A book, PDF or story is open in the reader (and no study session is over it). */
const reading = () => !!document.querySelector(".rd-view") && !document.querySelector(".study");
/** Something is open over the page being read, or a box is being typed in: the pad works that, as it always did. */
const overBook = (active: Element | null) => !!document.querySelector(".sheet-backdrop, [role=dialog], .rd-find") || isText(active) || active?.tagName === "SELECT";
let pagedAt = 0;
const tellReader = (m: ReadMsg) => { if (m.page) pagedAt = performance.now(); window.dispatchEvent(new CustomEvent<ReadMsg>("yuzu-read", { detail: m })); };
let downAt: number[] = [], repAt: number[] = [], lastT = 0, carry = 0, stickTurnAt = 0, stickHeldAt = 0;
/** Scroll the open book by a fraction of a pixel at a time: whole pixels go out, the rest is carried to the next frame. */
function scrollBook(px: number) { if (performance.now() - pagedAt < 450) { carry = 0; return; } /* a page turn is still gliding: a pixel written now would cut it short */ carry += px; const whole = Math.trunc(carry); if (whole) { carry -= whole; tellReader({ by: whole }); } }
// Held weakly: a strong reference kept the whole screen it was on alive after that screen closed.
let lastFocusRef: WeakRef<HTMLElement> | null = null;
const lastFocusEl = () => lastFocusRef?.deref() ?? null;

function key(k: string, mods: KeyboardEventInit = {}) {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }));
  target.dispatchEvent(new KeyboardEvent("keyup", { key: k, bubbles: true, cancelable: true, ...mods })); // a press is a press: down and up
}
// 2.1: "studying" means a card is on screen. The end-of-session screen and the "how long?" screen are ordinary screens for the
// pad (move between their buttons, A presses): before, nothing on them could be pressed with the pad at all.
const studying = () => !!document.querySelector(".study .study-body[data-nid]");
/** A play panel on the card that is still being played (tiles, pairs, a drill, a scene): the pad moves between its buttons. */
// Only before the answer is up: once the grade buttons show, the D-pad grades again (a finished drill still has speaker buttons).
// The listen bar and the explain box are extras beside the card, not something to play through.
const livePanel = () => (document.querySelector(".study .answer-bar") ? null : document.querySelector<HTMLElement>(".study .paper .game:not(.done):not(.listen):not(.explain)"));
const panelButtons = (p: HTMLElement) => [...p.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
const isText = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|search|email|url|password|tel|number|)$/.test((el as HTMLInputElement).type)));
/** The Deck has no keyboard until asked for: say how, once per device, the first time the pad lands in a text field. */
function textTip(el: Element | null) {
  if (!isText(el)) return;
  try { if (localStorage.getItem("yuzu-pad-kb-tip")) return; localStorage.setItem("yuzu-pad-kb-tip", "1"); } catch { /* still say it */ }
  snackbar("Typing: Steam + X opens the on-screen keyboard (Steam Deck)");
}
/** ← / → on a slider steps it (and saves it a moment after the last step, like letting go of it). */
let commitTimer: ReturnType<typeof setTimeout> | undefined;
function stepRange(el: HTMLInputElement, dir: 1 | -1) {
  const min = Number(el.min || 0), max = Number(el.max || 100), step = Number(el.step) || 1;
  const v = Math.min(max, Math.max(min, Number(el.value) + dir * step)); if (v === Number(el.value)) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, String(+v.toFixed(6)));
  el.dispatchEvent(new Event("input", { bubbles: true }));
  clearTimeout(commitTimer); commitTimer = setTimeout(() => el.dispatchEvent(new KeyboardEvent("keyup", { key: dir > 0 ? "ArrowRight" : "ArrowLeft", bubbles: true })), 350);
}
function setSelect(el: HTMLSelectElement, i: number) {
  if (i < 0 || i >= el.options.length || i === el.selectedIndex || el.options[i].disabled) return;
  el.selectedIndex = i; el.dispatchEvent(new Event("change", { bubbles: true }));
}
/** ← / → on a dropdown moves to the previous / next choice that can be picked. */
function stepSelect(el: HTMLSelectElement, dir: 1 | -1) {
  for (let i = el.selectedIndex + dir; i >= 0 && i < el.options.length; i += dir) if (!el.options[i].disabled) { setSelect(el, i); return; }
}
/** A on a dropdown: its choices as a sheet the pad can move through (a native list can't be opened from script). */
async function openSelect(el: HTMLSelectElement) {
  const label = el.getAttribute("aria-label") || el.closest(".field")?.querySelector("label")?.textContent || "Choose";
  const i = await pickSheet(label, [...el.options].map((o) => ({ label: o.text, disabled: o.disabled })), el.selectedIndex);
  if (i !== null) setSelect(el, i);
  try { (el as any).focus({ focusVisible: true }); } catch { el.focus(); }
}
/** Everything the pad can land on, top to bottom: inside the topmost sheet when one is open. */
function focusables(): HTMLElement[] {
  const sheets = document.querySelectorAll<HTMLElement>(".sheet-backdrop, [role=dialog], .study [role=menu]"); const scope: ParentNode = sheets.length ? sheets[sheets.length - 1] : document;
  return [...scope.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], summary, input:not([type=hidden]):not([disabled]), select, textarea, [tabindex]:not([tabindex='-1'])")]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; });
}
function move(dir: 1 | -1, list = focusables()) {
  if (!list.length) return;
  const cur = document.activeElement as HTMLElement | null; let i = cur ? list.indexOf(cur) : -1;
  // 2.4: with nothing in focus the pad starts at the button a screen marks as its main one (the end of a session: Keep going or
  // Done; the first A used to land on ✕, and a second A then left)
  const first = i < 0 ? list.findIndex((el) => el.hasAttribute("data-pad-first")) : -1;
  i = first >= 0 ? first : i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length; // wraps at either end
  const el = list[i]; document.documentElement.dataset.nav = "keys"; lastFocusEl()?.classList.remove("pad-focus"); el.classList.add("pad-focus"); lastFocusRef = new WeakRef(el);
  try { (el as any).focus({ focusVisible: true, preventScroll: true }); } catch { el.focus(); }
  el.scrollIntoView({ block: "nearest", behavior: document.documentElement.dataset.effects === "off" ? "auto" : "smooth" }); // "Animations off" is honoured here too
  textTip(el);
}
function press(b: number) {
  const bubble = !!document.querySelector("[data-testid=word-bubble]");
  window.dispatchEvent(new CustomEvent("yuzu-pad", { detail: b }));
  if (bubble && b === B) return; // 2.5: B only closes a word's meaning (the study screen heard the press above)
  const active = document.activeElement as HTMLElement | null;
  // 2.3: a book is open. The shoulder buttons, the triggers, A and D-pad ← → turn its pages, D-pad ↑ ↓ move a few lines; with a
  // panel, the find box or a sheet over it the pad works that instead (and the shoulder buttons then do nothing: they neither turn
  // the page behind the panel nor leave the book for another tab).
  if (reading()) {
    if (!overBook(active)) { const act = readerAct(b); if (act) { tellReader({ ...act, b }); return; } }
    else if (b === LB || b === RB || b === LT || b === RT) return;
  }
  // Over study, a sheet, the card menu or the hook box being written takes the pad (it moves between their buttons).
  const open = !!document.querySelector(".sheet-backdrop, [role=dialog], .study [role=menu]");
  // 2.2: RB = Later also while a drill's own box has the focus (on the Deck it takes the focus by itself): the box lets go and
  // the card goes to the end. Not with a sheet, the card menu or the chapter question open, and not from the hook box being written.
  if (b === RB && studying() && !open && !(active && active.tagName === "TEXTAREA" && !active.closest(".game"))) {
    if (active && active !== document.body && isText(active)) active.blur();
    key("0"); return;
  }
  // 2.5: LB hears it again and the triggers walk the words that have a meaning. Also while a drill's box has the focus (a
  // dictation is heard again without leaving the box); not on a chapter card (any button goes on there) and not under a sheet.
  if ((b === LB || b === LT || b === RT) && studying() && !open && !document.querySelector("[data-testid=chapter-card]")) {
    window.dispatchEvent(new CustomEvent<StudyAct>("yuzu-study-act", { detail: b === LB ? "hear" : b === RT ? "word+" : "word-" })); return;
  }
  const overlay = open || (!!active && active.tagName === "TEXTAREA");
  if (studying() && !overlay) {
    if (document.querySelector("[data-testid=chapter-card]")) { key(b === B ? "Escape" : " "); return; }
    if (active?.tagName === "INPUT" && !active.closest(".game")) active.blur(); // the typed-answer box: the pad answers the card, not the box (a drill's own boxes keep the focus: the D-pad walks on from them)
    const opts = [...document.querySelectorAll<HTMLElement>(".study .mcq-opt:not([disabled])")];
    if (opts.length) { // multiple choice, front: move a highlight, A confirms; ← → do nothing (no instant wrong pick)
      if (b === UP || b === DOWN) { move(b === DOWN ? 1 : -1, opts); return; }
      // 2.4: a two-way card shows ← and → on its sides: the D-pad's ← → pick them, as the arrow keys do (they did nothing)
      if (b === LEFT || b === RIGHT) { if (opts.length === 2 && document.querySelector(".study .mcq.duel")) key(b === LEFT ? "ArrowLeft" : "ArrowRight"); return; }
      // 2.4: A with no option highlighted yet highlights the first one. It used to flip the card unanswered, and a second A then saved a grade.
      if (b === A) { if (active && opts.includes(active)) active.click(); else move(1, opts); return; }
    }
    // (options hidden until the answer was said, "Harder as you learn": A shows them)
    const ladder = !opts.length && (b === A || b === UP || b === DOWN || b === LEFT || b === RIGHT) ? document.querySelector<HTMLElement>(".study .mcq [data-testid=ladder-show]") : null;
    if (ladder) { if (b === A) ladder.click(); return; }
    // 2.1: a card that is played (build the sentence, match the pairs, put in order, a table, find the mistake…): the D-pad walks
    // its buttons and boxes and A presses the one in focus. Before, the D-pad sent 1–4 (which only took the first four tiles)
    // and A flipped the card unplayed. With nothing in the panel focused yet, A still shows the answer.
    const panel = !opts.length ? livePanel() : null;
    if (panel) {
      const list = panelButtons(panel);
      if (list.length && (b === UP || b === LEFT)) { move(-1, list); return; }
      if (list.length && (b === DOWN || b === RIGHT)) { move(1, list); return; }
      if (b === A && active && panel.contains(active) && active !== document.body) { active.click(); if (isText(active)) textTip(active); return; }
      // 2.4: A with nothing in a drill, the tiles or the pairs in focus yet goes to its first control. It used to skip the exercise
      // (the answer came up unplayed and counted as Again). A scene, a picture and a bench take A themselves, as before.
      // (the first control that does the exercise: past its loudspeaker and its Hint link, which the D-pad still reaches)
      if (b === A && list.length && panel.matches(".drill, .order-game, .match-game")) { const main = list.find((el) => !el.matches(".yz-say, .link-btn")); move(1, main ? [main] : list); return; }
    }
    if ((b === MENU || b === Y || b === X) && isText(active)) active.blur();
    if (b === A) key(" "); else if (b === B) key("Escape"); else if (b === X) key("z", { ctrlKey: true }); else if (b === Y) key("i"); else if (b === MENU) key("m");
    else if (b === LEFT) key("1"); else if (b === DOWN) key("2"); else if (b === RIGHT) key("3"); else if (b === UP) key("4");
    return;
  }
  const cur = document.activeElement as HTMLElement | null;
  if ((b === LEFT || b === RIGHT) && cur instanceof HTMLInputElement && cur.type === "range") stepRange(cur, b === LEFT ? -1 : 1);
  else if ((b === LEFT || b === RIGHT) && cur instanceof HTMLSelectElement) stepSelect(cur, b === LEFT ? -1 : 1);
  else if (b === UP || b === LEFT) move(-1); else if (b === DOWN || b === RIGHT) move(1);
  else if (b === A) { if (cur instanceof HTMLSelectElement) void openSelect(cur); else if (cur && cur !== document.body) { cur.click(); if (isText(cur)) { cur.focus(); textTip(cur); } } else move(1); }
  else if (b === B) key("Escape");
  else if (b === X && document.querySelector(".study")) key("z", { ctrlKey: true }); // the end-of-session screen: X still takes back the last answer
  else if (b === Y) { const h = cur?.closest?.("[data-hold]"); if (h) { const r = h.getBoundingClientRect(); h.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + Math.min(40, r.width / 2), clientY: r.bottom - 4 })); } }
  else if (b === LB || b === RB) window.dispatchEvent(new CustomEvent("yuzu-tab", { detail: b === LB ? -1 : 1 }));
  else if (b === MENU) { if (studying()) { if (cur && isText(cur) && cur.closest(".game")) cur.blur(); key("m"); } else window.dispatchEvent(new CustomEvent("yuzu-study")); } // over study: Menu closes the card menu again
  else if (b === VIEW) key("?");
}
function loop() {
  const pads = navigator.getGamepads?.() ?? []; const gp = [...pads].find((p) => p && p.connected);
  if (!gp) { running = false; return; }
  const now = gp.buttons.map((x, i) => pressedNow(i, x));
  const t = performance.now(); const dt = lastT ? t - lastT : 16; lastT = t;
  const [ax, ay] = [gp.axes[0] ?? 0, gp.axes[1] ?? 0];
  // 2.3: in an open book a held page button turns again at a calm rate, a held D-pad ↑ / ↓ keeps scrolling, and the stick scrolls
  // (looked up only while something is held or pushed: an idle pad costs nothing)
  const busy = now.some(Boolean) || Math.abs(ax) > STICK_DEAD || Math.abs(ay) > STICK_DEAD;
  const inBook = busy && reading() && !overBook(document.activeElement);
  for (let i = 0; i < now.length; i++) {
    if (now[i] && !prev[i]) { downAt[i] = t; repAt[i] = t; press(i); }
    else if (now[i] && inBook && i !== A) {
      const act = readerAct(i);
      if (act && "page" in act) { if (holdRepeats(t - (downAt[i] ?? t), t - (repAt[i] ?? t))) { repAt[i] = t; tellReader({ page: act.page, repeat: true }); } }
      else if (act && "step" in act) scrollBook(act.step * dpadScroll(t - (downAt[i] ?? t), dt));
    }
  }
  prev = now;
  if (!stickPage(ax, ay)) stickHeldAt = 0; // let go (or the book left): the next sideways push is a first turn again
  if (inBook) {
    scrollBook(stickScroll(ay, dt));
    const side = stickPage(ax, ay);
    if (!side) stickHeldAt = 0;
    else if (!stickHeldAt) { stickHeldAt = t; stickTurnAt = t; tellReader({ page: side }); }
    else if (holdRepeats(t - stickHeldAt, t - stickTurnAt)) { stickTurnAt = t; tellReader({ page: side, repeat: true }); }
  }
  // elsewhere the left stick works like the d-pad, repeating while held
  else if ((Math.abs(ax) > 0.6 || Math.abs(ay) > 0.6) && t - stickAt > 260) { stickAt = t; press(Math.abs(ax) > Math.abs(ay) ? (ax > 0 ? RIGHT : LEFT) : ay > 0 ? DOWN : UP); }
  requestAnimationFrame(loop);
}
export function startGamepad() {
  if (typeof window === "undefined" || !("getGamepads" in navigator)) return;
  const go = () => { if (!running) { running = true; prev = []; downAt = []; repAt = []; lastT = 0; carry = 0; stickHeldAt = 0; requestAnimationFrame(loop); } };
  window.addEventListener("gamepadconnected", go);
  if ([...(navigator.getGamepads?.() ?? [])].some(Boolean)) go();
  const clear = () => { lastFocusEl()?.classList.remove("pad-focus"); lastFocusRef = null; };
  document.addEventListener("pointerdown", clear, true);
  // the pad ring goes as soon as focus moves some other way (Tab, a click, a sheet opening), so only one place looks focused
  document.addEventListener("keydown", (e) => { if (e.isTrusted && e.key === "Tab") clear(); }, true);
  document.addEventListener("focusin", (e) => { const l = lastFocusEl(); if (l && e.target !== l) clear(); }, true);
}
/** For tests: act as if a pad button was pressed. */
export const padPress = press;
