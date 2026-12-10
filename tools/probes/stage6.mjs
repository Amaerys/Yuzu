// Mephisto stage 6 trial import: the real story notes and the edited word cards (from the deck export) under their real ids,
// then the stage 6 file. Checks rewards, cleared flags, where the listening decks land in the story, and shows sample cards.
// Usage: node tools/probes/stage6.mjs <stage6.curation.json> <outDir> <export.json>
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, out, exp, before] = process.argv.slice(2); const pre = before ? JSON.parse(fs.readFileSync(before, "utf8")) : null; fs.mkdirSync(out, { recursive: true });
const cur = JSON.parse(fs.readFileSync(file, "utf8")); const all = JSON.parse(fs.readFileSync(exp, "utf8")).cards;
const want = new Set([...cur.edits.map((e) => e.id), ...Object.values(cur.untag ?? {}).flat()]);
const real = all.filter((n) => want.has(n.id) || /Mephisto::Geschichte::Reich (I|II|III|IV|V) ·/.test(n.deck));
const server = spawn("python3", ["-m", "http.server", "4377", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => { results.push([n, !!c]); console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const open = async () => { const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.goto("http://127.0.0.1:4377/"); await p.waitForFunction(() => window.yuzu?.loaded); return { p, errs, c }; };
// ---------- A: the import itself
{ const { p, errs } = await open();
  const r = await p.evaluate(async ({ cur, real, pre }) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 999, burySiblings: false });
    await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }] });
    const notes = [...y.notes.values()]; const tv = notes.find((n) => n.fields.length >= 6); const tb = notes.find((n) => n !== tv); const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid);
    const seqIn = new Map();
    for (const r of real) { const t = r.notetype === "Yuzu Vocab" ? tv : tb; const story = /Mephisto::Geschichte/.test(r.deck); const s = (seqIn.get(r.deck) ?? 0) + 1; seqIn.set(r.deck, s);
      y.notes.set(r.id, { ...t, id: r.id, fields: t === tv ? [...r.fields] : [r.fields[0].replace(/\{\{c\d+::(.*?)\}\}/g, "$1"), r.fields[1] ?? ""], tags: [...r.tags], ...(story ? { seq: s } : {}) });
      cardOf(t.id).forEach((k, i) => y.cards.set(r.id + "-" + i, { ...k, id: r.id + "-" + i, nid: r.id, source: r.deck })); }
    for (const t of [tb, tv]) { for (const k of cardOf(t.id)) y.cards.delete(k.id); y.notes.delete(t.id); }
    if (pre) await y.importCuration(pre); const preIds = new Set(y.notes.keys()); const t0 = performance.now(); const msg = await y.importCuration(cur); const ms = Math.round(performance.now() - t0);
    const bad = []; for (const e of cur.edits) { const n = y.notes.get(e.id); if (!n) { bad.push("missing " + e.id); continue; } for (const [k, v] of Object.entries(e.fields)) if (n.fields[+k] !== v) bad.push("field " + e.id); }
    const flagged = Object.values(cur.untag).flat().filter((id) => (y.notes.get(id)?.tags ?? []).includes("needs-review::similar"));
    const newSimilar = [...y.notes.values()].filter((n) => !preIds.has(n.id) && (n.tags ?? []).includes("needs-review::similar")).map((n) => n.fields[0].replace(/<[^>]+>/g, "").slice(0, 60));
    const opts = y.settings.deckOpts ?? {}; const noReward = Object.keys(cur.deckopts).filter((d) => opts[d]?.reward !== cur.deckopts[d].reward);
    const o = y.lineOrder("German::Mephisto::Geschichte", true).nids; const deck = new Map(); for (const c of y.cards.values()) if (!deck.has(c.nid)) deck.set(c.nid, c.source.split("::").pop()); const seq = []; for (const id of o) { const d = deck.get(id); if (seq[seq.length - 1] !== d) seq.push(d); }
    const want = cur.packs.reduce((a, p) => a + p.cards.length, 0); const got = [...y.notes.values()].filter((n) => !preIds.has(n.id)).length;
    const wordDecksOrdered = Object.keys(opts).filter((d) => /Mephisto::Wörter/.test(d) && !/Körperkarte/.test(d) && opts[d]?.ordered);
    return { msg, ms, bad, flagged, newSimilar, noReward, seq, want, got, wordDecksOrdered }; }, { cur, real, pre });
  console.log("import message:", r.msg, "|", r.ms, "ms"); ok("every edit landed", r.bad.length === 0, r.bad.slice(0, 5)); ok("the 37 look-alike flags are gone", r.flagged.length === 0, r.flagged.length);
  ok("no new card got a look-alike flag", r.newSimilar.length === 0, r.newSimilar.slice(0, 12)); ok("every reward is set", r.noReward.length === 0, r.noReward.slice(0, 5)); ok("all new cards arrived", r.want === r.got, [r.want, r.got]);
  const heard = r.seq.filter((d) => /Hörprobe/.test(d)); const right = heard.filter((d) => r.seq[r.seq.indexOf(d) - 1] === d.replace(" · Hörprobe", ""));
  const wrong = heard.filter((d) => !right.includes(d)); ok("each listening deck comes right after its own chapter, once", heard.length === 45 && right.length === 45 && r.seq.length === new Set(r.seq).size, { heard: heard.length, right: right.length, wrong });
  ok("ordinary word shelves stay unordered", r.wordDecksOrdered.length === 0, r.wordDecksOrdered);
  // read chapter 1 to its end: the reward screen, then the listening cards
  await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForSelector(".doors"); await p.click(".door >> nth=1"); await p.waitForSelector(".story-gate, .study"); const go = p.locator(".story-gate button.primary, .story-gate .btn.primary"); if (await go.count()) await go.first().click(); await p.waitForSelector(".study"); const st = p.locator(".study .btn.primary.block"); if (await st.count()) await st.first().click();
  let rewards = 0, listenShot = false; const texts = [];
  for (let i = 0; i < 260 && rewards < 2; i++) { const cc = p.locator(".chapter-card:not(.reward-card)"); if (await cc.count()) { await cc.tap().catch(() => {}); await p.waitForTimeout(150); }
    const rw = p.locator(".reward-card"); if (await rw.count()) { rewards++; texts.push((await rw.textContent()).slice(0, 200)); await p.screenshot({ path: `${out}/reward-${rewards}.png` }); await rw.locator("button").first().tap(); await p.waitForTimeout(200); continue; }
    if (!listenShot && rewards === 1) { listenShot = true; await p.screenshot({ path: `${out}/listen-front.png` }); await p.keyboard.press("Space"); await p.waitForTimeout(250); await p.screenshot({ path: `${out}/listen-back.png` }); await p.keyboard.press("3"); await p.waitForTimeout(150); continue; }
    await p.keyboard.press("Space"); await p.waitForTimeout(50); await p.keyboard.press("3"); await p.waitForTimeout(110); }
  ok("chapter 1's reward shows, then the listening deck's", rewards === 2 && /Fundstück/.test(texts[0] ?? "") && listenShot, texts); ok("no page errors (import and reading)", errs.length === 0, errs.slice(0, 3)); }
