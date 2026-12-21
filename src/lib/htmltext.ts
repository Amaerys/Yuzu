// Card HTML as readable plain text (2.0.6): one helper for every place a card is shown or said as text (the line before,
// past cards, read aloud, typed answers, lists). It drops what is never text (styles, scripts, drawings, pictures and
// their alt text, hidden parts), keeps words that are split only by formatting together ("ich-<b>Laut</b>" → "ich-Laut"),
// and puts a space (or the given separator) between blocks, so a heading and the line under it never run together.
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr", "param"]);
const DROP = new Set(["style", "script", "svg", "math", "template", "noscript", "audio", "video", "object", "canvas", "iframe", "button", "select", "textarea", "picture", "figure", "map"]);
const BLOCK = new Set(["address", "article", "aside", "blockquote", "br", "caption", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul"]);
const ENT: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", shy: "", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", sbquo: "‚", middot: "·", times: "×", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é", egrave: "è", agrave: "à" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n === 160 ? " " : n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return ENT[e] ?? ENT[e.toLowerCase()] ?? m;
  });
}
const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
export interface TextOpts { /** leave out parts marked data-yuzu-nosay (a card's labels and headings: not part of "the line") */ skipLabels?: boolean; /** between blocks (default a space; read-aloud uses ". ") */ sep?: string;
  /** 2.2.1: the language the text is wanted in ("de"). With skipLabels, what the sentence speakers never read is left out of the line
   *  too: a translation (class "en", <small>, a lang attribute of another language), an eyebrow, and a label line ("A · B · C"). */
  lang?: string | null }
// 2.2.1: the same list the sentence speakers go by (lib/saybuttons.ts isTranslation)
const classHas = (attrs: string, name: string) => { const m = /\sclass=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs); return !!m && (m[1] ?? m[2] ?? m[3] ?? "").split(/\s+/).includes(name); };
const langOf = (attrs: string) => { const m = /\slang=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs); return m ? (m[1] ?? m[2] ?? m[3] ?? "").trim().toLowerCase() : ""; };
function otherLanguage(tag: string, attrs: string, want: string): boolean {
  if (tag === "small") return true; if (!attrs) return false;
  if (attrs.includes("class") && (classHas(attrs, "eyebrow") || (want !== "en" && classHas(attrs, "en")))) return true;
  if (!attrs.includes("lang")) return false; const l = langOf(attrs); return !!l && l.slice(0, 2) !== want;
}
export function htmlText(html: string, opts: TextOpts = {}): string {
  if (!html) return "";
  const sep = opts.sep ?? " "; const MARK = "\u0002"; // a block's end, turned into `sep` at the end (never a "." that was in the text)
  const want = opts.skipLabels && opts.lang ? opts.lang.slice(0, 2).toLowerCase() : "";
  let s = html.replace(/\[(sound|tts):[^\]]*\]/gi, " ");
  if (!s.includes("<")) return tidy(decodeEntities(s), sep, MARK, !!want);
  let out = ""; let last = 0; let skip: { tag: string; depth: number } | null = null;
  const open: [string, boolean, boolean][] = []; // tags open now, and whether each acts as a block (a <span style="display:block">)
  TOKEN.lastIndex = 0; let m: RegExpExecArray | null;
  while ((m = TOKEN.exec(s))) {
    if (!skip) out += s.slice(last, m.index);
    last = TOKEN.lastIndex;
    if (!m[2]) continue; // a comment
    const close = m[1] === "/"; const tag = m[2].toLowerCase(); const attrs = m[3] ?? ""; const selfClosing = /\/\s*$/.test(attrs) || VOID.has(tag);
    if (skip) { if (tag === skip.tag && !selfClosing) skip.depth += close ? -1 : 1; if (skip.depth <= 0) { skip = null; out += " "; } continue; }
    const bare = attrs.includes("hidden") || attrs.includes("nosay") ? attrs.replace(/"[^"]*"|'[^']*'/g, '""') : attrs; // 2.1: the attribute itself, not the word inside a value (style="overflow: hidden" dropped the whole element's text)
    if (!close && !selfClosing && (DROP.has(tag) || /\shidden\b(?!-)/i.test(bare) || /aria-hidden=["']?true/i.test(attrs) || (opts.skipLabels && /\sdata-yuzu-nosay\b/i.test(bare)) || (want && otherLanguage(tag, attrs, want)))) { skip = { tag, depth: 1 }; continue; }
    if (tag === "img" || tag === "input") continue;
    if (selfClosing) { if (tag === "br" || tag === "hr") out += MARK; continue; }
    if (!close) { const flex = /display\s*:\s*(inline-)?(flex|grid)/i.test(attrs); const block = BLOCK.has(tag) || flex || /display\s*:\s*(block|list-item|table)/i.test(attrs) || !!open[open.length - 1]?.[2]; open.push([tag, block, flex]); out += block ? MARK : ""; continue; } // the items of a flex or grid row are blocks too
    let at = open.length - 1; while (at >= 0 && open[at][0] !== tag) at--;
    if (at >= 0) { const block = open[at][1]; open.length = at; if (block) out += MARK; } else if (BLOCK.has(tag)) out += MARK;
  }
  if (!skip) out += s.slice(last);
  return tidy(decodeEntities(out), sep, MARK, !!want);
}
/** A label, not a sentence: "Mephisto · Wörter · B1" (two or more " · ", as the sentence speakers judge it). */
const isLabelLine = (x: string) => x.split(" · ").length >= 3 && x.length <= 160;
function tidy(s: string, sep: string, mark: string, dropLabels = false): string {
  let t = s.replace(/\s+/g, " ").replace(new RegExp(`\\s*(${mark}\\s*)+`, "g"), mark).replace(new RegExp(`^${mark}|${mark}$`, "g"), "").trim();
  // 2.2.1: label lines that open the text are not part of the line (never one further in: "drei · vier · fünf" can be an answer;
  // and a card that is nothing but a label keeps it)
  if (dropLabels && t.includes(" · ")) { const parts = t.split(mark); let k = 0; while (k < parts.length - 1 && isLabelLine(parts[k].trim())) k++; if (k) t = parts.slice(k).join(mark); }
  if (!sep.trim()) return t.split(mark).join(" ").replace(/\s+/g, " ").trim();
  return t.replace(new RegExp(`([.!?…:;,])${mark}`, "g"), "$1 ").split(mark).join(sep).replace(/\s+/g, " ").trim();
}
