// 1.14 game cards in the real app: coloured article options, two-option swipe, build the sentence, match pairs,
// self-grading (right moves on, wrong waits), the run chip, the setting to switch it off, keys, and the timed round.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const out = process.argv[2] ?? "/tmp/games114"; fs.mkdirSync(out, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "4390", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => { results.push([n, !!c]); console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const art = (id, w, a) => ({ id, type: "mcq", question: `___ ${w}`, options: ["der", "die", "das"].map((x) => ({ text: x, correct: x === a, why: x === a ? "rule" : `Not ${x}.` })), explanation: `${a} ${w}` });
const PACK = { yuzu_pack: 1, id: "g114", name: "Games", category: "Spiele", ordered: true, lang: "de-DE", cards: [
  art("a1", "Tür", "die"), art("a2", "Haus", "das"),
  { id: "d1", type: "mcq", question: "„Mädchen“ ist feminin.", options: [{ text: "Wahr", correct: false, why: "No." }, { text: "Gelogen", correct: true, why: "das Mädchen" }], explanation: "das Mädchen" },
  { id: "d2", type: "mcq", question: "Nach „weil“ steht das Verb am Ende.", options: [{ text: "Wahr", correct: true, why: "Yes." }, { text: "Gelogen", correct: false, why: "No." }] },
  { id: "o1", type: "order", question: "Tomorrow I have to get up early.", sentence: "Morgen muss ich früh aufstehen.", explanation: "Verb second, infinitive last." },
  { id: "o2", type: "order", question: "I am going home.", sentence: "Ich gehe nach Hause.", decoys: ["zu"], explanation: "nach Hause" },
  { id: "o3", type: "order", question: "Where do you live?", sentence: "Wo wohnen Sie?" },
  { id: "m1", type: "match", question: "Patient sagt · Brief sagt", pairs: [["die Masern", "die Morbilli"], ["die Röteln", "die Rubella"], ["die Windpocken", "die Varizellen"]], explanation: "Kinderkrankheiten" },
  { id: "m2", type: "match", question: "Noch einmal", pairs: [["der Durchfall", "die Diarrhö"], ["die Verstopfung", "die Obstipation"]] },
  art("a3", "Mann", "der"), art("a4", "Frau", "die"), art("a5", "Kind", "das"), art("a6", "Nacht", "die"), art("a7", "Tag", "der"),
] };
const open = async (opts = {}) => { const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block", ...opts }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.goto("http://127.0.0.1:4390/"); await p.waitForFunction(() => window.yuzu?.loaded); return { p, errs, c }; };
const start = async (p, settings = {}) => { await p.evaluate(async ({ PACK, settings }) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 999, burySiblings: false, ...settings }); await y.importPack(PACK); }, { PACK, settings }); await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(400); await p.locator(".calm-hero .btn.primary").click(); await p.waitForSelector(".study .mcq"); };
const q = (p) => p.evaluate(() => [...(document.querySelector(".study .card-host")?.shadowRoot?.children ?? [])].filter((e) => e.tagName !== "STYLE").map((e) => e.textContent).join(" ").replace(/\s+/g, " ").trim().slice(0, 80));
const swipe = async (p, dx) => { const box = await p.locator(".study-body").boundingBox(); const x = box.x + box.width / 2, y = box.y + 80; const cdp = await p.context().newCDPSession(p); const pt = (xx) => [{ x: xx, y, id: 1 }]; await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(x) }); for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(x + (dx * i) / 6) }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
// ---------- phone: touch
{ const { p, errs } = await open(); await start(p);
  const cls = await p.locator(".mcq-opt").evaluateAll((els) => els.map((e) => e.textContent.replace(/^[A-C]/, "") + ":" + [...e.classList].filter((c) => c.startsWith("g-")).join("")));
  ok("der, die, das options carry their colours", cls.length === 3 && cls.every((c) => { const [t, g] = c.split(":"); return g === "g-" + t; }), cls); await p.screenshot({ path: `${out}/1-doors.png` });
  await p.locator(".mcq-opt", { hasText: /die$/ }).tap(); await p.waitForSelector('[data-testid="self-grade"]'); await p.screenshot({ path: `${out}/2-right.png` });
  ok("a right pick shows one Next button graded Good", /Next/.test(await p.textContent(".answer-bar.self .next-btn")) && /Good/.test(await p.textContent(".answer-bar.self .next-btn")) && (await p.locator(".answer-bar button").count()) === 2);
  await p.waitForFunction(() => /Haus/.test(document.querySelector(".study .card-host")?.shadowRoot?.textContent ?? ""), null, { timeout: 4000 }).catch(() => {});
  ok("…and moves on by itself", /Haus/.test(await q(p)), await q(p)); ok("the run chip counts it", /run 1 · best 1/.test(await p.textContent('[data-testid="run-chip"]').catch(() => "")), await p.textContent(".study-meta"));
  await p.locator(".mcq-opt", { hasText: /der$/ }).tap(); await p.waitForSelector('[data-testid="self-grade"]'); await p.waitForTimeout(2600); await p.screenshot({ path: `${out}/3-wrong.png` });
  ok("a wrong pick waits, with Next graded Again and the reason shown", /Haus/.test(await q(p)) && /Again/.test(await p.textContent(".answer-bar.self .next-btn")) && /Not der/.test(await p.textContent(".mcq")), await p.textContent(".answer-bar.self"));
  await p.locator(".answer-bar.self .next-btn").tap(); await p.waitForSelector(".mcq.duel");
  ok("the run resets on a miss and keeps the best", /run 0 · best 1/.test(await p.textContent('[data-testid="run-chip"]')), await p.textContent('[data-testid="run-chip"]'));
  const sides = await p.locator(".mcq.duel .mcq-opt").allTextContents(); ok("two options sit side by side: no left, yes right", /Gelogen/.test(sides[0]) && /Wahr/.test(sides[1]), sides); await p.screenshot({ path: `${out}/4-duel.png` });
  await swipe(p, -140); await p.waitForSelector('[data-testid="self-grade"]'); ok("a swipe to the left picks the left option (here: right answer)", (await p.locator(".mcq-opt.right").count()) === 1 && /Good/.test(await p.textContent(".answer-bar.self .next-btn")), await p.textContent(".mcq"));
  await p.waitForFunction(() => /weil/.test(document.querySelector(".study .card-host")?.shadowRoot?.textContent ?? ""), null, { timeout: 4000 }).catch(() => {});
  await swipe(p, -140); await p.waitForSelector('[data-testid="self-grade"]'); ok("a swipe to the wrong side is graded Again", /Again/.test(await p.textContent(".answer-bar.self .next-btn")), await p.textContent(".answer-bar.self"));
  await p.locator(".other-grade").tap(); ok("“Other” opens the four grades", (await p.locator(".answer-bar:not(.self) button").count()) === 4); await p.locator(".answer-bar .hard").tap();
  // build the sentence
  await p.waitForSelector('[data-testid="order-game"]'); await p.screenshot({ path: `${out}/5-order.png` });
  ok("sentence card: every word is a tile, the closing mark is not", (await p.locator('[data-testid="order-bank"] .tile').count()) === 5, await p.locator('[data-testid="order-bank"]').textContent());
  for (const w of ["Morgen", "muss", "ich", "früh", "aufstehen"]) await p.locator('[data-testid="order-bank"] .tile', { hasText: new RegExp("^\\d?" + w + "$") }).tap();
  await p.locator(".og-check").tap(); await p.waitForSelector('[data-testid="self-grade"]'); await p.screenshot({ path: `${out}/6-order-right.png` });
  ok("the right order is graded Good and shows the sentence and the rule", /Good/.test(await p.textContent(".answer-bar.self .next-btn")) && /Morgen muss ich früh aufstehen\./.test(await p.textContent('[data-testid="order-answer"]')) && /Verb second/.test(await p.evaluate(() => [...document.querySelectorAll(".study .card-host")].map((h) => h.shadowRoot?.textContent ?? "").join(" "))));
  await p.waitForFunction(() => /going home/.test(document.querySelector(".study .card-host")?.shadowRoot?.textContent ?? ""), null, { timeout: 4000 }).catch(() => {});
  ok("a decoy tile is in the bank", (await p.locator('[data-testid="order-bank"] .tile').count()) === 5);
  for (const w of ["Ich", "gehe", "zu", "Hause"]) await p.locator('[data-testid="order-bank"] .tile', { hasText: new RegExp("^\\d?" + w + "$") }).tap();
  await p.locator('[data-testid="order-row"] .tile', { hasText: "zu" }).tap(); ok("a tile in the row goes back to the bank on a tap", (await p.locator('[data-testid="order-row"] .tile').count()) === 3);
  await p.locator('[data-testid="order-bank"] .tile', { hasText: /zu$/ }).tap(); await p.locator(".og-check").tap(); await p.waitForSelector('[data-testid="self-grade"]'); await p.screenshot({ path: `${out}/7-order-wrong.png` });
  ok("a wrong order is graded Again and shows the right sentence", /Again/.test(await p.textContent(".answer-bar.self .next-btn")) && /Ich gehe nach Hause\./.test(await p.textContent('[data-testid="order-answer"]')));
  await p.locator(".answer-bar.self .next-btn").tap(); await p.waitForFunction(() => /Where do you live/.test(document.querySelector(".study .card-host")?.shadowRoot?.textContent ?? ""));
  await p.locator(".show-bar .btn.primary").tap(); ok("flipping a sentence card without playing shows the four grades and the sentence", (await p.locator(".answer-bar:not(.self) button").count()) === 4 && /Wo wohnen Sie\?/.test(await p.textContent('[data-testid="order-answer"]'))); await p.locator(".answer-bar .good").tap();
  // match pairs
  await p.waitForSelector('[data-testid="match-game"]'); await p.screenshot({ path: `${out}/8-match.png` });
  const tap = async (side, t) => p.locator(`.mg-col >> nth=${side} >> .tile`, { hasText: t }).tap();
  await tap(0, "die Masern"); await tap(1, "die Morbilli"); await tap(0, "die Röteln"); await tap(1, "die Rubella"); ok("matched pairs lock", (await p.locator(".tile.pair.matched").count()) === 4);
  await tap(0, "die Windpocken"); await tap(1, "die Varizellen"); await p.waitForSelector('[data-testid="self-grade"]'); await p.screenshot({ path: `${out}/9-match-done.png` });
  ok("all pairs without a miss: Good, and the pairs are listed", /Good/.test(await p.textContent(".answer-bar.self .next-btn")) && (await p.locator(".mg-pair").count()) === 3);
  await p.waitForFunction(() => /Noch einmal/.test(document.querySelector(".study .card-host")?.shadowRoot?.textContent ?? ""), null, { timeout: 4000 }).catch(() => {});
  await tap(0, "der Durchfall"); await tap(1, "die Obstipation"); await p.waitForTimeout(600); ok("a wrong pair counts as a miss and frees the tiles", /1 miss/.test(await p.textContent(".mg-tip")) && (await p.locator(".tile.pair.matched").count()) === 0, await p.textContent(".mg-tip"));
  await tap(0, "der Durchfall"); await tap(1, "die Diarrhö"); await tap(0, "die Verstopfung"); await tap(1, "die Obstipation"); await p.waitForSelector('[data-testid="self-grade"]');
  ok("pairs finished with a miss are graded Again", /Again/.test(await p.textContent(".answer-bar.self .next-btn"))); await p.locator(".answer-bar.self .next-btn").tap(); await p.waitForSelector(".mcq");
  const st = await p.evaluate(() => { const y = window.yuzu; const by = (id) => [...y.cards.values()].find((c) => y.notes.get(c.nid).fields[0].includes(id)); const c = (t) => { const k = by(t); return k ? { reps: k.reps, lapses: k.lapses, state: k.state ?? k.queue ?? null, due: k.due } : null; }; return { right: c("Tür"), wrong: c("Haus"), stats: y.settings.gameStats?.Spiele }; });
  ok("the grades were really saved (right and wrong cards both reviewed once) and the deck's totals add up", st.right?.reps === 1 && st.wrong?.reps === 1 && st.stats?.seen === 8 && st.stats?.right === 4, st);
  ok("no page errors (phone)", errs.length === 0, errs.slice(0, 3)); }
