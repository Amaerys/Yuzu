// Scene cards (1.15): a patient or a problem played step by step. One engine for the story decks' cases, arrests, examination
// stations and timed simulations; each deck's own way of writing a case is turned into the same shape here.
import type { Rating } from "../model";

export interface SOpt { t: string; ok: boolean; /** picking it is a mistake that counts (a merely unhelpful pick is not) */ harm?: boolean; /** the patient is lost */ lethal?: boolean; why?: string; /** what happens when picked */ fx?: string; next?: string }
export interface SStep {
  id: string; title?: string; stem?: string; vitals?: Record<string, string>; /** vitals that are abnormal (shown in the alarm colour) */ bad?: string[];
  /** pick: one right option. multi: tick several, then check. recall: say them first, then tick the ones you had. */
  kind: "pick" | "multi" | "recall"; opts: SOpt[]; /** multi: how many may be ticked */ limit?: number; ex?: string; next?: string;
}
export interface Scene { title: string; stem?: string; vitals?: Record<string, string>; bad?: string[]; /** a rhythm for the monitor strip (lib/engine/ecg.ts) */ ecg?: string; steps: SStep[]; start: string; debrief?: string[]; /** seconds allowed for a step when the deck's clock is on */ clock?: number }

const S = (x: unknown, max = 2000) => (x === null || x === undefined ? "" : String(x)).slice(0, max).trim();
const vit = (v: unknown, names?: Record<string, string>): Record<string, string> | undefined => {
  if (!v || typeof v !== "object") return undefined; const o: Record<string, string> = {};
  const r = v as Record<string, unknown>; if (r.sbp != null) o.BP = `${S(r.sbp, 8)}/${S(r.dbp ?? "?", 8)}`;
  for (const [k, val] of Object.entries(r)) { if (val === null || val === undefined || val === "" || k === "sbp" || k === "dbp") continue; const name = names?.[k] ?? k; o[name] = S(val, 30) + (name === "SpO2" && /^\d+$/.test(S(val)) ? "%" : ""); }
  return Object.keys(o).length ? o : undefined;
};
const cap = <T,>(a: unknown, n: number): T[] => (Array.isArray(a) ? (a.slice(0, n) as T[]) : []);

