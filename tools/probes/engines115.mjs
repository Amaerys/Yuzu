// 1.15 playable cards, played for real in a browser: scenes (four deck dialects), picture taps, benches, listening, strips,
// explain-it, the save file, the answer log and the missed-step cards. Usage: node tools/probes/engines115.mjs [shotDir] [phone|desk]
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const out = process.argv[2]; const desk = process.argv[3] === "desk"; if (out) fs.mkdirSync(out, { recursive: true });
const fx = JSON.parse(fs.readFileSync(new URL("../../test/fixtures/engine-payloads.json", import.meta.url), "utf8"));
const env = (kind, data, v = 1) => `<span hidden data-yuzu="${kind}" data-v="${v}" data-p="${Buffer.from(JSON.stringify(data)).toString("base64")}"></span>`;
const old = (kind, data) => `<span hidden data-yuzu-${kind}='${Buffer.from(JSON.stringify(data)).toString("base64")}'></span>`;
const svg = `<div style="max-width:340px;margin:6px auto"><svg viewBox="0 0 320 320" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="test picture"><rect width="320" height="320" fill="#0d1117"/><circle cx="80" cy="80" r="26" fill="#345"/><circle cx="240" cy="80" r="26" fill="#543"/><circle cx="80" cy="240" r="26" fill="#354"/><circle cx="240" cy="240" r="26" fill="#535"/></svg></div>`;
const spots = `<span data-yuzu-spot='test' style='display:none !important'><span data-x='80' data-y='80' data-r='26'>North-west</span><span data-x='240' data-y='80' data-r='26'>North-east</span><span data-x='80' data-y='240' data-r='26'>South-west</span><span data-x='240' data-y='240' data-r='26'>South-east</span></span>`;
const winter = { title: "Winter's formula", inputs: [{ key: "hco3", label: "HCO₃⁻", min: 6, max: 20, step: 1, start: 10, unit: "mmol/L" }, { key: "pco2", label: "pCO₂", min: 10, max: 60, step: 1, start: 40, unit: "mmHg" }], outputs: [{ key: "exp", label: "Expected pCO₂", expr: "1.5*hco3+8", dp: 0, unit: "mmHg" }, { key: "gap", label: "Measured − expected", expr: "pco2-exp", dp: 0, bands: [{ when: "abs(gap)<=2", tone: "ok", say: "Compensated" }, { when: "gap>2", tone: "bad", say: "Added respiratory acidosis" }, { when: "gap<-2", tone: "warn", say: "Added respiratory alkalosis" }] }], plot: { x: "x", xmin: 6, xmax: 20, ymin: 10, ymax: 60, xlab: "HCO₃⁻", ylab: "pCO₂", curves: [{ expr: "1.5*x+8" }, { expr: "1.5*x+10", dash: true }, { expr: "1.5*x+6", dash: true }], points: [{ x: "hco3", y: "pco2", label: "patient" }] } };
const cards = [
  { id: "c01", type: "basic", front: "<p>ATLS scene</p>", back: "<p>Plain debrief.</p>" + old("case", fx.atls[1]) },
  { id: "c02", type: "basic", front: "<p>Galen station</p>", back: "<p>Plain.</p>" + old("case", fx.galen[0]) },
  { id: "c03", type: "basic", front: "<p>Arrest</p>", back: "<p>Plain.</p>" + old("case", fx.emberCode[0]) },
  { id: "c04", type: "basic", front: "<p>Open case</p>", back: "<p>Plain.</p>" + old("case", fx.emberCase[0]) },
  { id: "c05", type: "basic", front: "<p>Read the picture.</p>" + svg, back: "<p>Four corners.</p>" + spots },
  { id: "c06", type: "basic", front: "<p>Winter practice</p>" + env("bench", { ...winter, gen: { ask: "Metabolic acidosis with HCO₃⁻ {hco3} mmol/L. What pCO₂ do you expect?", answer: "exp", tol: 2, unit: "mmHg", dp: 0, worked: "1.5 × {hco3} + 8 = {=1.5*hco3+8} (±2)" } }), back: "<p>1.5 × HCO₃⁻ + 8 ± 2</p>" },
  { id: "c07", type: "basic", front: "<p>Winter task</p>" + env("bench", { ...winter, tasks: [{ text: "Move pCO₂ until the patient is compensated", check: "abs(gap)<=2" }] }), back: "<p>Done.</p>" },
  { id: "c08", type: "basic", front: "<p>What does the model show?</p>" + env("bench", winter), back: "<p>The band.</p>" },
  { id: "c09", type: "mcq", question: "Which sound is this?", options: [{ text: "Aortic stenosis", correct: true, why: "Ejection murmur." }, { text: "Mitral regurgitation" }, { text: "Normal" }], explanation: "Crescendo-decrescendo." + old("listen", { key: "as", kind: "heart", syn: { a2: 0.45, s4: 0.3, mur: [{ t: "ej", amp: 0.55, peak: 0.55 }] }, piece: "diaph" }) },
  { id: "c10", type: "basic", front: "<p>Name the rhythm.</p>" + env("ecg", { rhythm: "vf" }), back: "<p>Ventricular fibrillation: shock.</p>" },
  { id: "c11", type: "basic", front: "<p>Explain why ACE inhibitors cause cough.</p>" + env("explain", {}), back: "<p>Bradykinin builds up.</p>" },
  { id: "c12", type: "mcq", question: "Which door?", options: [{ text: "Left", correct: true }, { text: "Right" }], explanation: "Left it is.<span hidden data-yuzu-set=\"door=left\" data-on=\"right\"></span>" },
  { id: "c13", type: "basic", front: "<p>Later.</p><p data-yuzu-if=\"door=left\" id=\"took-left\">You took the left door.</p><p data-yuzu-if=\"!door\" id=\"no-door\">No door yet.</p>", back: "<p>End.</p>" },
  { id: "c14", type: "basic", front: "<p>Buffer key only</p><span hidden data-yuzu-sim=\"{&quot;sim&quot;: &quot;sim-sepsis&quot;}\"></span>", back: "<p>Plain back.</p>" },
  { id: "c15", type: "basic", front: "<p>From the future</p>" + env("scene", fx.atls[0], 9), back: "<p>Plain back 2.</p>" },
];
const pack = { yuzu_pack: 1, id: "engine-probe", name: "Engine probe", category: "Probe::Engines", ordered: true, cards };
const server = spawn("python3", ["-m", "http.server", "4391", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: desk ? { width: 2560, height: 1440 } : { width: 412, height: 915 }, hasTouch: !desk, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
let pass = 0, fail = 0; const ok = (cond, name, extra = "") => { cond ? pass++ : fail++; console.log(cond ? "PASS" : "FAIL", name, extra); };
const shot = async (n) => { if (out) await p.screenshot({ path: `${out}/${desk ? "desk" : "phone"}-${n}.png` }); };
await p.goto("http://127.0.0.1:4391/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 }); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const msg = await p.evaluate(async (pack) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 50, burySiblings: false }); return String(await y.importPack(pack)); }, pack); console.log(msg.slice(0, 120));
await p.keyboard.press("g"); await p.waitForSelector(".study .paper");
const front = async () => p.evaluate(() => document.querySelector(".study .paper .card-host")?.shadowRoot?.textContent ?? "");
const next = async () => { const self = p.locator("[data-testid=self-grade] .next-btn"); if (await self.count()) await self.click(); else { if (await p.locator(".show-bar .btn.primary").count()) await p.locator(".show-bar .btn.primary").click(); await p.locator(".answer-bar .good").click(); } await p.waitForTimeout(350); };
const lastA = () => p.evaluate(() => { const y = window.yuzu; const r = y.reviews[y.reviews.length - 1]; return { a: r.a, rating: r.rating }; });
// c01 ATLS scene: one wrong pick, then right all the way
ok((await front()).includes("ATLS scene"), "card 1 is the ATLS scene"); await p.waitForSelector("[data-testid=scene]"); await shot("01-scene");
await p.locator(".sc-opt[data-ok='0']").first().click(); await p.waitForTimeout(150); ok(await p.locator(".sc-opt.wrong").count() === 1 && !(await p.locator("[data-testid=scene-told]").count()), "a wrong pick is marked and the step stays open"); await shot("02-scene-wrong");
for (let i = 0; i < 12 && await p.locator("[data-testid=scene]").count(); i++) { if (await p.locator("[data-testid=scene-next]").count()) await p.locator("[data-testid=scene-next]").click(); else await p.locator(".sc-opt[data-ok='1']:not([disabled])").first().click(); await p.waitForTimeout(120); }
await shot("03a-debug"); console.log(await p.evaluate(() => document.querySelector(".study")?.innerText.slice(-500))); ok(await p.locator("[data-testid=self-grade]").count() === 1, "the scene ends on the self-grade bar"); ok((await p.locator("[data-testid=self-grade] small").textContent()).startsWith("Good"), "one miss = Good"); await shot("03-scene-done");
await next(); let la = await lastA(); ok(la.rating === 3 && /n0!=/.test(la.a ?? ""), "answer log kept with the review", la.a?.slice(0, 60));
await p.waitForTimeout(600); const steps = await p.evaluate(() => [...window.yuzu.notes.values()].filter((n) => n.tags.includes("scene-step")).map((n) => ({ f: n.fields[0].replace(/<[^>]+>/g, " ").slice(0, 80), links: n.links, deck: [...window.yuzu.cards.values()].find((c) => c.nid === n.id)?.source })));
ok(steps.length === 1 && steps[0].deck === "Probe::Engines" && steps[0].links?.length === 1, "the missed step became one card of its own in the same deck", JSON.stringify(steps[0] ?? {}).slice(0, 140));
// c02 Galen station: recall then diagnosis (keyboard on desktop)
ok((await front()).includes("Galen station"), "card 2 is the Galen station"); await p.locator("[data-testid=scene-list]").click(); const n = await p.locator(".sc-opt").count(); for (let i = 0; i < n; i++) await p.locator(".sc-opt").nth(i).click(); await shot("04-recall");
await p.locator("[data-testid=scene-check]").click(); await p.locator("[data-testid=scene-next]").click(); await p.locator(".sc-opt[data-ok='1']").click(); await p.locator("[data-testid=scene-next]").click();
ok((await p.locator("[data-testid=self-grade] small").textContent()).startsWith("Easy"), "a perfect station = Easy"); await next();
// c03 arrest with a rhythm strip on the monitor
ok(await p.locator("[data-testid=scene-monitor] [data-testid=ecg][data-rhythm=vf]").count() === 1, "the arrest shows its rhythm on the monitor"); await shot("05-arrest");
if (desk) { for (let i = 0; i < 10 && await p.locator("[data-testid=scene]").count(); i++) { if (await p.locator("[data-testid=scene-next]").count()) await p.keyboard.press("Enter"); else { const k = await p.evaluate(() => [...document.querySelectorAll(".sc-opt")].findIndex((x) => x.dataset.ok === "1") + 1); await p.keyboard.press(String(k)); } await p.waitForTimeout(120); } ok(await p.locator("[data-testid=self-grade]").count() === 1, "a scene can be played with the keyboard alone"); }
else for (let i = 0; i < 10 && await p.locator("[data-testid=scene]").count(); i++) { if (await p.locator("[data-testid=scene-next]").count()) await p.locator("[data-testid=scene-next]").click(); else await p.locator(".sc-opt[data-ok='1']:not([disabled])").first().click(); await p.waitForTimeout(120); }
await next();
// c04 open case: tick the right ones on every multi step
ok((await front()).includes("Open case"), "card 4 is the open case"); await shot("06-case-history");
for (let i = 0; i < 14 && await p.locator("[data-testid=scene]").count(); i++) { if (await p.locator("[data-testid=scene-next]").count()) { if (i === 1) await shot("07-case-told"); await p.locator("[data-testid=scene-next]").click(); } else if (await p.locator("[data-testid=scene-check]").count()) { const k = await p.locator(".sc-opt[data-ok='1']").count(); for (let j = 0; j < k; j++) await p.locator(".sc-opt[data-ok='1']").nth(j).click(); await p.locator("[data-testid=scene-check]").click(); } else await p.locator(".sc-opt[data-ok='1']").first().click(); await p.waitForTimeout(100); }
ok((await p.locator("[data-testid=self-grade] small").textContent()).startsWith("Easy"), "the open case plays through all six parts"); await next();
// c05 picture: tap the named place (one deliberate miss)
ok((await front()).includes("Read the picture"), "card 5 is the picture"); await p.locator("[data-testid=spot-start]").click(); await p.waitForTimeout(100);
const where = { "North-west": [80, 80], "North-east": [240, 80], "South-west": [80, 240], "South-east": [240, 240] };
const tapAt = async (x, y) => { const box = await p.evaluate(() => { const s = document.querySelector(".study .paper .card-host").shadowRoot.querySelector("svg[viewBox='0 0 320 320']"); const r = s.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }); await p.mouse.click(box.x + (x / 320) * box.w, box.y + (y / 320) * box.h); };
for (let i = 0; i < 4; i++) { const label = await p.locator("[data-testid=spot-ask]").getAttribute("data-label"); const [x, y] = where[label]; if (i === 1) { await tapAt(160, 160); await p.waitForTimeout(300); await shot("08-spot-miss"); await p.waitForTimeout(1700); } else { await tapAt(x, y); if (i === 0) { await p.waitForTimeout(250); await shot("09-spot-hit"); } await p.waitForTimeout(950); } }
await p.waitForSelector("[data-testid=self-grade]"); ok((await p.locator("[data-testid=self-grade] small").textContent()).startsWith("Hard"), "picture: three of four = Hard, and the card did not flip on a tap"); await next(); la = await lastA(); ok(/!=elsewhere/.test(la.a ?? ""), "the missed place is in the answer log", la.a);
// c06 bench question: type the right number
await p.waitForSelector("[data-testid=bench-gen]"); const q = await p.locator("[data-testid=bench-gen] .sc-ask").textContent(); const h = Number(/HCO₃⁻ (\d+)/.exec(q)[1]); await p.locator("[data-testid=bench-input]").fill(String(1.5 * h + 8 + 1)); await shot("10-bench-ask"); await p.locator("[data-testid=bench-check]").click();
ok((await p.locator("[data-testid=bench-answer]").textContent()).includes(`1.5 × ${h} + 8 = ${1.5 * h + 8}`), "bench question: rolled value, typed answer within tolerance, worked answer shown", q.slice(0, 60)); await shot("11-bench-worked"); await next();
// c07 bench task: move the slider until the task is met
await p.waitForSelector("[data-testid=bench-tasks]"); ok(await p.locator("[data-testid=bench-done]").isDisabled(), "bench task: not done at the start"); await p.locator("[data-testid=bench-in-pco2]").fill("23"); await p.waitForTimeout(100); await shot("12-bench-task");
ok((await p.locator("[data-testid=bench-out-gap] small").textContent()) === "Compensated" && !(await p.locator("[data-testid=bench-done]").isDisabled()), "bench task: slider moves the outputs and meets the task"); await p.locator("[data-testid=bench-done]").click(); await next();
// c08 free bench: an ordinary card with a model on it
await p.waitForSelector("[data-testid=bench]"); ok(await p.locator(".show-bar .btn.primary").count() === 1 && await p.locator("[data-testid=bench-plot]").count() === 1, "a model with no task is an ordinary card with the model on it"); await next();
// c09 listening card
await p.waitForSelector("[data-testid=listen]"); await p.locator("[data-testid=listen-play]").click(); await p.waitForTimeout(300); ok((await p.locator("[data-testid=listen-play]").textContent()).includes("Stop"), "listening card: the made sound plays"); await shot("13-listen"); await p.locator("[data-testid=listen-play]").click();
await p.locator(".mcq-opt", { hasText: "Mitral regurgitation" }).click(); await next(); la = await lastA(); ok(la.a === "picked: Mitral regurgitation" && la.rating === 1, "pick-one cards log the wrong option picked", la.a);
// c10 rhythm strip card
await p.waitForSelector("[data-testid=ecg][data-rhythm=vf]"); ok(!(await p.locator(".study").textContent()).includes("Ventricular fibrillation"), "strip card: the name is not on the front"); await shot("14-ecg"); await next();
// c11 explain it
await p.locator("[data-testid=explain-input]").fill("ACE breaks down bradykinin, so blocking it lets bradykinin build up in the lung."); await shot("15-explain"); await next();
ok(await p.evaluate(() => Object.values(window.yuzu.settings.explains ?? {}).some((x) => x?.t.includes("bradykinin"))), "explain-it: the answer is kept"); ok(await p.evaluate(() => window.yuzu.explainExport().items[0]?.question.includes("ACE inhibitors")), "explain-it: the file for Claude holds question, model answer and mine");
// c12 sets a flag (answered right), c13 reads it
await p.locator(".mcq-opt", { hasText: "Left" }).click(); await p.waitForTimeout(100); await next(); await p.waitForTimeout(300);
ok(await p.evaluate(() => window.yuzu.deckFlags("Probe::Engines").door === "left"), "save file: the choice is kept"); const f13 = await front(); ok(f13.includes("You took the left door") && !f13.includes("No door yet"), "save file: a later card shows the line for that choice"); await next();
// c14, c15: data this build cannot play → ordinary cards
ok((await front()).includes("Buffer key only") && !(await p.locator("[data-testid=scene]").count()) && await p.locator(".show-bar .btn.primary").count() === 1, "a card with only a key stays an ordinary card"); await next();
ok((await front()).includes("From the future") && !(await p.locator("[data-testid=scene]").count()), "a card written for a newer app stays an ordinary card"); await next();
ok(errs.length === 0, "no page errors", errs.slice(0, 2).join(" | "));
console.log(`${pass} passed, ${fail} failed`); await b.close(); server.kill(); process.exit(fail ? 1 : 0);