// ---------- setting off, and keys on a desktop
{ const { p, errs } = await open({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }); await start(p, { autoGrade: false });
  await p.keyboard.press("2"); await p.waitForSelector(".answer-bar"); await p.waitForTimeout(2300);
  ok("with the setting off the four grades stay, Good only suggested, nothing moves on by itself", (await p.locator(".answer-bar:not(.self) button").count()) === 4 && (await p.locator(".answer-bar .good.suggest, .answer-bar .again.suggest").count()) === 1 && /Tür/.test(await q(p)));
  await p.evaluate(() => window.yuzu.saveSettings({ autoGrade: true })); await p.keyboard.press("3"); await p.waitForFunction(() => /Haus/.test(document.querySelector(".study .card-host")?.shadowRoot?.textContent ?? ""));
  for (let i = 0; i < 3; i++) { await p.keyboard.press("1"); await p.waitForSelector(".answer-bar"); await p.waitForTimeout(150); await p.keyboard.press("Space"); await p.waitForTimeout(350); }
  await p.waitForSelector('[data-testid="order-game"]'); const bank = await p.locator('[data-testid="order-bank"] .tile').allTextContents(); const want = ["Morgen", "muss", "ich", "früh", "aufstehen"]; let left = bank.map((t) => t.replace(/^\d/, ""));
  for (const w of want) { const k = left.indexOf(w); await p.keyboard.press(String(k + 1)); left.splice(k, 1); await p.waitForTimeout(60); }
  ok("number keys take tiles in order", (await p.locator('[data-testid="order-row"]').textContent()) === want.join(""), await p.locator('[data-testid="order-row"]').textContent());
  await p.keyboard.press("Backspace"); ok("Backspace returns the last tile", (await p.locator('[data-testid="order-row"] .tile').count()) === 4); await p.keyboard.press("1"); await p.keyboard.press("Enter"); await p.waitForSelector('[data-testid="self-grade"]');
  ok("Enter checks the sentence", /Good/.test(await p.textContent(".answer-bar.self .next-btn"))); await p.locator(".study-body").click({ position: { x: 20, y: 20 } }); await p.waitForTimeout(2300);
  ok("touching the card stops the move-on", /get up early/.test(await q(p)) && (await p.locator(".self-fuse").count()) === 0, await q(p)); await p.keyboard.press("Space"); await p.waitForFunction(() => /going home/.test(document.querySelector(".study .card-host")?.shadowRoot?.textContent ?? ""));
  await p.screenshot({ path: `${out}/10-desktop-order.png` }); ok("no page errors (desktop)", errs.length === 0, errs.slice(0, 3)); }
