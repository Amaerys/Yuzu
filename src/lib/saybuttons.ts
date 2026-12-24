// A small speaker beside each sentence in the card's language (1.16.1): tap it to hear that sentence alone, tap again to
// hear it again. Translations (<small>, .en, lang="en", data-yuzu-nosay) never get one; a cloze gap is read as a pause.
// A deck can choose: data-yuzu-say on an element makes it one speaker (the attribute's text is read, else the element's).
// 2.14.1: what stands apart on the page is read apart. A deck that lays its lines out with <span style="display:block">, a row
// of word boxes (display:flex) or Yuzu's own article span had its pieces read glued together ("Wirgehenheute"), which
// teaches wrong German by ear. Two looks: the element's own style attribute here, before the card is placed, and the styles
// the page really gives it (the deck's classes) in respaceSay, once it is placed.
const BLOCK = /^(DIV|P|LI|UL|OL|TABLE|TR|TD|TH|TBODY|THEAD|TFOOT|H[1-6]|BLOCKQUOTE|DD|DT|DL|SECTION|ARTICLE|HEADER|FOOTER|FIGURE|FIGCAPTION|PRE|HR|BR|DETAILS|SUMMARY|CENTER|ASIDE|NAV|MAIN)$/;
const NEVER = /^(SCRIPT|STYLE|BUTTON|AUDIO|VIDEO|IMG|SVG|CODE|INPUT|TEXTAREA|SELECT|TEMPLATE|RT|RP|NOSCRIPT|IFRAME|CANVAS|MATH)$/;
const styleOf = (el: Element) => el.getAttribute("style") ?? "";
const DISPLAY = /(?:^|;)\s*display\s*:\s*([a-z-]+)/i;
const shown = (el: Element) => (DISPLAY.exec(styleOf(el))?.[1] ?? "").toLowerCase();
const BLOCKY = /^(block|list-item|table|flow-root)$/, ROWY = /^(inline-)?(flex|grid)$/, APART = /^inline-(block|flex|grid|table)$/;
/** A row of boxes (word tiles, a sentence bracket): one line, its boxes a word apart. A long one is a page layout, read piece by piece. */
const isRow = (el: Element) => ROWY.test(shown(el)) && (el.textContent ?? "").length <= 220;
const isBlockEl = (el: Element) => BLOCK.test(el.tagName) || BLOCKY.test(shown(el)) || ROWY.test(shown(el));
/** Stands apart from its neighbours though no space is typed (an inline box; Yuzu's own article span, spaced by a margin). */
const isApart = (el: Element) => APART.test(shown(el)) || el.classList.contains("va");
const isHidden = (el: Element) => el.hasAttribute("hidden") || /(?:^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(styleOf(el));
/** A small spaced capital label over or before a line ("SCHON GEWUSST?", a speaker's name tag): never read. */
const isLabel = (el: Element) => { const s = styleOf(el); return /(?:^|;)\s*text-transform\s*:\s*uppercase/i.test(s) && /(?:^|;)\s*letter-spacing\s*:/i.test(s); };
const isTranslation = (el: Element) => el.tagName === "SMALL" || el.classList.contains("en") || el.classList.contains("yz-say") || el.classList.contains("eyebrow") || /^en/i.test(el.getAttribute("lang") ?? "") || el.getAttribute("aria-hidden") === "true" || el.hasAttribute("data-yuzu-nosay");
const skipTag = (el: Element) => NEVER.test(el.tagName) || isTranslation(el);
const skip = (el: Element) => skipTag(el) || isHidden(el) || isLabel(el);


const DE = new Set("der die das den dem des ein eine einen einem einer eines und ist sind nicht mit ich du er sie es wir ihr zu von auf für sich auch noch nur schon aber oder wie was wer wo wenn dass weil als bei nach aus um mein dein sein ihm ihn uns euch hat habe haben wird werden war waren kann muss soll will mir dir im am zum zur vom beim ins doch ja nein kein keine hier dort jetzt heute sehr gern gerne".split(" "));
const EN = new Set("the a an and is are not with i you he she it we they to of on for also only already but or how what who where if that because as at after from my your his her him them us has have had will would was were can must should me our this these those there here now today very yes no".split(" "));
/** Whether a line reads as the card's language (German for now; other languages: any line that isn't English). */
export function looksLike(text: string, lang: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? []; if (!words.length) return false;
  let de = 0, en = 0; for (const w of words) { if (DE.has(w)) de++; if (EN.has(w)) en++; }
  if (/[äöüß]/i.test(text)) de += 2;
  if (!lang.startsWith("de")) return en <= de || en < words.length / 4;
  if (de !== en) return de > en;
  // no small words either way (one or two words, a heading): a German noun (capital inside), or a German-looking ending
  return /\s\p{Lu}/u.test(text.trim()) || /(ung|keit|heit|chen|lich|isch|ieren|en|st|t)\b/i.test(text) && !/(ing|tion|ly|ed)\b/i.test(text);
}
/** loose: every element stands apart. Only used to judge the language of a line whose words a deck spaces with class styles, which are not known yet. */
const textOf = (n: Node, inRow = false, loose = false): string => {
  if (n.nodeType === 3) return n.textContent ?? "";
  if (n.nodeType !== 1 || skip(n as Element)) return "";
  const e = n as Element; if (e.tagName === "BR") return " ";
  const row = ROWY.test(shown(e)); let s = ""; for (const c of e.childNodes) s += textOf(c, row, loose);
  return loose || inRow || row || isBlockEl(e) || isApart(e) ? " " + s + " " : s;
};
/** The text as it is said: no sound tags, single spaces, no space before a full stop or comma that an inline box left there. */
const clean = (raw: string) => raw.replace(/\[(tts|sound):[^\]]*\]/g, "").replace(/\u2060/g, "").replace(/\s+/g, " ").replace(/ ([,.;:!?])/g, "$1").trim();
/** A cloze gap is read as a pause, so the sentence around it can still be heard without giving the answer away. */
const withGaps = (text: string) => text.replace(/\[[^\]]{0,60}\]|_{3,}/g, " … ").replace(/\s+/g, " ").trim();
/** A cloze gap on the front ([...] or a hint in brackets), or a blank to fill: reading it would say nothing useful. */
const hasGap = (nodes: Node[], text: string) => /\[(\.\.\.|…)\]|_{3,}/.test(text) || nodes.some((x) => x.nodeType === 1 && ((x as Element).matches(".cloze") && /^\[/.test(x.textContent ?? "") || [...(x as Element).querySelectorAll(".cloze")].some((c) => /^\[/.test(c.textContent ?? ""))));
/** One line cut into its sentences, where a sentence ends inside plain text ("… kalt. Die Nacht …"): each gets its own speaker. */
const END = /[.!?…][“”"»«]?\s+(?=[„"»«(]?\p{Lu})/gu; const ABBR = /(^|\s)(Dr|Hr|Fr|Nr|St|ca|bzw|usw|etc|vgl|z|B|d|h|u|a|S|Prof|Mr|Mrs|Ms)\.$/;
function sentences(nodes: Node[]): Node[][] {
  const out: Node[][] = []; let cur: Node[] = []; let len = 0;
  for (const n of nodes) {
    if (n.nodeType !== 3) { cur.push(n); len += (n.textContent ?? "").length; continue; }
    let t = n as Text;
    for (;;) {
      const v = t.data; let cut = -1; END.lastIndex = 0; let m: RegExpExecArray | null;
      while ((m = END.exec(v))) { const end = m.index + m[0].length; const before = v.slice(0, m.index + 1); if (len + m.index >= 8 && !ABBR.test(before.trimEnd()) && end < v.length) { cut = end; break; } }
      if (cut < 0) { cur.push(t); len += v.length; break; }
      const rest = t.splitText(cut); cur.push(t); out.push(cur); cur = []; len = 0; t = rest;
    }
  }
  if (cur.length) out.push(cur); return out;
}
const hasBlock = (el: Element): boolean => [...el.children].some((c) => isBlockEl(c) || hasBlock(c));
const ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/></svg>';
/** Keeps the speaker on the line of the last word (a word joiner: no line break before the button), so it never stands alone on a line. */
const JOIN = "\u2060";

/** Adds the speakers to a card's content before it is shown. Returns how many were added. */
export function addSayButtons(root: ParentNode, lang: string, doc: Document = document): number {
  let n = 0;
  const button = (say: string) => { const b = doc.createElement("button"); b.type = "button"; b.className = "yz-say"; b.title = "Read this sentence"; b.setAttribute("aria-label", "Read: " + say.slice(0, 80)); b.dataset.say = say.slice(0, 600); b.innerHTML = ICON; return b; };
  const flush = (all: Node[], parent: Node) => { for (const g of sentences(all)) one(g, parent); };
  const one = (nodes: Node[], parent: Node) => {
    if (!nodes.length) return;
    const text = clean(nodes.map((x) => textOf(x)).join(""));
    const say = hasGap(nodes, text) ? withGaps(text) : text;
    if ((say.match(/ · /g) ?? []).length >= 2) return; // a label line (Medizin · Wörter · A2), not a sentence
    if (say.length < 2 || !/\p{L}{2}/u.test(say.replace(/…/g, ""))) return;
    if (!looksLike(say, lang) && !(nodes.some((x) => x.nodeType === 1) && looksLike(clean(nodes.map((x) => textOf(x, false, true)).join("")), lang))) return;
    const row = nodes.length === 1 && nodes[0].nodeType === 1 && isRow(nodes[0] as Element) ? (nodes[0] as Element) : null;
    if (row) { row.classList.add("yz-line"); row.append(button(say)); n++; return; } // a row of boxes: the speaker is its last box
    const wrap = doc.createElement("span"); wrap.className = "yz-line";
    parent.insertBefore(wrap, nodes[0]); for (const x of nodes) wrap.appendChild(x);
    wrap.after(doc.createTextNode(JOIN), button(say)); n++;
  };
  const walk = (el: ParentNode) => {
    let cur: Node[] = [];
    for (const c of [...el.childNodes]) {
      if (c.nodeType === 3) { if ((c.textContent ?? "").trim() || cur.length) cur.push(c); continue; }
      if (c.nodeType !== 1) continue; const e = c as Element;
      if (e.hasAttribute("data-yuzu-say")) { // the deck's own choice (2.0): exactly this, read as written (or the attribute's text)
        flush(cur, el as Node); cur = []; const say = (e.getAttribute("data-yuzu-say") || textOf(e)).replace(/\s+/g, " ").trim();
        if (say) { e.classList.add("yz-line"); const b = button(say); b.dataset.own = "1"; e.after(b); n++; }
        continue;
      }
      if (isHidden(e)) { if (cur.length) cur.push(e); continue; } // a hidden piece inside a line does not cut the line in two (and is never read)
      if (skip(e)) { flush(cur, el as Node); cur = []; continue; }
      if (isRow(e) && !e.querySelector("[data-yuzu-say]")) { flush(cur, el as Node); cur = []; one([e], el as Node); continue; }
      if (isBlockEl(e) || hasBlock(e)) { flush(cur, el as Node); cur = []; if (!/^(BR|HR)$/.test(e.tagName)) walk(e); continue; }
      cur.push(e);
    }
    flush(cur, el as Node);
  };
  walk(root); return n;
}

/** What the page says about an element once the card is placed (the deck's classes included). */
export interface Look { display: string; visibility: string; textTransform: string; letterSpacing: string }
const px = (v: string) => parseFloat(v) || 0;
/**
 * 2.14.1: once the card is on the page, every sentence speaker is checked against what is really shown: a piece that the
 * deck's styles hide is not read, pieces that stand apart (blocks, boxes, the cells of a row) are read apart, and a
 * speaker that ended up alone under a block moves to the end of that block's last line. → how many speakers changed.
 */
export function respaceSay(root: ParentNode, look: (el: Element) => Look = (el) => getComputedStyle(el)): number {
  let changed = 0;
  for (const b of [...root.querySelectorAll<HTMLElement>(".yz-say")]) {
    if (b.dataset.own) continue;
    const prev = b.previousElementSibling, up = b.parentElement;
    const line = prev?.classList.contains("yz-line") ? prev : up?.classList.contains("yz-line") ? up : null;
    if (!line || !line.querySelector("*:not(.yz-say)")) continue; // plain text: nothing to learn from the page
    const live = (n: Node, inRow: boolean, top: boolean): string => {
      if (n.nodeType === 3) return n.textContent ?? "";
      if (n.nodeType !== 1 || skipTag(n as Element)) return "";
      const e = n as Element; if (e.tagName === "BR") return " ";
      const cs = look(e); const d = cs.display || "inline";
      if (d === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return "";
      if (!top && cs.textTransform === "uppercase" && px(cs.letterSpacing) > 0) return ""; // a label
      const row = /flex|grid/.test(d); let s = ""; for (const c of e.childNodes) s += live(c, row, false);
      if (top) return s;
      const apart = inRow || row || !/^(inline|contents|ruby|ruby-base|ruby-text)$/.test(d) || e.classList.contains("va"); // by its box only: a margin or padding does not make two words (an ending marked inside a word has padding too)
      return apart ? " " + s + " " : s;
    };
    const text = clean(live(line, false, true)); const say = hasGap([line], text) ? withGaps(text) : text;
    if (say.length < 2 || !/\p{L}{2}/u.test(say.replace(/…/g, ""))) { if (b.previousSibling?.nodeType === 3 && b.previousSibling.textContent === JOIN) b.previousSibling.remove(); b.remove(); changed++; continue; }
    if (say.slice(0, 600) !== b.dataset.say) { b.dataset.say = say.slice(0, 600); b.setAttribute("aria-label", "Read: " + say.slice(0, 80)); changed++; }
    if (line !== prev) continue;
    // under a block the speaker would stand alone on a line of its own: it goes to the end of the last block's text
    let target: Element | null = null, cur: Element = line;
    for (;;) {
      let last: ChildNode | null = cur.lastChild; while (last && (last.nodeType !== 1 && !(last.textContent ?? "").replace(/\u2060/g, "").trim() || last.nodeType === 1 && (last as Element).classList.contains("yz-say"))) last = last.previousSibling;
      if (!last || last.nodeType !== 1) break;
      const d = look(last as Element).display; if (!/^(block|flex|grid|list-item|table|flow-root)$/.test(d)) break;
      target = last as Element; cur = target;
    }
    if (target) { if (b.previousSibling?.nodeType === 3 && b.previousSibling.textContent === JOIN) b.previousSibling.remove(); if (/flex|grid/.test(look(target).display)) target.append(b); else target.append(b.ownerDocument.createTextNode(JOIN), b); changed++; }
  }
  return changed;
}
