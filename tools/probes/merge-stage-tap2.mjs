// Mephisto merge check: load real notes (from Send-to-Claude deck files) into a test copy under their real ids, apply a
// curation file, verify per-note moves / pauses / edits, then screenshot a sample of the changed cards.
// Usage: node tools/probes/merge-stage.mjs <curation.json> <outDir> <deckFile.json>...
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, out, ...deckFiles] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const cur = JSON.parse(fs.readFileSync(file, "utf8")); cur.edits ??= [];
const want = new Set([...cur.edits.map((e) => e.id), ...(cur.suspend ?? []), ...(cur.inherit ?? []).flatMap((x) => [x.from, x.to])]);
const deckFrom = new Set(Object.keys(cur.decks ?? {}));
const sample = (process.env.SAMPLE ?? "").split(",").filter(Boolean);
const real = deckFiles.flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")).cards).filter((n) => want.has(n.id) || deckFrom.has(n.deck));
const server = spawn("python3", ["-m", "http.server", "4341", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://127.0.0.1:4341/"); await p.waitForFunction(() => window.yuzu?.loaded);
const res = await p.evaluate(async ({ cur, real, sample, process_env_pack }) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 999, burySiblings: false });
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }] });
  const notes = [...y.notes.values()]; const tb = notes.find((n) => n.fields.length === 2) ?? notes[0]; const tv = notes.find((n) => n.fields.length >= 6);
  const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid);
  // downloaded note types: two cards, the first shows the foreign word (field 1), the second the meaning; studied ones get a known stability
  const nts = new Map();
  for (const r of real) if (!r.notetype.startsWith("Yuzu") && !["Basic", "Medical Condition"].includes(r.notetype) && !nts.has(r.notetype)) { const nt = { id: "nt-" + nts.size, name: r.notetype, kind: "standard", css: "", fields: r.fieldNames, templates: (() => { const w = r.fieldNames.find((f) => /^(German|de_word|Word|Front)$/.test(f)) ?? r.fieldNames[1]; const o = r.fieldNames.find((f) => /^(English|en_word|Definition 1|Back)$/.test(f)) ?? r.fieldNames[3]; return [{ name: "fwd", qfmt: "<b>{{" + w + "}}</b>", afmt: "x" }, { name: "rev", qfmt: "{{text:" + o + "}}", afmt: "x" }]; })() }; nts.set(r.notetype, nt); y.notetypes.set(nt.id, nt); }
  for (const r of real) if (nts.has(r.notetype)) { const nt = nts.get(r.notetype); y.notes.set(r.id, { ...tb, id: r.id, ntid: nt.id, fields: [...r.fields], tags: [...r.tags] }); const k0 = cardOf(tb.id)[0]; for (let i = 0; i < r.cards; i++) y.cards.set(r.id + "-" + i, { ...k0, id: r.id + "-" + i, nid: r.id, ord: i, source: r.deck, ...(r.reviews ? { state: "review", reps: r.reviews, stability: 20 + i, difficulty: 5, lastReview: Date.now() - 86400000, due: Date.now() + 86400000 * 5 } : {}) }); }
  for (const r of real) { if (nts.has(r.notetype)) continue; const t = r.notetype === "Yuzu Vocab" ? tv : tb; y.notes.set(r.id, { ...t, id: r.id, fields: [...r.fields], tags: [...r.tags] }); cardOf(t.id).forEach((k, i) => y.cards.set(r.id + "-" + i, { ...k, id: r.id + "-" + i, nid: r.id, source: r.deck })); }
  const msg = await y.importCuration(cur);
  const bad = [];
  for (const [from, to] of Object.entries(cur.decks ?? {})) if ([...y.cards.values()].some((k) => k.source === from)) bad.push("deck not moved " + from);
  for (const e of cur.edits) { const n = y.notes.get(e.id); if (!n) { bad.push("missing " + e.id); continue; }
    for (const [k, v] of Object.entries(e.fields)) if (n.fields[+k] !== v) bad.push("field " + e.id);
    if (e.deck) for (const k of cardOf(e.id)) if (k.source !== e.deck) bad.push("deck " + e.id + " " + k.source); }
  for (const id of cur.suspend ?? []) for (const k of cardOf(id)) if (!k.suspended) bad.push("not paused " + id);
  let inhOk = 0, inhBad = 0; const fromRev = new Map(real.map((r) => [r.id, r.reviews]));
  const { hash } = await import("/assets/x").catch(() => ({}));
  for (const x of cur.inherit ?? []) { if (!fromRev.get(x.from) || x.to.startsWith("pack:")) continue; const ks = cardOf(x.to).sort((a, b) => a.ord - b.ord); if (ks[0] && ks[0].reps > 0 && ks[0].stability === 20 && (!ks[1] || !cardOf(x.from)[1] || ks[1].stability === 21)) inhOk++; else inhBad++; }
  const packNotes = [...y.notes.values()].filter((n) => (n.tags ?? []).some((t) => t.startsWith("mephisto::")) && n.id.startsWith("p") && n.fields.length >= 8); const packStudied = packNotes.filter((n) => cardOf(n.id).some((k) => k.reps > 0)).length;
  const prev = []; for (const e of cur.edits.filter((e) => !sample.length || sample.includes(e.id))) { const n = y.notes.get(e.id); if (e.fields["0"]) prev.push({ id: "x" + e.id, type: "basic", front: n.fields[0], back: n.fields[1] }); else if (e.fields["6"]) prev.push({ id: "x" + e.id, type: "vocab", word: n.fields[0], meaning: n.fields[1], article: n.fields[4], plural: n.fields[5], example: n.fields[6] }); }
  for (const n of packNotes.slice(0, sample.length ? 6 : 0)) prev.push({ id: "x" + n.id, type: "vocab", word: n.fields[0], meaning: n.fields[1], article: n.fields[4], plural: n.fields[5], example: n.fields[6] });
  if (process_env_pack) for (const n of [...y.notes.values()].filter((n) => (n.tags ?? []).includes(process_env_pack)).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))) prev.push(n.fields.length >= 8 ? { id: "x" + n.id, type: "vocab", word: n.fields[0], meaning: n.fields[1], article: n.fields[4], plural: n.fields[5], example: n.fields[6] } : n.fields.length === 5 ? { id: "x" + n.id, type: "basic", front: n.fields[0], back: n.fields[1] + "<br>" + n.fields[4] } : n.fields.length === 4 && /\{\{c1::/.test(n.fields[0]) ? { id: "x" + n.id, type: "cloze", text: n.fields[0], extra: n.fields[1] } : { id: "x" + n.id, type: "basic", front: n.fields[0], back: n.fields[1] }); // PREVIEW_PACK
  await y.importPack({ yuzu_pack: 1, id: "preview", category: "Preview", ordered: true, cards: prev.map((x, i) => ({ ...x, seq: i + 1 })) });
  for (const k of [...y.cards.values()]) if (!k.source.startsWith("Preview") && !k.suspended) y.cards.set(k.id, { ...k, suspended: true });
  return { msg, bad: bad.slice(0, 5), nbad: bad.length, loaded: real.length, preview: prev.length, inhOk, inhBad, packNotes: packNotes.length, packStudied }; }, { cur, real, sample, process_env_pack: process.env.PREVIEW_TAG ?? "" });
console.log(JSON.stringify(res));
await p.click("nav.tabs >> text=Library"); await p.click("nav.tabs >> text=Today"); await p.waitForTimeout(500);
await p.locator(".calm-hero .btn.primary").click(); await p.waitForTimeout(700);
const N = Number(process.env.SHOTS ?? 90);
for (let i = 0; i < N; i++) {
  const show = p.getByRole("button", { name: /Show answer/i }).first(); if (!(await show.count())) break;
  if (i === 0 && process.env.TAPSUM) { await show.click(); await p.waitForTimeout(400); await p.locator("summary").nth(1).click(); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/tap.png` }); await p.locator("summary").nth(22).scrollIntoViewIfNeeded(); await p.locator("summary").nth(22).click(); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/tap2.png` }); }
  if (i < 2) await p.screenshot({ path: `${out}/front-${String(i).padStart(2, "0")}.png` });
  await show.click(); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/card-${String(i).padStart(2, "0")}.png`, fullPage: false });
  const good = p.getByRole("button", { name: /^Good/i }).first(); if (await good.count()) await good.click(); else await p.keyboard.press("3"); await p.waitForTimeout(300);
}
console.log("errors", errs); await b.close(); server.kill();
