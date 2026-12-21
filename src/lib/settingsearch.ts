// 2.3: search in Settings. Nothing here keeps a second list of the settings: the page itself is read (`scanSettings`). Every row
// that is drawn the usual way (a tick box in a label, a field with its label, a group of choices, a slider, a button, a group's
// heading, a section) is found by the words on it, folded sections included, because a closed section is still in the page.
// A row drawn another way can name itself: data-set="Label|extra words to find it by".
// What the words on a row would miss ("dark" for the colours, "controller" for the gamepad) is in WORDS below, by pattern.

export type SetKind = "toggle" | "choice" | "slider" | "field" | "action" | "group" | "section";
export interface SetEntry {
  /** section id + folded label: the same row found again after the page was drawn anew */
  key: string;
  label: string;
  /** the rest of the words on the row (the explanation after the label) */
  detail: string;
  section: string; sectionId: string;
  kind: SetKind;
  /** On / Off, or the choice that is set. Never the text of a typed field (a token, a name). */
  value?: string;
  /** extra words to find it by */
  words: string;
  el?: HTMLElement;
}

/** Lower case, accents off (ä = a, é = e), ß = ss, everything that is not a letter or a digit is a gap. */
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Extra words by what the row or its section says (folded text). One row can take several lines. */
const WORDS: [RegExp, string][] = [
  [/\b(colours|interface|slate cards|card look|subject designs)\b/, "theme dark light night mode appearance color colors skin look design style"],
  [/\binterface\b/, "arcade pixel 8 bit clean paper retro"],
  [/\btext size\b/, "font bigger smaller larger zoom letters type size"],
  [/\b(sound effects|play card sounds)\b/, "audio volume mute noise blips sfx"],
  [/\b(vibrat|haptic)/, "buzz haptic vibration touch"],
  [/\b(animation|effects|motion)\b/, "animations motion reduce effects"],
  [/\b(swipe|wheel|gesture)/, "gesture gestures touch finger"],
  [/\b(gamepad|controller|controls)\b/, "controller gamepad pad joystick steam deck buttons keys keyboard shortcuts"],
  [/\b(no limits|new cards per day|max due cards)\b/, "limit limits cap caps daily maximum unlimited how many"],
  [/\bdaily review goal\b/, "target goal reviews per day"],
  [/\bnew day starts\b/, "rollover midnight night shift day start time"],
  [/\border of due cards\b/, "sort sorting order shuffle random"],
  [/\b(recall|retention|scheduler weights|tune to my history)\b/, "fsrs scheduler algorithm retention recall memory interval intervals spacing optimize"],
  [/\b(easy days|light days|break|rest days|holiday)\b/, "vacation holiday pause day off lighter easy days shift"],
  [/\bbury siblings\b/, "sibling siblings same note reverse"],
  [/\b(forgotten|leech)/, "leech leeches hard cards lapses"],
  [/\b(retire|mastered)\b/, "master mastered retire finished known"],
  [/\b(voice|speed)\b/, "voice speak speech read aloud tts pronunciation listen audio german"],
  [/\bspeaker\b/, "read aloud voice listen audio"],
  [/\b(type the answer|dictation)\b/, "typing keyboard write spelling typed answers"],
  [/\bcheck with ai\b/, "ai claude haiku grading api key second opinion"],
  [/\bder die das\b/, "gender article articles colour colours color nouns"],
  [/\breverse cards\b/, "both directions english german reversed"],
  [/\b(exam|countdown)\b/, "test date deadline"],
  [/\breminder/, "notification notifications remind alarm"],
  [/\b(choose files|skip the languages decks|import)\b/, "anki apkg colpkg pack deck file curation add cards bring in upload"],
  [/\bundo import\b/, "revert take back import"],
  [/\b(inbox|weekly review|cards to improve|needs improving)\b/, "claude packs improve review"],
  [/\b(media|images|pictures|sounds|hidden fields)\b/, "media images pictures photos audio files storage"],
  [/\b(sync|synced)\b/, "sync synchronise synchronize cloud devices phone"],
  [/\b(google|drive)\b/, "google drive account sign in login cloud"],
  [/\b(github|repository|token)\b/, "github repo repository token pat"],
  [/\b(sign in|stays signed in|reconnect)\b/, "login log in sign in google account stay signed"],
  [/\b(citrus|shifts|rota)\b/, "citrus maxima rota schedule shifts plan hub"],
  [/\bdevice s name\b/, "device name phone steam deck"],
  [/\b(backup|back up|restore|quick backup|full backup)\b/, "backup backups restore export save copy file download recover"],
  [/\b(wipe|erase|delete everything|start over)\b/, "reset wipe erase delete clear everything start over"],
  [/\b(diagnostics|problem|errors|repair|storage)\b/, "diagnostics debug error errors log repair fix storage space broken report"],
  [/\b(story look|stories open)\b/, "story chapter visual novel"],
  [/\btoday screen\b/, "home layout calm everything"],
  [/\b(streak)\b/, "streak days in a row"],
  [/\b(ask how long|break reminder)\b/, "session timer length minutes plan"],
];
/** A section's own words: what it holds that may not be drawn right now (signed-out Google, a list that loads when opened). */
const SECTION_WORDS: Record<string, string> = {
  "s-look": "theme dark light colours text size font sound gestures swipe animations appearance",
  "s-study": "new cards limit limits cap goal recall retention scheduler fsrs order leech mastered streak session bury",
  "s-lang": "voice read aloud speak dictation typing german der die das reverse ai check",
  "s-exam": "exam date countdown",
  "s-remind": "reminder notification",
  "s-import": "import anki apkg colpkg pack curation deck file undo import",
  "s-claude": "claude inbox packs improve weekly review",
  "s-media": "media images pictures sounds audio files hidden fields autoplay",
  "s-google": "sync google drive github token repository sign in login account device name citrus shifts rota backups on drive stay signed in",
  "s-data": "backup backups restore export wipe erase reset delete everything file",
  "s-diag": "diagnostics storage errors problem log repair report version",
};

