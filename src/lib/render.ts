// Anki template renderer: fields, conditionals, cloze, FrontSide, media rewriting.
import type { Note, Notetype } from "./model";
import { IO_ID, parseMasks } from "./occlusion";
import { MCQ_ID } from "./mcq";
import { ORDER_ID, MATCH_ID } from "./games";
import { CLOZE_RE, gapHas } from "./cloze";

export interface RenderCtx {
  note: Note;
  notetype: Notetype;
  ord: number;
  deck?: string;
  resolveMedia?: (name: string) => string | null; // returns URL or null when missing
}

const clozeRe = CLOZE_RE; // {{c1::…}} and {{c1,2::…}} (lib/cloze.ts)

/** Fields the user never wants to see (e.g. AnKing's "Sketchy" fields): rendered as empty, so their sections vanish. */
let hidden = new Set<string>();
export function setHiddenFields(names: string[]) { hidden = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean)); }

function fieldMap(ctx: RenderCtx): Record<string, string> {
  const m: Record<string, string> = {};
  ctx.notetype.fields.forEach((f, i) => { m[f] = hidden.has(f.trim().toLowerCase()) ? "" : ctx.note.fields[i] ?? ""; });
  return m;
}

function stripHtml(s: string): string { return s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " "); }
/** Tags out for a one-line preview, with a space where one element ends and another begins: the end of a block, a line break, or
 *  two elements side by side (a label's parts). stripHtml alone read "DiktatKapitel 01b · Das KöhlerfeuerThrough the smoke" in the
 *  Library. A block's opening tag counts too (text, then a paragraph). A word with markup inside it (Kranken<b>haus</b>, d<u>em</u> Arzt) stays whole. (stripHtml itself is left as it is: the
 *  {{text:Field}} filter and the tts text use it, and they must not gain spaces.) */
const BLOCK_END = /<br\s*\/?>|<\/?(?:p|div|li|tr|td|th|h[1-6]|ul|ol|dl|dd|dt|table|thead|tbody|blockquote|section|article|header|footer|pre|figure|figcaption|summary|details|hr)\b[^>]*>|<\/[a-z][a-z0-9]*\s*>(?=\s*<[a-z])/gi;
function previewText(s: string): string { return stripHtml(s.replace(BLOCK_END, (m) => m + " ")).replace(/\s+/g, " "); }

function applyCloze(text: string, ord: number, side: "q" | "a"): string {
  const n = ord + 1;
  return text.replace(clozeRe, (_, spec, body, hint) => {
    if (gapHas(spec, n)) {
      if (side === "q") return `<span class="cloze" data-cloze="${n}">[${hint ? hint : "..."}]</span>`; // 2.1: a hint keeps its formatting, as in Anki (it showed raw <b> tags and &nbsp;); the card's sanitiser cleans it like the rest
      return `<span class="cloze" data-cloze="${n}">${body}</span>`;
    }
    return side === "q" ? body : `<span class="cloze-inactive">${body}</span>`;
  });
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
}

