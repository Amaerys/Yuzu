// 2.14.1: five faults seen while cards were photographed. What stands apart on the page is read and listed apart; what a
// card hides is not listed; the verdict stands under the option that was picked; "Say it", the option letters and the
// sentence speakers can be read on a light card. The page side of the speakers is played in the app's own check.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { htmlText, hiddenClasses } from "../src/lib/htmltext.ts";
import { plainField } from "../src/lib/typed.ts";

const src = path.join(import.meta.dirname, "..", "src");
const read = (...p: string[]) => fs.readFileSync(path.join(src, ...p), "utf8");

test("the session list: Yuzu's own word card reads 'die Farbe', not 'dieFarbe'", () => {
  assert.equal(htmlText("<div class=vw><span class=va>die</span>Farbe</div>", { skipLabels: true }), "die Farbe");
  assert.equal(htmlText('<div class="vw"><span class="va">der</span>Mantel</div>[sound:m.mp3]', { skipLabels: true }), "der Mantel");
  // words split only by formatting still stay whole
  assert.equal(htmlText("ich-<b>Laut</b>"), "ich-Laut"); assert.equal(htmlText("geh<b>en</b>"), "gehen"); assert.equal(htmlText('<span class="stem">les</span><span class="end">en</span>'), "lesen");
  assert.equal(htmlText('<span class="vase">Blumen</span>vase'), "Blumenvase", "only the class va itself, not a class that starts with it");
});

test("what a card hides is not text: its own style attribute, a closed hint, a part the caller knows is hidden", () => {
  assert.equal(htmlText('Der <span style="display:none">Mantel</span>___ ist schwarz.'), "Der ___ ist schwarz.");
  assert.equal(htmlText("Die <span style='color:red; visibility: hidden'>Nacht</span> ist kalt."), "Die ist kalt.");
  assert.equal(htmlText('<p style="overflow: hidden">Das bleibt.</p>'), "Das bleibt.", "a style that only mentions hidden hides nothing");
  assert.equal(htmlText('<span data-x="display:none">Das bleibt auch.</span>'), "Das bleibt auch.", "only the style attribute counts");
  const hint = "<p>Wie heißt das?</p><details class='yz-hint'><summary>Tipp</summary><div>der Mantel</div></details>";
  assert.equal(htmlText(hint, { closed: true }), "Wie heißt das?"); assert.match(htmlText(hint), /der Mantel/);
  assert.equal(htmlText('<p>Frage</p><p class="loesung">Antwort</p>', { drop: (_t, a) => /class="loesung"/.test(a) }), "Frage");
  // a typed answer is compared with the field as before
  assert.equal(plainField("<b>Haus</b>"), "Haus"); assert.equal(plainField("der&nbsp;Mantel"), "der Mantel");
});

test("the classes a card's styles hide: plain rules only", () => {
  const css = `.card .antwort{display:none} .tipp , .mehr { visibility : hidden; color: red }
    .back .vorn { display: none } .zu:hover { display:none } .a.b{display:none} div.c{display:none} #x .d{display:none}
    @media print { .druck { display: none } } @supports (x:y) { @media (min-width:1px) { .tief { display:none } } }
    /* .kommentar { display:none } */ .sichtbar { display: block; } .rand { border-display: none }`;
  assert.deepEqual([...hiddenClasses(css)].sort(), ["antwort", "mehr", "tipp"]);
  assert.equal(hiddenClasses("").size, 0); assert.equal(hiddenClasses(".x{color:red}").size, 0);
});

