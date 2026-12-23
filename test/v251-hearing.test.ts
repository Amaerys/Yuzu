// 2.5.1: a spoken answer is listened to until Stop. Pauses, a recogniser that ends by itself and Android's repeated results
// lose nothing; only a real failure ends it early, with what was heard. The sentences are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startHearing, mergeHeard } from "../src/lib/hearing.ts";

/** A recogniser the test drives by hand, shaped like the browser's. */
class FakeRec {
  static made: FakeRec[] = []; static failStart = false; static failNew = false;
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 1; onresult: any = null; onend: any = null; onerror: any = null;
  started = false; stopped = false; aborted = false;
  constructor() { if (FakeRec.failNew) throw new Error("no recogniser"); FakeRec.made.push(this); }
  start() { if (FakeRec.failStart) throw new Error("cannot start"); this.started = true; }
  stop() { this.stopped = true; } abort() { this.aborted = true; }
  /** results: each is [isFinal, alt1, alt2…] */
  say(...results: [boolean, ...string[]][]) { this.onresult?.({ results: results.map(([fin, ...alts]) => Object.assign(alts.map((t) => ({ transcript: t })), { isFinal: fin })) }); }
  end() { this.onend?.(); } error(name: string) { this.onerror?.({ error: name }); }
}
const fresh = () => { FakeRec.made = []; FakeRec.failStart = false; FakeRec.failNew = false; };
const last = () => FakeRec.made[FakeRec.made.length - 1];
/** A clock and timers the test moves by hand. */
function clock() { let t = 1000; const timers: { at: number; fn: () => void; dead?: boolean }[] = []; return { now: () => t, setTimer: (fn: () => void, ms: number) => { const x = { at: t + ms, fn }; timers.push(x); return x; }, clearTimer: (x: any) => { if (x) x.dead = true; }, go(ms: number) { t += ms; for (const x of timers) if (!x.dead && x.at <= t) { x.dead = true; x.fn(); } } }; }

test("Android's repeated results are one sentence, and a word said twice stays twice", () => {
  assert.equal(mergeHeard("", "ich"), "ich"); assert.equal(mergeHeard("ich", "ich bin"), "ich bin"); assert.equal(mergeHeard("ich bin", "Ich bin müde"), "Ich bin müde");
  assert.equal(mergeHeard("ich bin", "müde"), "ich bin müde"); assert.equal(mergeHeard("das ist", "das Haus"), "das ist das Haus");
  assert.equal(mergeHeard("nein", "nein, danke"), "nein, danke"); assert.equal(mergeHeard("ich bin müde", ""), "ich bin müde");
  assert.equal(mergeHeard("guten", "Morgen guten"), "guten Morgen guten", "nothing is dropped unless the new piece repeats all of the old");
});

test("it listens past a pause: the first finished phrase does not end it", async () => {
  fresh(); const c = clock(); const seen: string[] = [];
  const h = startHearing(FakeRec, "de-DE", { ...c, onText: (s, m) => seen.push(s + "|" + m) });
  const r = last(); assert.equal(r.lang, "de-DE"); assert.equal(r.continuous, true); assert.equal(r.interimResults, true); assert.ok(r.started);
  r.say([false, "ich"]); r.say([true, "Ich möchte", "ich möchten"]); c.go(6000); // a long think
  r.say([true, "Ich möchte", "ich möchten"], [false, "einen"]); r.say([true, "Ich möchte", "ich möchten"], [true, "einen Kaffee", "ein Kaffee"]);
  let ended = false; void h.done.then(() => { ended = true; }); await Promise.resolve(); assert.equal(ended, false, "still listening after two finished phrases and a six-second pause");
  assert.deepEqual(seen.slice(-1), ["Ich möchte einen Kaffee|"]); assert.ok(seen.includes("|ich"), "the words still coming are shown too");
  h.stop(); assert.ok(r.stopped, "Stop lets the recogniser finish its last words"); r.end();
  const end = await h.done; assert.equal(end.why, "stopped"); assert.deepEqual(end.alts, ["Ich möchte einen Kaffee", "ich möchten ein Kaffee"]);
});

