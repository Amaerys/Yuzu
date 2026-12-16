// More than one right answer (2.0): other answers a teacher would mark right, for typed gaps and typed meanings.
// They can come three ways, all with the same shape { "c1": ["gerne"], "word": [...], "meaning": [...], "answer": [...], "*": [...] }:
//   - an envelope on the card: <span hidden data-yuzu="accept" data-v="1" data-p="BASE64(JSON)"></span>
//   - a pack card's "accept" field, or a curation file's top-level "accept": { note id: {...} } (kept on the note)
//   - the older data-yuzu-accept="a; b" attribute (lib/typed.ts extraAccepted), which counts for every card of the note
import type { Note, Notetype } from "./model";
import { findPayloads } from "./engine/payload";
import { extraAccepted, plainField, VOCAB_NT } from "./typed";

export type AcceptMap = Record<string, string[]>;
const KEY = /^(c\d{1,3}|word|meaning|answer|\*)$/;

/** Kept within bounds whatever wrote it: 40 keys, 20 answers each, 200 characters an answer. */
export function cleanAccept(v: unknown): AcceptMap | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined; const out: AcceptMap = {};
  for (const [k0, list] of Object.entries(v as Record<string, unknown>).slice(0, 40)) {
    const k = k0.trim().toLowerCase(); if (!KEY.test(k)) continue;
    const vals = (Array.isArray(list) ? list : typeof list === "string" ? [list] : []).filter((x): x is string => typeof x === "string").map((x) => plainField(x).slice(0, 200)).filter(Boolean);
    if (vals.length) out[k] = [...new Set(vals)].slice(0, 20);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Which keys of the map speak to this card: its gap number on a gap card, the direction on a word card, "answer" otherwise. */
export function acceptKeys(nt: Pick<Notetype, "id" | "kind"> | undefined, ord: number): string[] {
  if (!nt) return ["*"];
  if (nt.kind === "cloze") return ["c" + (ord + 1), "*"];
  if (nt.id === VOCAB_NT) return [ord === 0 ? "meaning" : "word", "*"];
  return ["answer", "c" + (ord + 1), "*"];
}

/** The extra right answers for one card of a note. */
export function acceptFor(note: Note, nt: Pick<Notetype, "id" | "kind"> | undefined, ord: number): string[] {
  const keys = acceptKeys(nt, ord); const out: string[] = [];
  const add = (m?: AcceptMap) => { if (m) for (const k of keys) for (const x of m[k] ?? []) out.push(x); };
  add(note.accept);
  if (note.fields.some((f) => f.includes('data-yuzu="accept"') || f.includes("data-yuzu='accept'"))) for (const p of findPayloads(note.fields)) if (p.kind === "accept") add(cleanAccept(p.data));
  out.push(...extraAccepted(note.fields));
  return [...new Set(out)].slice(0, 30);
}
