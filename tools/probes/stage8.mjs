// Mephisto stage 8 (Der Jahrmarkt) trial import: story stand-ins, stage 5 + 6 first, then the games file. Checks counts, flags,
// that each chapter's round lands after its listening deck, and shows sample game cards before and after a choice.
// Usage: node tools/probes/stage8.mjs <jahrmarkt.json> <outDir> <export.json> <stage5.json> <stage6.json>
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, out, exp, f5, f6] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true }); const rd = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const cur = rd(file); const pre = [rd(f5), rd(f6)]; const real = rd(exp).cards.filter((n) => /Mephisto::Geschichte::Reich (I|II|III|IV|V) ·/.test(n.deck));
const server = spawn("python3", ["-m", "http.server", "4388", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => { results.push([n, !!c]); console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const open = async () => { const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.goto("http://127.0.0.1:4388/"); await p.waitForFunction(() => window.yuzu?.loaded); return { p, errs }; };
{ const { p, errs } = await open();
  const r = await p.evaluate(async ({ cur, real, pre }) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 9999, burySiblings: false });
    await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }] }); const tb = [...y.notes.values()][0]; const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid); const seqIn = new Map();
    for (const r of real) { const s = (seqIn.get(r.deck) ?? 0) + 1; seqIn.set(r.deck, s); y.notes.set(r.id, { ...tb, id: r.id, fields: [r.fields[0], r.fields[1] ?? ""], tags: [...r.tags], seq: s }); cardOf(tb.id).forEach((k, i) => y.cards.set(r.id + "-" + i, { ...k, id: r.id + "-" + i, nid: r.id, source: r.deck })); }
    for (const k of cardOf(tb.id)) y.cards.delete(k.id); y.notes.delete(tb.id);
    for (const f of pre) await y.importCuration({ ...f, edits: [], untag: {} }); const preIds = new Set(y.notes.keys());
    const t0 = performance.now(); const msg = await y.importCuration(cur); const ms = Math.round(performance.now() - t0);
    const fresh = [...y.notes.values()].filter((n) => !preIds.has(n.id)); const want = cur.packs.reduce((a, p) => a + p.cards.length, 0);
    const similar = fresh.filter((n) => (n.tags ?? []).includes("needs-review::similar")).length;
    const o = y.lineOrder("German::Mephisto::Geschichte", true).nids; const deck = new Map(); for (const c of y.cards.values()) if (!deck.has(c.nid)) deck.set(c.nid, c.source.split("::").pop()); const seq = []; for (const id of o) { const d = deck.get(id); if (seq[seq.length - 1] !== d) seq.push(d); }
    const rounds = seq.filter((d) => / · Jahrmarkt$/.test(d)); const right = rounds.filter((d) => { const i = seq.indexOf(d); const base = d.replace(" · Jahrmarkt", ""); return seq[i - 1] === base + " · Hörprobe" || seq[i - 1] === base; });
    const opts = y.settings.deckOpts ?? {}; const wordDecksOrdered = Object.keys(opts).filter((d) => /Mephisto::(Wörter|Formen)/.test(d) && !/Körperkarte|Lückensätze/.test(d) && opts[d]?.ordered);
    const mcq = fresh.filter((n) => n.ntid === "yuzu-mcq").length; const badMcq = fresh.filter((n) => n.ntid === "yuzu-mcq" && (n.fields[1].split(String.fromCharCode(10)).filter((l) => l.startsWith("*")).length !== 1)).length;
    return { ms, want, got: fresh.length, similar, rounds: rounds.length, right: right.length, once: seq.length === new Set(seq).size, wordDecksOrdered, mcq, badMcq, msg: msg.slice(0, 200) }; }, { cur, real, pre });
  console.log(r.msg, "|", r.ms, "ms"); ok("all game cards arrived", r.want === r.got, [r.want, r.got]); ok("none got a look-alike flag", r.similar === 0, r.similar); ok("every quiz card has exactly one right answer", r.badMcq === 0 && r.mcq > 5000, [r.mcq, r.badMcq]);
  ok("each chapter round comes right after its chapter's listening deck", r.rounds >= 40 && r.rounds === r.right && r.once, [r.rounds, r.right, r.once]); ok("word shelves stay unordered", r.wordDecksOrdered.length === 0, r.wordDecksOrdered); ok("no page errors (import)", errs.length === 0, errs.slice(0, 3)); }
{ const { p, errs } = await open(); const P = (id) => cur.packs.find((x) => x.id === "mephisto-jahrmarkt-" + id); const pick = [];
  const take = (id, ...ix) => { for (const i of ix) { const c = P(id).cards[i]; pick.push({ ...c, id: id + "-" + i, category: undefined, seq: undefined, tags: [] }); } };
  take("tueren-a1", 0, 1, 2); take("tueren-b2", 5); take("kuppelbude", 0, 1, 30); take("schiessbude", 1, 20); take("wegweiser", 1, 14); take("kuckucksei", 1, 20); take("spiegelkabinett", 1, 15); take("bauchredner", 1, 8); take("wahrsager", 1, 20); take("panoptikum", 1, 60); take("wortkarussell", 1, 12, 22, 40); take("wechselstube", 1, 110, 153, 160); take("kapitel-01", 0, 2);
  await p.evaluate(async (cards) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 999, burySiblings: false }); await y.importPack({ yuzu_pack: 1, id: "preview", category: "Preview", ordered: true, lang: "de-DE", cards: cards.map((c, i) => ({ ...c, seq: i + 1 })) }); }, pick);
  await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(500); await p.locator(".calm-hero .btn.primary").click(); await p.waitForTimeout(700); let shots = 0, wrongShown = 0;
  for (let i = 0; i < 60; i++) { const m = p.locator(".mcq button"); const show = p.getByRole("button", { name: /Show answer/i }).first();
    const og = p.locator('[data-testid="order-bank"] .tile'); const mg = p.locator(".mg-col .tile");
    if (await og.count()) { await p.screenshot({ path: `${out}/q-${String(i).padStart(2, "0")}.png` }); while (await og.count()) await og.first().tap(); await p.locator(".og-check").tap(); await p.waitForTimeout(300); }
    else if (await mg.count()) { await p.screenshot({ path: `${out}/q-${String(i).padStart(2, "0")}.png` }); await p.locator(".show-bar .btn.primary").tap(); await p.waitForTimeout(300); }
    else if (await m.count()) { if (i < 40) await p.screenshot({ path: `${out}/q-${String(i).padStart(2, "0")}.png` }); await m.nth(i % 2 ? 0 : (await m.count()) - 1).tap(); await p.waitForTimeout(350); }
    else if (await show.count()) { await show.click(); await p.waitForTimeout(300); } else break;
    await p.screenshot({ path: `${out}/a-${String(i).padStart(2, "0")}.png` }); shots++;
    const good = p.locator(".answer-bar .good").first(); const next = p.locator(".answer-bar button").first(); if (await good.count()) await good.click(); else if (await next.count()) await next.click(); else await p.keyboard.press("3"); await p.waitForTimeout(300); }
  ok("sample cards open, take a choice and move on", shots >= pick.length, [shots, pick.length]); ok("no page errors (samples)", errs.length === 0, errs.slice(0, 3)); }
console.log(results.filter((r) => r[1]).length + "/" + results.length); await b.close(); server.kill();