test("a recogniser that ends by itself is started again, and what it heard is kept", async () => {
  fresh(); const c = clock(); const h = startHearing(FakeRec, "de-DE", c);
  const a = last(); a.say([true, "Der Arzt"]); c.go(4000); a.end(); // Android: ends after the pause
  assert.equal(FakeRec.made.length, 2, "listening again"); const b = last(); assert.notEqual(a, b); assert.ok(b.started);
  c.go(9000); b.error("no-speech"); b.end(); // nothing for a while: the browser gives up, Yuzu does not
  assert.equal(FakeRec.made.length, 3); const d = last(); d.say([false, "untersucht den"]); c.go(3000); h.stop(); d.end(); // Stop with words not finished yet
  const end = await h.done; assert.equal(end.why, "stopped"); assert.equal(end.alts[0], "Der Arzt untersucht den", "the unfinished words count as heard");
});

test("Android's growing results inside one run are not doubled", async () => {
  fresh(); const c = clock(); const h = startHearing(FakeRec, "de-DE", c); const r = last();
  r.say([true, "wie"]); r.say([true, "wie"], [true, "wie geht"]); r.say([true, "wie"], [true, "wie geht"], [true, "wie geht es Ihnen"]);
  h.stop(); r.end(); assert.equal((await h.done).alts[0], "wie geht es Ihnen");
});

test("a real failure ends it, with what was heard and the reason", async () => {
  fresh(); let c = clock(); let h = startHearing(FakeRec, "de-DE", c); let r = last();
  r.error("not-allowed"); r.end(); let end = await h.done; assert.equal(end.why, "error"); assert.equal(end.error, "not-allowed"); assert.deepEqual(end.alts, []); assert.equal(FakeRec.made.length, 1, "no second try at a microphone that is not allowed");
  fresh(); c = clock(); h = startHearing(FakeRec, "de-DE", c); r = last(); r.say([true, "Guten Morgen"]); c.go(2000); r.error("network"); r.end();
  end = await h.done; assert.equal(end.why, "error"); assert.equal(end.error, "network"); assert.deepEqual(end.alts, ["Guten Morgen"], "what was heard before the connection went is kept");
});

test("a recogniser that will not stay on stops being asked, and one that cannot start says so", async () => {
  fresh(); const c = clock(); const h = startHearing(FakeRec, "de-DE", c);
  last().say([true, "Hallo"]); c.go(1000); last().end(); // a normal end after a second: restart
  for (let i = 0; i < 3; i++) { c.go(50); last().end(); } // then it ends at once, three times
  const end = await h.done; assert.equal(end.why, "browser"); assert.deepEqual(end.alts, ["Hallo"]); assert.ok(FakeRec.made.length <= 5);
  fresh(); FakeRec.failStart = true; const e2 = await startHearing(FakeRec, "de-DE", clock()).done; assert.equal(e2.why, "error"); assert.deepEqual(e2.alts, []);
  fresh(); FakeRec.failNew = true; const e3 = await startHearing(FakeRec, "de-DE", clock()).done; assert.equal(e3.why, "error");
});

test("Stop still ends it when the recogniser never answers, and the safety limit lets the microphone go", async () => {
  fresh(); let c = clock(); let h = startHearing(FakeRec, "de-DE", c); let r = last(); r.say([true, "Bitte"], [false, "schön"]);
  h.stop(); c.go(1600); let end = await h.done; assert.equal(end.why, "stopped"); assert.equal(end.alts[0], "Bitte schön"); assert.ok(r.aborted, "the microphone is let go");
  fresh(); c = clock(); h = startHearing(FakeRec, "de-DE", { ...c, maxMs: 60000 }); r = last(); r.say([true, "eins zwei"]); c.go(61000);
  end = await h.done; assert.equal(end.why, "limit"); assert.equal(end.alts[0], "eins zwei"); assert.ok(r.aborted);
});

test("leaving the card lets go of the microphone at once, and late events change nothing", async () => {
  fresh(); const c = clock(); const h = startHearing(FakeRec, "de-DE", c); const r = last(); r.say([true, "halb"]);
  h.cancel(); const end = await h.done; assert.ok(r.aborted); assert.equal(end.alts[0], "halb");
  r.say([true, "halb fertig"]); r.end(); assert.equal(FakeRec.made.length, 1, "no restart after the card has gone");
});

test("the speaking drill and the recorder no longer carry the short limits", async () => {
  const fs = await import("node:fs"); const drills = fs.readFileSync(new URL("../src/ui/Drills.tsx", import.meta.url), "utf8"); const sayit = fs.readFileSync(new URL("../src/ui/SayIt.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(drills, /hear\(lang!?, 9000/); assert.match(drills, /startHearing\(recognizer\(\), lang!/);
  assert.match(drills, /Nothing is marked yet/); assert.match(drills, /data-testid="say-again"/);
  assert.doesNotMatch(sayit, /15000/); assert.match(sayit, /180000/);
});
