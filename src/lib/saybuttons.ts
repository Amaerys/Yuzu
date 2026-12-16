// A small speaker beside each sentence in the card's language (1.16.1): tap it to hear that sentence alone, tap again to
// hear it again. Translations (<small>, .en, lang="en", data-yuzu-nosay) never get one; a cloze gap is read as a pause.
// A deck can choose: data-yuzu-say on an element makes it one speaker (the attribute's text is read, else the element's).
const BLOCK = /^(DIV|P|LI|UL|OL|TABLE|TR|TD|TH|TBODY|THEAD|TFOOT|H[1-6]|BLOCKQUOTE|DD|DT|DL|SECTION|ARTICLE|HEADER|FOOTER|FIGURE|FIGCAPTION|PRE|HR|BR|DETAILS|SUMMARY|CENTER|ASIDE|NAV|MAIN)$/;
const NEVER = /^(SCRIPT|STYLE|BUTTON|AUDIO|VIDEO|IMG|SVG|CODE|INPUT|TEXTAREA|SELECT|TEMPLATE|RT|RP|NOSCRIPT|IFRAME|CANVAS|MATH)$/;
const isTranslation = (el: Element) => el.tagName === "SMALL" || el.classList.contains("en") || el.classList.contains("yz-say") || el.classList.contains("eyebrow") || /^en/i.test(el.getAttribute("lang") ?? "") || el.getAttribute("aria-hidden") === "true" || el.hasAttribute("data-yuzu-nosay");
const skip = (el: Element) => NEVER.test(el.tagName) || isTranslation(el);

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
const textOf = (n: Node): string => {
  if (n.nodeType === 3) return n.textContent ?? "";
  if (n.nodeType !== 1 || skip(n as Element)) return "";
  if ((n as Element).tagName === "BR") return " ";
  let s = ""; for (const c of n.childNodes) s += textOf(c); return s;
};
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
const hasBlock = (el: Element): boolean => [...el.children].some((c) => BLOCK.test(c.tagName) || hasBlock(c));
const ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/></svg>';

/** Adds the speakers to a card's content before it is shown. Returns how many were added. */
export function addSayButtons(root: ParentNode, lang: string, doc: Document = document): number {
  let n = 0;
  const flush = (all: Node[], parent: Node) => { for (const g of sentences(all)) one(g, parent); };
  const one = (nodes: Node[], parent: Node) => {
    if (!nodes.length) return;
    const text = nodes.map(textOf).join("").replace(/\[(tts|sound):[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
    // a cloze gap is read as a pause, so the sentence around it can still be heard without giving the answer away
    const say = hasGap(nodes, text) ? text.replace(/\[[^\]]{0,60}\]|_{3,}/g, " … ").replace(/\s+/g, " ").trim() : text;
    if ((say.match(/ · /g) ?? []).length >= 2) return; // a label line (Medizin · Wörter · A2), not a sentence
    if (say.length < 2 || !/\p{L}{2}/u.test(say.replace(/…/g, "")) || !looksLike(say, lang)) return;
    const wrap = doc.createElement("span"); wrap.className = "yz-line";
    parent.insertBefore(wrap, nodes[0]); for (const x of nodes) wrap.appendChild(x);
    const b = doc.createElement("button"); b.type = "button"; b.className = "yz-say"; b.title = "Read this sentence"; b.setAttribute("aria-label", "Read: " + say.slice(0, 80)); b.dataset.say = say.slice(0, 600); b.innerHTML = ICON;
    wrap.after(b); n++;
  };
  const walk = (el: ParentNode) => {
    let cur: Node[] = [];
    for (const c of [...el.childNodes]) {
      if (c.nodeType === 3) { if ((c.textContent ?? "").trim() || cur.length) cur.push(c); continue; }
      if (c.nodeType !== 1) continue; const e = c as Element;
      if (e.hasAttribute("data-yuzu-say")) { // the deck's own choice (2.0): exactly this, read as written (or the attribute's text)
        flush(cur, el as Node); cur = []; const say = (e.getAttribute("data-yuzu-say") || textOf(e)).replace(/\s+/g, " ").trim();
        if (say) { e.classList.add("yz-line"); const b = doc.createElement("button"); b.type = "button"; b.className = "yz-say"; b.title = "Read this sentence"; b.setAttribute("aria-label", "Read: " + say.slice(0, 80)); b.dataset.say = say.slice(0, 600); b.innerHTML = ICON; e.after(b); n++; }
        continue;
      }
      if (skip(e)) { flush(cur, el as Node); cur = []; continue; }
      if (BLOCK.test(e.tagName) || hasBlock(e)) { flush(cur, el as Node); cur = []; if (!/^(BR|HR)$/.test(e.tagName)) walk(e); continue; }
      cur.push(e);
    }
    flush(cur, el as Node);
  };
  walk(root); return n;
}
