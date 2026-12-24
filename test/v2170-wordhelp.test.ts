// 2.17: the word help in the Read tab says why a word has its form. The rule it has to keep: name a form only when it can be shown,
// name both readings where two stay open, and say nothing rather than guess. The sentences here are made up for the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { whyForm, conjugate, compoundOf, toks, isVerbMeaning, type Look } from "../src/reader/grammar.ts";
import { phraseAt, trapFor } from "../src/reader/phrases.ts";

const D: Record<string, [string, string]> = {
  heiße: ["heißen", "to be called"], heißt: ["heißen", "to be called"], kommt: ["kommen", "to come"], kommst: ["kommen", "to come"], gehen: ["gehen", "to go"], ging: ["gehen", "to go"], will: ["wollen", "to want"], schlafen: ["schlafen", "to sleep"], geschlafen: ["schlafen", "to sleep"],
  hat: ["haben", "to have"], habe: ["haben", "to have"], ist: ["sein", "to be"], bin: ["sein", "to be"], sind: ["sein", "to be"], gefahren: ["fahren", "to go, to drive"], fährt: ["fahren", "to go, to drive"], abfahren: ["abfahren", "to leave, to depart"], aufsteht: ["aufstehen", "to get up"], aufstehen: ["aufstehen", "to get up"], steht: ["stehen", "to stand"], stehen: ["stehen", "to stand"],
  kaufen: ["kaufen", "to buy"], soll: ["sollen", "to be supposed to"], müssen: ["müssen", "must, to have to"], besucht: ["besuchen", "to visit"], suche: ["suchen", "to look for"], meinen: ["meinen", "to mean, to think; also mein = my (accusative masculine)"], fragen: ["fragen", "to ask"], dein: ["dein", "your (informal, to one person)"], sehe: ["sehen", "to see"], hilft: ["helfen", "to help"], kaufe: ["kaufen", "to buy"], spielt: ["spielen", "to play"], lacht: ["lachen", "to laugh"], gehe: ["gehen", "to go"],
  essen: ["essen", "to eat; also das Essen, Essen = food, meal"], leben: ["das Leben, Leben", "life; also leben = to live"], gibt: ["geben", "to give"], arbeitet: ["arbeiten", "to work"], kann: ["können", "can, to be able to"], warten: ["warten", "to wait"],
  mann: ["der Mann, Männer", "man"], kind: ["das Kind, Kinder", "child"], kindern: ["das Kind, Kinder", "child"], frau: ["die Frau, Frauen", "woman"], hund: ["der Hund, Hunde", "dog"], buch: ["das Buch, Bücher", "book"], stadt: ["die Stadt, Städte", "town, city"], wetters: ["das Wetter", "weather"], patienten: ["der Patient, Patienten", "patient"],
  schlüssel: ["der Schlüssel, Schlüssel", "key"], haus: ["das Haus, Häuser", "house"], augen: ["das Auge, Augen", "eye"], mutter: ["die Mutter, Mütter", "mother"], zug: ["der Zug, Züge", "train"], park: ["der Park, Parks", "park"], licht: ["das Licht, Lichter", "light"], lust: ["die Lust", "desire"],
  krankenhaus: ["das Krankenhaus, Krankenhäuser", "hospital"], krank: ["krank", "ill, sick"], antwort: ["die Antwort, Antworten", "answer"], wort: ["das Wort, Wörter", "word"], beispiel: ["das Beispiel, Beispiele", "example"], spiel: ["das Spiel, Spiele", "game"], bei: ["bei", "at, near"],
  im: ["im (in + dem)", "in the"], kleines: ["klein", "small"], klein: ["klein", "small"], alte: ["alt", "old"], alten: ["alt", "old"], alt: ["alt", "old"], großen: ["groß", "big"], groß: ["groß", "big"], heute: ["heute", "today"], gut: ["gut", "good, well"],
};
const look = (w: string): Look | null => { const e = D[w.toLowerCase()]; return e ? { head: e[0], meaning: e[1] } : null; };
const why = (s: string, word: string, level = "A2") => { const T = toks(s); const w = T.findIndex((t) => t.t === word); assert.ok(w >= 0, `${word} in ${s}`); const e = look(word); return e ? whyForm(s, w, e.head, e.meaning, look, level) : null; };
const line = (s: string, word: string, level?: string) => (why(s, word, level)?.lines ?? []).join(" | ");

