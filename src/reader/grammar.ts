// 2.17: why a word in a text has the form it has. Everything here is worked out on the device from the word, its dictionary entry and the
// sentence: no file to fetch, no service. The rule of the house: a form is named only when it can be shown. A verb's forms are built from
// its base form and the tapped word must be one of them; a noun's case must follow from its article, its own ending and the preposition
// before it. Where two readings stay open, both are named or nothing is said. German words in the lines stand between « and ».
export type Gender = "m" | "f" | "n";
export interface Look { head: string; meaning: string }
export type LookFn = (word: string) => Look | null;
export interface Why { kind: "verb" | "noun" | "adj" | "det" | "pron"; gender?: Gender; /** the base form, for a card */ base?: string; lines: string[]; /** behind one press: label, text */ more: [string, string][]; /** the whole verb when a split one was pressed */ whole?: string; /** the other words that belong to this one */ span?: number[] }

// ---- the sentence in words and clauses ----------------------------------------------------------------------------------------------
export interface Tok { t: string; lo: string; cl: number; /** the stretch between two marks, joined clauses and all */ seg: number; /** place in its clause */ k: number; /** what stands after the clause */ end: string; /** a capital here says nothing: the start of a sentence or of speech */ fresh: boolean }
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu; const JOINERS = new Set(["und", "oder", "aber", "denn", "sondern", "doch"]);
export function toks(sentence: string): Tok[] {
  const out: Tok[] = []; let cl = 0, seg = 0, k = 0, last = 0; const ends: string[] = [];
  for (const m of sentence.matchAll(WORD)) {
    const gap = sentence.slice(last, m.index); const lo = m[0].toLowerCase(); const mark = /[,;:!?.…()„“”"»«–—]/.test(gap);
    if (out.length && (mark || JOINERS.has(lo))) { ends[cl] = gap.trim(); cl++; k = 0; if (mark) seg++; }
    out.push({ t: m[0], lo, cl, seg, k: k++, end: "", fresh: !out.length || /[.!?:…„“"»«]/.test(gap) }); last = m.index! + m[0].length;
  }
  ends[cl] = sentence.slice(last).trim(); for (const t of out) t.end = ends[t.cl] ?? ""; return out;
}
const clause = (T: Tok[], i: number) => T.filter((x) => x.cl === T[i].cl);
const isCap = (s: string) => /^\p{Lu}/u.test(s);

// ---- verbs --------------------------------------------------------------------------------------------------------------------------
// base form, er-form, simple past, participle, then "s" (perfect with sein), "m" (a modal: ich and er without ending), du=… where the rule fails
const STRONG_RAW = `backen backt|bäckt backte gebacken
befehlen befiehlt befahl befohlen
beginnen beginnt begann begonnen
beißen beißt biss gebissen
bergen birgt barg geborgen
betrügen betrügt betrog betrogen
biegen biegt bog gebogen
bieten bietet bot geboten
binden bindet band gebunden
bitten bittet bat gebeten
blasen bläst blies geblasen
bleiben bleibt blieb geblieben s
braten brät briet gebraten du=brätst
brechen bricht brach gebrochen
brennen brennt brannte gebrannt
bringen bringt brachte gebracht
denken denkt dachte gedacht
dringen dringt drang gedrungen s
dürfen darf durfte gedurft m
empfehlen empfiehlt empfahl empfohlen
erschrecken erschrickt erschrak erschrocken s
essen isst aß gegessen
fahren fährt fuhr gefahren s
fallen fällt fiel gefallen s
fangen fängt fing gefangen
finden findet fand gefunden
fliegen fliegt flog geflogen s
fliehen flieht floh geflohen s
fließen fließt floss geflossen s
fressen frisst fraß gefressen
frieren friert fror gefroren
geben gibt gab gegeben
gehen geht ging gegangen s
gelingen gelingt gelang gelungen s
gelten gilt galt gegolten du=giltst
genießen genießt genoss genossen
geschehen geschieht geschah geschehen s
gewinnen gewinnt gewann gewonnen
gießen gießt goss gegossen
gleichen gleicht glich geglichen
gleiten gleitet glitt geglitten s
graben gräbt grub gegraben
greifen greift griff gegriffen
haben hat hatte gehabt du=hast
halten hält hielt gehalten du=hältst
hängen hängt hing|hängte gehangen|gehängt
heben hebt hob gehoben
heißen heißt hieß geheißen
helfen hilft half geholfen
kennen kennt kannte gekannt
klingen klingt klang geklungen
kneifen kneift kniff gekniffen
kommen kommt kam gekommen s
können kann konnte gekonnt m
kriechen kriecht kroch gekrochen s
laden lädt lud geladen
lassen lässt ließ gelassen
laufen läuft lief gelaufen s
leiden leidet litt gelitten
leihen leiht lieh geliehen
lesen liest las gelesen
liegen liegt lag gelegen
lügen lügt log gelogen
meiden meidet mied gemieden
messen misst maß gemessen
mögen mag mochte gemocht m
müssen muss musste gemusst m
nehmen nimmt nahm genommen
nennen nennt nannte genannt
pfeifen pfeift pfiff gepfiffen
raten rät riet geraten du=rätst
reiben reibt rieb gerieben
reißen reißt riss gerissen
reiten reitet ritt geritten s
rennen rennt rannte gerannt s
riechen riecht roch gerochen
rufen ruft rief gerufen
saufen säuft soff gesoffen
schaffen schafft schuf|schaffte geschaffen|geschafft
scheiden scheidet schied geschieden
scheinen scheint schien geschienen
schelten schilt schalt gescholten du=schiltst
schieben schiebt schob geschoben
schießen schießt schoss geschossen
schlafen schläft schlief geschlafen
schlagen schlägt schlug geschlagen
schleichen schleicht schlich geschlichen s
schließen schließt schloss geschlossen
schmeißen schmeißt schmiss geschmissen
schmelzen schmilzt schmolz geschmolzen s
schneiden schneidet schnitt geschnitten
schreiben schreibt schrieb geschrieben
schreien schreit schrie geschrien
schreiten schreitet schritt geschritten s
schweigen schweigt schwieg geschwiegen
schwimmen schwimmt schwamm geschwommen s
schwinden schwindet schwand geschwunden s
schwingen schwingt schwang geschwungen
schwören schwört schwor geschworen
sehen sieht sah gesehen
senden sendet sandte|sendete gesandt|gesendet
singen singt sang gesungen
sinken sinkt sank gesunken s
sitzen sitzt saß gesessen
sollen soll sollte gesollt m
spinnen spinnt spann gesponnen
sprechen spricht sprach gesprochen
springen springt sprang gesprungen s
stechen sticht stach gestochen
stehen steht stand gestanden
stehlen stiehlt stahl gestohlen
steigen steigt stieg gestiegen s
sterben stirbt starb gestorben s
stinken stinkt stank gestunken
stoßen stößt stieß gestoßen
streichen streicht strich gestrichen
streiten streitet stritt gestritten
tragen trägt trug getragen
treffen trifft traf getroffen
treiben treibt trieb getrieben
treten tritt trat getreten du=trittst
trinken trinkt trank getrunken
tun tut tat getan
verderben verdirbt verdarb verdorben
vergessen vergisst vergaß vergessen
verlieren verliert verlor verloren
verzeihen verzeiht verzieh verziehen
wachsen wächst wuchs gewachsen s
waschen wäscht wusch gewaschen
weichen weicht wich gewichen s
weisen weist wies gewiesen
wenden wendet wandte|wendete gewandt|gewendet
werben wirbt warb geworben
werden wird wurde geworden|worden s du=wirst
werfen wirft warf geworfen
wiegen wiegt wog gewogen
wissen weiß wusste gewusst m
wollen will wollte gewollt m
ziehen zieht zog gezogen
zwingen zwingt zwang gezwungen`;
interface Strong { er: string[]; past: string[]; part: string[]; aux: "s" | "h"; modal: boolean; du?: string }
const STRONG = new Map<string, Strong>(STRONG_RAW.split("\n").map((l) => { const c = l.split(" "); const fl = c.slice(4); return [c[0], { er: c[1].split("|"), past: c[2].split("|"), part: c[3].split("|"), aux: fl.includes("s") ? "s" : "h", modal: fl.includes("m"), du: fl.find((x) => x.startsWith("du="))?.slice(3) }]; }));
const KONJ: Record<string, string> = { sein: "wäre", haben: "hätte", werden: "würde", können: "könnte", müssen: "müsste", dürfen: "dürfte", mögen: "möchte", wissen: "wüsste" };
const SEP = ["auseinander", "gegenüber", "hinterher", "spazieren", "entgegen", "zusammen", "herunter", "hinunter", "zurecht", "zurück", "weiter", "vorbei", "herein", "heraus", "hinein", "hinaus", "herauf", "hinauf", "herum", "voraus", "kennen", "kaputt", "nieder", "runter", "rüber", "empor", "statt", "dabei", "davon", "dazu", "fern", "fest", "fort", "heim", "hoch", "leid", "nach", "raus", "rein", "rauf", "teil", "weh", "her", "hin", "los", "mit", "vor", "weg", "auf", "aus", "bei", "ein", "ran", "rum", "tot", "ab", "an", "zu"];
const DUAL = ["wieder", "durch", "unter", "über", "voll", "um"]; const DUAL_SEP = new Set(["umziehen", "umsteigen", "umdrehen", "umfallen", "umkehren", "umschauen", "umsehen", "umtauschen", "umbringen", "umrühren", "umschalten", "umbauen", "umgehen", "umkippen", "umwerfen", "untergehen", "unterbringen", "unterkommen", "wiederkommen", "wiedersehen", "wiedergeben", "wiederfinden", "wiederbekommen", "wiederholen#", "durchfallen", "durchlesen", "durchkommen", "durchgehen", "durchstreichen", "durchführen", "durchmachen", "durchatmen", "durchhalten", "durchlassen", "durchsagen", "durchschlafen", "vollmachen"]);
const INSEP = ["hinter", "wider", "miss", "emp", "ent", "ver", "zer", "be", "er"]; const GE_VERBS = new Set(["gehören", "gefallen", "gebrauchen", "gewöhnen", "gestehen", "gestatten", "gelangen", "gehorchen", "genügen", "geraten", "gedenken", "gefährden", "gestalten", "gewähren", "gebären", "gelangen"]);
const NOT_PREFIXED = new Set(["beten", "betteln", "beichten", "bellen", "beben", "bessern", "betten", "bersten", "beugen", "ernten", "erben", "erden", "ehren", "entern", "zerren", "erröten#", "verben"]);
export interface Cell { f: string; tense: "pres" | "past" | "konj" | "part" | "inf" | "imp" | "zuinf"; p?: 1 | 2 | 3; n?: "s" | "p"; /** a split verb's form without its first part */ split?: boolean }
export interface Paradigm { inf: string; pre: string; cells: Cell[]; pres: string[]; past: string[]; part: string[]; aux?: "s" | "h"; modal: boolean }
const eIns = (s: string) => /[dt]$/.test(s) || /[^aeiouäöülrhmn][mn]$/.test(s);
const six = (f: string[], tense: Cell["tense"]): Cell[] => f.map((x, i) => ({ f: x, tense, p: ((i % 3) + 1) as 1 | 2 | 3, n: i < 3 ? "s" : "p" } as Cell));
function plain(inf: string, weakPart: boolean): Omit<Paradigm, "pre"> | null {
  if (inf === "sein") return { inf, cells: [...six(["bin", "bist", "ist", "sind", "seid", "sind"], "pres"), ...six(["war", "warst", "war", "waren", "wart", "waren"], "past"), ...six(["wäre", "wärst", "wäre", "wären", "wärt", "wären"], "konj"), { f: "wärest", tense: "konj", p: 2, n: "s" }, { f: "gewesen", tense: "part" }, { f: "sein", tense: "inf" }, { f: "sei", tense: "imp", p: 2, n: "s" }, { f: "seid", tense: "imp", p: 2, n: "p" }], pres: ["bin", "bist", "ist", "sind", "seid", "sind"], past: ["war"], part: ["gewesen"], aux: "s", modal: false };
  if (!/[a-zäöüß]n$/.test(inf) || inf.length < 3) return null;
  const s = STRONG.get(inf); const S = /[^e]n$/.test(inf) || /e[lr]n$/.test(inf) ? inf.slice(0, -1) : inf.slice(0, -2); const el = /e[lr]n$/.test(inf); const ins = !el && eIns(S);
  let pres: string[][], past: string[], part: string[]; const imp: string[] = [];
  if (s?.modal) { pres = s.er.map((e) => [e, e + (/[sß]$/.test(e) ? "t" : "st"), e, inf, S + "t", inf]); }
  else {
    const ich = el ? [S + "e", S.replace(/e([lr])$/, "$1") + "e"] : [S + "e"];
    const er = s ? s.er : [S + (ins ? "et" : "t")]; const du = s?.du ? [s.du] : s ? s.er.map((e) => { const b = e.slice(0, -1); return /[sßzx]$/.test(b) ? e : b + "st"; }) : [S + (ins ? "est" : /[sßzx]$/.test(S) ? "t" : "st")];
    const ihr = S + (ins ? "et" : "t"); pres = []; for (let i = 0; i < Math.max(ich.length, er.length); i++) pres.push([ich[i] ?? ich[0], du[i] ?? du[0], er[i] ?? er[0], inf, ihr, inf]);
    const change = s && s.er[0].slice(0, -1) !== S && /e/.test(S) && /i/.test(s.er[0]) && inf !== "werden"; // gib, nimm, lies
    if (change) imp.push(inf === "treten" ? "tritt" : s!.er[0].slice(0, -1).replace(/s$/, (x) => (inf === "lesen" ? "s" : x))); else { imp.push(...ich); if (!ins && !el) imp.push(S); }
  }
  if (s) { past = s.past; part = s.part; } else { past = [S + (ins ? "ete" : "te")]; part = [(weakPart ? "ge" : "") + S + (ins ? "et" : "t")]; }
  const cells: Cell[] = []; for (const p of pres) cells.push(...six(p, "pres"));
  for (const P of past) { const e = P.endsWith("e"); cells.push(...six([P, P + (e ? "st" : /[sßzdt]$/.test(P) ? "est" : "st"), P, P + (e ? "n" : "en"), P + (e ? "t" : /[dt]$/.test(P) ? "et" : "t"), P + (e ? "n" : "en")], "past")); if (!e && /[^sßz]$/.test(P) && /[dt]$/.test(P)) cells.push({ f: P + "st", tense: "past", p: 2, n: "s" }); }
  const K = KONJ[inf]; if (K) cells.push(...six([K, K + "st", K, K + "n", K + "t", K + "n"], "konj"));
  for (const p of part) cells.push({ f: p, tense: "part" }); cells.push({ f: inf, tense: "inf" });
  for (const f of imp) cells.push({ f, tense: "imp", p: 2, n: "s" }); cells.push({ f: pres[0][4], tense: "imp", p: 2, n: "p" });
  return { inf, cells, pres: pres[0], past, part, aux: s ? s.aux : undefined, modal: !!s?.modal };
}
const startsOk = (rest: string) => rest.length >= 5 && /^[^aeiouäöüy]{0,3}[aeiouäöüy]/.test(rest) && rest[0] !== rest[1];
/** Every way a base form may be built: "aussteigen" → aus + steigen. `known` says whether a word is a verb the dictionary has. */
export function conjugate(inf: string, known: (v: string) => boolean = () => false): Paradigm[] {
  const out: Paradigm[] = []; const whole = (p: Omit<Paradigm, "pre"> | null, pre = "") => { if (p) out.push({ ...p, pre }); };
  if (STRONG.has(inf) || inf === "sein") { whole(plain(inf, true)); return out; }
  const inner = (v: string): Omit<Paradigm, "pre"> | null => { // an inseparable first part, or none
    if (STRONG.has(v) || v === "sein") return plain(v, true);
    if (v.endsWith("ieren") && v.length > 6) return plain(v, false);
    for (const p of [...INSEP, "ge"]) { if (!v.startsWith(p) || NOT_PREFIXED.has(v)) continue; const rest = v.slice(p.length); if (p === "ge" ? !GE_VERBS.has(v) : !(STRONG.has(rest) || known(rest) || startsOk(rest))) continue;
      const b = plain(rest, false); if (!b) continue; const strong = STRONG.has(rest); const add = (f: string) => p + f;
      return { inf: v, cells: b.cells.map((c) => ({ ...c, f: c.tense === "part" && strong ? p + c.f.replace(/^ge/, "") : add(c.f) })), pres: b.pres.map(add), past: b.past.map(add), part: b.part.map((x) => p + (strong ? x.replace(/^ge/, "") : x)), aux: undefined, modal: false }; }
    return null;
  };
  const split = (pre: string) => { const rest = inf.slice(pre.length); if (rest.length < 3 || !(STRONG.has(rest) || rest === "sein" || known(rest) || (inner(rest) && (known(rest) || STRONG.has(rest.replace(/^(be|er|ver|ent|zer|emp)/, "")))))) return;
    const b = inner(rest) ?? plain(rest, true); if (!b) return;
    const cells: Cell[] = []; for (const c of b.cells) { if (c.tense === "part" || c.tense === "inf") cells.push({ ...c, f: pre + c.f }); else { cells.push({ ...c, split: true }); if (c.tense !== "imp") cells.push({ ...c, f: pre + c.f }); } }
    cells.push({ f: pre + "zu" + rest, tense: "zuinf" });
    out.push({ inf, pre, cells, pres: b.pres.map((f) => f + " " + pre), past: b.past.map((f) => f + " " + pre), part: b.part.map((f) => pre + f), aux: b.aux === "s" ? "s" : undefined, modal: false });
  };
  const dual = DUAL.find((p) => inf.startsWith(p) && inf.length > p.length + 3);
  if (dual) { if (DUAL_SEP.has(inf)) split(dual); else { const i = inner(inf.slice(dual.length)) ?? plain(inf.slice(dual.length), false); const rest = inf.slice(dual.length); const strong = STRONG.has(rest);
      if (i && (strong || known(rest) || startsOk(rest))) { const add = (f: string) => dual + f; out.push({ inf, pre: "", cells: i.cells.map((c) => ({ ...c, f: c.tense === "part" && strong ? dual + c.f.replace(/^ge/, "") : c.tense === "part" && !strong && !/^(be|er|ver|ent|zer|emp)/.test(rest) && !rest.endsWith("ieren") ? dual + c.f.replace(/^ge/, "") : add(c.f) })), pres: i.pres.map(add), past: i.past.map(add), part: i.part.map((x) => dual + x.replace(/^ge/, "")), modal: false }); split(dual); } }
    if (out.length) return out; }
  for (const p of SEP) if (inf.startsWith(p) && !out.length) split(p);
  if (out.length) return out;
  whole(inner(inf) ?? plain(inf, true)); return out;
}
const formsOf = (inf: string) => new Set(conjugate(inf).flatMap((p) => p.cells.filter((c) => c.tense !== "part" && c.tense !== "inf" && c.tense !== "imp").map((c) => c.f)));
let SETS: { sein: Set<string>; haben: Set<string>; werden: Set<string>; gov: Set<string>; copula: Set<string> } | null = null;
function sets() { if (!SETS) { const sein = formsOf("sein"), haben = formsOf("haben"), werden = formsOf("werden"); const gov = new Set([...werden, ...["können", "müssen", "wollen", "sollen", "dürfen", "mögen", "lassen"].flatMap((v) => [...formsOf(v)])]); /* («wir müssen», «sie werden»: the plural forms look like the base forms and still govern) */
    SETS = { sein, haben, werden, gov, copula: new Set([...sein, ...werden, ...formsOf("bleiben"), ...formsOf("heißen")]) }; } return SETS; }
const PERS = ["", "ich form", "du form", "er/sie/es form"]; const WHO = ["ich", "du", "er", "wir", "ihr", "sie"]; const TENSE: Record<string, string> = { pres: "present tense", past: "simple past (Präteritum)", konj: "would-form (Konjunktiv II)" };
const SUBORD = new Set(["dass", "weil", "wenn", "ob", "als", "bevor", "nachdem", "obwohl", "damit", "während", "bis", "seit", "da", "falls", "sobald", "solange", "der", "die", "das", "den", "dem", "wer", "was", "wie", "wo", "warum", "wann"]);
/** What the verb form at `i` is, for the base form `inf`. */
export function verbWhy(T: Tok[], i: number, inf: string, known: (v: string) => boolean, pastToo: boolean, nounToo = false): Why | null {
  const C = clause(T, i); const me = T[i]; if (nounToo && isCap(me.t) && !(T[i + 1] && T[i + 1].cl === me.cl && ["sie", "wir", "ich", "du", "er", "ihr", "man", "es"].includes(T[i + 1].lo))) return null; /* "Essen ist fertig": the noun */ const lo = me.lo; const lastInClause = C[C.length - 1]; const S = sets(); let best: { par: Paradigm; cells: Cell[] } | null = null;
  for (const par of conjugate(inf, known)) {
    const cells = par.cells.filter((c) => c.f === lo && (!c.split || (par.pre && lastInClause !== me && lastInClause.lo === par.pre)) && !(par.pre && !c.split && c.tense !== "part" && c.tense !== "inf" && c.tense !== "zuinf" && lastInClause !== me && lastInClause.lo === par.pre));
    if (cells.length && (!best || (par.pre && cells.some((c) => c.split)))) best = { par, cells };
  }
  if (!best) return null; const { par } = best; let cells = best.cells; const others = C.filter((x) => x !== me); const has = (set: Set<string>) => others.find((x) => set.has(x.lo));
  const atEnd = lastInClause === me; const first = me.k === 0; if (isCap(me.t) && !me.fresh) return null; /* a capital in mid-sentence: a noun, whatever the dictionary found */ const lines: string[] = []; const span = par.pre && cells.some((c) => c.split) ? [T.indexOf(lastInClause)] : undefined;
  const fin = cells.filter((c) => c.tense === "pres" || c.tense === "past" || c.tense === "konj"); const part = cells.find((c) => c.tense === "part"); const infc = cells.find((c) => c.tense === "inf" || c.tense === "zuinf"); const imp = cells.filter((c) => c.tense === "imp");
  const say = (what: string, why?: string) => { lines.push(`${what} of «${par.inf}»${why ? ": " + why : ""}`); };
  const earlier = T.filter((x) => x.seg === me.seg && x.cl < me.cl); const wider = [...earlier, ...others]; const isAux = (x: Tok) => S.haben.has(x.lo) || S.sein.has(x.lo);
  const auxCl = others.find((x) => isAux(x) && x.k < me.k), auxSeg = earlier.find(isAux); const govCl = others.find((x) => S.gov.has(x.lo) && x.k < me.k), govSeg = earlier.find((x) => S.gov.has(x.lo));
  const ownSubject = others.some((x) => x.k < me.k && ((isCap(x.t) && !x.fresh) || WHO.includes(x.lo) || x.lo === "man" || !!detOf(x))); const zu = i > 0 && T[i - 1].lo === "zu" && T[i - 1].cl === me.cl; const open = fin.length > 0 || !!infc;
  const asPart = () => { const h = wider.find((x) => S.haben.has(x.lo)), s = wider.find((x) => S.sein.has(x.lo)); say("past participle", h && atEnd ? `with «${h.t}» it makes the perfect tense, the usual spoken past` : s && atEnd && par.aux === "s" ? `with «${s.t}» it makes the perfect tense (this verb takes «sein»)` : undefined); };
  const asInf = (g?: Tok) => say("base form (infinitive)", infc!.tense === "zuinf" ? "«zu» goes between the two parts" : zu ? "after «zu»" : g ? `after «${g.t}» the second verb goes to the end in its base form` : undefined);
  const next = T[i + 1] && T[i + 1].cl === me.cl && T[i + 1] === lastInClause ? T[i + 1] : null; // "…, was er retten soll", "…, weil er es vergessen hat"
  if (part && !open) asPart();
  else if (part && next && isAux(next)) asPart();
  else if (infc && next && S.gov.has(next.lo)) say("base form (infinitive)", `it belongs to «${next.t}», which stands last in a side clause`);
  else if (part && atEnd && auxCl) asPart();
  else if (part && atEnd && has(S.werden) && !infc) asPart();
  else if (part && atEnd && auxSeg && !govSeg) { if (ownSubject) return null; asPart(); }
  else if (infc && (infc.tense === "zuinf" || zu || !fin.length)) asInf();
  else if (infc && atEnd && govCl) asInf(govCl);
  else if (infc && atEnd && govSeg) { if (ownSubject) return null; asInf(govSeg); }
  else if (fin.length) {
    const nomOnly: Record<string, [number, string]> = { ich: [1, "s"], du: [2, "s"], er: [3, "s"], man: [3, "s"], wir: [1, "p"] }; let pick = fin;
    for (const pool of [others, wider]) { const pro = pool.filter((x) => nomOnly[x.lo]).map((x) => nomOnly[x.lo]); const agree = fin.filter((c) => pro.some(([p, n]) => c.p === p && c.n === n)); if (new Set(agree.map((c) => `${c.p}${c.n}`)).size === 1) { pick = agree; break; } }
    const tenses = new Set(pick.map((c) => c.tense)); if (tenses.size > 1) { if (!tenses.has("pres")) return null; pick = pick.filter((c) => c.tense === "pres"); }
    const ps = new Set(pick.map((c) => `${c.p}${c.n}`)); const tense = TENSE[pick[0].tense]; const order = first && /^!/.test(me.end) && !others.some((x) => WHO.includes(x.lo) || x.lo === "man");
    const pool = others.some((x) => ["wir", "sie", "ihr"].includes(x.lo)) ? others : wider; const ihr = pool.some((x) => { if (x.lo !== "ihr" || (x.t === "Ihr" && !x.fresh)) return false; const at = T.indexOf(x); const prev = T[at - 1], next = T[at + 1]; return !(prev && prev.cl === x.cl && PREP[prev.lo]) && !(next && next.cl === x.cl && isCap(next.t)); }); const wir = pool.some((x) => x.lo === "wir"); const sie = pool.find((x) => x.lo === "sie"); let who = "";
    if (order && imp.length && ps.size > 1) who = imp[0].n === "p" ? "an order to several people (the ihr form without «ihr»), or the er/sie/es form" : "an order to one person (du), the form without «du»";
    else if (order && imp.length && ps.has("1s")) who = "an order to one person (du), or the ich form";
    else if (ps.size === 1) { const c = pick[0]; who = c.n === "s" ? PERS[c.p!] : c.p === 1 ? "wir form" : c.p === 2 ? "ihr form" : "sie form (they)"; }
    else if (ps.has("1p") && ps.has("3p") && ps.size === 2) { const formal = pool.find((x) => x.t === "Sie" && !x.fresh);
      who = wir && !sie && !formal ? "wir form" : formal && !wir ? "Sie form (you, polite)" : sie && !wir ? (sie.t === "Sie" ? "sie / Sie form (they, or polite you: the same form)" : "sie form (they; the same form is used for «Sie»)") : "plural form, the same for «wir» and «sie / Sie»";
      if (infc && !wir && !sie && !formal && (C.length === 1 || others.some((x) => x.lo === "bitte"))) who = "the base form (also used as an order), or the plural form (wir, sie / Sie)"; }
    else if (ps.has("3s") && ps.has("2p") && ps.size === 2) who = ihr ? "er/sie/es form, or the ihr form (the same)" : order ? "an order to several people (ihr), or the er/sie/es form" : "er/sie/es form";
    else if (ps.has("1s") && ps.has("3s") && ps.size === 2) who = wider.some((x) => x.lo === "ich") && !others.some((x) => ["er", "man"].includes(x.lo)) ? "ich form" : "er/sie/es form (the same as the ich form)";
    else if (ps.has("2s") && ps.has("3s")) who = others.some((x) => x.lo === "du") ? "du form" : ps.has("2p") && ihr ? "er/sie/es form, or the du / ihr form (the same)" : "er/sie/es form";
    else return null;
    say(`${who}, ${tense}`, span ? `«${par.inf}» splits: «${par.pre}» goes to the end` : par.pre && pick.some((c) => !c.split) && atEnd && SUBORD.has(C[0].lo) ? "in a side clause the verb stays in one piece at the end" : undefined);
  } else return null;
  const more: [string, string][] = []; if (!par.modal || true) more.push(["Present", WHO.map((w, k) => `${w} ${par.pres[k]}`).join(" · ")]);
  const pastNow = cells.some((c) => c.tense === "past" || c.tense === "part"); if (pastToo || pastNow) more.push(["Past", `${par.past.join(" / ")} · ${par.aux === "s" ? "ist " : par.aux === "h" ? "hat " : ""}${par.part.join(" / ")}`]);
  return { kind: "verb", base: par.inf, lines, more, whole: span ? par.inf : undefined, span };
}

// ---- nouns, their articles and what stands before them ------------------------------------------------------------------------------
type G = Gender | "p"; type Case = "N" | "A" | "D" | "G"; interface NC { g: G; c: Case }
const CASES: Case[] = ["N", "A", "D", "G"]; const CASE: Record<Case, string> = { N: "nominative", A: "accusative", D: "dative", G: "genitive" }; const GEN: Record<G, string> = { m: "masculine", f: "feminine", n: "neuter", p: "plural" };
const cells = (spec: string): NC[] => spec.split(" ").map((x) => ({ g: x[0] as G, c: x[1] as Case }));
const DEF: Record<string, NC[]> = { der: cells("mN fD fG pG"), die: cells("fN fA pN pA"), das: cells("nN nA"), den: cells("mA pD"), dem: cells("mD nD"), des: cells("mG nG") };
const EIN_END: Record<string, NC[]> = { "": cells("mN nN nA"), e: cells("fN fA pN pA"), en: cells("mA pD"), em: cells("mD nD"), er: cells("fD fG pG"), es: cells("mG nG") };
const DER_END: Record<string, NC[]> = { er: cells("mN fD fG pG"), e: cells("fN fA pN pA"), es: cells("nN nA mG nG"), en: cells("mA pD"), em: cells("mD nD") };
const EIN_STEMS = ["ein", "kein", "mein", "dein", "sein", "ihr", "unser", "unsr", "euer", "eur"]; const DER_STEMS = ["dies", "jed", "welch", "all", "manch", "solch", "jen"];
const FUSED: Record<string, [string, string]> = { im: ["in", "dem"], am: ["an", "dem"], vom: ["von", "dem"], zum: ["zu", "dem"], beim: ["bei", "dem"], zur: ["zu", "der"], ins: ["in", "das"], ans: ["an", "das"], aufs: ["auf", "das"], fürs: ["für", "das"], ums: ["um", "das"], durchs: ["durch", "das"] };
const PREP = Object.fromEntries([...["aus", "außer", "bei", "mit", "nach", "seit", "von", "zu", "gegenüber", "ab"].map((p) => [p, ["D"]]), ...["durch", "für", "gegen", "ohne", "um"].map((p) => [p, ["A"]]), ...["an", "auf", "hinter", "in", "neben", "über", "unter", "vor", "zwischen"].map((p) => [p, ["A", "D"]]), ...["wegen", "während", "trotz", "statt", "anstatt"].map((p) => [p, ["G", "D"]])]) as Record<string, Case[]>;
export interface Det { cells: NC[]; type: "def" | "ein" | "der"; word: string }
export function detOf(t: Tok): Det | null {
  const lo = t.lo; if (DEF[lo]) return { cells: DEF[lo], type: "def", word: t.t };
  if (lo === "ihr" || lo === "sein" || (lo === "ihr" && t.k === 0)) return null; // also a pronoun, also a verb: not safe to read as an article
  for (const s of EIN_STEMS) if (lo.startsWith(s)) { const e = lo.slice(s.length); if (EIN_END[e] && !((s === "unser" || s === "euer") && e === "er" && false)) { const c = s === "ein" ? EIN_END[e].filter((x) => x.g !== "p") : EIN_END[e]; if ((s === "unser" || s === "euer") && e === "") return { cells: EIN_END[""], type: "ein", word: t.t }; if (s === "unsr" || s === "eur" ? e !== "" : true) return { cells: c, type: "ein", word: t.t }; } }
  for (const s of DER_STEMS) if (lo.startsWith(s)) { const e = lo.slice(s.length); if (DER_END[e]) return { cells: s === "jed" ? DER_END[e].filter((x) => x.g !== "p") : DER_END[e], type: "der", word: t.t }; }
  return null;
}
const PLURAL_ONLY = new Set(["Eltern", "Großeltern", "Leute", "Geschwister", "Ferien", "Kosten", "Möbel", "Lebensmittel", "Kopfschmerzen", "Bauchschmerzen", "Halsschmerzen", "Zahnschmerzen", "Rückenschmerzen", "Schmerzen"]);
export interface Noun { gender: Gender | null; sing: string; plural?: string }
/** "das Haus, Häuser" | "die Tür, -en" | "der Müll" → what the dictionary says of a noun. */
export function nounOf(head: string): Noun | null {
  const m = /^\s*(der|die|das)\s+([\p{L}\-]+)\s*(?:,\s*([^(|;]+))?/u.exec(head.replace(/\([^)]*\)/g, " ")); if (!m || !isCap(m[2])) return null; const sing = m[2]; let pl: string | undefined = m[3]?.trim();
  if (pl && /^(kein|nur|ohne|Pl|Sg|Singular|Plural)/i.test(pl)) pl = undefined; if (pl?.startsWith("-")) pl = pl === "-" ? sing : sing + pl.slice(1); if (pl && (!isCap(pl) || /\s/.test(pl))) pl = undefined;
  if (m[1] === "die" && PLURAL_ONLY.has(sing)) return { gender: null, sing, plural: sing };
  return { gender: m[1] === "der" ? "m" : m[1] === "die" ? "f" : "n", sing, plural: pl };
}
function nounCells(n: Noun, t: string): NC[] {
  const out: NC[] = []; const add = (g: G, cs: string) => { for (const c of cs) if (!out.some((x) => x.g === g && x.c === c)) out.push({ g, c: c as Case }); };
  if (n.gender === null) { if (t === n.sing) add("p", /n$/.test(t) ? "NADG" : "NAG"); else if (t === n.sing + "n") add("p", "D"); return out; }
  const g = n.gender; const pl = n.plural;
  if (t === n.sing) add(g, g === "f" ? "NADG" : "NAD");
  if (g !== "f" && (t === n.sing + "s" || t === n.sing + "es" || (t === n.sing + "ses" && n.sing.endsWith("s")))) add(g, "G");
  if (pl && t === pl) { add("p", /[ns]$/.test(pl) ? "NADG" : "NAG"); if (g === "m" && pl !== n.sing && (pl === n.sing + "n" || pl === n.sing + "en")) add("m", "ADG"); }
  if (pl && !/[ns]$/.test(pl) && t === pl + "n") add("p", "D");
  if (n.sing === "Herr" && t === "Herrn") add("m", "ADG");
  return out;
}
const SOFT = new Set(["sehr", "ganz", "so", "zu", "ziemlich", "wirklich", "besonders", "recht", "viel", "etwas", "noch", "immer", "schon"]);
const ADJ_END = /(e|en|er|es|em)$/;
export interface NP { noun: number; det: number | null; adjs: number[]; prep: string | null; fused: boolean; cells: NC[]; n: Noun; d: Det | null }
/** The group a noun stands in: its article, the adjectives between, the preposition before; and every case it can be. */
export function nounPhrase(T: Tok[], i: number, n: Noun, look: LookFn): NP | null {
  let nc = nounCells(n, T[i].t); if (!nc.length) return null; const adjs: number[] = []; let j = i - 1; let d: Det | null = null; let det: number | null = null; let prep: string | null = null; let fused = false;
  for (let steps = 0; j >= 0 && T[j].cl === T[i].cl && steps < 3; j--, steps++) {
    const t = T[j]; if (FUSED[t.lo] && !isCap(t.t.slice(1))) { const [p, a] = FUSED[t.lo]; prep = p; fused = true; d = { cells: DEF[a], type: "def", word: t.t }; det = j; break; }
    const dd = detOf(t); if (dd && !(t.lo === "ein" && false)) { d = dd; det = j; break; }
    if (PREP[t.lo]) { prep = t.lo; break; }
    if (isCap(t.t) && t.k > 0) break;
    if (SOFT.has(t.lo)) continue;
    const base = look(t.t); if (!ADJ_END.test(t.lo) || !base || base.head.toLowerCase() === t.lo || /^(der|die|das) /.test(base.head) || /^to /.test(base.meaning)) { j = -9; break; }
    adjs.unshift(j);
  }
  if (j === -9) { if (i > 0 && T[i - 1].cl === T[i].cl && PREP[T[i - 1].lo]) prep = T[i - 1].lo; else if (adjs.length === 0 && i > 0 && T[i - 1].cl === T[i].cl && !isCap(T[i - 1].t)) { /* a bare noun after some other word */ } adjs.length = 0; d = null; det = null; }
  if (d && !fused && det !== null && det > 0 && T[det - 1].cl === T[i].cl && PREP[T[det - 1].lo]) prep = T[det - 1].lo;
  if (d) nc = nc.filter((x) => d!.cells.some((y) => y.g === x.g && y.c === x.c));
  if (prep === "um" && clause(T, i).some((x) => x.lo === "zu")) prep = null;
  if (prep) nc = nc.filter((x) => PREP[prep!].includes(x.c)); else nc = nc.filter((x) => true);
  if (!nc.length) return null; return { noun: i, det, adjs, prep, fused, cells: nc, n, d };
}
const TWO = new Set(["an", "auf", "hinter", "in", "neben", "über", "unter", "vor", "zwischen"]);
/** Narrow the readings of a noun group by the sentence, and say why. Null when nothing certain can be said about the case. */
export function caseOf(T: Tok[], np: NP): { c: Case | null; both?: [Case, Case]; g: G; why: string } | null {
  let cs = np.cells; const gs = new Set(cs.map((x) => x.g)); const C = clause(T, np.noun); const start = np.det ?? np.adjs[0] ?? np.noun; const before = start > 0 && T[start - 1].cl === T[np.noun].cl ? T[start - 1] : null; const S = sets();
  if (gs.size > 1) { // "der Lehrer": one teacher, or of the teachers
    const sg = cs.filter((x) => x.g !== "p"); if (sg.length === 1 && sg[0].c === "N" && cs.every((x) => x.g !== "p" || x.c === "G") && !(before && isCap(before.t) && before.k > 0) && !np.prep) cs = sg; else return null; }
  const g = cs[0].g; const set = new Set(cs.map((x) => x.c)); const w = np.d ? `«${np.d.word}»` : "";
  if (set.size === 1) { const c = cs[0].c; let why = "";
    if (np.prep) why = PREP[np.prep].length === 1 ? `«${np.prep}» always takes the ${CASE[c]}` : TWO.has(np.prep) ? `«${np.prep}» takes the dative for a place or a time and the accusative for a direction; ${np.fused ? `«${np.d!.word}» = ${np.prep} + ${FUSED[np.d!.word.toLowerCase()][1]}` : (w || "the ending") + " shows which"}` : `«${np.prep}» takes the genitive (in everyday speech often the dative)`;
    else if (c === "A") why = `${w || "the form"} shows it: the accusative is for what the verb acts on, and for a stretch of time`; else if (c === "D") why = `${w || "the ending -n"} shows it: the dative is for the one who receives, and after some verbs and prepositions`; else if (c === "G") why = `${w || "the ending -s"} shows it: of whom, of what`; else why = `${w || "the form"} shows it: who or what the sentence is about`;
    return { c, g, why }; }
  if (set.has("N") && set.has("A") && set.size === 2) {
    const end = np.noun; const rest = C.filter((x) => T.indexOf(x) < start || T.indexOf(x) > end); const joined = (before && ["als", "wie"].includes(before.lo)) || T[np.noun].k === C.length - 1 && false;
    const lead = new Set(["das", "dies", "es", "er", "sie", "ich", "du", "wir", "wer", "was", "hier", "da"]);
    if (!joined && T[end] === C[C.length - 1] && rest.length === 2 && ((lead.has(rest[0].lo) && S.sein.has(rest[1].lo)) || (S.sein.has(rest[0].lo) && lead.has(rest[1].lo)))) return { c: "N", g, why: `with «${rest.find((x) => S.sein.has(x.lo))!.t}» (to be) the noun stands in the nominative` };
    const subj = rest.find((x) => ["ich", "du", "er", "wir", "man"].includes(x.lo));
    if (!joined && subj && !rest.some((x) => S.copula.has(x.lo))) return { c: "A", g, why: `«${subj.t}» is the subject, so this cannot be the nominative` };
    return { c: null, both: ["N", "A"], g, why: "" }; }
  if (set.has("D") && set.has("G") && set.size === 2) { if (before && isCap(before.t) && before.k > 0) return { c: null, both: ["D", "G"], g, why: "" }; return { c: "D", g, why: `${w} with a feminine noun: the dative is for the one who receives, and after some verbs and prepositions` }; }
  return null;
}
const ARTICLE: Record<Gender, string> = { m: "der", f: "die", n: "das" };
const here = (cs: { c: Case | null; both?: [Case, Case]; why: string }, plural: boolean) => cs.c ? `Here: ${CASE[cs.c]}${plural ? " plural" : ""}. ${cs.why[0].toUpperCase()}${cs.why.slice(1)}.` : `Here: ${CASE[cs.both![0]]} or ${CASE[cs.both![1]]}${plural ? " plural" : ""} (the form is the same).`;
export function nounWhy(T: Tok[], i: number, head: string, look: LookFn): Why | null {
  const n = nounOf(head); if (!n) return null; const lines: string[] = []; const more: [string, string][] = []; const t = T[i].t;
  if (T[i].fresh && T[i + 1] && T[i + 1].cl === T[i].cl && ["sie", "wir", "ich", "du", "er", "ihr", "man", "es"].includes(T[i + 1].lo)) return null; /* "Leben Sie hier?": the verb, not «das Leben» */
  const forms = nounCells(n, t); const plural = n.gender !== null && forms.length > 0 && forms.every((x) => x.g === "p"); /* («den Patienten» may be one patient) */
  lines.push(n.gender === null ? `«die ${n.sing}»: only used in the plural` : `«${ARTICLE[n.gender]} ${n.sing}» (${GEN[n.gender]})${n.plural ? ` · plural «die ${n.plural}»` : ""}`);
  const np = nounPhrase(T, i, n, look); const cs = np ? caseOf(T, np) : null;
  if (cs) lines.push(here(cs, cs.g === "p" && n.gender !== null)); else if (plural) lines.push("Here: the plural.");
  return { kind: "noun", gender: n.gender ?? undefined, base: `${n.gender ? ARTICLE[n.gender] : "die"} ${n.sing}`, lines, more, span: np ? [...(np.det !== null ? [np.det] : []), ...np.adjs] : undefined };
}
/** An article or a word like "mein", "dieser": which noun it goes with and what the two show together. */
export function detWhy(T: Tok[], i: number, look: LookFn): Why | null {
  if (!detOf(T[i]) && !FUSED[T[i].lo]) return null;
  for (let j = i + 1; j < T.length && j <= i + 4 && T[j].cl === T[i].cl; j++) { if (!isCap(T[j].t)) continue; const e = look(T[j].t); const n = e && nounOf(e.head); if (!n) return null; const np = nounPhrase(T, j, n, look); if (!np || np.det !== i) return null; const cs = caseOf(T, np); if (!cs) return null;
    const f = FUSED[T[i].lo]; return { kind: "det", gender: cs.g === "p" ? undefined : cs.g, lines: [`${f ? `«${T[i].t}» = ${f[0]} + ${f[1]}. ` : ""}Goes with «${T[j].t}» (${cs.g === "p" ? "plural" : GEN[cs.g]}). ${here(cs, false)}`], more: [], span: [j] }; }
  return null;
}
/** An adjective before a noun: its ending and what decides it. */
export function adjWhy(T: Tok[], i: number, base: string, look: LookFn): Why | null {
  const lo = T[i].lo; const b = base.toLowerCase(); if (lo === b || !ADJ_END.test(lo)) return null;
  for (let j = i + 1; j < T.length && j <= i + 3 && T[j].cl === T[i].cl; j++) { if (!isCap(T[j].t)) continue; const e = look(T[j].t); const n = e && nounOf(e.head); if (!n) return null; const np = nounPhrase(T, j, n, look); if (!np || !np.adjs.includes(i)) return null;
    const cs = caseOf(T, np); const cands = cs?.c ? np.cells.filter((x) => x.c === cs.c && x.g === cs.g) : cs?.both ? np.cells.filter((x) => cs.both!.includes(x.c) && x.g === cs.g) : np.cells; if (!cands.length) return null;
    const type = np.d?.type ?? "none"; const want = (x: NC) => type === "none" ? (x.c === "G" && x.g !== "f" && x.g !== "p" ? "en" : Object.entries(DER_END).find(([, v]) => v.some((y) => y.g === x.g && y.c === x.c))![0]) : (x.c === "N" && x.g !== "p") || (x.c === "A" && (x.g === "f" || x.g === "n")) ? (type === "ein" ? (x.g === "m" ? "er" : x.g === "n" ? "es" : "e") : "e") : "en";
    const ends = new Set(cands.map(want)); if (ends.size !== 1) return null; const end = [...ends][0]; if (!lo.endsWith(end) || (end === "e" && /(en|er|es|em)$/.test(lo) && !b.endsWith(lo.slice(0, -1)))) return null;
    const stem = lo.slice(0, -end.length); if (!(stem === b || stem + "e" === b || b.replace(/e([lr])$/, "$1") === stem || b === "hoch" && stem === "hoh")) return null; // (a comparative or another word: say nothing)
    const g = cands[0].g; const what = g === "p" ? "plural" : GEN[g]; const cas = cs?.c ? CASE[cs.c] : ""; const d = np.d ? `«${np.d.word}»` : "";
    const why = type === "none" ? `no article stands before it, so the adjective itself carries the ending an article would (${what}${cas ? ", " + cas : ""})` : end === "en" ? `after ${d} in the ${cas || "plural"}${cas && g === "p" ? " plural" : ""} the adjective takes -en` : type === "ein" && end !== "e" ? `«${np.d!.word}» does not show the gender, so the adjective does: -${end} for ${what} («${ARTICLE[g as Gender]} ${T[j].t}»)` : `after ${d} (${what}${cas ? ", " + cas : ""}) the adjective takes -e`;
    return { kind: "adj", base, lines: [`«${base}» with the ending -${end}: ${why}.`], more: [], span: [j] }; }
  return null;
}
const PRON: Record<string, string> = { mich: "accusative of «ich»: me", dich: "accusative of «du»: you", ihn: "accusative of «er»: him, it", mir: "dative of «ich»: to me, for me", dir: "dative of «du»: to you, for you", ihm: "dative of «er» or «es»: to him, to it", ihnen: "dative of «sie» (they): to them", uns: "accusative or dative of «wir»: us, to us", euch: "accusative or dative of «ihr»: you, to you (several people)" };
export function pronWhy(t: Tok): Why | null { const p = t.t === "Ihnen" && t.k > 0 ? "dative of «Sie»: to you (polite)" : PRON[t.lo]; return p ? { kind: "pron", lines: [p[0].toUpperCase() + p.slice(1) + "."], more: [] } : null; }

const JOIN = ["s", "es", "n", "en", "e", "er", "ens"]; const cap1 = (s: string) => s[0].toUpperCase() + s.slice(1); const bare = (h: string) => h.replace(/\([^)]*\)/g, "").replace(/^sich /, "").split(/[,;/|]/)[0].trim();
export interface Part { word: string; meaning: string }
/** "das Krankenhaus" → krank + das Haus. Only where it is sure: the last part is a noun of the same gender whose plural fits, the first part
 *  is a word the dictionary has (never a preposition), and there is exactly one such split. */
export function compoundOf(head: string, look: LookFn): Part[] | null {
  const n = nounOf(head); if (!n || n.gender === null || n.sing.length < 7 || n.sing.includes("-")) return null; const w = n.sing; const found: Part[][] = []; const gloss = (m: string) => m.split(/[;,(]/)[0].trim();
  const no = new Set([...Object.keys(PREP), ...SEP, ...DUAL, ...INSEP, "ge", "un", "ur", "haupt", "neben", "ober", "außen", "innen"]);
  const leftOf = (l: string): Part | null => { for (const c of [l, ...JOIN.filter((j) => l.endsWith(j) && l.length - j.length >= 3).map((j) => l.slice(0, -j.length)), l + "e"]) { if (c.length < 3 || no.has(c)) continue;
      const a = look(cap1(c)); const an = a && nounOf(a.head); if (an && an.sing === cap1(c)) return { word: `${an.gender ? ARTICLE[an.gender] : "die"} ${an.sing}`, meaning: gloss(a!.meaning) };
      const b = look(c); if (b && !nounOf(b.head) && bare(b.head).toLowerCase() === c && !isVerbMeaning(b.meaning) && c.length >= 4) return { word: c, meaning: gloss(b.meaning) };
      const v = look(c + "en"); if (v && bare(v.head) === c + "en" && isVerbMeaning(v.meaning)) return { word: c + "en", meaning: gloss(v.meaning) }; }
    return null; };
  for (let i = 3; i <= w.length - 3; i++) { const R = cap1(w.slice(i)); const e = look(R); const rn = e && nounOf(e.head); if (!rn || rn.sing !== R || rn.gender !== n.gender) continue;
    if (n.plural && rn.plural && n.plural.toLowerCase() !== w.slice(0, i).toLowerCase() + rn.plural.toLowerCase()) continue;
    const left = leftOf(w.slice(0, i).toLowerCase()); if (left) found.push([left, { word: `${ARTICLE[rn.gender!]} ${rn.sing}`, meaning: gloss(e!.meaning) }]); }
  return found.length === 1 ? found[0] : null;
}
/** "to go; to walk" is a verb's entry; "your (informal, to one person)" is not. */
export const isVerbMeaning = (m: string) => m.split(";").some((x) => /^(\([^)]*\)\s*)?to \p{L}/u.test(x.trim()));
/** Everything that can be said for certain about the word at `w`. `head` and `meaning` are its dictionary entry. */
export function whyForm(sentence: string, w: number, head: string, meaning: string, look: LookFn, level?: string): Why | null {
  const T = toks(sentence); const me = T[w]; if (!me) return null; const pastToo = !/^A[01]/i.test(level ?? "");
  const known = (v: string) => { const e = look(v); return !!e && /^(sich )?[a-zäöüß]+$/.test(e.head.replace(/\([^)]*\)/g, "").trim()) && e.head.replace(/\([^)]*\)/g, "").replace(/^sich /, "").trim() === v && isVerbMeaning(e.meaning); };
  try {
    const pron = pronWhy(me); if (pron) return pron;
    const h = head.replace(/\([^)]*\)/g, " ").trim(); const first = h.split(/[,;/|]/)[0].trim();
    if (/^(der|die|das)\s+\p{Lu}/u.test(h) && isCap(me.t)) return nounWhy(T, w, head, look);
    const inf = first.replace(/^sich\s+/, ""); const C = clause(T, w); const last = C[C.length - 1];
    if (detOf(me)) { const d = detWhy(T, w, look); if (d) return d; }
    if (/^[a-zäöüß]+$/.test(inf) && isVerbMeaning(meaning)) {
      // a split verb: the dictionary gave the short verb, the sentence ends in the part that belongs to it
      if (last !== me && SEP.concat(DUAL).includes(last.lo) && !inf.startsWith(last.lo)) { const whole = look(last.lo + inf); if (whole && known(last.lo + inf)) { const v = verbWhy(T, w, last.lo + inf, known, pastToo); if (v?.span) return v; } }
      const v = verbWhy(T, w, inf, known, pastToo, /\b(der|die|das) \p{Lu}/u.test(head + " " + meaning)); if (v) return v;
    }
    if (last === me && me.k > 0 && SEP.concat(DUAL).includes(me.lo)) { // the last word of a split verb
      for (const x of C) { if (x === me) continue; const e = look(x.t); const b = e?.head.replace(/\([^)]*\)/g, "").replace(/^sich\s+/, "").split(/[,;/|]/)[0].trim(); if (!b || !/^[a-zäöüß]+$/.test(b)) continue; const inf2 = b.startsWith(me.lo) ? b : me.lo + b; if (!known(inf2)) continue;
        const v = verbWhy(T, T.indexOf(x), inf2, known, pastToo); if (v?.span) return { ...v, lines: [`The first part of «${inf2}», which splits: «${x.t} … ${me.t}».`], span: [T.indexOf(x)], whole: inf2 }; }
    }
    const d = detWhy(T, w, look); if (d) return d;
    if (!isCap(me.t) || me.k === 0) { const a = adjWhy(T, w, first, look); if (a) return a; }
  } catch { /* an odd sentence: say nothing */ }
  return null;
}