/** The extra words for a row, from what it and its section say. */
export function wordsFor(label: string, own = ""): string {
  const text = fold(label + " " + own); const out = [own];
  for (const [re, w] of WORDS) if (re.test(text)) out.push(w);
  return fold(out.join(" "));
}
export const sectionWords = (id: string) => SECTION_WORDS[id] ?? "";

// ---------------------------------------------------------------------------------------------------------------- the matcher
const near = (w: string, t: string) => { // one slip (a wrong, missing, extra or swapped letter) against the start of a word
  if (w.length < 5) return false;
  for (const len of [w.length - 1, w.length, w.length + 1]) { if (len < 1 || len > t.length) continue; if (oneOff(w, t.slice(0, len))) return true; }
  return false;
};
function oneOff(a: string, b: string): boolean {
  if (a === b) return true; const la = a.length, lb = b.length; if (Math.abs(la - lb) > 1) return false;
  let i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
/** How well one typed word fits a text: a whole word, the start of a word, inside a word, one slip. 0 = not at all. */
function fit(w: string, text: string): number {
  if (!text) return 0; let best = 0;
  for (const t of text.split(" ")) {
    const s = t === w ? 1 : t.startsWith(w) ? 0.85 : w.length >= 3 && t.includes(w) ? 0.6 : near(w, t) ? 0.45 : 0;
    if (s > best) { best = s; if (best === 1) break; }
  }
  return best;
}
const KIND_BONUS: Record<SetKind, number> = { toggle: 6, choice: 6, slider: 6, field: 5, action: 3, group: 2, section: 4 };

export interface SetHit { entry: SetEntry; score: number; }
/**
 * The entries that fit every typed word, best first. A word counts most on the label, then on the row's extra words, then on
 * the rest of the row's text, and least on the section's name (so "sync" lists the rows called sync before everything that
 * merely lives in the Sync section).
 */
export function searchSettings(entries: SetEntry[], query: string, max = 10): SetHit[] {
  const words = fold(query).split(" ").filter(Boolean); if (!words.length) return [];
  const hits: SetHit[] = [];
  for (const e of entries) {
    const label = fold(e.label), detail = fold(e.detail), section = fold(e.section), extra = e.words; let score = 0, ok = true, onLabel = 0;
    for (const w of words) {
      const l = fit(w, label); const x = fit(w, extra); const d = fit(w, detail); const s = e.kind === "section" ? 0 : fit(w, section);
      const got = Math.max(l * 100, x * 58, d * 42, s * 24);
      if (!got) { ok = false; break; }
      if (l * 100 >= got) onLabel++;
      score += got;
    }
    if (!ok) continue;
    if (label.startsWith(words[0])) score += 12;
    if (onLabel === words.length && label.split(" ").length <= words.length + 1) score += 8; // nearly the whole label was typed
    hits.push({ entry: e, score: score / words.length + KIND_BONUS[e.kind] });
  }
  hits.sort((a, b) => b.score - a.score || a.entry.label.length - b.entry.label.length || (a.entry.label < b.entry.label ? -1 : 1));
  return hits.slice(0, max);
}
/** Sections to offer when nothing fits: those that share the start of a typed word, else all of them. */
export function nearSections(entries: SetEntry[], query: string): SetEntry[] {
  const secs = entries.filter((e) => e.kind === "section"); const words = fold(query).split(" ").filter((w) => w.length >= 2);
  const close = secs.filter((e) => { const text = (fold(e.label) + " " + e.words).split(" "); return words.some((w) => text.some((t) => t.startsWith(w.slice(0, 3)) || w.startsWith(t.slice(0, 4)) && t.length >= 4)); });
  return close.length ? close : secs;
}

// ------------------------------------------------------------------------------------------------------------ reading the page
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
/** The label of a row: its bold start if it has one, else its words up to the explanation (": …" or " (…"). */
function split(full: string, bold?: string | null): { label: string; detail: string } {
  full = clean(full); if (bold && clean(bold) && full.startsWith(clean(bold))) { const b = clean(bold); return { label: b, detail: clean(full.slice(b.length)) }; }
  const m = /^(.{3,64}?)(?::\s| \(| — | – |\. )/.exec(full);
  if (m && m[1].split(" ").length >= 1) return { label: clean(m[1]), detail: clean(full.slice(m[1].length).replace(/^[:(\s—–.]+/, "")) };
  return full.length <= 70 ? { label: full, detail: "" } : { label: clean(full.slice(0, 68).replace(/\s+\S*$/, "")) + "…", detail: full };
}
/** A row's text without what is shown small and grey beside it (kept as its detail). */
function textOf(el: Element): { main: string; muted: string } {
  let main = "", muted = "";
  const walk = (n: Node, grey: boolean) => {
    if (n.nodeType === 3) { if (grey) muted += n.textContent; else main += n.textContent; return; }
    if (n.nodeType !== 1) return; const e = n as Element; const tag = e.tagName;
    if (tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON" || tag === "SCRIPT" || tag === "STYLE") return;
    const g = grey || e.classList.contains("muted"); for (const c of e.childNodes) walk(c, g); if (tag === "DIV" || tag === "P" || tag === "LI") { if (g) muted += " "; else main += " "; }
  };
  walk(el, false); return { main: clean(main), muted: clean(muted) };
}
const SKIP_BUTTON = /^(show|hide|stop|test|cancel|ok|yes|no|close|done|[−+\-×✕]|\d+)$/i;

/**
 * Every setting on the page, in page order. `root` is the Settings screen. Rows in a folded section are read too.
 * The same label twice in one section is listed once (the first).
 */
export function scanSettings(root: ParentNode): SetEntry[] {
  const out: SetEntry[] = []; const seen = new Set<string>();
  const sectionOf = (el: Element) => { const d = el.closest("details.section"); const s = d?.querySelector(":scope > summary"); let name = ""; if (s) for (const c of s.childNodes) { if (c.nodeType === 3) name += c.textContent; else break; } return { id: d?.id ?? "", name: clean(name) || clean(s?.textContent ?? "") }; };
  const add = (el: HTMLElement, kind: SetKind, label: string, detail = "", value?: string, own = "", anywhere = false) => {
    label = clean(label); if (label.length < 2) return; const sec = sectionOf(el); if (kind !== "section" && !sec.id && !anywhere) return; // only rows inside a section, or ones that name themselves
    const key = sec.id + "|" + kind[0] + "|" + fold(label); if (seen.has(key) || seen.has(sec.id + "|*|" + fold(label))) return; seen.add(key); seen.add(sec.id + "|*|" + fold(label));
    out.push({ key, label, detail: clean(detail), section: kind === "section" ? "" : sec.name, sectionId: sec.id, kind, value, words: (wordsFor(label, own) + (kind === "section" ? " " + fold(sectionWords(sec.id)) : "")).trim(), el });
  };
  const all = root.querySelectorAll<HTMLElement>("[data-set], details.section, details.section details, fieldset.set-group, label, [role=radiogroup], .kit-slider, input[type=range], .themes, button");
  for (const el of all) {
    if (el.closest("[data-set-skip]")) continue;
    const named = el.getAttribute("data-set");
    if (named !== null) { const [l, ...w] = named.split("|"); const t = textOf(el); const cb = el.querySelector<HTMLInputElement>("input[type=checkbox]"); add(el, cb ? "toggle" : el.tagName === "BUTTON" ? "action" : "field", l || split(t.main).label, l ? "" : t.main + " " + t.muted, cb ? (cb.checked ? "On" : "Off") : undefined, w.join(" "), true); continue; }
    if (el.closest("[data-set]")) continue; // a named row speaks for what is inside it
    const tag = el.tagName;
    if (tag === "DETAILS") {
      const sum = el.querySelector<HTMLElement>(":scope > summary"); if (!sum) continue;
      if (el.classList.contains("section")) { const sec = sectionOf(el); const t = textOf(sum); add(el, "section", sec.name, t.muted); }
      else { const t = textOf(sum); add(el, "group", t.main.replace(/\s*\(\d[\d,.]*\)\s*$/, "") || t.muted, t.muted); }
    } else if (tag === "FIELDSET") {
      const lg = el.querySelector<HTMLElement>(":scope > legend"); if (lg) add(el, "group", clean(lg.textContent ?? ""));
    } else if (tag === "LABEL") {
      if (el.classList.contains("adv-toggle")) continue;
      const cb = el.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (cb) { const t = textOf(el); const s = split(t.main, el.querySelector("b")?.textContent); add(el, "toggle", s.label, s.detail + " " + t.muted, cb.checked ? "On" : "Off"); continue; }
      const field = el.parentElement?.classList.contains("field") ? el.parentElement : null; if (!field) continue;
      const t = textOf(el); const sel = field.querySelector<HTMLSelectElement>("select"); const hint = field.querySelector(":scope > .small.muted, :scope > span.muted");
      const range = field.querySelector<HTMLInputElement>("input[type=range][aria-label]"); const own = split(t.main.replace(/\s·\s.*$/, ""));
      if (range) { add(field, "slider", range.getAttribute("aria-label")!, own.label + " " + own.detail + " " + t.muted); continue; }
      add(field, sel ? "choice" : field.querySelector("button") && !field.querySelector("input:not([type=file]):not([type=hidden])") ? "action" : "field", own.label, own.detail + " " + t.muted + " " + clean(hint?.textContent ?? ""), sel ? clean(sel.selectedOptions?.[0]?.textContent ?? "") : undefined);
    } else if (el.getAttribute("role") === "radiogroup") {
      const name = el.getAttribute("aria-label") ?? ""; const prev = el.previousElementSibling; const row = prev && prev.classList.contains("row") && !prev.querySelector("input, select, button") ? clean(prev.textContent ?? "") : clean(el.parentElement?.classList.contains("row") ? textOf(el.parentElement).main : "");
      const on = el.querySelector("[aria-checked=true]"); const next = el.nextElementSibling; const hint = next && next.tagName === "P" && next.classList.contains("muted") ? clean(next.textContent ?? "") : "";
      add(el, "choice", name || row, row + " " + hint, on ? clean(on.textContent ?? "") : undefined);
    } else if (el.classList.contains("kit-slider")) {
      const l = el.querySelector(".kit-slider-label"); const sub = l?.nextElementSibling; add(el, "slider", clean(l?.textContent ?? ""), clean(sub?.textContent ?? ""), clean(el.querySelector(".kit-num")?.textContent ?? "") || undefined);
    } else if (tag === "INPUT") {
      if (el.closest(".kit-slider") || (el as HTMLInputElement).type !== "range") continue; const name = el.getAttribute("aria-label"); const field = el.closest<HTMLElement>(".field");
      if (name && !(field && field.querySelector(":scope > label"))) add(field ?? el, "slider", name); // (a field with its own label was listed by that label, under the slider's name)
    } else if (el.classList.contains("themes")) {
      const prev = el.previousElementSibling; add(el, "choice", clean(prev?.textContent ?? "") || "Colours", "", clean(el.querySelector("button.on")?.textContent ?? "") || undefined);
    } else if (tag === "BUTTON") {
      if (el.getAttribute("role") === "radio" || el.closest("[role=radiogroup], .themes, .kit-slider, summary, .jump-row, .set-search") || el.classList.contains("kit-step") || el.classList.contains("chip") || el.classList.contains("link-btn")) continue;
      const text = clean(el.textContent ?? ""); if (!text || text.length > 48 || SKIP_BUTTON.test(text) || /…$/.test(text)) continue;
      add(el, "action", text.replace(/^\d+\.\s*/, ""));
    }
  }
  return out;
}

/** Open what the row is folded inside, bring it into view, mark it for a moment and hand the keys to its control. */
export function revealSetting(el: HTMLElement, opts: { markMs?: number; smooth?: boolean } = {}): void {
  for (let p: HTMLElement | null = el; p; p = p.parentElement) if (p instanceof HTMLDetailsElement && !p.open) p.open = true;
  const mark = el.tagName === "DETAILS" ? (el.querySelector<HTMLElement>(":scope > summary") ?? el) : el.getAttribute("role") === "radiogroup" || el.classList.contains("themes") ? el : el;
  document.querySelectorAll(".set-found").forEach((x) => x.classList.remove("set-found"));
  mark.classList.add("set-found"); setTimeout(() => mark.classList.remove("set-found"), opts.markMs ?? 2600);
  try { mark.scrollIntoView({ block: "center", behavior: opts.smooth ? "smooth" : "auto" }); } catch { /* an old browser: the focus below scrolls */ }
  const control = mark.matches("button, summary, input, select") ? mark : mark.querySelector<HTMLElement>("input:not([type=hidden]):not([type=file]):not(:disabled), select:not(:disabled), button:not(:disabled), summary");
  if (control) { try { (control as any).focus({ preventScroll: true, focusVisible: true }); } catch { control.focus(); } }
}