/** ATLS deck and the new form: { title, start, nodes:[{ id, stem, vitals, bad, opts:[{ t, ok, next, why, fx }], ex }] } */
function fromNodes(d: any): Scene | null {
  const steps: SStep[] = cap<any>(d.nodes ?? d.steps, 60).map((n, i) => ({
    id: S(n.id, 40) || "n" + i, title: S(n.title, 120) || undefined, stem: S(n.stem) || undefined, vitals: vit(n.vitals, EMBER_VITALS), bad: cap<string>(n.bad, 12).map((b) => S(b, 20)),
    kind: (n.kind === "multi" || n.kind === "recall" ? n.kind : "pick") as SStep["kind"], limit: Number(n.limit) || undefined, ex: S(n.ex) || undefined, next: S(n.next, 40) || undefined,
    opts: cap<any>(n.opts ?? n.options, 30).map((o) => ({ t: S(o.t ?? o.text, 400), ok: !!o.ok, harm: !!o.harm || undefined, lethal: !!o.lethal || undefined, why: S(o.why) || undefined, fx: S(o.fx) || undefined, next: S(o.next, 40) || undefined })).filter((o) => o.t),
  })).filter((s) => s.opts.length >= 2 && s.opts.some((o) => o.ok));
  if (!steps.length) return null;
  // a step with no "next" of its own goes to the step written after it
  steps.forEach((s, i) => { if (!s.next && !s.opts.some((o) => o.ok && o.next)) s.next = steps[i + 1]?.id ?? "end"; });
  const start = steps.some((s) => s.id === S(d.start, 40)) ? S(d.start, 40) : steps[0].id;
  const deb = d.debrief; const debrief = Array.isArray(deb) ? deb.map((x: unknown) => S(x)) : deb && typeof deb === "object" ? Object.values(deb).filter((x) => typeof x === "string").map((x) => S(x)) : typeof deb === "string" ? [S(deb)] : [];
  return { title: S(d.title, 200) || "Case", stem: S(d.stem) || undefined, vitals: vit(d.vitals, EMBER_VITALS), bad: cap<string>(d.bad, 12).map((b) => S(b, 20)), ecg: S(d.rhythm ?? d.ecg, 30) || undefined, steps, start, debrief: debrief.filter(Boolean), clock: Number(d.clock) > 0 ? Math.min(600, Number(d.clock)) : undefined };
}
/** Galen deck: { title, stem, vit, moves:[[what, finding]], dx:[[name, right]], teach } */
function fromGalen(d: any): Scene | null {
  const moves = cap<any>(d.moves, 20).filter((m) => Array.isArray(m) && m[0]); const dx = cap<any>(d.dx, 12).filter((x) => Array.isArray(x) && x[0]);
  const steps: SStep[] = [];
  if (moves.length) steps.push({ id: "exam", title: "Examine", stem: "What do you examine, and in what order? Say it, then show the list and tick what you had.", kind: "recall", opts: moves.map((m) => ({ t: S(m[0], 300), ok: true, why: S(m[1]) || undefined })), next: dx.length ? "dx" : "end" });
  if (dx.length >= 2 && dx.some((x) => x[1])) steps.push({ id: "dx", title: "Diagnosis", stem: "What is the diagnosis?", kind: "pick", opts: dx.map((x) => ({ t: S(x[0], 300), ok: !!x[1] })), ex: S(d.teach) || undefined, next: "end" });
  if (!steps.length) return null; if (steps.length === 1) steps[0].next = "end";
  return { title: S(d.title, 200) || "Station", stem: S(d.stem) || undefined, vitals: vit(d.vit), steps, start: steps[0].id, debrief: d.teach ? [S(d.teach)] : [] };
}
const EMBER_VITALS: Record<string, string> = { hr: "HR", rr: "RR", spo2: "SpO2", temp: "T", gcs: "GCS", rbs: "Glucose", pain: "Pain" };
/** Embergine deck, kind "case": history, examination, tests, diagnosis, management, disposition. */
function fromEmber(d: any): Scene | null {
  const v: Record<string, string> = {}; const raw = d.vitals ?? {};
  if (raw.hr != null) v.HR = S(raw.hr); if (raw.sbp != null) v.BP = `${raw.sbp}/${raw.dbp ?? "?"}`; if (raw.rr != null) v.RR = S(raw.rr); if (raw.spo2 != null) v.SpO2 = raw.spo2 + "%"; if (raw.temp != null) v.T = S(raw.temp); if (raw.gcs != null) v.GCS = S(raw.gcs); if (raw.rbs != null) v.Glucose = S(raw.rbs);
  const steps: SStep[] = []; const add = (s: SStep) => { if (s.opts.length >= 2 && s.opts.some((o) => o.ok)) steps.push(s); };
  const hist = cap<any>(d.history, 30); const nKey = (a: any[]) => a.filter((x) => x.key).length;
  add({ id: "history", title: "History", stem: `Which questions matter most here? Choose up to ${Math.max(1, nKey(hist))}.`, kind: "multi", limit: Math.max(1, nKey(hist)), opts: hist.map((h) => ({ t: S(h.q, 300), ok: !!h.key, why: S(h.a) || undefined })) });
  const exam = cap<any>(d.exam, 30);
  add({ id: "exam", title: "Examination", stem: `What do you examine first? Choose up to ${Math.max(1, nKey(exam))}.`, kind: "multi", limit: Math.max(1, nKey(exam)), opts: exam.map((h) => ({ t: S(h.name, 300), ok: !!h.key, why: S(h.finding) || undefined })) });
  const tests = cap<any>(d.tests, 30); const nEss = tests.filter((t) => t.value === "essential").length;
  add({ id: "tests", title: "Tests", stem: "Which tests does this patient need now? A harmful or wasteful one counts against you.", kind: "multi", limit: nEss + tests.filter((t) => t.value === "helpful").length, opts: tests.map((t) => ({ t: S(t.name, 300), ok: t.value === "essential", harm: t.value === "harmful" || undefined, why: [S(t.result), S(t.why)].filter(Boolean).join(" ") || undefined })) });
  const ddx = cap<any>(d.ddx, 16);
  add({ id: "dx", title: "Diagnosis", stem: "What is the working diagnosis?", kind: "pick", opts: ddx.map((x) => ({ t: S(x.dx, 300), ok: x.role === "final", why: (x.role === "cantMiss" ? "Must not be missed. " : "") + S(x.why) })) });
  const man = cap<any>(d.management, 30); const events = cap<any>(d.events, 20);
  add({ id: "management", title: "Management", stem: "What do you do? Choose every step this patient needs. A harmful step counts against you.", kind: "multi", limit: man.filter((m) => m.value === "essential" || m.value === "helpful").length,
    opts: man.map((m) => ({ t: S(m.text, 400), ok: m.value === "essential", harm: m.value === "harmful" || undefined, lethal: (m.value === "harmful" && m.severity === "lethal") || undefined, why: S(m.why) || undefined, fx: S(events.find((e) => e.onAction === m.id)?.text) || undefined })) });
  const disp = cap<any>(d.disposition, 12);
  add({ id: "disposition", title: "Disposition", stem: "Where does this patient go?", kind: "pick", opts: disp.map((x) => ({ t: S(x.text, 400), ok: !!x.correct, why: S(x.why) || undefined })) });
  if (!steps.length) return null; steps.forEach((s, i) => { s.next = steps[i + 1]?.id ?? "end"; });
  const deb = d.debrief ?? {}; const debrief = [S(deb.summary), ...cap<string>(deb.pearls, 8).map((p) => S(p)), ...cap<string>(deb.pitfalls, 8).map((p) => "Pitfall: " + S(p))].filter(Boolean);
  return { title: S(d.title, 200) || "Case", stem: [S(d.stem), S(d.triage)].filter(Boolean).join("\n\n") || undefined, vitals: Object.keys(v).length ? v : undefined, steps, start: steps[0].id, debrief };
}
/** Any deck's case data → a scene, or null when it cannot be played (the card then shows as an ordinary card). */
export function toScene(data: unknown): Scene | null {
  if (!data || typeof data !== "object") return null; const d = data as any;
  try { if (Array.isArray(d.nodes) || Array.isArray(d.steps)) return fromNodes(d); if (Array.isArray(d.moves) || Array.isArray(d.dx)) return fromGalen(d); if (Array.isArray(d.management) || Array.isArray(d.history)) return fromEmber(d); } catch { /* not playable */ }
  return null;
}