test("the session list asks for the closed card and passes on what the save file and the styles hide", () => {
  const h = read("ui", "History.tsx");
  assert.match(h, /htmlText\(x\.r\.front, \{ skipLabels: true, closed: true, drop \}\)/); assert.match(h, /flagTest\(v, flags\)/); assert.match(h, /hiddenClasses\(x\.r\.css/);
});

test("the verdict stands under the option that was picked, once", () => {
  const s = read("ui", "Study.tsx");
  assert.equal((s.match(/Not this one — Again is suggested\./g) ?? []).length, 1);
  assert.match(s, /\{done && !choice && picked === i && <p className="small muted mcq-verdict" data-testid="mcq-verdict">/);
  const at = s.indexOf('data-testid="mcq-verdict"'), why = s.indexOf('<p className="mcq-why small">{o.why}</p>', at), end = s.indexOf("You flipped the card without choosing.");
  assert.ok(at > 0 && why > at && end > why, "inside the option's own block, before its explanation, not after the list");
});

// ---- contrast on a light card (WCAG relative luminance; an opacity is blended onto its background first)
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const over = (fg: number[], bg: number[], a: number) => fg.map((c, i) => c * a + bg[i] * (1 - a));
const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const PAPER = rgb("#f4ebd6"), PAPER2 = rgb("#d9c9a3"), INK = rgb("#1b1710");

test("on a light card the option letters, der / die / das and the speakers can be read", () => {
  const css = read("css", "zz-v27.css"), base = read("ui", "Study.tsx");
  const keyA = Number(/\n\.mcq-key \{ opacity: ([.\d]+); \}/.exec(css)?.[1]), idleA = Number(/\n\.mcq-opt\.idle \{ opacity: ([.\d]+); \}/.exec(css)?.[1]); assert.ok(keyA >= 0.85 && idleA >= 0.68);
  const wrong = over([214, 90, 60], PAPER2, 0.2), right = over([127, 163, 74], PAPER2, 0.22);
  for (const g of ["der", "die", "das"]) {
    const hex = new RegExp(`\\.paper:not\\(\\.slate\\) \\.mcq-opt\\.g-${g} \\.mcq-key \\{ color: (#[0-9A-Fa-f]{6}); \\}`).exec(css)?.[1]; assert.ok(hex, g);
    for (const [name, bg] of [["plain", PAPER2], ["wrong", wrong], ["right", right]] as const) { const r = ratio(rgb(hex!), bg); assert.ok(r >= 4.5, `${g} on ${name}: ${r.toFixed(2)}`); }
    const idle = ratio(over(rgb(hex!), PAPER, idleA), over(PAPER2, PAPER, idleA)); assert.ok(idle >= 3, `${g} idle: ${idle.toFixed(2)}`);
  }
  assert.match(css, /\.paper:not\(\.slate\) \.mcq-opt:is\(\.g-der, \.g-die, \.g-das\) \.mcq-key \{ opacity: 1; \}/);
  // what it was: the blue of "der" at 70% on the option's paper
  assert.ok(ratio(over(rgb("#5B9BE6"), PAPER2, 0.7), PAPER2) < 2);
  assert.ok(ratio(over(INK, PAPER2, keyA), PAPER2) >= 7, "a plain letter");
  const sayA = Number(/\.yz-say\{[^}]*opacity:([.\d]+);/.exec(base)?.[1]); assert.ok(ratio(over(INK, PAPER, sayA), PAPER) >= 4.5, "the sentence speaker: " + ratio(over(INK, PAPER, sayA), PAPER).toFixed(2)); assert.ok(ratio(over(INK, PAPER, 0.4), PAPER) < 3.2, "it was faint");
  assert.match(css, /\.paper:not\(\.slate\) \.say-it \.btn:not\(\.primary\) \{ background: var\(--paper-2\); border-color: var\(--paper-edge\); color: var\(--paper-ink\); \}/);
  assert.ok(ratio(INK, PAPER2) >= 7, "Say it: the card's ink on the card's second paper");
});

test("the speakers: what stands apart is read apart (needs a page; skipped where the test machine has none)", async () => {
  const { JSDOM } = await import("jsdom").catch(() => ({ JSDOM: null as any }));
  const s = read("lib", "saybuttons.ts");
  assert.match(s, /export function respaceSay\(/); assert.match(read("ui", "Study.tsx"), /if \(sayLang\) \{ try \{ respaceSay\(root\); \}/);
  if (!JSDOM) return; const { addSayButtons } = await import("../src/lib/saybuttons.ts");
  const d = new JSDOM(`<div id=r><span style="display:block">Wir gehen heute.</span><span style="display:block">Die Nacht ist kalt.</span><div style="display:flex"><span>Wir</span><span>gehen</span><span>heute</span></div><div class=vw><span class=va>die</span>Farbe ist schön</div></div>`).window.document;
  addSayButtons(d.getElementById("r")!, "de-DE", d);
  assert.deepEqual([...d.querySelectorAll<HTMLElement>(".yz-say")].map((b) => b.dataset.say), ["Wir gehen heute.", "Die Nacht ist kalt.", "Wir gehen heute", "die Farbe ist schön"]);
});