test("verbs: person, number and tense, from forms built out of the base form", () => {
  assert.match(line("Ich heiße Anna.", "heiße"), /^ich form, present tense of «heißen»/);
  assert.match(line("Er kommt heute.", "kommt"), /^er\/sie\/es form, present tense of «kommen»/);
  assert.match(line("Kommst du?", "Kommst"), /^du form, present/);
  assert.match(line("Er ging nach Hause.", "ging"), /er\/sie\/es form.*simple past/);
  assert.match(line("Ich ging nach Hause.", "ging"), /^ich form, simple past/);
  assert.match(line("Ich will schlafen.", "schlafen"), /^base form \(infinitive\) of «schlafen»: after «will»/);
  assert.match(line("Er hat gut geschlafen.", "geschlafen"), /^past participle of «schlafen»: with «hat» it makes the perfect/);
  assert.match(line("Sie ist nach Berlin gefahren.", "gefahren"), /^past participle of «fahren»: with «ist».*takes «sein»/);
  assert.match(line("Er besucht seine Mutter.", "besucht"), /^er\/sie\/es form, present/);
  assert.match(line("Er hat sie besucht.", "besucht"), /^past participle of «besuchen»/);
  const more = why("Ich heiße Anna.", "heiße")!.more; assert.equal(more[0][1], "ich heiße · du heißt · er heißt · wir heißen · ihr heißt · sie heißen"); assert.match(more[1][1], /hieß · hat geheißen/);
  assert.equal(why("Ich heiße Anna.", "heiße", "A1")!.more.length, 1, "past forms only from A2 on");
});
test("verbs that split: the whole verb from either part, and in one piece in a side clause", () => {
  const a = why("Der Zug fährt um neun ab.", "fährt")!; assert.match(a.lines[0], /er\/sie\/es form, present tense of «abfahren»: «abfahren» splits: «ab» goes to the end/); assert.equal(a.whole, "abfahren");
  const T = toks("Der Zug fährt um neun ab."); const b = whyForm("Der Zug fährt um neun ab.", T.length - 1, "ab", "from; off", look, "A2")!; assert.match(b.lines[0], /first part of «abfahren», which splits: «fährt … ab»/); assert.equal(b.whole, "abfahren");
  assert.match(line("Er ist müde, weil er früh aufsteht.", "aufsteht"), /er\/sie\/es form, present tense of «aufstehen»: in a side clause the verb stays in one piece/);
  assert.match(why("Er steht früh auf.", "steht")!.more[0][1], /^ich stehe auf · du stehst auf · er steht auf/);
});
test("verbs: nothing is claimed where the word is not a verb here, and both readings where two stay open", () => {
  assert.doesNotMatch(line("Ich suche meinen Schlüssel.", "meinen"), /form, present|plural form/); assert.match(line("Ich suche meinen Schlüssel.", "meinen"), /Goes with «Schlüssel» \(masculine\)\. Here: accusative/);
  assert.equal(why("Ich habe viele Fragen.", "Fragen"), null, "a capital in mid-sentence is a noun");
  assert.match(line("Dein Hund ist klein.", "Dein"), /^Goes with «Hund»/, "«dein» is never taken for a verb"); assert.equal(isVerbMeaning("your (informal, to one person)"), false); assert.equal(isVerbMeaning("can, to be able to"), false); assert.equal(isVerbMeaning("(sich) to wash"), true);
  assert.equal(why("Essen ist fertig.", "Essen"), null, "at the start of a sentence a word that is also a noun is left alone");
  assert.equal(why("Leben Sie hier?", "Leben"), null, "and a noun entry is not shown where the verb is meant");
  assert.match(line("Die Kinder gehen nach Hause.", "gehen"), /plural form, the same for «wir» and «sie \/ Sie»/);
  assert.match(line("Bitte warten!", "warten"), /the base form \(also used as an order\), or the plural form/);
  assert.match(line("Er arbeitet und zeigt ihr das Haus.", "arbeitet"), /^er\/sie\/es form, present/);
  assert.match(line("Wir müssen heute warten.", "warten"), /^base form \(infinitive\) of «warten»: after «müssen»/, "«wir müssen» governs although it looks like a base form");
  assert.match(line("Er weiß nicht, was er heute kaufen soll.", "kaufen"), /^base form \(infinitive\) of «kaufen»: it belongs to «soll»/);
  assert.match(line("Ich weiß, dass er sie besucht hat.", "besucht"), /^past participle of «besuchen»/);
  assert.equal(why("Ich will essen und die Kinder schlafen.", "schlafen"), null, "a second clause with its own subject: not said to be a base form");
});
test("verb tables: the forms a learner is shown are right", () => {
  const row = (v: string, known = false) => conjugate(v, () => known)[0].pres.join(" ");
  assert.equal(row("arbeiten"), "arbeite arbeitest arbeitet arbeiten arbeitet arbeiten"); assert.equal(row("lesen"), "lese liest liest lesen lest lesen"); assert.equal(row("sein"), "bin bist ist sind seid sind");
  assert.equal(row("können"), "kann kannst kann können könnt können"); assert.equal(row("halten"), "halte hältst hält halten haltet halten"); assert.equal(row("nehmen"), "nehme nimmst nimmt nehmen nehmt nehmen"); assert.equal(row("öffnen"), "öffne öffnest öffnet öffnen öffnet öffnen");
  assert.equal(row("anrufen"), "rufe an rufst an ruft an rufen an ruft an rufen an"); assert.equal(row("heißen"), "heiße heißt heißt heißen heißt heißen"); assert.equal(row("wissen"), "weiß weißt weiß wissen wisst wissen");
  assert.deepEqual(conjugate("verstehen")[0].part, ["verstanden"]); assert.deepEqual(conjugate("aufstehen")[0].part, ["aufgestanden"]); assert.deepEqual(conjugate("bestellen")[0].part, ["bestellt"]); assert.deepEqual(conjugate("machen")[0].part, ["gemacht"]); assert.deepEqual(conjugate("studieren")[0].part, ["studiert"]);
  assert.deepEqual(conjugate("einkaufen", (v) => v === "kaufen")[0].part, ["eingekauft"]); assert.deepEqual(conjugate("antworten")[0].part, ["geantwortet"], "not an + tworten"); assert.deepEqual(conjugate("beten")[0].part, ["gebetet"], "not be + ten");
});
test("nouns: the case, with what shows it", () => {
  assert.match(line("Ich sehe den Mann.", "Mann"), /«der Mann» \(masculine\) · plural «die Männer» \| Here: accusative\. «den» shows it/);
  assert.match(line("Er hilft dem Kind.", "Kind"), /Here: dative\. «dem» shows it/);
  assert.match(line("Er kommt mit der Frau.", "Frau"), /Here: dative\. «mit» always takes the dative\./);
  assert.match(line("Das ist ein Hund.", "Hund"), /Here: nominative\./);
  assert.match(line("Ich kaufe das Buch.", "Buch"), /Here: accusative\. «Ich» is the subject, so this cannot be the nominative\./);
  assert.match(line("Das Kind spielt.", "Kind"), /Here: nominative or accusative \(the form is the same\)\./);
  assert.match(line("Er kommt und das Kind lacht.", "Kind"), /nominative or accusative/, "another clause's subject proves nothing");
  assert.match(line("Ich gehe in die Stadt.", "Stadt"), /Here: accusative\. «in» takes the dative for a place or a time and the accusative for a direction; «die» shows which\./);
  assert.match(line("Ich bin in der Stadt.", "Stadt"), /Here: dative\. «in» takes/);
  assert.match(line("Wir bleiben wegen des Wetters hier.", "Wetters"), /Here: genitive\./);
  assert.match(line("Er spielt mit den Kindern.", "Kindern"), /Here: dative plural\. «mit» always takes the dative\./);
  assert.match(line("Das ist für den Patienten.", "Patienten"), /Here: accusative\. «für» always takes the accusative\./);
  assert.match(line("Er spricht mit den Patienten.", "Patienten"), /Here: dative plural\./);
  assert.doesNotMatch(line("Ich sehe den Patienten.", "Patienten"), /Here:/, "one patient or several: not decided, so not said");
  assert.match(line("Am Bahnhof steht ein Mann.", "Mann"), /Here: nominative\. «ein» shows it/);
});
test("articles and adjectives: what they go with, and why the ending", () => {
  assert.match(line("Ich wohne im Haus.", "im"), /«im» = in \+ dem\. Goes with «Haus» \(neuter\)\. Here: dative\./);
  assert.match(line("Das ist ein kleines Haus.", "kleines"), /«klein» with the ending -es: «ein» does not show the gender, so the adjective does: -es for neuter \(«das Haus»\)\./);
  assert.match(line("Der alte Mann lacht.", "alte"), /«alt» with the ending -e: after «Der» \(masculine, nominative\) the adjective takes -e\./);
  assert.match(line("Er kommt mit dem alten Mann.", "alten"), /-en: after «dem» in the dative the adjective takes -en\./);
  assert.match(line("Er sieht mich mit großen Augen an.", "großen"), /-en: no article stands before it/);
  assert.equal(why("Das Haus ist klein.", "klein"), null, "no ending, nothing to explain");
  assert.match(line("Er gibt mir das Buch.", "mir") || "", /^$/); // «mir» has no entry in this little dictionary; its line comes from the pronoun table:
  assert.match(whyForm("Er gibt mir das Buch.", 2, "ich", "I", look)!.lines[0], /Dative of «ich»: to me, for me\./);
});
test("long nouns are split only where the split is sure", () => {
  assert.deepEqual(compoundOf("das Krankenhaus, Krankenhäuser", look), [{ word: "krank", meaning: "ill" }, { word: "das Haus", meaning: "house" }]);
  assert.equal(compoundOf("die Antwort, Antworten", look), null, "Ant + Wort: another gender, no such word");
  assert.equal(compoundOf("das Beispiel, Beispiele", look), null, "bei + Spiel: a preposition is never a first part");
  assert.equal(compoundOf("der Mittag, Mittage", look), null);
});
test("fixed phrases are found where their words stand together, and only there", () => {
  const at = (s: string, word: string) => phraseAt(s, toks(s).findIndex((t) => t.t === word));
  assert.equal(at("Hier gibt es einen Park.", "gibt")?.de, "es gibt"); assert.equal(at("Es gibt keinen Kaffee.", "Es")?.en, "there is, there are"); assert.equal(at("Er gibt es mir.", "gibt"), null, "he gives it to me");
  assert.equal(at("Das Licht ist an.", "an")?.de, "an sein"); assert.equal(at("Das Licht ist an.", "ist")?.en, "to be on (switched on)"); assert.equal(at("Er ist an der Tür.", "an"), null); assert.equal(at("Der Laden ist schon zu.", "zu")?.en, "to be closed, shut"); assert.equal(at("Er ist zu spät.", "zu"), null);
  assert.equal(at("Ich habe heute keine Lust.", "Lust")?.de, "Lust haben"); assert.equal(at("Ich habe Hunger.", "habe")?.en, "to be hungry"); assert.equal(at("Ich habe ein Buch.", "habe"), null);
  assert.equal(at("Ich esse zum Beispiel Brot.", "Beispiel")?.en, "for example"); assert.equal(at("Wie geht es dir?", "geht")?.de, "Wie geht es dir?"); assert.equal(at("Ich komme um acht Uhr.", "um")?.en, "at … o'clock"); assert.equal(at("Ich bin noch nicht fertig.", "noch")?.en, "not yet");
  assert.equal(at("Das Buch ist gut.", "Buch"), null);
});
test("a warning only where there is a trap", () => {
  assert.match(trapFor("heißen", "heiße") ?? "", /«heiß» = hot/); assert.match(trapFor("bekommen", "bekommt") ?? "", /Not «to become»/); assert.match(trapFor("das Gift, Gifte", "Gift") ?? "", /poison/);
  assert.equal(trapFor("das Haus, Häuser", "Haus"), null); assert.equal(trapFor("kommen", "kommt"), null); assert.equal(trapFor("noch", "noch"), null);
});
test("the library carries example sentences, and Today's last numbers are kept for the start", async () => {
  const index = JSON.parse(fs.readFileSync(new URL("../src/reader/library-index.json", import.meta.url), "utf8")); assert.ok(index.files.examples, "an examples file is part of the library");
  const mem: Record<string, string> = {}; (globalThis as any).localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
  const { saveTodayLast, loadTodayLast } = await import("../src/ui/Today.tsx"); const now = Date.now();
  assert.equal(loadTodayLast(now), null); saveTodayLast({ at: now, ready: 120, review: 80, learning: 10, fresh: 30, done: 45 }); assert.deepEqual(loadTodayLast(now + 1000), { at: now, ready: 120, review: 80, learning: 10, fresh: 30, done: 45 });
  assert.equal(loadTodayLast(now + 8 * 86400e3), null, "numbers older than a week are not shown"); mem["yuzu-today-last"] = "{\"at\":\"x\"}"; assert.equal(loadTodayLast(now), null); mem["yuzu-today-last"] = "not json"; assert.equal(loadTodayLast(now), null);
});
