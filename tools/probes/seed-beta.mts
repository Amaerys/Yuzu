// A realistic stand-in for the owner's collection (the real profile is gone with an old container): medical decks by system
// (cloze + basic + MCQ, system tags), Goethe A1 vocab, an ordered Mephisto-style story with inline styles, an Arabic deck;
// then 60 days of study under a controlled clock (about 120 answers a day, real rating mix), so due load, leeches and history
// look lived-in. Usage: npx tsx tools/probes/seed-beta.mts <profileDir> [notes=24000]
import { chromium } from "playwright"; import { spawn } from "node:child_process";
const dir = process.argv[2]; const N = Number(process.argv[3] ?? 24000); const port = 4189;
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 800));
const SYS = ["Cardiovascular", "Respiratory", "Neurology", "Gastrointestinal", "Renal", "Endocrine", "Hematology & Oncology", "Infectious Disease", "Musculoskeletal & Trauma", "Dermatology", "Obstetrics & Gynecology", "Pediatrics", "Psychiatry", "Toxicology & Environmental", "ENT & Eye", "Immunology"];
const words = "aspirin heparin troponin sepsis lactate insulin cortisol potassium sodium calcium magnesium amylase lipase creatinine urea bilirubin albumin ferritin troponin d-dimer fibrinogen platelets neutrophils lymphocytes eosinophils".split(" ");
let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
function medPack(part: number, n: number) {
  const cards: any[] = [];
  for (let i = 0; i < n; i++) {
    const sys = SYS[(i + part) % SYS.length]; const w = pick(words), w2 = pick(words); const k = rnd();
    const deck = `Medicine::Specialties::${String((i + part) % SYS.length + 1).padStart(2, "0")} · ${sys}`;
    const tags = [`auto::System::${sys.replace(/ /g, "_")}`.replace(/_/g, " "), "auto::Exam::Step_1"];
    if (k < 0.55) cards.push({ id: `m${part}-${i}`, type: "cloze", text: `In ${sys.toLowerCase()} case ${part}-${i}, a raised {{c1::${w}}} with low {{c2::${w2}}} suggests diagnosis ${i % 97}.`, extra: `Source line ${i}.`, tags, category: deck });
    else if (k < 0.9) cards.push({ id: `m${part}-${i}`, type: "basic", front: `What does ${w} do in ${sys} (${part}-${i})?`, back: `It changes ${w2} — key fact number ${i}.`, tags, category: deck });
    else cards.push({ id: `m${part}-${i}`, type: "mcq", question: `Best next step for patient ${part}-${i} with high ${w}?`, options: [`Give ${w2}`, "Observe", `Repeat ${w}`, "Discharge"], answer: i % 4, explanation: "Because.", tags, category: deck });
  }
  return { yuzu_pack: 1, id: `seed-med-${part}`, category: "Medicine", cards };
}
const nouns = [["Hund", "der", "dog", "Hunde"], ["Katze", "die", "cat", "Katzen"], ["Haus", "das", "house", "Häuser"], ["Arzt", "der", "doctor", "Ärzte"], ["Herz", "das", "heart", "Herzen"], ["Lunge", "die", "lung", "Lungen"], ["Schmerz", "der", "pain", "Schmerzen"], ["Blut", "das", "blood", ""]];
function vocabPack(n: number) { const cards: any[] = []; for (let i = 0; i < n; i++) { const [w, a, m, p] = nouns[i % nouns.length]; cards.push({ id: `v${i}`, type: "vocab", word: i < nouns.length ? w : `${w}${i}`, article: a, meaning: i < nouns.length ? m : `${m} ${i}`, plural: p, example: `${a[0].toUpperCase() + a.slice(1)} ${w} ist hier.` }); } return { yuzu_pack: 1, id: "seed-goethe", category: "Languages::German::Goethe A1", ordered: true, cards }; }
function storyPack(n: number) { const cards: any[] = []; for (let i = 0; i < n; i++) cards.push({ id: `s${i}`, seq: (i + 1) * 10, text: `<div style='background:#120a0a !important;color:#e8d5b0 !important;padding:14px !important;font-family:Georgia,serif !important'>Kapitel ${Math.floor(i / 40) + 1}: Der Teufel {{c1::lacht}} über Zeile ${i + 1}.</div>` }); return { yuzu_pack: 1, id: "seed-meph", category: "German::Mephisto::Geschichte", ordered: true, prevLine: true, lang: "de-DE", cards }; }
const ctx = await chromium.launchPersistentContext(dir, { serviceWorkers: "block", timezoneId: "Asia/Riyadh" });
const page = ctx.pages()[0] ?? await ctx.newPage(); page.on("pageerror", (e) => console.log("pageerror", e.message));
await page.addInitScript("window.__name = (f) => f");
const start = Date.now() - 60 * 86400000; await page.clock.install({ time: start });
await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => (window as any).yuzu?.loaded, null, { timeout: 120000 });
const t0 = Date.now(); const MED = Math.round(N * 0.85);
const have = await page.evaluate(() => (window as any).yuzu.notes.size); if (have < N * 0.9) {
for (let p = 0; p * 3000 < MED; p++) { const r = await page.evaluate((pk) => (window as any).yuzu.importPack(pk), medPack(p, Math.min(3000, MED - p * 3000))); console.log("med", p, r.slice(0, 80)); }
console.log(await page.evaluate((pk) => (window as any).yuzu.importPack(pk), vocabPack(Math.round(N * 0.1))));
console.log(await page.evaluate((pk) => (window as any).yuzu.importPack(pk), storyPack(Math.round(N * 0.05))));
await page.evaluate((pk) => (window as any).yuzu.importPack(pk), { yuzu_pack: 1, id: "seed-ar", category: "Medicine::Arabic", cards: [{ front: "ما هو الدواء؟", back: "أسبرين" }, { front: "ألم في الصدر", back: "chest pain" }] });
console.log("imported in", Math.round((Date.now() - t0) / 1000), "s"); } else console.log("already imported:", have);
await page.evaluate(() => (window as any).yuzu.saveSettings({ newPerDay: 25, burySiblings: true }));
// 60 days of study: about 120 answers a day (fewer on 1 day in 7), 12 % Again, 8 % Hard, 70 % Good, 10 % Easy
for (let d = 0; d < 60; d++) {
  const n = d % 7 === 5 ? 20 : 110 + Math.floor(rnd() * 30);
  await page.evaluate(async ([n, s]) => { let x = s as number; const r = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); const y = (window as any).yuzu;
    const q = y.queue("").slice(0, n as number); for (const c of q) { const k = r(); await y.answer(c.id, k < .12 ? 1 : k < .2 ? 2 : k < .9 ? 3 : 4, 2000 + Math.floor(r() * 9000)); } }, [n, d * 7919 + 3]);
  await page.clock.fastForward(86400000);
}
await page.evaluate(() => (window as any).yuzu.flushWrites?.());
const info = await page.evaluate(() => { const y = (window as any).yuzu; return { notes: y.notes.size, cards: y.cards.size, reviews: y.reviews.length, due: y.queue("").length }; });
console.log(JSON.stringify(info), "total", Math.round((Date.now() - t0) / 1000), "s");
await ctx.close(); server.kill();
