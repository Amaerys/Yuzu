// Turning things into something the reader can show: a Doc is a list of sections of safe HTML (reflowable text).
// Sources: a plain text file, a web page, an EPUB (a zip of XHTML chapters), and an ordered deck (a story told in cards).
import { ZipFile } from "../lib/zipfile";
import { sanitizeHtml } from "../lib/sanitize";
import { escapeHtml } from "../lib/render";
import type { Book } from "./books";

export interface Section { title: string; html: string; /** story: one entry per line (note id) in this section */ nids?: string[] }
export interface Doc { id: string; title: string; kind: "epub" | "text" | "html" | "story"; sections: Section[]; lang?: string | null; /** blob URLs to release when the document closes */ urls: string[] }

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw"); const w = ds.writable.getWriter(); w.write(data as any); w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}
export function textDoc(id: string, title: string, text: string): Doc {
  // Blank lines part paragraphs; a short line in capitals or starting with "Chapter/Kapitel N" starts a section.
  const paras = text.replace(/\r\n?/g, "\n").split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  const sections: Section[] = []; let cur: Section = { title, html: "" };
  const isHead = (p: string) => p.length < 70 && !/[.!?,;:]$/.test(p) && (/^(chapter|kapitel|teil|part|abschnitt|section)\b/i.test(p) || /^[IVXLC]+\.?$/.test(p) || /^\d+\.?\s+\S/.test(p) && p.length < 50 || p === p.toUpperCase() && /[A-ZÄÖÜ]{3}/.test(p));
  for (const p of paras) {
    if (isHead(p) && cur.html) { sections.push(cur); cur = { title: p, html: "" }; }
    cur.html += isHead(p) ? `<h2>${escapeHtml(p)}</h2>` : `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`;
    if (isHead(p) && cur.title === title && !sections.length) cur.title = p;
  }
  sections.push(cur);
  return { id, title, kind: "text", sections, urls: [] };
}
export function htmlDoc(id: string, title: string, html: string): Doc {
  const dom = new DOMParser().parseFromString(html, "text/html"); dom.querySelectorAll("script,style,nav,header,footer,aside,form,iframe,noscript").forEach((e) => e.remove());
  const t = dom.querySelector("title")?.textContent?.trim() || dom.querySelector("h1")?.textContent?.trim() || title;
  const main = dom.querySelector("article, main, [role=main]") ?? dom.body;
  return { id, title: t, kind: "html", sections: splitByHeadings(sanitizeHtml(main.innerHTML), t), urls: [] };
}
function splitByHeadings(html: string, title: string): Section[] {
  const box = document.createElement("div"); box.innerHTML = html; const out: Section[] = []; let cur: Section = { title, html: "" };
  for (const node of [...box.childNodes]) {
    const el = node as HTMLElement;
    if (el.nodeType === 1 && /^H[12]$/.test(el.tagName) && cur.html.replace(/<[^>]+>/g, "").trim().length > 200) { out.push(cur); cur = { title: el.textContent?.trim() || title, html: "" }; }
    cur.html += el.nodeType === 1 ? el.outerHTML : escapeHtml(node.textContent ?? "");
  }
  out.push(cur); return out;
}
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "");
function resolvePath(base: string, rel: string): string {
  const parts = (dirOf(base) + decodeURIComponent(rel.split("#")[0])).split("/"); const out: string[] = [];
  for (const p of parts) { if (p === "..") out.pop(); else if (p && p !== ".") out.push(p); }
  return out.join("/");
}
const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp" };
/** An EPUB: container.xml → the package file → the spine (reading order) → one section per chapter file. */
export async function epubDoc(book: Book): Promise<Doc> {
  const zip = new ZipFile(book.blob, inflateRaw); const entries = await zip.list(); const names = new Map(entries.map((e) => [e.name, e]));
  const read = async (name: string) => { const e = names.get(name); if (!e) throw new Error(`"${name}" is missing from the book`); return zip.read(e); };
  const text = async (name: string) => new TextDecoder().decode(await read(name));
  const xml = (s: string, type: DOMParserSupportedType = "application/xml") => new DOMParser().parseFromString(s, type);
  const container = xml(await text("META-INF/container.xml")); const opfPath = container.querySelector("rootfile")?.getAttribute("full-path"); if (!opfPath) throw new Error("This EPUB has no package file");
  const opf = xml(await text(opfPath));
  const title = opf.querySelector("metadata > *|title, metadata title")?.textContent?.trim() || book.title; const lang = opf.querySelector("metadata > *|language, metadata language")?.textContent?.trim() || null;
  const manifest = new Map<string, { href: string; type: string }>(); opf.querySelectorAll("manifest > item").forEach((i) => manifest.set(i.getAttribute("id") ?? "", { href: resolvePath(opfPath, i.getAttribute("href") ?? ""), type: i.getAttribute("media-type") ?? "" }));
  const spine = [...opf.querySelectorAll("spine > itemref")].map((i) => manifest.get(i.getAttribute("idref") ?? "")).filter((x): x is { href: string; type: string } => !!x);
  // chapter titles from the navigation file (EPUB 3 nav or EPUB 2 ncx)
  const titles = new Map<string, string>();
  try {
    const nav = [...opf.querySelectorAll("manifest > item")].find((i) => (i.getAttribute("properties") ?? "").split(" ").includes("nav")); const ncx = [...manifest.values()].find((m) => m.type === "application/x-dtbncx+xml");
    if (nav) { const p = resolvePath(opfPath, nav.getAttribute("href") ?? ""); xml(await text(p), "application/xhtml+xml").querySelectorAll("nav a[href]").forEach((a) => { const k = resolvePath(p, a.getAttribute("href") ?? ""); if (!titles.has(k)) titles.set(k, a.textContent?.trim() ?? ""); }); }
    else if (ncx) xml(await text(ncx.href)).querySelectorAll("navPoint").forEach((n) => { const k = resolvePath(ncx.href, n.querySelector("content")?.getAttribute("src") ?? ""); if (!titles.has(k)) titles.set(k, n.querySelector("navLabel > text")?.textContent?.trim() ?? ""); });
  } catch { /* a book without a readable contents list still reads */ }
  const urls: string[] = []; const imgCache = new Map<string, string>();
  const image = async (path: string) => { if (imgCache.has(path)) return imgCache.get(path)!; const e = names.get(path); if (!e || e.uncompressedSize > 8e6) return ""; const ext = path.split(".").pop()?.toLowerCase() ?? ""; const u = URL.createObjectURL(new Blob([await zip.read(e) as any], { type: MIME[ext] ?? "application/octet-stream" })); urls.push(u); imgCache.set(path, u); return u; };
  const sections: Section[] = [];
  for (const item of spine) {
    if (!/x?html/.test(item.type) && !/\.x?html?$/i.test(item.href)) continue;
    let dom: Document; try { dom = xml(await text(item.href), "application/xhtml+xml"); if (dom.querySelector("parsererror")) dom = xml(await text(item.href), "text/html"); } catch { continue; }
    const body = dom.querySelector("body"); if (!body) continue;
    for (const img of [...body.querySelectorAll("img[src], image")]) { const src = img.getAttribute("src") ?? img.getAttribute("xlink:href") ?? img.getAttribute("href") ?? ""; if (!src || /^(data|https?):/.test(src)) continue; const u = await image(resolvePath(item.href, src)); if (img.tagName.toLowerCase() === "image") { const el = dom.createElement("img"); el.setAttribute("src", u); img.closest("svg")?.replaceWith(el); } else img.setAttribute("src", u); }
    body.querySelectorAll("a[href]").forEach((a) => { const h = a.getAttribute("href") ?? ""; if (!/^https?:/.test(h)) a.removeAttribute("href"); });
    const html = sanitizeHtml(body.innerHTML); if (!html.replace(/<[^>]+>/g, "").trim() && !/<img/i.test(html)) continue;
    sections.push({ title: titles.get(item.href) || body.querySelector("h1,h2,h3")?.textContent?.trim() || `${sections.length + 1}`, html });
  }
  if (!sections.length) throw new Error("No readable chapters were found in this EPUB");
  return { id: book.id, title, kind: "epub", sections, lang, urls };
}
