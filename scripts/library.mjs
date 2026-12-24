// 2.6: the reading library. texts/*.txt (one text or chapter a file, plain and easy to edit) → library/<pack>-<hash>.json, fetched when
// a text is first opened and then kept on the device, plus src/reader/library-index.json, which is built into the app so the shelf is
// always there. Format of a file: `key: value` lines, `---`, then "German || English" lines (blank line = new paragraph), then
// ==words==, ==questions== and ==note== parts. See texts/README.md.
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
export function parseText(raw, name) {
  const t = raw.replace(/\r/g, ""); const cut = t.indexOf("\n---\n"); if (cut < 0) throw new Error(`${name}: no --- line`);
  const meta = {}; for (const l of t.slice(0, cut).split("\n")) { const i = l.indexOf(":"); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const parts = t.slice(cut + 5).split(/^==(\w+)==[ \t]*$/m); const sec = {}; for (let i = 1; i < parts.length; i += 2) sec[parts[i]] = parts[i + 1];
  const paras = parts[0].split(/\n\s*\n/).map((p) => p.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf("||"); if (i < 0) return [l]; return [l.slice(0, i).trim(), l.slice(i + 2).trim()]; })).filter((p) => p.length);
  const words = (sec.words ?? "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf("|"); if (i < 0) throw new Error(`${name}: word line without |: ${l}`); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; });
  const quiz = []; for (const l of (sec.questions ?? "").split("\n").map((x) => x.trim()).filter(Boolean)) { const c = l[0], v = l.slice(1).trim(); const q = quiz[quiz.length - 1];
    if (c === "?") quiz.push([v, [], -1, ""]); else if (c === "*") { q[2] = q[1].length; q[1].push(v); } else if (c === "-") q[1].push(v); else if (c === "!") q[3] = v; else throw new Error(`${name}: question line: ${l}`); }
  for (const q of quiz) if (q[2] < 0 || q[1].length < 2) throw new Error(`${name}: question without a right answer: ${q[0]}`);
  return { meta, paras, words, quiz, note: (sec.note ?? "").trim().replace(/\s*\n\s*/g, " ") };
}
/** "die Tür, Türen" → "tur": the form a tapped word is looked up by (the same rule as normWord in src/lib/lexicon.ts); "" for a phrase. */
const key = (w) => { const t = w.replace(/[(,;/].*$/s, "").trim().toLowerCase().replace(/^(der|die|das|ein|eine|sich) /, "").replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}\s'-]/gu, "").trim(); return /\s/.test(t) ? "" : t; };
const count = (paras) => paras.reduce((n, p) => n + p.reduce((k, s) => k + (s[0].match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) ?? []).length, 0), 0);
const SPLIT_END = new Set(["ab", "an", "auf", "aus", "bei", "ein", "fest", "fort", "her", "hin", "los", "mit", "nach", "vor", "weg", "weiter", "zu", "zurück", "zusammen", "vorbei", "herein", "heraus", "hinein", "hinaus", "herunter", "hinunter", "herauf", "hinauf", "herum", "um", "durch", "unter", "über", "wieder", "fern", "teil", "statt", "kennen", "raus", "rein", "rauf", "runter"]);
export function buildLibrary(root, outDir) {
  const dir = path.join(root, "texts"); const books = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".txt")).sort()) {
    const stem = f.slice(0, -4); const x = parseText(fs.readFileSync(path.join(dir, f), "utf8"), f); const m = x.meta; const id = m.series ? stem.replace(/-\d+$/, "") : stem;
    let b = books.get(id); if (!b) books.set(id, (b = { id, title: m.series || m.title, en: m.series ? m.series_en || undefined : m.title_en, level: m.level, kind: m.kind, series: !!m.series, author: m.author, year: m.year, adapted: m.adapted, source: m.source, by: m.translator, pack: m.pack || stem.slice(0, 2), intro: m.intro, chapters: [] }));
    b.chapters.push({ part: Number(m.part) || b.chapters.length + 1, c: { t: m.title, e: m.title_en, ...(m.intro ? { i: m.intro } : {}), p: x.paras, w: x.words, ...(x.quiz.length ? { q: x.quiz } : {}), ...(x.note ? { n: x.note } : {}) }, words: count(x.paras) });
  }
  const packs = new Map(); const index = [];
  for (const b of books.values()) { b.chapters.sort((p, q) => p.part - q.part); (packs.get(b.pack) ?? packs.set(b.pack, {}).get(b.pack))[b.id] = b.chapters.map((c) => c.c); }
  // the word help: texts/words.tsv (form → base|meaning), then the single words of the texts' own lists that it does not have
  const tsv = path.join(dir, "words.tsv"); if (fs.existsSync(tsv)) { const help = {}; for (const [i, l] of fs.readFileSync(tsv, "utf8").split("\n").entries()) { if (!l) continue; const c = l.split("\t"); if (c.length !== 2 || c[1].split("|").length !== 2) throw new Error(`words.tsv line ${i + 1}: ${l}`); help[c[0]] = c[1]; }
    for (const b of books.values()) for (const { c } of b.chapters) for (const [w, m] of c.w) { const k = key(w); if (k && !Object.hasOwn(help, k)) help[k] = `${w}|${m}`; } packs.set("words", help); }
  // 2.17: the word help's examples: for each base form up to two short sentences from the A0 to B1 texts with their English (src/reader/dictionary.ts)
  const help = packs.get("words"); if (help) { const ex = {}; const fold = (w) => w.toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss"); const rank = { A0: 0, A1: 1, A2: 2, B1: 3 };
    for (const b of [...books.values()].filter((x) => rank[x.level] !== undefined).sort((p, q) => rank[p.level] - rank[q.level])) for (const { c } of b.chapters) for (const p of c.p) for (const [de, en] of p) {
      const ws = de.match(/[\p{L}][\p{L}'’\-]*/gu) ?? []; if (!en || ws.length < 3 || ws.length > 10 || de.length > 70 || /[„“"»«]/.test(de) && !/^„[^„“]*“$/.test(de.trim())) continue;
      for (const w of new Set(ws)) { const v = help[fold(w)]; if (!v) continue; const [head, mean] = v.split("|"); if (!head || / \/ |\balso\b/.test(head + " " + mean)) continue; const k = head.replace(/\([^)]*\)/g, " ").split(/[,;/]/)[0].trim().replace(/^(der|die|das|sich) /i, "").toLowerCase(); if (!k || /\s/.test(k)) continue;
        if (/^to /.test(mean) && de.split(/[,.!?;:]| und | oder | aber /).some((cl) => SPLIT_END.has((cl.trim().split(/\s+/).pop() ?? "").toLowerCase()))) continue; // (a split verb is another verb: "geht auf")
        const have = (ex[k] ??= []); if (have.length < 2 && !have.some((x) => x[2] === b.id)) have.push([de.trim().replace(/^„|“$/g, ""), en.trim().replace(/^["“]|["”]$/g, ""), b.id]); } }
    for (const k of Object.keys(ex)) ex[k] = ex[k].map((x) => [x[0], x[1]]); packs.set("examples", ex); }
  fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true }); const files = {}; let bytes = 0;
  for (const [name, body] of packs) { const s = JSON.stringify(body); const file = `${name}-${crypto.createHash("sha256").update(s).digest("hex").slice(0, 10)}.json`; fs.writeFileSync(path.join(outDir, file), s); files[name] = file; bytes += s.length; }
  for (const b of books.values()) index.push(JSON.parse(JSON.stringify({ id: b.id, title: b.title, en: b.en, level: b.level, kind: b.kind, author: b.author, year: b.year, adapted: b.adapted, by: b.by, source: b.source, pack: b.pack, intro: b.intro, words: b.chapters.reduce((n, c) => n + c.words, 0), parts: b.chapters.map((c) => [c.c.t, c.c.e, c.words]) })));
  const out = JSON.stringify({ files, books: index }); const at = path.join(root, "src/reader/library-index.json"); if (!fs.existsSync(at) || fs.readFileSync(at, "utf8") !== out) fs.writeFileSync(at, out);
  return { books: index.length, chapters: index.reduce((n, b) => n + b.parts.length, 0), words: index.reduce((n, b) => n + b.words, 0), bytes, indexBytes: out.length };
}
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) { const root = path.resolve(new URL(".", import.meta.url).pathname, ".."); console.log(buildLibrary(root, process.argv[2] || path.join(root, "docs/library"))); }