// ---------- timed round
{ const { p, errs } = await open(); await p.evaluate(async (PACK) => { const y = window.yuzu; await y.importPack(PACK); }, PACK); await p.click('nav.tabs button:has-text("Library")'); await p.waitForSelector(".tree-row");
  const before = await p.evaluate(() => JSON.stringify([...window.yuzu.cards.values()].map((c) => [c.id, c.reps, c.due]))); const row = p.locator(".tree-row", { hasText: "Spiele" }).first(); const bx = await row.boundingBox();
  await p.mouse.move(bx.x + 60, bx.y + bx.height / 2); await p.mouse.down(); await p.waitForTimeout(800); await p.mouse.up(); await p.getByText("Timed round", { exact: false }).first().click(); await p.waitForSelector('[data-testid="blitz"]');
  await p.clock?.install?.().catch(() => {}); let n = 0;
  for (let i = 0; i < 9; i++) { const o = p.locator(".blitz-opts .mcq-opt"); if (!(await o.count())) break; const right = await p.evaluate(() => { const t = document.querySelector(".blitz-card .card-host")?.shadowRoot?.textContent ?? ""; return /Tür|Frau|Nacht/.test(t) ? "die" : /Haus|Kind/.test(t) ? "das" : /Mann|Tag/.test(t) ? "der" : /Mädchen/.test(t) ? "Gelogen" : "Wahr"; }); await o.filter({ hasText: new RegExp(right + "$") }).first().tap(); n++; await p.waitForTimeout(520); if (i === 3) await p.screenshot({ path: `${out}/11-blitz.png` }); }
  ok("a timed round asks only pick-one cards and counts right answers", n === 9 && (await p.textContent('[data-testid="blitz-score"]')) === "9", [n, await p.textContent('[data-testid="blitz-score"]').catch(() => "?")]);
  ok("when the cards run out the round ends with the score and a first best", /9/.test(await p.textContent('[data-testid="blitz-end"]')) && /first score/.test(await p.textContent('[data-testid="blitz-best"]')), await p.textContent('[data-testid="blitz-end"]').catch(() => "")); await p.screenshot({ path: `${out}/12-blitz-end.png` });
  const after = await p.evaluate(() => JSON.stringify([...window.yuzu.cards.values()].map((c) => [c.id, c.reps, c.due]))); ok("nothing was rescheduled, and the best is saved", before === after && (await p.evaluate(() => window.yuzu.settings.blitzBest?.Spiele?.n)) === 9);
  await p.getByRole("button", { name: "Done" }).click(); ok("the round closes back to the Library", (await p.locator('[data-testid="blitz"]').count()) === 0); ok("no page errors (timed round)", errs.length === 0, errs.slice(0, 3)); }
console.log(results.filter((r) => r[1]).length + "/" + results.length); await b.close(); server.kill();
