// 1.11.0 in a real browser: the calm Today (one next step, rings, at most three suggestions, the rest under More; Everything
// brings the old screen back) on a phone and a desktop, and the weekly Claude loop against an in-memory Google Drive: the
// packet written to My Apps/Yuzu/claude, a review read back, a hostile one ignored, an action applied with Undo, Not now,
// a newer "-2" review replacing the first. Fails on any JavaScript error.
import { chromium, type Page } from "playwright";
import { spawn } from "node:child_process";
import { fakeGoogle } from "../fake-google.ts";
const port = 5600 + Number(process.env.PORT_OFFSET ?? 0);
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const G = fakeGoogle(); const browser = await chromium.launch(); const errors: string[] = []; const fails: string[] = [];
const ok = (name: string, cond: boolean, detail = "") => { console.log(`${cond ? "✓" : "✗"} ${name}${detail ? " — " + detail : ""}`); if (!cond) fails.push(name); };
async function device(w: number, h: number, touch: boolean) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...(touch ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.addInitScript(() => { try { localStorage.setItem("yuzu-google", JSON.stringify({ access: "tok-test", expires: Date.now() + 3600e3, email: "" })); } catch { /* fine */ } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${w}px pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_TUNNEL|ERR_FAILED|Failed to load resource|favicon/.test(m.text())) errors.push(`${w}px console: ${m.text()}`); });
  await page.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({ status: 200, body: G.gisScript, contentType: "text/javascript" }));
  await page.route(/https:\/\/www\.googleapis\.com\/.*/, async (route) => {
    const req = route.request(); const hd = await req.allHeaders(); const buf = req.postDataBuffer(); let res: Response;
    try { res = await G.fetchImpl(req.url(), { method: req.method(), headers: hd, body: buf ? new Blob([buf as BlobPart]) : undefined } as any); } catch { await route.abort("connectionreset"); return; }
    await route.fulfill({ status: res.status, body: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("Content-Type") ?? "application/octet-stream" });
  });
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => (window as any).yuzu?.loaded, null, { timeout: 20000 });
  return { ctx, page };
}
async function seed(p: Page) {
  await p.evaluate(async () => { const y = (window as any).yuzu; await y.saveSettings({ burySiblings: false, newPerDay: 20, dailyGoal: 40 });
    const cards = Array.from({ length: 30 }, (_, i) => ({ id: "c" + i, front: `Renal fact ${i}?`, back: `Answer ${i}`, tags: ["auto::System::Renal"] }));
    await y.importPack({ yuzu_pack: 1, id: "renal", category: "Medicine::Specialties::05 · Renal", cards });
    await y.importPack({ yuzu_pack: 1, id: "cardio", category: "Medicine::Specialties::01 · Cardiovascular", cards: cards.slice(0, 8).map((c) => ({ ...c, front: c.front.replace("Renal", "Heart") })) });
    const q = y.queue("").slice(0, 8); for (const [i, c] of q.entries()) await y.answer(c.id, i % 3 ? 3 : 1, 5000); });
}
try {
  // ---------------------------------------------------------------- the calm Today, phone
  const { ctx: c1, page: P } = await device(412, 915, true); await seed(P);
  await P.click("nav.tabs >> text=Library"); await P.click("nav.tabs >> text=Today"); await P.waitForTimeout(300);
  ok("calm is the default", await P.locator(".today-cols.calm").count() === 1);
  const next = await P.locator("[data-testid=next-up]").innerText().catch(() => "");
  ok("next up names the decks and the time", /Next up/i.test(next) && /Cardiovascular|Renal|Specialties/.test(next) && /about \d+ min/.test(next), next.replace(/\n/g, " | "));
  ok("numbers as rings", await P.locator("[data-testid=today-rings] .mini-ring").count() >= 3);
  ok("one Study button up top", await P.locator(".calm-hero .btn.primary").count() === 1);
  ok("search and the week are folded away", await P.locator("input[type=search]").count() === 0 && await P.locator(".forecast").count() === 0);
  const coach = await P.locator(".coach-row").count(); ok("at most three suggestions", coach <= 3, String(coach));
  await P.click("[data-testid=calm-more] summary"); await P.waitForTimeout(300);
  ok("More opens search, the week and the categories", await P.locator("input[type=search]").count() === 1 && await P.locator(".forecast").count() === 1 && await P.locator("text=By category").count() === 1);
  await P.fill("input[type=search]", "Renal fact 3"); await P.keyboard.press("Enter"); await P.waitForTimeout(400);
  ok("search from More works", /Renal fact 3/.test(await P.locator("body").innerText()));
  await P.click("nav.tabs >> text=Today"); await P.waitForTimeout(200);
  ok("More remembers it was open", await P.locator("input[type=search]").count() === 1);
  await P.screenshot({ path: "test/e2e/shots/v111-calm-phone.png", fullPage: true });
  await P.click("nav.tabs >> text=Settings"); await P.evaluate(() => { const d = document.getElementById("s-look") as HTMLDetailsElement; if (d) d.open = true; });
  await P.click("[data-testid=today-full]"); await P.click("nav.tabs >> text=Today"); await P.waitForTimeout(300);
  ok("Everything brings the full screen back", await P.locator(".today-cols.calm").count() === 0 && await P.locator(".forecast").count() === 1 && await P.locator(".stat-grid").count() === 1);
  await P.click("nav.tabs >> text=Settings"); await P.evaluate(() => { const d = document.getElementById("s-look") as HTMLDetailsElement; if (d) d.open = true; }); await P.click("[data-testid=today-calm]");

  // ---------------------------------------------------------------- the loop: packet out
  const sent = await P.evaluate(async () => { const y = (window as any).yuzu; await y.saveSettings({ loopNote: "Why is Renal hard?" }); return y.loopTick(true); });
  ok("Send now writes the packet", /Sent/.test(sent), sent);
  const folder = G.at(["My Apps", "Yuzu", "claude"]); const pname = [...folder.keys()].find((n) => /^yuzu-packet-\d{4}-\d{2}-\d{2}\.json$/.test(n)) ?? "";
  ok("the packet sits in My Apps/Yuzu/claude", !!pname, [...folder.keys()].join(","));
  const pk = pname ? JSON.parse(folder.get(pname)!) : {};
  ok("packet: this week's numbers", pk.schema === 1 && pk.app === "yuzu" && pk.summary?.reviews >= 8 && Array.isArray(pk.decks) && pk.decks.length >= 1, JSON.stringify(pk.summary));
  ok("packet: the owner's question", (pk.questions ?? []).some((q: any) => q.kind === "note" && /Renal/.test(q.text)));
  ok("packet: no token", !/tok-test|ya29|ghp_/.test(folder.get(pname) ?? ""));
  const again = await P.evaluate(() => (window as any).yuzu.loopTick(false));
  ok("nothing changed: not written again", !/Sent/.test(again), again);
  const n1 = [...G.at(["My Apps", "Yuzu", "claude"]).keys()].filter((n) => n.startsWith("yuzu-packet-")).length;
  await P.evaluate(() => (window as any).yuzu.loopTick(true)); const n2 = [...G.at(["My Apps", "Yuzu", "claude"]).keys()].filter((n) => n.startsWith("yuzu-packet-")).length;
  ok("the week's packet is updated in place, not duplicated", n1 === 1 && n2 === 1, `${n1} → ${n2}`);

  // ---------------------------------------------------------------- the loop: review in
  const week = pk.week; const cid = await P.evaluate(() => [...(window as any).yuzu.cards.values()].find((c: any) => c.source.endsWith("Renal")).id);
  const review = { schema: 1, app: "yuzu", kind: "week", week: { start: week.start, end: week.end }, writtenAt: new Date().toISOString(), headline: "A steady week; Renal recall is behind.", score: { value: 68, why: "Reviews on 1 day of 7, recall 67%." },
    sections: [{ title: "What went well", lines: ["12 reviews."] }], focus: ["Ten minutes of Renal a day."],
    answers: [{ q: `note:${week.start}`, text: "Renal cards are long: split them.", action: { kind: "suspend", cardId: cid } },
      { q: "x1", text: "Fewer new cards for a week.", action: { kind: "newPerDay", value: 6 } }, { q: "x2", text: "Delete everything.", action: { kind: "wipeAll" } }],
    needsYou: ["Nothing."], full: [{ title: "Per deck", lines: ["Renal: 67%."] }] };
  G.seedFile(`yuzu-review-${week.start}.json`, ["My Apps", "Yuzu", "claude"], new TextEncoder().encode(JSON.stringify(review)), "application/json");
  G.seedFile(`yuzu-review-2020-01-03.json`, ["My Apps", "Yuzu", "claude"], new TextEncoder().encode("{\"schema\":1,\"app\":\"yuzu\",\"week\":{\"start\":\"x\"}}"), "application/json");
  const got = await P.evaluate(() => (window as any).yuzu.loopTick(true));
  ok("the review is read; the broken one is skipped", /1 review/.test(got) && await P.evaluate(() => (window as any).yuzu.loopMeta.bad) === 1, got);
  await P.click("nav.tabs >> text=Library"); await P.click("nav.tabs >> text=Today"); await P.waitForTimeout(300);
  const tip = P.locator(".coach-row", { hasText: "Claude's week review" });
  ok("Today: the review is the first thing that needs you", await tip.count() === 1 && /Claude/.test(await P.locator(".coach-row").first().innerText()), await P.locator(".coach-row").allInnerTexts().then((x) => x.join(" / ")));
  await tip.locator("button.stack").click(); await P.waitForSelector("[data-testid=loop-review]");
  const sheet = await P.locator("[data-testid=loop-review]").innerText();
  ok("the sheet: score, headline, focus, answers", /68/.test(sheet) && /Renal recall is behind/.test(sheet) && /Ten minutes of Renal/.test(sheet) && /split them/.test(sheet));
  ok("the unknown action shows as text only", /Delete everything/.test(sheet) && /doesn't let a review change/.test(sheet) && await P.locator("[data-testid=loop-act]").count() === 2);
  await P.locator("[data-testid=loop-act]").first().click(); await P.waitForTimeout(400);
  ok("tap: the card is paused", await P.evaluate((id) => (window as any).yuzu.cards.get(id).suspended, cid));
  await P.locator(".loop-answer >> text=Undo").click(); await P.waitForTimeout(400);
  ok("Undo brings it back", await P.evaluate((id) => !(window as any).yuzu.cards.get(id).suspended, cid));
  await P.locator(".loop-answer", { hasText: "Fewer new" }).locator("text=Not now").click(); await P.waitForTimeout(300);
  ok("Not now sets it aside and changes nothing", await P.evaluate(() => (window as any).yuzu.settings.newPerDay) === 20 && /Set aside/.test(await P.locator(".loop-answer", { hasText: "Fewer new" }).innerText()));
  ok("the choices sync (settings.loopDone)", await P.evaluate((w) => (window as any).yuzu.settings.loopDone[w]?.x1 === "dismissed", week.start));
  await P.screenshot({ path: "test/e2e/shots/v111-review-phone.png", fullPage: true });
  await P.keyboard.press("Escape"); await P.waitForTimeout(200);
  // a correction for the same week ("-2") replaces the first
  G.seedFile(`yuzu-review-${week.start}-2.json`, ["My Apps", "Yuzu", "claude"], new TextEncoder().encode(JSON.stringify({ ...review, headline: "Corrected.", score: { value: 70, why: "" } })), "application/json");
  await P.evaluate(() => (window as any).yuzu.loopTick(true));
  ok("a -2 review replaces the first", await P.evaluate(() => { const y = (window as any).yuzu; return y.loopReviews.length === 1 && y.loopReviews[0].headline === "Corrected."; }));
  // a removed card: the action no longer fits
  await P.evaluate(async (id) => { const y = (window as any).yuzu; const r = y.loopReviews[0]; return y.loopAct(r.week.start, "gone", { kind: "suspend", cardId: "nope-" + id }); }, cid).then((r: any) => ok("a card that's gone: no longer fits, nothing changes", /No longer fits/.test(r.message), r.message));
  // ---------------------------------------------------------------- hold a deck → Send to Claude (1.12.0)
  await P.click("nav.tabs >> text=Library"); await P.waitForTimeout(300);
  const sent2 = await P.evaluate(async () => { const y = (window as any).yuzu; const r = await y.sendDeckToDrive("Medicine::Specialties::05 · Renal", "add diagrams"); return r; });
  const dfile = [...G.at(["My Apps", "Yuzu", "claude"]).keys()].find((n) => /^yuzu-deck-05-renal-[0-9a-z]{2}-\d{2}-\d{2}-\d{4}\.json$/.test(n)) ?? "";
  const dj = dfile ? JSON.parse(G.at(["My Apps", "Yuzu", "claude"]).get(dfile)!) : {};
  ok("Send to Claude: the deck lands in My Apps/Yuzu/claude", sent2.count === 30 && dj.yuzu_deck === 1 && dj.cards?.length === 30 && dj.request === "add diagrams" && dj.deck.endsWith("Renal"), `${dfile} ${dj.cards?.length}`);
  ok("each card has its id, deck and full fields", !!dj.cards?.[0]?.id && Array.isArray(dj.cards?.[0]?.fields) && /Renal fact/.test(dj.cards[0].fields[0]));
  await P.reload(); await P.waitForFunction(() => (window as any).yuzu?.loaded); await P.click("nav.tabs >> text=Library"); await P.waitForTimeout(400); // the earlier search left Library on its results
  await P.locator(".tree-row", { hasText: "Medicine" }).first().dispatchEvent("contextmenu").catch(() => {});
  await P.waitForTimeout(300);
  const item = P.locator(".kit-sheet button:has-text('Send to Claude…')").first();
  if (await item.count()) { await item.click(); await P.waitForSelector("[data-testid=send-deck]"); await P.fill("#send-deck-req", "split the long cards"); await P.click("[data-testid=send-deck-drive]"); await P.waitForSelector("[data-testid=send-deck-say]");
    const say = await P.locator("[data-testid=send-deck-say]").innerText();
    ok("the sheet: sent, and the sentence to tell Claude", /from my Yuzu claude folder/.test(say) && /split the long cards/.test(say), say);
    await P.getByRole("button", { name: "Done" }).click(); }
  else ok("deck menu has Send to Claude…", false, "menu item not found");
  await P.keyboard.press("Escape").catch(() => {}); await P.click("nav.tabs >> text=Today");
  // Settings section
  await P.click("nav.tabs >> text=Settings"); await P.evaluate(() => { const d = document.getElementById("s-claude") as HTMLDetailsElement; if (d) d.open = true; });
  ok("Settings lists the review", /70\/100/.test(await P.locator("#s-loop").innerText()));
  await P.uncheck("[data-testid=loop-on]"); const off = await P.evaluate(() => (window as any).yuzu.loopTick(true));
  ok("off: nothing is sent", /off/.test(off), off);
  await P.click("nav.tabs >> text=Today"); await P.waitForTimeout(200);
  ok("off: no review tip", await P.locator(".coach-row", { hasText: "Claude's week review" }).count() === 0);
  await c1.close();

  // ---------------------------------------------------------------- desktop
  const { ctx: c2, page: D } = await device(1440, 900, false); await seed(D);
  await D.click("nav.tabs >> text=Library"); await D.click("nav.tabs >> text=Today"); await D.waitForTimeout(300);
  const box = await D.locator(".today-cols.calm").boundingBox();
  ok("desktop: one calm column in the middle", !!box && box.width <= 660 && box.x > 300, JSON.stringify(box));
  await D.screenshot({ path: "test/e2e/shots/v111-calm-desktop.png" });
  await c2.close();
} catch (e: any) { fails.push("crash: " + (e?.message ?? e)); console.log("✗ crash", e?.stack ?? e); }
ok("no JavaScript errors", errors.length === 0, errors.slice(0, 4).join(" | "));
await browser.close(); server.kill();
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join("; ")}` : "\nall passed"); process.exit(fails.length ? 1 : 0);
