import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/lib/store.ts";
const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
const ROOT = "G::M";
const BASIC = { id: "yuzu-basic", name: "Yuzu Basic", kind: "basic", fields: ["Front", "Back", "Image", "Source"], templates: [{ name: "Card 1", qfmt: "{{Front}}", afmt: "{{Back}}" }, { name: "Card 2", qfmt: "{{Back}}", afmt: "{{Front}}" }], css: "" } as any;
function fresh(notes: any[], cards: any[], opts: any): any { const s: any = new Store(); s.touch = () => {}; s.scheduleSync = () => {}; s.loaded = true; s.notetypes.set(BASIC.id, BASIC); s.settings = { ...s.settings, sync: { ...s.settings.sync, auto: false }, deckOpts: opts }; for (const n of notes) s.notes.set(n.id, n); for (const c of cards) s.cards.set(c.id, c); return s; }
function world(spec: [string, number][]) { const notes: any[] = [], cards: any[] = []; spec.forEach(([deck, n], k) => { const i = k + 1; const nid = "n" + String(i).padStart(3, "0"); notes.push({ id: nid, ntid: BASIC.id, guid: nid, fields: ["a" + i, "b" + i, "", ""], tags: [], created: i, modified: 1, seq: i }); for (let ord = 0; ord < n; ord++) cards.push({ id: `${nid}-${ord}`, nid, ord, state: "new", suspended: false, flag: 0, due: i, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: i, mod: 1, source: deck }); }); return { notes, cards }; }
const copyOf = (s: any) => fresh([...s.notes.values()], [...s.cards.values()], s.settings.deckOpts);
const newIds = (s: any) => s.queue(ROOT).filter((c: any) => c.state === "new").map((c: any) => `${c.id}@${s.lineOf(c)?.n}`);
const say = (...a: unknown[]) => console.log(...a);

test("S1 a note's first card paused during a session (Study's Pause, or a leech paused by itself): this device and a reloaded one disagree", async () => {
  const w = world([["G::M::A", 1], ["G::M::A", 2], ["G::M::A", 1], ["G::M::A", 1], ["G::M::A", 1], ["G::M::A", 1], ["G::M::A", 1], ["G::M::A", 1], ["G::M::A", 1], ["G::M::A", 1]]);
  const s = fresh(w.notes, w.cards, { [ROOT]: { playInOrder: true } });
  say("   before:        ", newIds(s).join(" "));
  // line 1 answered; on line 2 the card is paused with the app's own call
  s.cards.set("n001-0", { ...s.cards.get("n001-0"), state: "review", due: Date.now() + 9e9, reps: 1 });
  const sv = s.structureVersion; await s.setSuspended("n002-0", true).catch((e: any) => say("   (setSuspended:", String(e).slice(0, 80), ")"));
  say("   structureVersion moved by the pause:", s.structureVersion - sv, " n002-0 paused:", s.cards.get("n002-0").suspended);
  say("   this device:   ", newIds(s).join(" "));
  say("   after a reload:", newIds(copyOf(s)).join(" "));
  assert.deepEqual(newIds(s), newIds(copyOf(s)), "a pause moves the kept order at once: this device and a reloaded one agree");
  // two lines on, the app is reloaded (or any note is edited: the order is rebuilt)
  for (const id of ["n003-0", "n004-0"]) s.cards.set(id, { ...s.cards.get(id), state: "review", due: Date.now() + 9e9, reps: 1 });
  say("   2 lines later, this device:   ", newIds(s).slice(0, 4).join(" "));
  say("   2 lines later, after a reload:", newIds(copyOf(s)).slice(0, 4).join(" "));
  assert.deepEqual(newIds(s), newIds(copyOf(s)));
});
test("S2 Play in order turned off for a deck inside (Deck options): the kept line order still counts its lines, and now the card order follows it", async () => {
  const spec: [string, number][] = [["G::M::A", 1], ["G::M::A", 2]]; for (let i = 0; i < 6; i++) spec.push(["G::M::Side", 1]); for (let i = 0; i < 8; i++) spec.push(["G::M::A", 1]);
  const w = world(spec); const s = fresh(w.notes, w.cards, { [ROOT]: { playInOrder: true } });
  say("   before:        ", newIds(s).join(" "));
  await s.setDeckOpts("G::M::Side", { playInOrder: false }).catch((e: any) => say("   (setDeckOpts:", String(e).slice(0, 80), ")"));
  say("   this device:   ", newIds(s).join(" "));
  say("   after a reload:", newIds(copyOf(s)).join(" "));
  assert.deepEqual(newIds(s), newIds(copyOf(s)), "a subdeck opting out of Play in order rebuilds the kept order");
});
