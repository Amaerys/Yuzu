// Mephisto merge check: load real notes (from Send-to-Claude deck files) into a test copy under their real ids, apply a
// curation file, verify per-note moves / pauses / edits, then screenshot a sample of the changed cards.
// Usage: node tools/probes/merge-stage.mjs <curation.json> <outDir> <deckFile.json>...
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, out, ...deckFiles] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const cur = JSON.parse(fs.readFileSync(file, "utf8"));
const want = new Set([...cur.edits.map((e) => e.id), ...(cur.suspend ?? [])]);
const real = deckFiles.flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")).cards).filter((n) => want.has(n.id));
const server = spawn("python3", ["-m", "http.server", "4341", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://127.0.0.1:4341/"); await p.waitForFunction(() => window.yuzu?.loaded);
const res = await p.evaluate(async ({ cur, real }) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 999, burySiblings: false });
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }] });
  const notes = [...y.notes.values()]; const tb = notes.find((n) => n.fields.length === 2) ?? notes[0]; const tv = notes.find((n) => n.fields.length >= 6);
  const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid);
  for (const r of real) { const t = r.notetype === "Yuzu Vocab" ? tv : tb; y.notes.set(r.id, { ...t, id: r.id, fields: [...r.fields], tags: [...r.tags] }); cardOf(t.id).forEach((k, i) => y.cards.set(r.id + "-" + i, { ...k, id: r.id + "-" + i, nid: r.id, source: r.deck })); }
  const msg = await y.importCuration(cur);
  const bad = [];
  for (const e of cur.edits) { const n = y.notes.get(e.id); if (!n) { bad.push("missing " + e.id); continue; }
    for (const [k, v] of Object.entries(e.fields)) if (n.fields[+k] !== v) bad.push("field " + e.id);
    if (e.deck) for (const k of cardOf(e.id)) if (k.source !== e.deck) bad.push("deck " + e.id + " " + k.source); }
  for (const id of cur.suspend ?? []) for (const k of cardOf(id)) if (!k.suspended) bad.push("not paused " + id);
  const prev = []; for (const e of cur.edits) { const n = y.notes.get(e.id); if (e.fields["0"]) prev.push({ id: "x" + e.id, type: "basic", front: n.fields[0], back: n.fields[1] }); else if (e.fields["6"]) prev.push({ id: "x" + e.id, type: "vocab", word: n.fields[0], meaning: n.fields[1], article: n.fields[4], plural: n.fields[5], example: n.fields[6] }); }
  await y.importPack({ yuzu_pack: 1, id: "preview", category: "Preview", ordered: true, cards: prev.map((x, i) => ({ ...x, seq: i + 1 })) });
  for (const k of [...y.cards.values()]) if (!k.source.startsWith("Preview") && !k.suspended) y.cards.set(k.id, { ...k, suspended: true });
  return { msg, bad, loaded: real.length, preview: prev.length }; }, { cur, real });
console.log(JSON.stringify(res));
await p.click("nav.tabs >> text=Library"); await p.click("nav.tabs >> text=Today"); await p.waitForTimeout(500);
await p.locator(".calm-hero .btn.primary").click(); await p.waitForTimeout(700);
const N = Number(process.env.SHOTS ?? 90);
for (let i = 0; i < N; i++) {
  const show = p.getByRole("button", { name: /Show answer/i }).first(); if (!(await show.count())) break;
  if (i < 2) await p.screenshot({ path: `${out}/front-${String(i).padStart(2, "0")}.png` });
  await show.click(); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/card-${String(i).padStart(2, "0")}.png`, fullPage: false });
  const good = p.getByRole("button", { name: /^Good/i }).first(); if (await good.count()) await good.click(); else await p.keyboard.press("3"); await p.waitForTimeout(300);
}
console.log("errors", errs); await b.close(); server.kill();