// ---- playing ----
export interface StepResult { id: string; /** option texts picked, in order (pick: every try; multi/recall: the ticked set) */ picked: string[]; miss: boolean; lethal: boolean }
export interface Play { at: string; /** tries on the current step (pick) */ tries: number[]; results: StepResult[]; over: boolean; died: boolean }
export const startPlay = (s: Scene): Play => ({ at: s.start, tries: [], results: [], over: false, died: false });
export const stepOf = (s: Scene, id: string) => s.steps.find((x) => x.id === id);
const goTo = (s: Scene, p: Play, next: string | undefined, r: StepResult): Play => { const to = next && next !== "end" && stepOf(s, next) && !p.results.some((x) => x.id === next) ? next : "end"; return { at: to, tries: [], results: [...p.results, r], over: to === "end" || r.lethal, died: p.died || r.lethal }; };
/** One pick on a "pick" step. A wrong pick counts as a miss for the step and you try again; a lethal one ends the scene. */
export function pickOne(s: Scene, p: Play, i: number): Play {
  const st = stepOf(s, p.at); if (!st || p.over || st.kind !== "pick" || p.tries.includes(i)) return p; const o = st.opts[i]; if (!o) return p; const tries = [...p.tries, i];
  const picked = tries.map((k) => st.opts[k].t);
  if (o.lethal) return goTo(s, p, "end", { id: st.id, picked, miss: true, lethal: true });
  if (!o.ok) { // a wrong option may lead somewhere else (a branch); otherwise stay and try again. With one option left, move on.
    if (o.next && o.next !== st.id && stepOf(s, o.next)) return goTo(s, p, o.next, { id: st.id, picked, miss: true, lethal: false });
    if (tries.length >= st.opts.length - 1) return goTo(s, p, st.opts.find((x) => x.ok)?.next ?? st.next, { id: st.id, picked, miss: true, lethal: false });
    return { ...p, tries };
  }
  return goTo(s, p, o.next ?? st.next, { id: st.id, picked, miss: tries.length > 1, lethal: false });
}
/** How a ticked set on a "multi" or "recall" step is judged: enough of the right ones, and nothing harmful. */
export function judgeSet(st: SStep, ticked: number[]): { miss: boolean; lethal: boolean; right: number; need: number; harmful: number } {
  const need = st.opts.filter((o) => o.ok).length; const right = ticked.filter((i) => st.opts[i]?.ok).length; const harmful = ticked.filter((i) => st.opts[i]?.harm || st.opts[i]?.lethal).length; const lethal = ticked.some((i) => st.opts[i]?.lethal);
  return { miss: harmful > 0 || right < Math.ceil(need * 0.6), lethal, right, need, harmful };
}
export function checkSet(s: Scene, p: Play, ticked: number[]): Play {
  const st = stepOf(s, p.at); if (!st || p.over || st.kind === "pick") return p; const j = judgeSet(st, ticked);
  return goTo(s, p, st.next, { id: st.id, picked: ticked.map((i) => st.opts[i]?.t).filter(Boolean), miss: j.miss, lethal: j.lethal });
}
/** The step ran out of time (deck clock on): a miss, and the scene moves on. */
export function timeOut(s: Scene, p: Play): Play { const st = stepOf(s, p.at); if (!st || p.over) return p; return goTo(s, p, st.opts.find((x) => x.ok)?.next ?? st.next, { id: st.id, picked: ["(out of time)"], miss: true, lethal: false }); }
/** Lost the patient → Again. No misses → Easy. One → Good. More → Hard. */
export function gradeOf(p: Play): Rating { if (p.died) return 1; const m = p.results.filter((r) => r.miss).length; return m === 0 ? 4 : m === 1 ? 3 : 2; }
export const missed = (p: Play) => p.results.filter((r) => r.miss).map((r) => r.id);
/** The answer log line kept with the review: step=first pick, misses marked with "!" */
export function logOf(p: Play): string { return p.results.map((r) => `${r.id}${r.miss ? "!" : ""}=${(r.picked[0] ?? "").slice(0, 40)}${r.picked.length > 1 ? `(+${r.picked.length - 1})` : ""}`).join("; ").slice(0, 600); }
/** A missed step as a small card of its own: the question, then the right answer and why. */
export function stepCard(s: Scene, id: string): { front: string; back: string } | null {
  const st = stepOf(s, id); if (!st) return null; const e = (x: string) => x.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!)).replace(/\n/g, "<br>");
  const right = st.opts.filter((o) => o.ok); const firstStem = (s.stem ?? "").split(/\n\n/)[0];
  const front = `<div class="small" style="opacity:.7">${e(s.title)}${st.title ? " · " + e(st.title) : ""}</div>${firstStem && st.stem !== firstStem ? `<p><i>${e(firstStem.slice(0, 400))}</i></p>` : ""}<p><b>${e(st.stem ?? "What is the right move?")}</b></p>`;
  const back = (right.length === 1 ? `<p><b>${e(right[0].t)}</b></p>${right[0].why ? `<p>${e(right[0].why)}</p>` : ""}` : `<ul>${right.map((o) => `<li><b>${e(o.t)}</b>${o.why ? ": " + e(o.why) : ""}</li>`).join("")}</ul>`) + (st.ex ? `<p>${e(st.ex)}</p>` : "");
  return { front, back };
}