function renderTemplate(tmpl: string, ctx: RenderCtx, side: "q" | "a", frontHtml?: string): string {
  const fields = fieldMap(ctx);
  const nonEmpty = (name: string) => {
    if (/^c\d+$/.test(name)) return ctx.notetype.kind === "cloze" && Number(name.slice(1)) === ctx.ord + 1;
    const raw = fields[name] ?? "";
    if (/<img|\[sound:|<audio|<video/i.test(raw)) return true;
    return stripHtml(raw.replace(/<br\s*\/?>/gi, "")).trim().length > 0;
  };
  // Conditionals (innermost first, repeat until stable).
  let out = tmpl;
  const condRe = /\{\{([#^])([^}]+)\}\}([\s\S]*?)\{\{\/\2\}\}/;
  for (let i = 0; i < 500; i++) { // 2.1: big templates have more than 50 conditionals (the rest showed as {{#Field}} text)
    const m = out.match(condRe);
    if (!m) break;
    const [whole, kind, name, body] = m;
    const show = kind === "#" ? nonEmpty(name.trim()) : !nonEmpty(name.trim());
    out = out.replace(whole, () => (show ? body : "")); // (a function: "$&" in a template's text is text)
  }
  out = out.replace(/\{\{([^}]+)\}\}/g, (whole, rawName: string) => {
    const name = rawName.trim();
    if (name === "FrontSide") return frontHtml ?? "";
    if (name === "Tags") return ctx.note.tags.join(" ");
    if (name === "Deck" || name === "Subdeck") return ctx.deck ?? "";
    if (name === "Card") return ctx.notetype.templates[ctx.ord]?.name ?? "";
    if (name === "Type") return ctx.notetype.name;
    const parts = name.split(":");
    const fname = parts[parts.length - 1];
    const filters = parts.slice(0, -1);
    let val = fields[fname];
    if (val === undefined) return whole;
    for (const f of filters.reverse()) {
      if (f === "cloze") val = applyCloze(val, ctx.ord, side);
      else if (f === "text") val = stripHtml(val);
      else if (f === "hint") val = side === "q" && val ? `<span class="hint">[${fname}]</span>` : val;
      else if (f === "type") val = side === "q" ? `<input class="typeans" placeholder="Type the answer" />` : `<div class="typeans-answer">${val}</div>`;
      else if (f === "cloze-only") val = applyCloze(val, ctx.ord, side);
    }
    return val;
  });
  return out;
}

/** A file name as written in a card: percent-decoded when it can be ("B%C3%A4r.png"), left as it is when it can't ("SpO2 90%.png" used to stop the card from drawing). */
const fileName = (src: string) => { try { return decodeURIComponent(src); } catch { return src; } };
export function rewriteMedia(html: string, resolve?: (name: string) => string | null): string {
  let out = html.replace(/<img([^>]*?)\ssrc=["']([^"']+)["']/gi, (whole, attrs, src) => {
    if (/^(https?:|data:|blob:)/i.test(src)) return whole;
    const url = resolve?.(fileName(src)) ?? resolve?.(src);
    if (url) return `<img${attrs} src="${url}"`;
    return `<img${attrs} data-missing="${escapeHtml(src)}" alt="" class="missing-media" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='60'%3E%3Crect width='120' height='60' rx='8' fill='%23222'/%3E%3Ctext x='60' y='35' font-size='11' fill='%23888' text-anchor='middle' font-family='sans-serif'%3Eimage not loaded%3C/text%3E%3C/svg%3E"`;
  });
  // [tts:de-DE:Wort] → the same play button, spoken by the device's voice (no recording needed)
  out = out.replace(/\[tts:([a-zA-Z-]{2,10}):([^\]]+)\]/g, (_, lang, text) => `<button type="button" class="yz-sound tts" data-src="tts:${lang}:${encodeURIComponent(stripHtml(text).trim())}" aria-label="Say it"><svg viewBox="0 0 12 12" width="18" height="18" shape-rendering="crispEdges" fill="currentColor"><path d="M1 4h2v4H1zM3 4h1V3h1V2h1v8H5V9H4V8H3zM8 3h1v1h1v4H9v1H8V8h1V4H8z"/></svg></button>`);
  out = out.replace(/\[sound:([^\]]+)\]/g, (_, name) => {
    const url = resolve?.(name.trim());
    return url ? `<button type="button" class="yz-sound" data-src="${url}" aria-label="Play sound"><svg viewBox="0 0 12 12" width="18" height="18" shape-rendering="crispEdges" fill="currentColor"><path d="M2 1h2v1h2v1h2v1h2v1h1v2h-1v1h-2v1h-2v1h-2v1h-2z"/></svg></button>`
      : `<span class="yz-sound missing" title="${escapeHtml(name)}">♪</span>`;
  });
  // <audio src="x.mp3"> written into fields or templates.
  out = out.replace(/<(audio|source|video)([^>]*?)\ssrc=["']([^"']+)["']/gi, (whole, tag, attrs, src) => {
    if (/^(https?:|data:|blob:)/i.test(src)) return whole;
    const url = resolve?.(fileName(src)) ?? resolve?.(src);
    return url ? `<${tag}${attrs} src="${url}"` : whole;
  });
  out = out.replace(/<script[\s\S]*?<\/script>/gi, "");
  // AnKing-family hint buttons (Sketchy, First Aid, Boards & Beyond…) open with a script Yuzu removes:
  // turn each into a native tap-to-open section that works without scripts.
  if (out.includes("hintBtn")) out = out.replace(/<span[^>]*class=["']hintBtn["'][^>]*data-name=["']([^"']+)["'][^>]*>[\s\S]*?<div[^>]*class=["']hints["'][^>]*>([\s\S]*?)<\/div>\s*<\/span>/gi,
    (_, name, body) => `<details class="yz-hint"><summary>${name}</summary><div class="hints">${body}</div></details>`);
  // Event handlers, javascript: URLs, iframes and the like are removed by the DOM sanitiser (lib/sanitize.ts) where the
  // card is shown; a text regex here used to eat ordinary text such as "onset = 2 weeks".
  return out;
}

/** url(_font.woff) and friends in a note type's CSS, pointed at the stored copies. */
export function rewriteCssUrls(css: string, resolve?: (name: string) => string | null): string {
  if (!resolve || !css.includes("url(")) return css;
  return css.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (whole, src) => {
    if (/^(https?:|data:|blob:|#)/i.test(src)) return whole;
    let n = src; try { n = decodeURIComponent(src); } catch { /* keep */ }
    const url = resolve(n); return url ? `url("${url}")` : whole;
  });
}

/** Image occlusion: the picture with this card's box hidden (front) or outlined with its label (back); the other boxes are only outlined. */
function renderOcclusion(ctx: RenderCtx): { front: string; back: string } {
  const f = ctx.note.fields; const masks = parseMasks(f[1] ?? ""); const img = /<img[^>]*>/i.exec(f[2] ?? "")?.[0] ?? "";
  const box = (m: { x: number; y: number; w: number; h: number }, cls: string) => `<div class="io-box ${cls}" style="left:${m.x}%;top:${m.y}%;width:${m.w}%;height:${m.h}%"></div>`;
  const draw = (side: "q" | "a") => `<div class="io">${img}${masks.map((m, i) => (i === ctx.ord ? box(m, side === "q" ? "io-hide" : "io-open") : box(m, "io-other"))).join("")}</div>`;
  const title = f[0] && f[0] !== "Image occlusion" ? `<div>${f[0]}</div>` : "";
  const label = masks[ctx.ord]?.label ?? ""; const extra = f[4] ? `<div class="extra">${f[4]}</div>` : ""; const src = f[3] ? `<div class="src">${f[3]}</div>` : "";
  return { front: title + draw("q") + `<div class="small">What is hidden here?</div>`, back: title + draw("a") + (label ? `<div class="io-ans">${escapeHtml(label)}</div>` : "") + extra + src };
}

export function renderCard(ctx: RenderCtx): { front: string; back: string; css: string; /** multiple choice: the back without the explanation (it goes after the options in Study) */ mcqBack?: string; mcqTail?: string } {
  if (ctx.notetype.id === IO_ID) { const o = renderOcclusion(ctx); return { front: rewriteMedia(o.front, ctx.resolveMedia), back: rewriteMedia(o.back, ctx.resolveMedia), css: ctx.notetype.css }; }
  const tmpl = ctx.notetype.templates[Math.min(ctx.ord, ctx.notetype.templates.length - 1)] ?? ctx.notetype.templates[0];
  const front = renderTemplate(tmpl?.qfmt ?? "{{Front}}", ctx, "q");
  const back = renderTemplate(tmpl?.afmt ?? "{{FrontSide}}<hr id=answer>{{Back}}", ctx, "a", front);
  const out: ReturnType<typeof renderCard> = { front: rewriteMedia(front, ctx.resolveMedia), back: rewriteMedia(back, ctx.resolveMedia), css: rewriteCssUrls(ctx.notetype.css, ctx.resolveMedia) };
  if ((ctx.notetype.id === MCQ_ID || ctx.notetype.id === ORDER_ID || ctx.notetype.id === MATCH_ID) && ctx.notetype.fields.includes("Explanation")) {
    out.mcqBack = rewriteMedia(front + "<hr id=answer>", ctx.resolveMedia);
    out.mcqTail = rewriteMedia(renderTemplate("{{#Explanation}}<div class=extra>{{Explanation}}</div>{{/Explanation}}{{#Source}}<div class=src>{{Source}}</div>{{/Source}}", ctx, "a"), ctx.resolveMedia);
  }
  return out;
}

/** Plain-text preview of a note (first non-empty field), for lists and duplicate detection. */
export function noteTitle(note: Note, nt?: Notetype): string {
  for (const f of note.fields) {
    const t = previewText(f.replace(clozeRe, (_, __, body) => body).replace(/\[sound:[^\]]+\]/g, "")).trim();
    if (t) return t.length > 140 ? t.slice(0, 140) + "…" : t;
  }
  return nt?.name ? `(${nt.name}, empty)` : "(empty)";
}