// ---------- B: what the new cards look like
{ const { p, errs } = await open(); const P = (id) => cur.packs.find((x) => x.id === id); const pick = [];
  const take = (id, ...ix) => { for (const i of ix) { const c = P(id).cards[i]; pick.push({ ...c, id: id + "-" + i, category: undefined, seq: undefined, tags: [] }); } };
  take("mephisto-luecken-form-b1", 0, 5, 40); take("mephisto-luecken-form-c1", 3); take("mephisto-karte-hand", 0, 3); take("mephisto-karte-gesicht", 2); take("mephisto-karte-organe", 4); take("mephisto-karte-schockraum", 5); take("mephisto-satzkarte", 0, 4); take("mephisto-vier-faelle", 1, 5, 9);
  take("mephisto-nachtdienst", 0, 9); take("mephisto-briefe-4116", 0, 3); take("mephisto-faust-osterspaziergang", 0, 4); take("mephisto-gevatter-tod", 0, 16); take("mephisto-codex", 1, 9);
  const byId = new Map(all.map((n) => [n.id, n])); for (const i of [0, 22, 60, 70]) { const e = cur.edits[i]; const n = byId.get(e.id); pick.push({ id: "e" + i, type: "vocab", word: n.fields[0], meaning: n.fields[1], article: n.fields[4], plural: n.fields[5], example: e.fields["6"] }); }
  await p.evaluate(async (cards) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 999, burySiblings: false }); await y.importPack({ yuzu_pack: 1, id: "preview", category: "Preview", ordered: true, lang: "de-DE", cards: cards.map((c, i) => ({ ...c, seq: i + 1 })) }); }, pick);
  await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(500); await p.locator(".calm-hero .btn.primary").click(); await p.waitForTimeout(700); let shots = 0;
  for (let i = 0; i < 60; i++) { const show = p.getByRole("button", { name: /Show answer/i }).first(); if (!(await show.count())) break; await show.click(); await p.waitForTimeout(350); await p.screenshot({ path: `${out}/card-${String(i).padStart(2, "0")}.png` }); shots++; const good = p.getByRole("button", { name: /^Good/i }).first(); if (await good.count()) await good.click(); else await p.keyboard.press("3"); await p.waitForTimeout(300); }
  ok("sample cards open and answer", shots >= pick.length, [shots, pick.length]); ok("no page errors (samples)", errs.length === 0, errs.slice(0, 3)); }
console.log(results.filter((r) => r[1]).length + "/" + results.length); await b.close(); server.kill();
