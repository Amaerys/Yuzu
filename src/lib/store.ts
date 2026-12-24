// In-memory collection + persistence + derived views (category tree, study queue, stats).
import { holdReloads, whenIdle, isBusy } from "./busywork";
import type { Card, CardState, Note, Notetype, Rating, Review } from "./model";
import { parseOutboxFile, outboxPack, outboxStatus, OUTBOX_DECK, OUTBOX_KEEP_MS, type OutboxCard, type OutboxTaken } from "./outbox";
import { LEVELS, levelsOf, type Level } from "./levels";
import * as rawDb from "./db";
import { rate, replay, retrievability, DEFAULT_CONFIG, type SchedulerConfig, DAY, toFsrs6, setActiveWeights } from "../scheduler/fsrs";
import { fitChecked, fitEvidence, AUTO_GATE, MANUAL_MIN, calibration as calib, type CheckedFit } from "../scheduler/optimize";
import { DEFAULT_W } from "../scheduler/fsrs";
import type { ImportResult } from "../import/anki";
import { parsePack, summarizePack, packOrds, countOf, hash as packHash, fieldsBase, buildPackIndex, updatePackIndex, type PackSummary, type PackIndex } from "../import/pack";
import { cleanNote, cleanCardSource, dataUrlToBytes, normCategory, str, strTags, strList } from "./coerce";
import { noteTitle, renderCard } from "./render";
import { stamp, observe } from "./clock";
import { MCQ_ID, parseOptions, rightRuns } from "./mcq";
import { IO_ID, parseMasks } from "./occlusion";
import { diagnoseWorkload, type Cause } from "./diagnose";
import { simulateNewShare, examWhen, type ShareCat } from "./examshare";
import { fmtDate, studyDay } from "./dates";
import { spokenText, backOnly } from "./voice";
import { SIMILAR_TAG, mergeInto, similarPairs, strength } from "./dupes";
import { importMedia, mediaRefs, IMG, AUDIO, YUZU_MEDIA_MARK, shrinkImage, sniffImage, mimeFor, forgiving, type MediaEnv, type FolderHandles } from "../import/media";
import { writeZip, streamZip, ZipParts } from "./zipwrite";
import { ZipFile, type Inflate } from "./zipfile";
import { EVERYTHING_MANIFEST, EVERYTHING_CONTRACT, readmeText, planParts, parseManifest, safeName, type EverythingManifest, type Entry as ZipPlanEntry } from "./everything";
import { savedToken, tokenValid, signIn, signOut, inTap, prepareSignIn, onLateToken, signInMode, whoAmI, downloadBytes, changesSince, startToken, DEFAULT_CLIENT_ID, GoogleError, folderAppeared, renewSilently, onRenewed, keepsSignedIn, onSignInFailed, keepWanted, onKeepLooked, familySignIn } from "./google";
import { DriveMedia, DriveSync, writePacket, readReviews, writeStatus, readStatus, statusFingerprint, readPlan, readOutbox, readShifts, newRotaFiles, trashStale, applyMediaChanges, type HubMetric, type HubProgress, type HubProposal, type HubAction, listBackups, pruneBackups, readBackup, todayName, type BackupInfo, PATHS, BUNDLE_BYTES, BUNDLE_FILES, LOOSE_ABOVE, type DriveIndex, type HubStatus, type CitrusPlan } from "./drive";
import { rotaFromXlsx, shiftInfo } from "./rota.js";
import { opusDay, opusFacts, type OpusShifts, type ShiftFacts } from "./opusshifts";
import { buildLexicon, addToLexicon, lookup, type Lexicon, type Entry } from "./lexicon";
import { resolveOpts, resolveStyle, compareLines, comparePaths, deckLang, renameKeys, ancestors, type DeckOpts, type DeckOptsMap, type DeckStylesMap, type Resolved , storyKind, storyRootOf , cleanDeckOpts } from "./deckopts";
import { mergeSettings, stampChanges, sanitizeSettings, shareable, withoutDeviceFields, syncedKeys } from "./settingsync";
import { buildSearchDoc, housekeepingText, parseQuery, scoreDoc } from "./search";
declare const __VERSION__: string;
import { stampSchedule, handScheduled, h32, putBackCard, mergeCard } from "./sync";
import { readThrough, cleanRead } from "./readonce";
import { isNarrative } from "./narrative";
import { cleanAccept } from "./accept";
import { markTime } from "./perfmon";
import { cleanCodex } from "./codex";
import { splitParts, deckFileName } from "./deckexport";
import { addError, buildPacket, loopWeek, packetFingerprint, parseReview, reviewRank, actionLabel, type LoopAction, type LoopError, type LoopReview } from "./claudeloop";
import { htmlText } from "./htmltext";
import { markedPart, guessedPart, secondLevel, type StoryPart } from "./storymode";
import { GitHubSync, SyncError, COMPACT_EVERY, MEDIA_BATCH_BYTES, type MediaIndex, type MediaWant, type MasteredEntry, type ImproveMark, wantPath, mergeCards, mergeNotes, mergeReviews, mergeTombstones, stampCard, stampNote, type NoteConflict, type ShardCache, type SyncConfig, DATA_FORMAT, NEWER_YUZU, NEWER_BACKUP, formatOf, isNewerFormat, mergeStamped } from "./sync";
import { clozeNumbers, hasCloze, mapClozes } from "./cloze";

// 2.2: every write of the store goes through `db` below. While an import is being recorded for "Undo import", a listener
// hears which notes and cards are written and by whom: the import itself (through the store's own handle, `dbh`) or
// something else that lands meanwhile (a review, an edit). With no listener this is the database module itself.
type DbTap = (store: string, values: unknown[] | null, keys: unknown[] | null) => void;
let otherTap: DbTap | null = null;
function tappedDb(tap: () => DbTap | null): typeof rawDb {
  // (an empty target: the module's own object can be frozen by the bundler, and a proxy may not answer differently for it)
  return new Proxy({} as typeof rawDb, { get(_t, k) {
    const f = (rawDb as any)[k]; const say = tap(); if (!say || typeof f !== "function") return f;
    if (k === "putOne") return (s: string, v: unknown) => { say(s, [v], null); return f(s, v); };
    if (k === "putMany") return (s: string, vals: unknown[], ...r: unknown[]) => { say(s, vals, null); return f(s, vals, ...r); };
    if (k === "putAtomic") return (w: Record<string, unknown[] | undefined>) => { for (const s of Object.keys(w ?? {})) { const vals = w[s]; if (vals) say(s, vals, null); } return f(w); };
    if (k === "putAnswer") return (card: unknown, ...r: unknown[]) => { say("cards", [card], null); return f(card, ...r); };
    if (k === "deleteMany") return (s: string, keys: unknown[]) => { say(s, null, keys); return f(s, keys); };
    if (k === "setMeta") return (key: string, value: unknown) => { say("meta:" + key, [value], null); return f(key, value); };
    return f;
  } });
}
const db = tappedDb(() => otherTap);

/** 2.4: what a re-dating would move: cards with a review log, those whose date moves by an hour or more, which way, and by how many days. */
export interface RetimeMoves { studied: number; moved: number; later: number; earlier: number; medianDays: number; maxDays: number }
export interface Settings {
  newPerDay: number;
  dailyGoal: number;      // reviews per day
  /** 0 = no limit. With a backlog, caps the due cards offered per day so sessions stay sane. */
  maxReviewsPerDay: number;
  /** Order of due cards: by due date, most-forgotten first (lowest recall probability), or shuffled within the day. */
  dueOrder: "due" | "forgotten" | "shuffle" | "rescue";
  rollover: number;       // hour of day when a new day starts
  scheduler: SchedulerConfig;
  deviceName: string;
  nightCards: boolean;
  swipe: boolean;
  burySiblings: boolean;
  restDays: number;       // streak-protected days per week
  /** Load per weekday (0 = Sunday … 6 = Saturday): 1 normal, 0.5 light, 0 off. The load balancer steers reviews away from light days. */
  easyDays: number[];
  /** A break (e.g. a night-shift week or travel): reviews are kept off these dates where the scheduler's spread allows. dd/mm via ISO yyyy-mm-dd strings. */
  breakFrom: string; breakTo: string;
  pins: { view: View; path: string }[];
  /** Scheduler fit: when it last ran, on how many predictions, and the log-loss before/after.
   *  2.4: `by` says who started the fit whose weights are in use ("auto": Yuzu, which never re-dates; "hand": a press), and
   *  `held` is its score on the cards it was not shown. A fit from before 2.4 has neither. */
  fit: { at: number; n: number; before: number; after: number; by?: "auto" | "hand"; held?: { before: number; after: number; n: number } } | null;
  /** Mastery thresholds in days of stability. */
  mastery: { developing: number; mastered: number; durable: number };
  leechThreshold: number;
  /** Mastered: offer cards whose next review is more than this many years away; retire automatically past `retireAutoYears` (0 = never). */
  retireAskYears: number; retireAutoYears: number;
  /** Ask "how long?" before a session (off: start straight away with everything ready). */
  planScreen: boolean;
  /** A gentle "time for a break?" every this many minutes of one session (0: never). Synced. */
  timebox: number;
  /** Show the day streak (the goal ring stays either way). */
  showStreak: boolean;
  /** A card forgotten `leechThreshold` times: send it to Claude to rewrite (outbox), pause it, or ask. */
  leechAction: "claude" | "pause" | "ask";
  /** Let Citrus plan Yuzu time (asks / next minutes in status.json); off = report numbers only. */
  citrusPlans: boolean;
  /** One-time changes already applied, by id (synced, so every device applies each once). */
  applied: string[];
  /** Boss fight results per node key (view:path). */
  bosses: Record<string, { at: number; score: number; best: number; passed: boolean }>;
  typeAnswers: boolean;
  /** Share deck images through the sync repository (synced setting). */
  mediaSync: boolean;
  /** Fetch shared images onto this device (per device). */
  mediaDownload: boolean;
  /** Palette (per device). */
  theme: "yuzu" | "orange" | "gameboy" | "night";
  /** Square-wave sound effects (per device). */
  sfx: boolean;
  /** Play card sounds automatically when a side appears (per device). */
  autoplay: boolean;
  /** "yuzu" lays one reading style over every deck's CSS; "deck" shows each deck's own look (per device). */
  cardStyle: "yuzu" | "deck";
  /** Subject designs on cards in the Yuzu look (ui/subjectart.ts): per device. */
  cardArt: "off" | "subtle" | "rich";
  /** Today: "calm" (one next step, three suggestions, the rest under More) or "full" (everything at once). This device only. */
  todayLayout: "calm" | "full";
  /** The weekly Claude loop: a packet to Drive, Claude's review back (claude/claude-loop.md). Needs Google. */
  claudeLoop: boolean;
  /** The owner's own question for this week's review. */
  loopNote: string;
  /** What was done with each review answer: week → question id → "done" | "dismissed". */
  loopDone: Record<string, Record<string, "done" | "dismissed">>;
  /** Where each book or story was left in the reader (book id → place); synced so another device opens at the same page. */
  reader?: Record<string, { sec: number; frac: number; pct: number; at: number; title?: string } | null>;
  /** Highlights and notes made in the reader ("<book id>|<mark id>" → the mark; null = removed) and the saved words. */
  readerMarks?: Record<string, { sec: number; text: string; note?: string; at: number } | null>;
  readerWords?: Record<string, { s: string; from: string; at: number } | null>;
  /** A story's choice cards: what was picked the first time (note id → the answer, whether it was right, when). */
  /** Today's new story lines come first in a session (1.15). Unset = on. */
  storyFirst?: boolean;
  storySaid?: Record<string, { t: string; ok: boolean; at: number } | null>;
  /** 2.1: the limits as they were when "No limits" was ticked (the overall numbers and each deck's own caps), so unticking it puts them back. */
  limitsBefore?: { newPerDay: number; maxReviewsPerDay: number; decks: Record<string, { newPerDay?: number; newPerChapter?: number }> } | null;
  /** A story deck's save file (1.15): a few flags its cards set and read, per deck root, so an early choice can change a later card. Synced flag by flag. */
  deckSave?: Record<string, Record<string, string> | null>;
  /** A story codex per deck root (2.0, lib/codex.ts), written by curation files; null removes one. */
  codex?: Record<string, import("./codex").CodexEntry[] | null>;
  /** "Explain it" answers (1.15), by note id: what was typed, kept for the weekly review with Claude. Synced note by note. */
  explains?: Record<string, { t: string; at: number } | null>;
  /** Game cards (pick-one, build the sentence, match pairs) grade themselves: right = Good, wrong = Again. Default on. */
  autoGrade?: boolean;
  /** 2.5 "Harder as you learn" everywhere: after two right answers in a row a pick-one card holds its options back until the answer
   *  has been said. Default on (undefined). A deck's own option (deckOpts.<path>.ladder true or false) wins over it. Changes nothing about dates. */
  ladder?: boolean;
  /** 2.5: cards whose options always show, whatever "Harder as you learn" says (card id → when it was set; null: taken back). Synced card by card. */
  optsShown?: Record<string, number | null>;
  /** 2.5: a drill or scene played without a mistake counts as Good; Easy only by your own press. Default on (undefined). For answers from now on: nothing already answered is re-dated. */
  perfectGood?: boolean;
  /** Per deck: the run of right answers on game cards, the best run, and totals (synced). */
  gameStats?: Record<string, { run: number; best: number; right: number; seen: number } | null>;
  /** Per deck: the best timed round (right answers in the time) (synced). */
  blitzBest?: Record<string, { n: number; at: number } | null>;
  /** Note fields never shown and whose media is never kept (synced), e.g. AnKing's Sketchy fields. */
  hiddenFields: string[];
  /** Anki deck path → Yuzu category, learned from curation files; applied to new cards on every later Anki import (synced). */
  deckMap: Record<string, string>;
  /** Per-deck options (lib/deckopts.ts): strict order, a new-card cap, the look, the previous line, the language (synced deck by deck). */
  deckOpts: DeckOptsMap;
  /** A deck's own look, shared by its cards (from a pack), synced deck by deck. */
  deckStyles: DeckStylesMap;
  smart: SmartDeck[];
  /** Exam countdowns (synced): a date and the part of the collection it covers. */
  deadlines: Deadline[];
  sync: { owner: string; repo: string; token: string; auto: boolean; /** where the collection syncs: Google Drive (the hub) or a GitHub repository (the old way) */ backend?: "drive" | "github"; /** 2.3: before a study session, ask to sync first when another device has synced since (false: never ask; this device's own choice) */ ask?: boolean };
  /** Google (synced): the shared Cloud project's client ID, the shift rules, and what to do with Drive and Calendar. */
  google: { clientId: string; /** shifts (Citrus's plan, the rota files) make light days */ shiftDays: boolean; /** Drive keeps the master copy of the media */ driveMedia: boolean; /** your name as written in the department schedule */ rotaName: string; /** months read from the Rotas folder: "2026-11" → day → code */ rota: Record<string, Record<string, string>> };
}
export const DEFAULT_SETTINGS: Settings = {
  newPerDay: 20, dailyGoal: 60, maxReviewsPerDay: 0, dueOrder: "forgotten", rollover: 4, scheduler: DEFAULT_CONFIG, deviceName: "", nightCards: true, swipe: true, burySiblings: true, restDays: 1,
  sync: { owner: "", repo: "yuzu-data", token: "", auto: true }, pins: [], smart: [], deadlines: [],
  google: { clientId: "", shiftDays: true, driveMedia: true, rotaName: "Amro", rota: {} },
  fit: null, mastery: { developing: 7, mastered: 30, durable: 90 }, leechThreshold: 8, easyDays: [1, 1, 1, 1, 1, 1, 1], breakFrom: "", breakTo: "", planScreen: false, showStreak: false, leechAction: "claude", citrusPlans: false, applied: [], retireAskYears: 5, retireAutoYears: 20, bosses: {}, typeAnswers: true, mediaSync: false, mediaDownload: true, theme: "yuzu", sfx: true, autoplay: true, cardStyle: "yuzu", cardArt: "rich", todayLayout: "calm", claudeLoop: true, loopNote: "", loopDone: {}, timebox: 0, hiddenFields: ["Sketchy", "Sketchy 2", "Sketchy Extra"], deckMap: {}, deckOpts: {}, deckStyles: {},
};
/** Settings that belong to one device (its name, look, sounds, gestures): never uploaded, never taken from another device. */
export const DEVICE_ONLY_SETTINGS = ["sync", "deviceName", "nightCards", "swipe", "typeAnswers", "mediaDownload", "theme", "sfx", "autoplay", "cardStyle", "cardArt", "todayLayout"] as const;
/** The settings as they go into settings.json: without the per-device ones, so two devices with the same synced settings upload the same file (no churn every sync). */
export function syncedSettings(s: Settings | Record<string, unknown>): Record<string, unknown> { const out: Record<string, unknown> = { ...s, updatedAt: (s as any).updatedAt ?? 0 }; for (const k of DEVICE_ONLY_SETTINGS) delete out[k]; return out; }
/** A capture's few words for its outbox file's appProperties (Drive allows 124 bytes per key and value), so every device can list it. */
export function captureProps(c: Capture, device: string): Record<string, string> {
  const cut = (s: string, bytes: number) => { const enc = new TextEncoder(); let t = s.replace(/\s+/g, " ").trim(); while (enc.encode(t).length > bytes) t = t.slice(0, -1); return t; };
  return { t: cut(c.text, 100), src: cut(c.source, 40), dev: cut(device, 40), at: String(c.at), ...(c.image ? { img: "1" } : {}) };
}
export interface Deadline { id: string; name: string; /** yyyy-mm-dd */ date: string; view: View; /** deck path ("" = everything) */ path: string }
export interface ExamStatus { daysLeft: number; total: number; seen: number; unseen: number; coverage: number; predicted: number | null; weak: number; needPerDay: number; finishOn: string | null; onTrack: boolean; reviewDays: number;
  /** scope cards tomorrow's queue would bring in at the current limit; days until the last one comes in (null: not within a year);
   *  the smallest daily limit (for every deck) that gets them all in before the review-only days (only with opts.setTo); exam today/tomorrow with cards still new */
  share: number; lastNewIn: number | null; setTo: number | null; tooLate: boolean }
const normPath = (p: string) => p.trim().replace(/\s*::\s*/g, "::").replace(/^::|::$/g, "");
export interface SmartDeck { id: string; name: string; systems: string[]; specialties: string[]; decks: string[]; tags: string[]; states: CardState[] }
export interface Capture { id: string; at: number; text: string; image?: string; source: string; sent: boolean }
export interface SyncStatus { state: "idle" | "syncing" | "ok" | "error" | "off"; message: string; at: number; pending?: boolean }
/** 2.15: a deck with story cards. `story` and `check` are card ids; `marked`: the deck carries the tags itself. */
export interface StoryDeck { home: string; story: string[]; check: string[]; marked: boolean; total: number; /** cards of the deck not yet seen (paused ones aside) */ newLeft: number; mode: "all" | "learning"; /** the offer was answered */ asked: boolean }
export interface SyncLogEntry { at: number; ok: boolean; message: string; ms: number }

export type View = "decks" | "systems" | "specialties" | "exams" | "tags" | "smart";
export const VIEWS: { id: View; label: string }[] = [
  { id: "decks", label: "Decks" }, { id: "systems", label: "Systems" }, { id: "specialties", label: "Specialties" }, { id: "exams", label: "Exams" }, { id: "tags", label: "Tags" },
];

interface TreeShape { sv: number; paths: string[]; names: string[]; index: Map<string, number>; parent: Int32Array; order: number[]; ids: string[]; lists: Int32Array[]; members: Map<number, string[]>; /** 2.2.1: for a large node, the places of its cards in the cards map (see cardsIn) */ spots: Map<number, Int32Array> }
interface ShapeJob { view: View; sv: number; it: Iterator<Card>; paths: string[]; names: string[]; index: Map<string, number>; parent: number[]; ids: string[]; lists: Int32Array[]; byKey: Map<string, Int32Array>; done: boolean }

export interface TreeNode {
  name: string; path: string; children: TreeNode[];
  total: number; due: number; newCount: number; learning: number; suspended: number; reviewed: number;
  /** Today's words: "due" = review cards due now; "learning" = learning steps due now (`due` above counts both, `learning` every card in its steps). */
  reviewDue?: number; learningDue?: number;
}

export interface Stats { today: number; goal: number; streak: number }

type Listener = () => void;

/** A Map that counts its writes (`rev`), so caches built from notes or note types can tell cheaply whether anything changed. */
let revMaps = 0;
export class RevMap<K, V> extends Map<K, V> {
  readonly id = ++revMaps; rev = 0;
  set(k: K, v: V) { this.rev = (this.rev ?? 0) + 1; return super.set(k, v); }
  delete(k: K) { this.rev = (this.rev ?? 0) + 1; return super.delete(k); }
  clear() { this.rev = (this.rev ?? 0) + 1; super.clear(); }
}
const idle = () => new Promise<void>((r) => { const ric = (globalThis as any).requestIdleCallback; if (ric) ric(() => r(), { timeout: 2000 }); else setTimeout(r, 0); });

/** Spread cards so neighbours rarely share a group (system / deck): interleaving helps discrimination. Keeps the overall order roughly intact. */
function hashName(s: string): string { let h1 = 0x811c9dc5, h2 = 0x01000193; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507); } return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0"); }

export function interleaveBySystem<T>(list: T[], groupOf: (x: T) => string): T[] {
  if (list.length < 3) return list;
  // 2.1: the same picks as before (the first of the next six from another group), from a six-card window: taking each card out
  // of the middle of the whole list made a large backlog of due reviews slow to queue (the work grew with its square)
  // 2.2.1: each card's group is asked for once (it was asked again every time the card sat in the window, a note look-up each time)
  const groups = list.map(groupOf);
  const out: T[] = []; const win: number[] = []; let p = 0; let last = "";
  const fill = () => { while (win.length < 6 && p < list.length) win.push(p++); };
  fill();
  while (win.length) {
    let idx = win.findIndex((i) => groups[i] !== last);
    if (idx < 0) idx = 0;
    const i = win.splice(idx, 1)[0]; out.push(list[i]); last = groups[i]; fill();
  }
  return out;
}

/** Category for an Anki deck path: exact match, else the longest mapped parent with the rest of the path kept. */
export function mapDeck(source: string, map: Record<string, string>): string | null {
  if (!map || !source) return null;
  if (map[source]) return map[source] === source ? null : map[source];
  let p = source;
  while (p.includes("::")) { p = p.slice(0, p.lastIndexOf("::")); const to = map[p]; if (to) return to + source.slice(p.length); }
  return null;
}

/** A Map that reports changes that alter the collection's shape (WP16): a record added or removed, or replaced by one that
 *  `same` says differs where it matters. Lets the Library's tree and search caches stay valid across reviews and flags. */
class WatchedMap<V> extends RevMap<string, V> {
  onChange: (() => void) | null = null; same: ((a: V, b: V) => boolean) | null = null;
  set(k: string, v: V) { if (this.onChange) { const old = super.get(k); if (old === undefined || !this.same?.(old, v)) this.onChange(); } return super.set(k, v); }
  delete(k: string) { const had = super.delete(k); if (had) this.onChange?.(); return had; }
  clear() { if (this.size) this.onChange?.(); super.clear(); }
}

/** 2.2.1: lets the page take a tap or paint, then goes on (long background jobs call it between slices of a few ms). */
const breath = () => new Promise<void>((r) => { if (typeof MessageChannel === "undefined") { setTimeout(r, 0); return; } const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
const tick = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
/** 2.2.1: "no deck seen yet" for the loops that remember the last card's deck (never equal to a card's deck, whatever that holds). */
const NO_RUN = Symbol("no run");
/** Gives the browser a turn (input, paint) between slices of long work. */
const slice = () => new Promise<void>((r) => { if (typeof MessageChannel !== "undefined") { const ch = new MessageChannel(); ch.port1.onmessage = () => r(); ch.port2.postMessage(0); } else setTimeout(r, 0); });

/** JSON.stringify(obj) as a Blob, built in chunks with a pause between them so the screen keeps responding. */
export async function jsonBlob(obj: Record<string, unknown>, onProgress?: (frac: number) => void, chunk = 4000): Promise<Blob> {
  const parts: string[] = ["{"]; let first = true;
  const total = Object.values(obj).reduce<number>((a, v) => a + (Array.isArray(v) ? v.length : 1), 0); let done = 0, since = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || typeof v === "function") continue;
    parts.push((first ? "" : ",") + JSON.stringify(k) + ":"); first = false;
    if (!Array.isArray(v) || v.length <= chunk) { parts.push(JSON.stringify(v) ?? "null"); done += Array.isArray(v) ? v.length : 1; continue; }
    parts.push("[");
    for (let i = 0; i < v.length; i += chunk) {
      parts.push((i ? "," : "") + v.slice(i, i + chunk).map((x) => JSON.stringify(x) ?? "null").join(","));
      done += Math.min(chunk, v.length - i); since += chunk;
      if (since >= chunk) { since = 0; onProgress?.(done / Math.max(1, total)); await new Promise((r) => setTimeout(r, 0)); }
    }
    parts.push("]");
  }
  parts.push("}"); onProgress?.(1);
  return new Blob(parts, { type: "application/json" });
}

// 2.2: import preview and undo (see "look before an import" in the Store)
/** What an import would do (or did), told in plain lines. `exact`: worked out against the collection; otherwise counted from the file. */
export interface ImportPreview { name: string; exact: boolean; lines: string[]; warn: string[]; counts: Record<string, number> }
/** The import that "Undo import" would take back. `kept`: "disk" survives a reload, "memory" lasts until Yuzu is closed. */
export interface ImportUndoInfo { at: number; doneAt: number; name: string; lines: string[]; kept: "disk" | "memory"; chunks: number }
/** One changed note or card: `b` the values its changed parts had before, `x` the parts it did not have, `h` a hash of each part after. */
interface ImportPart { id: string; b: Record<string, unknown>; x: string[]; h: Record<string, string> }
interface ImportDiff { addedNotes: string[]; addedCards: string[]; removedNotes: Note[]; removedCards: Card[]; notes: ImportPart[]; cards: ImportPart[]; settings: { k: string; b: unknown; h: string }[];
  /** What each added note and card looked like as the import left it (a hash; same order as addedNotes / addedCards), and the "needs improving" marks the import cleared. */
  noteSigs?: string[]; cardSigs?: string[]; improve?: { id: string; b: ImproveMark | null; h: string }[] }
/** A recorded import while it runs: what the import itself wrote (`notes`, `cards`: each id's value before its first write and after its last), and
 *  what landed from elsewhere meanwhile (`baseN`, `baseC`: the latest such value of an id the import had not written yet; null = deleted). */
interface ImportRec { notes: Map<string, { b: Note | undefined; w: Note | null }>; cards: Map<string, { b: Card | undefined; w: Card | null }>; baseN: Map<string, Note | null>; baseC: Map<string, Card | null>;
  improve: Map<string, ImproveMark | null>; improveNow: Record<string, ImproveMark>; own: DbTap; other: DbTap }
interface ImportRecord extends ImportDiff { v: 1; at: number; doneAt: number; name: string; lines: string[] }
interface ImportSnap { notes: Map<string, Note>; cards: Map<string, Card>; settings: Settings; at: number }
const UNDO_KEY = "importUndo";
/** A deletion made by "Undo import" is marked beside its tombstone ("u:n:<id>", "u:c:<id>", the same time): it travels with the
 *  tombstones to every device, and importing the file again brings such a note back (it is not "deleted by you"). */
const UNDONE = "u:";
/** A note or card as one hash, leaving out what sync alone rewrites: has anything about it changed since? */
const sigOf = (o: object | null | undefined, skip: Set<string>): string => { if (!o) return ""; const c: Record<string, unknown> = {}; for (const k of Object.keys(o).sort()) if (!skip.has(k) && (o as any)[k] !== undefined) c[k] = (o as any)[k]; return h32(JSON.stringify(c)); };
const NOTE_SKIP = new Set(["modified", "pm"]), CARD_SKIP = new Set(["mod", "pm"]);
const SCHED_KEYS = ["state", "due", "stability", "difficulty", "reps", "lapses", "lastReview", "step"];
const settingAt = (st: unknown, k: string): unknown => { const i = k.indexOf("."); return i < 0 ? (st as any)?.[k] : (st as any)?.[k.slice(0, i)]?.[k.slice(i + 1)]; };
const clean = <T extends object>(o: T): T => { for (const k of Object.keys(o)) if ((o as any)[k] === undefined) delete (o as any)[k]; return o; };
const CHUNKED = ["addedNotes", "addedCards", "removedNotes", "removedCards", "notes", "cards", "noteSigs", "cardSigs"] as const;
/** The record in pieces of about 1.5 MB of text each, so no single database row gets huge. */
function chunkRecord(r: ImportRecord): Partial<ImportDiff>[] {
  const out: Partial<ImportDiff>[] = []; let cur: Partial<ImportDiff> = {}; let size = 0;
  const weigh = (v: unknown): number => { if (typeof v === "string") return v.length + 8; if (Array.isArray(v)) { let n = 8; for (const x of v) n += weigh(x); return n; } if (v && typeof v === "object") { let n = 16; for (const [k, x] of Object.entries(v)) n += k.length + weigh(x); return n; } return 8; };
  const put = (key: keyof ImportDiff, item: unknown) => { const w = weigh(item); if (size && size + w > 1_500_000) { out.push(cur); cur = {}; size = 0; } ((cur[key] ??= [] as any) as unknown[]).push(item); size += w; };
  for (const key of CHUNKED) for (const item of (r[key] ?? []) as unknown[]) put(key, item);
  if (size) out.push(cur);
  return out;
}
/** The database with every write dropped (reads pass through): what the preview's throw-away store writes to. */
const DRY_WRITES = new Set(["putOne", "putMany", "putAtomic", "putAnswer", "deleteMany", "clearStore", "clearAll", "setMeta", "foldJournals", "foldSoon"]);
const DRY_DB = new Proxy({} as typeof rawDb, { get: (_t, k) => (typeof k === "string" && DRY_WRITES.has(k) ? async () => {} : (rawDb as any)[k]) });

/** The 02/11/2026 move of the sync repository from the Amaerys account to Yuzu-cards, done once per device (`done`): afterwards an
 *  owner typed or set later, "Amaerys" included, stays as it is. */
export function ownerMoveOnce(owner: string, done: boolean): { owner: string; moved: boolean } {
  return !done && /^amaerys$/i.test(owner) ? { owner: "Yuzu-cards", moved: true } : { owner, moved: false };
}
/** The move back from the Yuzu-cards organisation to the Amaerys account, once per device. */
export function ownerBackOnce(owner: string, done: boolean): { owner: string; moved: boolean } {
  return !done && /^yuzu-cards$/i.test(owner) ? { owner: "Amaerys", moved: true } : { owner, moved: false };
}
/** 2.7: where a deck that is played in order stands in its levels (store.levelProgress). */
export interface LevelProgress { deck: string; title: string; lang: string | null; /** the level of the next line not started yet */ current: Level; /** that line, 1-based */ line: number; lines: number; started: number; finished: boolean; levels: { level: Level; lines: number; started: number; settled: number }[] }

// ---- 2.18: ready to go. The next cards of the deck last studied are kept whole in one small record, so that a session can start
// before the library has been read. `today` is the queue as it stood when the record was written, `next` the queue as it will
// stand at the start of the following study day. `load` is the balancer's count of reviews per day (see Store.loadMap), so a card
// answered on the ready cards alone gets the same date it would get with the whole library in memory.
export interface ReadyRecord { v: 1; id: string; at: number; day: number; nextDay: number; path: string; view: View; only: "all" | "due" | "new"; today: string[]; next: string[]; cards: Card[]; notes: Note[]; load: [number, number][]; reviews: Review[]; /** the edit clock when it was written (see clock.ts) */ clock: number }
/** Kept beside the record in localStorage, written at once (no waiting): whether the record is out of date, and the cards answered since. */
interface ReadyJournal { id: string; day: number; stale: 0 | 1; used: [string, number | null, number | null][] }
const READY_KEY = "yuzu-ready"; const SCOPE_KEY = "yuzu-last-scope"; const READY_N = 60;
export class Store {
  notetypes = new RevMap<string, Notetype>();
  /** Bumped when notes or cards are added, removed, edited (notes: fields or tags) or moved (cards: deck, note) — not on
   *  reviews, flags or pauses. The Library's tree structure and search index are keyed on it. */
  private static readonly NONE_OVER: string[] = [];
  structureVersion = 0;
  /** 2.3: bumped when a card is paused or un-paused. A deck's line order leaves paused cards out, and where a note's later cards
   *  are played is worked out from it, so both are keyed on this too (the tree and the search index are not: they don't care). */
  pauseVersion = 0;
  private sameCard = (a: Card, b: Card): boolean => { if (!!a.suspended !== !!b.suspended) this.pauseVersion++; return a.source === b.source && a.nid === b.nid; };
  private watchMap<V>(m: Map<string, V>, same: (a: V, b: V) => boolean): WatchedMap<V> {
    const w = m instanceof WatchedMap ? (m as WatchedMap<V>) : (() => { const x = new WatchedMap<V>(); for (const [k, v] of m) x.set(k, v); return x; })();
    w.same = same; w.onChange = () => { this.structureVersion++; }; this.structureVersion++; return w;
  }
  private _notes = this.watchMap(new Map<string, Note>(), (a, b) => a === b);
  private _cards = this.watchMap(new Map<string, Card>(), this.sameCard);
  get notes(): RevMap<string, Note> { return this._notes; }
  set notes(m: Map<string, Note>) { this._notes = this.watchMap(m, (a, b) => a === b); }
  get cards(): Map<string, Card> { return this._cards; }
  set cards(m: Map<string, Card>) { this._cards = this.watchMap(m, this.sameCard); }
  tombstones: Record<string, number> = {};
  /** 2.2: where this store writes. The real database, except in the throw-away copy that previews an import (previewImports):
   *  there every write is dropped, so a dry run can never reach the disk. Only the import path goes through it. */
  protected dbh: typeof db = db; protected dry = false;
  reviews: Review[] = [];
  media = new Map<string, Blob>();
  private mediaUrls = new Map<string, string>();
  settings: Settings = { ...DEFAULT_SETTINGS };
  loaded = false;
  syncStatus: SyncStatus = { state: "off", message: "Not set up", at: 0 };
  /** 2.4: the sync data was last seen written by a NEWER Yuzu than this one (a higher data-format number). While it is set this device
   *  pulls nothing, pushes nothing and deletes nothing remote; it keeps studying on what it holds. `format`: the number met; `at`: when
   *  it was last looked at. Kept on this device only (meta "newerYuzu"); cleared by the first look that finds a format this Yuzu knows. */
  newerYuzu: { format: number; at: number } | null = null;
  /** The one line Today and Settings show while `newerYuzu` is set ("" otherwise). */
  newerLine(): string { return this.newerYuzu && this.syncConfigured() ? NEWER_YUZU : ""; }
  /** A manifest was read: note whether a newer Yuzu wrote it. True: it did, and this sync must stop here. */
  private async sawFormat(m: unknown): Promise<boolean> {
    const f = formatOf(m);
    if (f > DATA_FORMAT) {
      const first = !this.newerYuzu; this.newerYuzu = { format: f, at: Date.now() }; await db.setMeta("newerYuzu", this.newerYuzu).catch(() => {});
      if (first) { this.log(false, NEWER_YUZU, 0); this.uiBump(); }
      return true;
    }
    if (this.newerYuzu) { this.newerYuzu = null; await db.setMeta("newerYuzu", null).catch(() => {}); this.uiBump(); }
    return false;
  }
  private dirty = false;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private syncAgain: false | "auto" | "manual" = false;
  private shardCache: ShardCache = new Map();
  syncLog: SyncLogEntry[] = [];
  private mediaCapWarned = false;
  // ---- Anki's media folder (PC): linked once, then new media goes to the other devices on every sync ----
  private ankiDir: any = undefined; // FileSystemDirectoryHandle | null once loaded
  ankiDirAccess: "none" | "granted" | "prompt" = "none";
  ankiDirName = "";
  mediaWants: Record<string, MediaWant> = {};
  sendNote = ""; // last word from the sender (e.g. "phone needs 47,000 files — use the phone media file once")
  private ankiList: ((n: string) => string | undefined) | null = null;
  private lastWantsKey = "";
  private listeners = new Set<Listener>();
  private version = 0;
  private dataVersion = 0;
  private treeCache = new Map<View, { v: number; tree: TreeNode; until: number }>();

  subscribe = (l: Listener) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  /** Changes on every store change, data or display (sync status, progress, a sheet to open): what the screens subscribe to. */
  getVersion = () => this.version;
  /** Changes only when the collection itself changes (cards, notes, reviews, note types, settings): what derived numbers are cached on. */
  getDataVersion = () => this.dataVersion;
  /** The collection changed: redraw, and drop everything derived from it. */
  private bump() { this.version++; this.dataVersion++; this.treeCache.clear(); if (!this.readyHold && (this.loaded || this.quick) && this.readyMoved()) this.readyStale(); for (const l of this.listeners) l(); }
  /** Only display state changed (sync or Google status, progress messages, a media file, a sheet to open): redraw, keep the derived numbers. */
  uiBump() { this.version++; for (const l of this.listeners) l(); }
  private edits = 0; // bumps on every local change, so a sync can tell whether something happened while it uploaded
  private touch() { this.edits++; if (!this.dirty) { this.dirty = true; db.setMeta("syncDirty", true).catch(() => {}); } this.scheduleSync(); }

  // ---- Google: Drive as Yuzu's home (collection + media), Citrus Maxima's hub, the rota -------------
  driveIndex: DriveIndex | null = null; syncOwnerMoved = false;
  gcache: Record<string, string> = {}; // Drive folder ids by path (+ statusId), per device
  shiftWeights: Record<string, number> = {};
  rota: Record<string, Record<string, string>> = {}; // "2026-11" → { "1": "D2", … } from the Rotas folder (synced in settings.google.rota)
  rotaSeen: Record<string, string> = {}; rotaCheckedOn = "";
  plan: CitrusPlan | null = null; planAt = 0; // My Apps/hub/citrus/plan.json, as Citrus writes it
  /** 2.4.5: your shifts as Opus wrote them (its shifts.json): read before the plan and the schedule files, since only Opus knows swaps and overtime. */
  shifts: OpusShifts | null = null; shiftsCheckedOn = "";
  googleStatus: { state: "off" | "working" | "ok" | "error"; message: string; at: number } = { state: "off", message: "Not connected", at: 0 };
  mediaVersion = 0;
  private driveFetching = new Set<string>(); private driveTimer: ReturnType<typeof setTimeout> | null = null; private driveBusy = false; private driveAgain = false;
  private lastStatusFp = ""; private lastStatusAt = 0; private lastStatusLook = 0; private statusMark = ""; private statusWroteAt = ""; private statusTimer: ReturnType<typeof setTimeout> | null = null; private syncedThisSession = false;
  googleConnected(): boolean { return tokenValid(); }
  /** What Google sent back to this page at start-up (main.tsx reads it before the first screen). */
  signInReturn: null | { ok: boolean; message?: string } = null;
  googleSignedIn(): boolean { return !!savedToken(); }
  googleEmail(): string { return savedToken()?.email ?? ""; }
  private setGoogle(state: typeof this.googleStatus.state, message: string) { this.googleStatus = { state, message, at: Date.now() }; this.uiBump(); }
  private clientId() { return this.settings.google.clientId || DEFAULT_CLIENT_ID; }
  /** Signing in leaves Yuzu for Google's page and comes back. */
  signInLeaves(): boolean { return familySignIn(this.clientId()) || signInMode() === "page"; }
  private needTap() { this.setGoogle("error", "Signed out of Google: tap Sign in at the top"); }
  /** From a tap: Google's window, then Drive becomes Yuzu's home (GitHub stays selectable as the fallback). */
  async googleConnect(): Promise<void> {
    const renew = !!savedToken()?.email;
    await signIn(this.clientId(), { renew });
    await this.afterSignIn();
  }
  /** 2.4.2: this device is signed in the hour-long way while Yuzu can keep it signed in: the next press of Sync in Settings gets
   *  the sign-in that lasts (Google's screen once). Not again in this session after Google's window was closed or failed. */
  private lastingSkipped = false;
  lastingSignInDue(): boolean { return !this.lastingSkipped && !!savedToken()?.email && keepWanted(this.clientId()); }
  skipLastingSignIn() { this.lastingSkipped = true; this.uiBump(); }
  /** After a token arrived (from the window, a late answer, or back from Google's page): Drive becomes this device's home. */
  private async afterSignIn(): Promise<void> {
    const email = await whoAmI(); this.setGoogle("ok", `Connected as ${email || "you"}`);
    if (this.settings.sync.backend !== "drive") { await this.saveSettings({ sync: { ...this.settings.sync, backend: "drive" } }); this.log(true, "Sync now goes through Google Drive (My Apps/Yuzu)", 0); }
    this.googleRefresh("connect").catch(() => {}); this.scheduleSync(500);
  }
  async googleDisconnect(): Promise<void> { signOut(); this.driveIndex = null; this.gcache = {}; await db.setMeta("driveMedia", null); await db.setMeta("gcache", {}); if (this.settings.sync.backend === "drive") await this.saveSettings({ sync: { ...this.settings.sync, backend: "github" } }); this.setGoogle("off", "Not connected"); }
  /**
   * A lapsed token is renewed only inside a tap (phones block Google's window otherwise): Sync now, pull to sync,
   * Refresh, Connect. Returns whether a valid token is there afterwards.
   */
  async renewOnTap(): Promise<boolean> {
    if (tokenValid()) return true;
    // 2.2: staying signed in renews without Google's window. Awaited only when it can work, so the tap's permission to open a window is not used up otherwise.
    if (keepsSignedIn() && (await renewSilently())) return true;
    if (!savedToken()?.email || !inTap()) return false;
    // signing in through the page leaves Yuzu: only Settings → Google → Reconnect does that, never a sync or a pull-down
    if (this.signInLeaves()) { this.setGoogle("error", "Google's hour is up: press Sign in at the top"); return false; }
    try { await signIn(this.clientId(), { renew: true }); this.setGoogle("ok", `Connected as ${this.googleEmail() || "you"}`); return true; }
    catch (e: any) { this.setGoogle("error", e?.message ?? String(e)); return false; }
  }
  /** At start-up: who is signed in (also from the short-lived bridge build of 02/11), and Google's script preloaded. */
  async googleBoot(): Promise<void> {
    try { const old = JSON.parse(localStorage.getItem("yuzu_hub") || "null"); if (old?.email && !savedToken()) localStorage.setItem("yuzu-google", JSON.stringify({ access: "", expires: 0, email: old.email, scope: "" })); localStorage.removeItem("yuzu_hub"); localStorage.removeItem("yuzu-gauth"); localStorage.removeItem("yuzu-gsilent"); } catch { /* fine */ }
    // the token client is built now, signed in or not, so the first tap on Connect opens Google's window inside the tap
    // (awaiting Google's script inside the tap made the browser block the window: the Steam Deck, 18/11/2026)
    prepareSignIn(this.clientId()).catch(() => {});
    onLateToken(() => { this.afterSignIn().catch(() => {}); });
    // 2.2: staying signed in. A sign-in renewed in the background clears the "needs a tap" state and lets a waiting sync run.
    onRenewed((_t, byCaller) => { this.setGoogle("ok", `Connected as ${this.googleEmail() || "you"}`); if (!byCaller) this.scheduleSync(500); });
    onSignInFailed((m) => { this.setGoogle("error", m); });
    onKeepLooked(() => { this.uiBump(); }); // 2.4.2: the Settings button's wording follows what the Worker said
    const back = this.signInReturn; this.signInReturn = null;
    if (back?.ok) { this.afterSignIn().catch((e) => this.setGoogle("error", e?.message ?? String(e))); return; }
    if (back && !back.ok) { this.setGoogle("error", back.message ?? "Google sign-in didn't finish. Tap Connect again."); if (!savedToken()) return; }
    if (!savedToken()) return;
    if (tokenValid()) this.googleStatus = { state: "ok", message: `Connected as ${this.googleEmail() || "you"}`, at: 0 };
    else this.googleStatus = { state: "error", message: "Signed out of Google: tap Sign in at the top", at: 0 };
  }
  /**
   * One look at the Drive changes feed tells what moved anywhere in My Drive since the last look: the collection (another
   * device synced), Citrus's plan, the Rotas folders, the inbox, the media folder. Sync and refresh share it, so an app
   * opened or pulled to refresh with nothing new costs one request. Flags stay set until the part that reads them has.
   */
  private watch = { token: "", at: 0, collection: true, plan: true, rota: true, inbox: true, shifts: true, outbox: true };
  private watchP: Promise<void> | null = null; private watchSyncAt = -1;
  async driveWatch(maxAgeMs = 4000): Promise<typeof this.watch> {
    if (this.watch.token && Date.now() - this.watch.at < maxAgeMs) return this.watch;
    if (!this.watchP) this.watchP = this.watchNow().finally(() => { this.watchP = null; });
    await this.watchP; return this.watch;
  }
  private async watchNow() {
    const w = this.watch; const all = () => { w.collection = w.plan = w.rota = w.inbox = w.shifts = w.outbox = true; };
    if (!w.token) { const saved = await db.getMeta<typeof w | null>("driveWatch", null); if (saved?.token) Object.assign(w, saved); }
    if (!w.token) { w.token = await startToken(); all(); w.at = Date.now(); await db.setMeta("driveWatch", w); return; }
    let r: Awaited<ReturnType<typeof changesSince>>;
    try { r = await changesSince(w.token); }
    catch (e) { if (e instanceof GoogleError && (e.auth || e.retryable)) throw e; w.token = await startToken(); all(); w.at = Date.now(); await db.setMeta("driveWatch", w); return; }
    const id = (path: string[]) => this.gcache[path.join("/")] ?? "\u0000";
    const coll = id(PATHS.collection), inbox = id(PATHS.inbox), plans = [id(PATHS.planCitrus), id(PATHS.plan)], rotas = [id(PATHS.rotas), id(PATHS.rotasOrange)];
    const myRev = await db.getMeta<string>("driveRev", "");
    const media: typeof r.changes = [];
    let appeared = false;
    for (const c of r.changes) {
      const ps = c.parents ?? [];
      if (!c.removed && folderAppeared(this.gcache, ps[0], c.name)) appeared = true; // a folder looked for and missing has been made (e.g. Citrus's hub/citrus)
      if (c.name === "shifts.json") w.shifts = true; // 2.4.5: Opus wrote your shifts again (or the file went: the look finds out)
      if (c.removed || !c.parents || c.trashed) { if (this.inbox.some((x) => x.sha === c.id) || this.inboxBad.some((x) => x.sha === c.id)) w.inbox = true; } // 2.14.3: a pack that waits here was taken or removed on another device
      if (c.removed || !c.parents) { media.push(c); continue; } // a deleted file has no parents left to say where it was
      if (ps.includes(coll)) { if (c.name === "manifest.json" && (c.props?.rev ?? "?") !== myRev) w.collection = true; }
      else if (ps.includes(inbox)) w.inbox = true;
      else if (ps.some((p) => plans.includes(p))) { if (c.name === "plan.json") w.plan = true; if (c.name === "outbox.json") w.outbox = true; }
      else if (ps.some((p) => rotas.includes(p))) w.rota = true;
      if (this.driveIndex && (ps.includes(this.driveIndex.media) || this.driveIndex.files[c.name ?? ""]?.id === c.id || this.driveIndex.bundles?.[c.id])) media.push(c);
    }
    if (this.driveIndex?.complete && media.length && applyMediaChanges(this.driveIndex, media)) { await db.setMeta("driveMedia", this.driveIndex); this.mediaVersion++; }
    if (appeared) { w.plan = true; w.rota = true; w.shifts = true; w.outbox = true; await db.setMeta("gcache", this.gcache); }
    if (coll === "\u0000") w.collection = true; // folders not known on this device yet: look the slow way
    w.token = r.token; w.at = Date.now(); await db.setMeta("driveWatch", { ...w });
    if (r.more) w.at = 0; // more pages waiting: the next caller reads on
  }
  /** Bring the rota, Citrus's plan and the media index up to date, write status.json, then the media work in the background. */
  async googleRefresh(reason = "auto"): Promise<void> {
    if (reason === "manual" && !(await this.renewOnTap())) { if (savedToken()) this.needTap(); return; }
    if (!tokenValid()) { if (savedToken()) this.needTap(); return; }
    if (this.driveBusy) { this.driveAgain = true; return; } this.driveBusy = true; this.driveAgain = false;
    try {
      await this.mediaReady;
      const g = this.settings.google; const progress = (m: string) => this.setGoogle("working", m); const today = this.isoToday();
      if (!Object.keys(this.gcache).length) this.gcache = await db.getMeta<Record<string, string>>("gcache", {});
      // "more": the media pump carrying on — the rest was done moments ago.
      if (reason !== "more") {
        const w = await this.driveWatch();
        await this.googleCleanup();
        // The rota: schedule files this device hasn't read, in My Apps/Rotas (Citrus) and Citrus Maxima/Rotas (Orange) — when they changed, once a day, or on a tap.
        if (g.shiftDays && (w.rota || this.rotaCheckedOn !== today || reason === "manual" || reason === "connect")) {
          w.rota = false;
          try {
            const { files, seen } = await newRotaFiles(this.rotaSeen, this.gcache); let found = 0;
            for (const f of files) {
              try { const b = await downloadBytes(f); if (!b) continue; const r = await rotaFromXlsx(b, g.rotaName || "Amro", today); if (r.month) { this.rota = { ...this.rota, [r.month]: r.days }; found++; } } catch { /* not a schedule, or not one with your row */ }
            }
            this.rotaSeen = seen; this.rotaCheckedOn = today; await db.setMeta("rotaSeen", { seen, on: today });
            if (found) { await this.saveSettings({ google: { ...this.settings.google, rota: this.rota } }); this.log(true, `Rota: ${found} month${found === 1 ? "" : "s"} read from Drive`, 0); }
          } catch (e: any) { w.rota = true; this.log(false, `Rotas folder: ${e?.message ?? e}`, 0); if (e instanceof GoogleError && e.auth) { this.needTap(); return; } }
        }
        // 2.4.5: Opus's own list of your shifts (swaps and overtime included) — read when Opus wrote a new one, once a day, or on a tap.
        // A file that is gone clears it (the plan and the schedule files stand in); a look that failed, or a file that can't be read, keeps what was read before.
        if (g.shiftDays && (w.shifts || this.shiftsCheckedOn !== today || reason === "manual" || reason === "connect")) {
          w.shifts = false;
          try {
            const had = !!this.shifts; const r = await readShifts();
            if (r.shifts || !r.file) this.shifts = r.shifts; else this.log(false, "Opus shifts: the file on Drive couldn't be read, keeping the shifts read before", 0);
            this.shiftsCheckedOn = today; await db.setMeta("opusShifts", { shifts: this.shifts, on: today });
            if (this.shifts && !had) this.log(true, `Shifts: ${Object.keys(this.shifts.days).length} days read from Opus`, 0);
          }
          catch (e: any) { w.shifts = true; this.log(false, `Opus shifts: ${e?.message ?? e}`, 0); if (e instanceof GoogleError && e.auth) { this.needTap(); return; } }
        }
        // Citrus's plan: its blocks for Yuzu and the shift of each of the next 10 days (swaps included) — read when Citrus wrote a new one.
        if (w.plan || !this.plan || reason === "manual" || reason === "connect") { w.plan = false; try { const plan = await readPlan(this.gcache); if (plan) { this.plan = plan; this.planAt = Date.now(); await db.setMeta("plan", { plan, at: this.planAt }); } } catch { w.plan = true; } }
        // 2.9: what he typed in Citrus for Yuzu (its outbox.json): read when Citrus wrote it again, and on a sync he asked for
        if (w.outbox || reason === "manual" || reason === "connect") { w.outbox = false; try { const file = await readOutbox(this.gcache); if (file) await this.takeOutbox(parseOutboxFile(file), true); } catch { w.outbox = true; } }
        this.rebuildShiftWeights();
        await db.setMeta("gcache", this.gcache);
        await this.writeHubStatus(reason === "connect" || reason === "manual");
      }
      if (g.driveMedia) {
        const drive = new DriveMedia(this.gcache);
        let idx = this.driveIndex ?? (await db.getMeta<DriveIndex | null>("driveMedia", null));
        if (idx && !idx.bundles) idx.bundles = {};
        if (!idx?.media) { idx = await drive.ensure(idx); if (!this.watch.token) await this.driveWatch(0); } // the feed starts before the listing, so nothing slips between
        if (!idx.complete) { idx = await drive.list(idx, 20000, progress); }
        this.driveIndex = idx; await db.setMeta("driveMedia", idx); await db.setMeta("gcache", this.gcache);
        if (!idx.complete) { this.scheduleDrive(500); this.setGoogle("working", `Reading Drive: ${Object.keys(idx.files).length.toLocaleString()} files so far`); return; }
        const left = await drive.readHeaders(idx, 20000);
        if (left) { await db.setMeta("driveMedia", idx); this.mediaVersion++; this.scheduleDrive(300); this.setGoogle("working", `Reading Drive: ${left.toLocaleString()} bundles to look into`); return; }
        const r = await this.driveWork(drive, progress);
        if (r.more) { this.scheduleDrive(200); return; }
      }
      this.releaseWake();
      const n = this.driveIndex ? Object.keys(this.driveIndex.files).length : 0; const months = Object.keys(this.rota).length;
      this.setGoogle("ok", `${this.googleEmail() || "Connected"} · ${n.toLocaleString()} media files on Drive${months ? ` · rota for ${months} month${months === 1 ? "" : "s"}` : ""}${this.shifts ? " · shifts from Opus" : ""}${this.plan ? " · Citrus plan read" : ""}`);
    } catch (e: any) {
      const at = this.mediaProgress();
      if (e instanceof GoogleError && e.auth) { this.setGoogle("error", at ? `Paused at ${at} — signed out of Google: tap Sign in at the top to carry on` : "Signed out of Google: tap Sign in at the top"); }
      else if (e instanceof GoogleError && e.retryable) { this.setGoogle("error", `${e.message.replace(/ Nothing is lost.*$|;.*$/, "")}${at ? ` — paused at ${at}` : ""} — carrying on in a minute`); this.scheduleDrive(60000); }
      else this.setGoogle("error", e?.message ?? String(e));
      this.log(false, `Google: ${e?.message ?? e}${at ? ` (media: ${at})` : ""}`, 0);
      this.releaseWake();
    }
    finally { this.driveBusy = false; if (this.driveAgain) { this.driveAgain = false; this.scheduleDrive(1000); } }
  }
  /** Once per device: the hourly backup the short-lived bridge build wrote (My Apps/hub/yuzu/state.json) is stale — bin it. */
  private async googleCleanup() {
    if (await db.getMeta<boolean>("gcleaned1", false)) return;
    try { await trashStale(this.gcache); } catch { return; /* next time */ }
    await db.setMeta("gcleaned1", true);
  }
  private scheduleDrive(ms: number) { if (this.driveTimer) clearTimeout(this.driveTimer); this.driveTimer = setTimeout(() => { this.driveTimer = null; this.googleRefresh("more").catch(() => {}); }, ms); }
  isoToday(d = new Date()) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
  /** The shift code on a date from Citrus's plan, then the rota files (what stands in for a day Opus doesn't cover). undefined when neither covers the day. */
  private codeOn(iso: string): { code: string; night?: boolean } | undefined {
    const day = this.plan?.days?.[iso];
    if (day && "shift" in day) return day.shift ? { code: String(day.shift.code ?? ""), night: !!day.shift.overnight } : { code: "" };
    const days = this.rota[iso.slice(0, 7)]; if (!days) return undefined;
    return { code: days[String(Number(iso.slice(8)))] ?? "" };
  }
  /** 2.4.5: what is known of a date, best source first: Opus's shifts.json (swaps and overtime), then Citrus's plan, then the rota files. null when nothing covers it. */
  private dayFacts(iso: string): ShiftFacts | null {
    const o = opusDay(this.shifts, iso); if (o) return opusFacts(o);
    const c = this.codeOn(iso); if (!c) return null;
    const info = shiftInfo(c.code);
    return { code: info.code, kind: c.night ? "night" : info.kind, label: info.label, hours: info.hours, start: info.start };
  }
  /** Your shift on a date (null when nothing covers it): kind, label, hours, and whether you're coming off a night. */
  shiftOn(iso: string): { code: string; kind: string; label: string; hours: string; afterNight: boolean; start?: number; overtime?: boolean } | null {
    const f = this.dayFacts(iso); if (!f) return null;
    const prev = new Date(iso + "T12:00:00"); prev.setDate(prev.getDate() - 1);
    const afterNight = this.dayFacts(this.isoToday(prev))?.kind === "night";
    return { ...f, afterNight };
  }
  /** Fit of a day for study, as the hub names it: free · before (a shift) · early · postnight · tough. */
  slotOn(iso: string): string {
    const s = this.shiftOn(iso); if (!s) { const w = this.shiftWeights[iso]; return w === undefined ? "free" : w < 1 ? "postnight" : "free"; }
    if (s.kind === "off" || s.kind === "leave") return s.afterNight ? "postnight" : "free";
    if (s.afterNight && s.kind === "night") return "tough"; if (s.afterNight) return "postnight"; if (s.kind === "night") return "before";
    return s.start !== undefined && s.start <= 8 ? "early" : "before";
  }
  /** Day weights for the balancer from the shifts (Citrus's plan, else the rota files): a night and the morning after at half, between two nights a quarter. */
  private rebuildShiftWeights() {
    const w: Record<string, number> = {};
    const d = new Date(); d.setDate(d.getDate() - 1);
    for (let i = 0; i < 45; i++) { const iso = this.isoToday(d); const s = this.shiftOn(iso); if (s) { if (s.kind === "night" && s.afterNight) w[iso] = 0.25; else if (s.kind === "night" || s.afterNight) w[iso] = Math.min(w[iso] ?? 1, 0.5); } d.setDate(d.getDate() + 1); }
    this.shiftWeights = w; this.dueByDay = null;
  }
  /** Yuzu's status.json for the scheduler (the hub contract): written when its content changed, at most every 5 min unless forced. */
  hubStatus(): HubStatus {
    const now = Date.now(); const today = this.isoToday(); const st = this.stats(now); const q = this.queue("", now, "decks", "all"); const due = q.length;
    const todayRevs = this.reviews.filter((r) => r.ts >= this.dayStart(now)); const minutes = Math.round(todayRevs.reduce((a, r) => a + Math.min(r.durationMs ?? 0, 120000), 0) / 60000);
    const planMin = (() => { try { return Number(localStorage.getItem("yuzu-plan-min") ?? 25) || 25; } catch { return 25; } })();
    const rs = this.reviews.slice(-200).map((r) => r.durationMs).filter((d) => d > 500 && d < 120000).sort((a, b) => a - b); const secs = rs.length >= 10 ? rs[Math.floor(rs.length / 2)] / 1000 : 9; const needMin = Math.max(5, Math.min(90, Math.round((due * secs) / 60 / 5) * 5));
    // the week Fri → Thu, as Orange and Citrus count it
    const d0 = new Date(); const back = (d0.getDay() + 2) % 7; d0.setDate(d0.getDate() - back); const days = [] as HubStatus["week"] extends infer W ? W extends { days: infer D } ? D : never : never;
    const byDay = new Map<string, number>(); for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts > now - 9 * DAY; i--) { const k = this.isoToday(new Date(this.reviews[i].ts)); byDay.set(k, (byDay.get(k) ?? 0) + 1); }
    for (let i = 0; i < 7; i++) { const iso = this.isoToday(d0); const s = this.shiftOn(iso); (days as any[]).push({ date: iso, shift: s?.code ?? "", studied: (byDay.get(iso) ?? 0) >= 10, planned: iso >= today && (this.shiftWeights[iso] ?? 1) > 0.3, slot: this.slotOn(iso) }); d0.setDate(d0.getDate() + 1); }
    const done = (days as any[]).filter((x) => x.studied).length; const target = 7 - (this.settings.restDays ?? 1);
    const asks = (days as any[]).filter((x) => x.date >= today && !x.studied && x.planned).map((x) => ({ date: x.date, title: `Yuzu: ${x.date === today ? `${due.toLocaleString()} cards` : "cards"}`, minutes: x.date === today ? needMin : Math.max(10, Math.min(60, planMin)), slot: x.slot }));
    const pending: string[] = []; for (const d of this.settings.deadlines ?? []) { if (d.date < today) continue; const e = this.examStatus(d, now); if (!e.onTrack) pending.push(`${d.name} ${examWhen(e.daysLeft)}: ${e.tooLate ? `too late for the ${e.unseen} new cards, review the weakest 30` : `needs ${e.needPerDay} new cards a day, gets about ${e.share}${this.settings.newPerDay >= Store.NO_LIMIT ? " a day at your pace" : ` of the ${this.settings.newPerDay} a day`}`}`); } const imp = this.improveList().length; if (imp) pending.push(`${imp} cards marked for Claude to improve`); const offer = this.countBeyond(this.settings.retireAskYears ?? 5); if (offer) pending.push(`${offer} cards ready to retire as mastered`); if (this.hasUnsynced()) pending.push("Unsynced changes");
    const streak = st.streak ?? 0; let ok = 0, all = 0; for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts > now - 30 * DAY; i--) { const r = this.reviews[i]; if (r.state === "review") { all++; if (r.rating > 1) ok++; } }
    const summary = due === 0 ? `All caught up: nothing due${todayRevs.length ? `, ${todayRevs.length} reviews done today` : ""}.` : `${due.toLocaleString()} cards due (about ${needMin} min); ${todayRevs.length} done today${streak ? `; ${streak}-day streak` : ""}.`;
    // ---- contract v2 (Citrus HUB.md): numbers Citrus keeps as history, live progress, proposals that wait for a tap, deep links
    const base = typeof location !== "undefined" ? location.origin + location.pathname : "https://yuzu.citrusgrove.dev/";
    const metrics: HubMetric[] = [
      { key: "cards-due", label: "Cards due", value: due, goal: 0, unit: "cards", date: today },
      { key: "reviews", label: "Reviews today", value: todayRevs.length, goal: this.settings.dailyGoal, unit: "reviews", date: today },
      { key: "minutes", label: "Minutes studied", value: minutes, unit: "min", date: today },
      { key: "new-cards", label: "New cards today", value: todayRevs.filter((r) => r.state === "new").length, ...(this.settings.newPerDay >= Store.NO_LIMIT ? {} : { goal: this.settings.newPerDay }), unit: "cards", date: today },
      ...(all >= 20 ? [{ key: "retention", label: "Recall (30 days)", value: Math.round((ok / all) * 100), goal: Math.round(this.settings.scheduler.desiredRetention * 100), unit: "%", date: today }] : []),
    ];
    const progress: HubProgress[] = (this.settings.deadlines ?? []).filter((d) => d.date >= today).slice(0, 6).map((d) => ({ key: "exam-" + d.id, label: `${d.name} introduced`, pct: Math.round(this.examStatus(d, now).coverage * 100), date: today }));
    const week = (() => { const t = new Date(now); const onejan = new Date(t.getFullYear(), 0, 1); return `${t.getFullYear()}w${Math.ceil(((t.getTime() - onejan.getTime()) / DAY + onejan.getDay() + 1) / 7)}`; })();
    const inbox: HubProposal[] = [];
    const leeches = [...this.cards.values()].filter((c) => !c.suspended && c.lapses >= this.settings.leechThreshold).length;
    if (leeches >= 5) inbox.push({ id: `leeches-${week}`, type: "task", title: `Yuzu: sort out ${leeches} leech cards`, text: "Cards you keep forgetting: send them to Claude to rewrite, or suspend them.", minutes: 10, pri: 2, url: base + "?do=leeches", expires: this.isoToday(new Date(now + 7 * DAY)) });
    for (const d of this.settings.deadlines ?? []) { if (d.date < today) continue; const e = this.examStatus(d, now); if (!e.onTrack) inbox.push({ id: `exam-${d.id}-${week}`, type: "task", title: e.tooLate ? `Yuzu: ${d.name} is ${examWhen(e.daysLeft)}: review the weakest 30` : `Yuzu: ${d.name} needs ${e.needPerDay} new cards a day`, text: e.tooLate ? `${e.unseen} cards are still new: too late to start them, so go over what you'd forget.` : `It gets about ${e.share}${this.settings.newPerDay >= Store.NO_LIMIT ? " new cards a day at your pace" : ` of your ${this.settings.newPerDay} new cards a day`} (they are shared across your decks); at that pace the last come in ${e.finishOn ? `on ${fmtDate(new Date(e.finishOn + "T12:00:00"))}` : "more than a year from now"}.`, minutes: 5, pri: 1, url: base + "?do=exam", expires: this.isoToday(new Date(now + 7 * DAY)) }); }
    // 2.8: each action carries its own link (they all pointed at the start page, so Review and Drill from the hub only opened Yuzu)
    const actions: HubAction[] = [
      { id: "review", label: due ? `Review ${due.toLocaleString()} cards` : "Study", url: base + "?do=review", icon: "card", minutes: needMin },
      { id: "drill", label: "Mixed drill (30 cards)", url: base + "?do=drill", icon: "play", minutes: 10 },
      { id: "capture", label: "Capture for Yuzu", url: base + "?do=capture", icon: "note", minutes: 1 },
      { id: "add", label: "Write a card", url: base + "?do=add", icon: "write", minutes: 2 },
      ...((this.settings.deadlines ?? []).some((d) => d.date >= today) ? [{ id: "exam", label: "Exam: weakest 30", url: base + "?do=exam", icon: "star", minutes: 10 }] : []),
    ];
    return {
      contract: 2, metrics, progress, inbox: inbox.slice(0, 25), actions: actions.slice(0, 6),
      app: "yuzu", title: "Yuzu", icon: "card", color: "#f2d34b", url: typeof location !== "undefined" ? location.origin + location.pathname : "", version: (typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev"), device: this.settings.deviceName || "device", updatedAt: new Date(now).toISOString(), drive: { byTag: true }, summary,
      ...(this.settings.citrusPlans ? { estimatedMinutes: needMin } : {}), due, ...(this.settings.showStreak ? { streak } : {}), nextDue: due ? "now" : "",
      today: { date: today, done: todayRevs.length >= Math.min(this.settings.dailyGoal, Math.max(10, due + todayRevs.length)), items: todayRevs.length ? [{ title: "Reviews", minutes, cards: todayRevs.length }] : [] },
      week: { start: (days as any[])[0].date, end: (days as any[])[6].date, done, target, need: Math.max(0, target - done), days: days as any },
      next: due && this.settings.citrusPlans ? { title: `Yuzu: ${due.toLocaleString()} cards`, minutes: needMin } : null,
      asks: this.settings.citrusPlans ? asks : [], pending,
      extra: { due, minutesNeeded: needMin, overdue: this.overdueCount(), newPerDay: this.settings.newPerDay, noLimits: this.settings.newPerDay >= Store.NO_LIMIT, goal: this.settings.dailyGoal, reviewedToday: todayRevs.length, totalCards: this.cards.size, streak, knownNow: Math.round(this.knowledgeNow(now).known), retention30: all ? Math.round((ok / all) * 100) : null, cards: this.cards.size, rota: Object.keys(this.rota).sort().slice(-1)[0] ?? null, outbox: outboxStatus(this.outboxTaken, base, now), opens: ["deck"], levels: this.levelProgress().map((p) => ({ deck: p.deck, title: p.title, lang: p.lang, current: p.current, line: p.line, lines: p.lines, started: p.started, finished: p.finished, levels: p.levels })), months: this.monthTotals(), exams: (this.settings.deadlines ?? []).filter((d) => d.date >= today).map((d) => { const e = this.examStatus(d, now); return { name: d.name, date: d.date, daysLeft: e.daysLeft, needNewPerDay: e.needPerDay, covered: Math.round(e.coverage * 100), predictedRecall: e.predicted === null ? null : Math.round(e.predicted * 100), onTrack: e.onTrack }; }) },
    };
  }
  /**
   * Tell Citrus how Yuzu stands (My Apps/hub/yuzu/status.json). Every device writes the same file, so (hub contract, "Two phones"):
   * only a device that has synced this session writes (one that just woke up hasn't pulled the other's reviews); a change inside the
   * 5-minute gap is written when the gap ends; when another device wrote the file since, this one writes again, unless that
   * device's numbers for today are ahead (it holds reviews not synced yet). A file binned on Drive is recreated (06-7, 06-8).
   */
  async writeHubStatus(force = false): Promise<boolean> {
    // One at a time: the sync, the refresh and a tap can ask together, and parallel first writes would each create a file.
    const run = this.statusQueue.then(() => this.writeHubStatusNow(force)); this.statusQueue = run.catch(() => false); return run;
  }
  private statusQueue: Promise<unknown> = Promise.resolve();
  private async writeHubStatusNow(force: boolean): Promise<boolean> {
    if (!tokenValid()) return false;
    try {
      if (force && this.syncConfigured() && !this.statusReady()) await this.sync("manual").catch(() => {});
      await idle(); // a few hundred ms on a big collection: not while the user is tapping
      const status = this.hubStatus(); const fp = statusFingerprint(status);
      try { localStorage.setItem("citrus.status.yuzu", JSON.stringify(status)); } catch { /* same-origin readers only */ }
      if (this.syncConfigured() && !this.statusReady()) return false;
      if (force && fp === this.lastStatusFp && Date.now() - this.lastStatusAt < 10000) return true; // the sync just before wrote it
      const GAP = 5 * 60000; const now = Date.now();
      if (!force) {
        if (fp === this.lastStatusFp) { if (now - this.lastStatusLook < GAP) return false; } // nothing new here: look for another device's write at most every 5 min
        else if (now - this.lastStatusAt < GAP) { this.statusLater(GAP - (now - this.lastStatusAt)); return false; }
      }
      this.lastStatusLook = now;
      const cur = await readStatus(this.gcache, this.statusMark); const me = status.device;
      const mine = !cur.status || (cur.status.device === me && cur.status.updatedAt === this.statusWroteAt);
      if (cur.id && cur.status && mine) this.statusMark = cur.mark; // the file is still the one written here
      if (cur.id && !force && fp === this.lastStatusFp && mine) return false;
      const other = cur.status && !mine ? cur.status : null;
      if (other && other.today?.date === status.today.date && Number((other.extra as any)?.reviewedToday ?? 0) > Number((status.extra as any)?.reviewedToday ?? 0)) { this.statusMark = cur.mark; return false; } // that device is ahead: its next sync brings its reviews here
      await writeStatus(status, this.gcache, true); this.lastStatusFp = fp; this.lastStatusAt = Date.now(); this.statusWroteAt = status.updatedAt; this.statusMark = ""; await db.setMeta("gcache", this.gcache); return true;
    } catch (e: any) { this.log(false, `status.json: ${e?.message ?? e}`, 0); return false; }
  }
  /** Synced this session, and the last sync went through: this device's numbers include the other devices'. */
  private statusReady() { return this.syncedThisSession && this.syncStatus.state === "ok"; }
  private statusLater(ms: number) { if (this.statusTimer) return; this.statusTimer = setTimeout(() => { this.statusTimer = null; this.writeHubStatus(false).catch(() => {}); }, ms + 1000); }
  /**
   * Citrus's blocks for Yuzu on a date (today by default), from plan.json: the ones you accepted in Citrus (or did), else
   * its suggestions, marked as such. Blocks are Yuzu's when Citrus tagged them "yuzu" or their title says cards/reviews.
   */
  planToday(iso = this.isoToday()): { start: string; end: string; minutes: number; title: string; accepted: boolean }[] {
    const blocks = (this.plan?.blocks ?? []).filter((b) => b.date === iso && (String(b.app ?? "").toLowerCase() === "yuzu" || /yuzu|flash ?cards?|anki|\bcards?\b|reviews?/i.test(b.title ?? "")));
    const pick = (b: any) => ({ start: String(b.start ?? ""), end: String(b.end ?? ""), minutes: Number(b.minutes) || 0, title: String(b.title ?? "Yuzu"), accepted: b.status === "accepted" || b.status === "done" });
    const acc = blocks.filter((b) => b.status === "accepted" || b.status === "done");
    return (acc.length ? acc : blocks).map(pick).sort((x, y) => (x.start < y.start ? -1 : 1));
  }
  /** What Drive still lacks from here, and what the cards here still lack from Drive. */
  driveState() {
    const idx = this.driveIndex; if (!idx || !this.mediaLoaded) return null;
    const refs = this.mediaRefs(); let up = 0, down = 0, downBytes = 0, here = 0;
    for (const name of this.media.keys()) { if (name.startsWith("pack-")) continue; here++; if (!idx.files[name]) up++; }
    for (const r of refs) if (!this.media.has(r)) { const f = idx.files[r]; if (f) { down++; downBytes += f.s; } }
    return { onDrive: Object.keys(idx.files).length, here, toUpload: up, toDownload: down, downBytes, complete: idx.complete, bundles: Object.keys(idx.bundles ?? {}).length };
  }
  /** Back in the app (or back online) with media still to move: carry on (a phone pauses pages in the background). */
  private resumeMedia() { const st = this.settings.google?.driveMedia && tokenValid() ? this.driveState() : null; if (st && (st.toUpload || st.toDownload) && !this.driveBusy) this.scheduleDrive(1500); }
  /** "12,340 of 47,210 files" while media is going up (counted over this device's whole library, so it never starts over). */
  private mediaProgress(): string { const st = this.driveIndex && this.driveState(); if (!st || !st.toUpload) return ""; return `${(st.here - st.toUpload).toLocaleString()} of ${st.here.toLocaleString()} files on Drive`; }
  // While media is going up or down the screen is kept on (a phone that sleeps stops the page), and let go when it's done.
  private wake: any = null;
  private async holdWake() { try { if (this.wake || typeof navigator === "undefined" || !(navigator as any).wakeLock || document.visibilityState !== "visible") return; this.wake = await (navigator as any).wakeLock.request("screen"); this.wake.addEventListener?.("release", () => { this.wake = null; }); } catch { this.wake = null; } }
  private releaseWake() { try { this.wake?.release?.(); } catch { /* fine */ } this.wake = null; }
  /**
   * One bounded round (~40 s): media Drive lacks goes up in bundles (this device as the master copy), then what the cards
   * here lack comes down. The index is saved after every bundle, so a round cut off anywhere loses at most one bundle.
   */
  private async driveWork(drive: DriveMedia, progress: (m: string) => void): Promise<{ more: boolean }> {
    const idx = this.driveIndex!; const t0 = Date.now(); let n = 0;
    const dir = await this.ankiFolder();
    const local: string[] = []; for (const name of this.media.keys()) if (!idx.files[name] && !name.startsWith("pack-")) local.push(name);
    const fromDir: string[] = []; if (dir) for (const r of this.mediaRefs()) if (!idx.files[r] && !this.media.has(r)) fromDir.push(r);
    const getBlob = async (name: string): Promise<Blob | null> => { const b = this.media.get(name); if (b) return b; if (!dir) return null; try { return await (await dir.getFileHandle(name)).getFile(); } catch { return null; } };
    const queue = [...local, ...fromDir]; let stop: unknown = null; let lastSave = 0;
    if (queue.length) this.holdWake();
    const say = () => { const at = this.mediaProgress(); if (at) progress(`Sending media to Drive: ${at}`); };
    // Up to three bundles in flight; each is made of files read just before it goes. A few new files make one bundle, not one each.
    const queued = queue.length > BUNDLE_FILES || local.reduce((a, n) => a + (this.media.get(n)?.size ?? 0), 0) > BUNDLE_BYTES || fromDir.length > 0 && queue.length > 50;
    await Promise.all(Array.from({ length: queued ? 3 : 1 }, async () => {
      while (queue.length && !stop && Date.now() - t0 < 40000) {
        const items: { name: string; blob: Blob }[] = []; let bytes = 0;
        while (queue.length && items.length < BUNDLE_FILES && bytes < BUNDLE_BYTES) {
          const name = queue.shift()!; const blob = await getBlob(name); if (!blob) continue;
          if (blob.size > LOOSE_ABOVE) { if (items.length) { queue.unshift(name); break; } items.push({ name, blob }); break; } // a big file goes on its own
          items.push({ name, blob }); bytes += blob.size;
        }
        if (!items.length) continue;
        try { await drive.uploadBundle(idx, items); n += items.length; }
        catch (e: any) { queue.unshift(...items.map((i) => i.name)); if (e instanceof GoogleError && (e.auth || e.retryable)) { stop = e; break; } this.log(false, `Drive upload (${items.length} files): ${e?.message ?? e}`, 0); stop = e; break; }
        if (Date.now() - lastSave > 2000 || !queue.length) { lastSave = Date.now(); await db.setMeta("driveMedia", idx); }
        say();
      }
    }));
    await db.setMeta("driveMedia", idx);
    if (n) this.log(true, `${n.toLocaleString()} media files sent to Drive${this.mediaProgress() ? ` (${this.mediaProgress()})` : ""}`, Date.now() - t0);
    if (stop) throw stop;
    if (queue.length) return { more: true };
    // Down: what the cards here use that this device lacks — whole bundles where most of one is wanted.
    const refs = this.mediaRefs(); const want: [string, DriveIndex["files"][string]][] = [];
    for (const r of refs) if (!this.media.has(r)) { const f = idx.files[r]; if (f?.id) want.push([r, f]); }
    if (!want.length) return { more: false };
    this.holdWake();
    let got = 0, bytes = 0; const saved: { name: string; blob: Blob }[] = []; const flush = async () => { if (!saved.length) return; const b = saved.splice(0); await db.putMany("media", b); this.dropMediaUrls(); this.mediaVersion++; progress(`From Drive: ${got.toLocaleString()} of ${want.length.toLocaleString()} files`); this.uiBump(); };
    let stopDl: unknown = null;
    try {
      await drive.fetchMany(want, async (name, blob) => { this.media.set(name, blob); saved.push({ name, blob }); got++; bytes += blob.size; if (saved.length >= 200) await flush(); }, () => bytes >= 60 * 1048576 || Date.now() - t0 > 50000);
    } catch (e: any) { if (e instanceof GoogleError && (e.auth || e.retryable)) stopDl = e; }
    await flush();
    if (got) this.log(true, `${got.toLocaleString()} media files fetched from Drive`, Date.now() - t0);
    if (stopDl) throw stopDl;
    return { more: got > 0 && got < want.length };
  }
  /** A card shows a file this device lacks: fetch it from Drive right now (once, a ranged read from its bundle), then the card re-renders. */
  private driveFetchOne(name: string) {
    const f = this.driveIndex?.files[name]; if (!f?.id || !this.mediaLoaded || this.driveFetching.has(name) || !tokenValid()) return;
    this.driveFetching.add(name);
    new DriveMedia(this.gcache).fetchOne(f, name).then(async (blob) => { if (!blob) return; this.media.set(name, blob); await db.putMany("media", [{ name, blob }]); this.dropMediaUrls(); this.mediaVersion++; this.uiBump(); }).catch(() => {}).finally(() => this.driveFetching.delete(name));
  }

  // ---- sync ---------------------------------------------------------------
  hasUnsynced(): boolean { return this.dirty; }
  /** 2.1: Google's hour-long pass ran out, so nothing syncs until a tap. The header says so instead of "synced". */
  syncWaitsForTap(): boolean { return this.syncBackend() === "drive" && this.syncConfigured() && !!savedToken() && !tokenValid() && !keepsSignedIn(); }
  syncBackend(): "drive" | "github" { return this.settings.sync.backend === "drive" ? "drive" : "github"; }
  syncConfigured(): boolean { const s = this.settings.sync; return this.syncBackend() === "drive" ? !!savedToken() : !!(s.owner && s.repo && s.token); }
  scheduleSync(delay = 8000) {
    if (!this.syncConfigured() || !this.settings.sync.auto) return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    // 2.1: an import in progress is left alone; the sync follows once it has finished, with the whole import in one go.
    this.syncTimer = setTimeout(() => { this.syncTimer = null; if (isBusy()) { whenIdle(() => this.scheduleSync(4000)); return; } this.sync("auto").catch(() => {}); }, delay);
  }
  private againAfter(reason: string) { if (reason === "manual" || !this.syncAgain) this.syncAgain = reason === "manual" ? "manual" : "auto"; }
  private setSync(state: SyncStatus["state"], message: string) { this.syncStatus = { state, message, at: Date.now() }; this.uiBump(); }
  /**
   * 2.3: one cheap look at what the other devices left, for the question before a study session (behind.ts decides when to look).
   * GitHub: the manifest file alone, one request. Drive: the changes feed this device reads anyway, one request, kept for the
   * sync that follows; only when the feed says the collection moved (or cannot tell), the folder listing and the manifest too.
   * `seen`: the manifest time this device's last sync ended on. "same": nothing new as far as the feed knows. Null: nothing there yet.
   */
  async peekRemote(signal?: AbortSignal): Promise<{ updatedAt: number; device?: string; seen: number; newer?: boolean } | "same" | null> {
    const r = await this.peekRemote0(signal);
    // 2.4: a look that meets a newer Yuzu's data says so (`newer`), and the store remembers it; it is not "behind".
    if (r && r !== "same") { const newer = await this.sawFormat(r); if (newer) { if (this.syncStatus.state !== "syncing") this.setSync("error", NEWER_YUZU); return { updatedAt: r.updatedAt, device: r.device, seen: r.seen, newer: true }; } }
    return r;
  }
  private async peekRemote0(signal?: AbortSignal): Promise<{ updatedAt: number; device?: string; seen: number; format?: number } | "same" | null> {
    const seen = await db.getMeta<number>("syncSeenAt", 0);
    if (this.syncBackend() === "drive") {
      if (!Object.keys(this.gcache).length) this.gcache = await db.getMeta<Record<string, string>>("gcache", {});
      if (!seen || !this.gcache[PATHS.collection.join("/")]) return "same"; // never synced here: the first sync is not this question's business (and no folder is made for a look)
      const w = await this.driveWatch(4000); if (!w.collection) return "same";
      const m = await new DriveSync(this.gcache, this.settings.deviceName || "device", this.manifestMemo).pullManifest(); return m ? { updatedAt: m.updatedAt, device: m.device, seen, format: formatOf(m) } : null;
    }
    const s = this.settings.sync; const m = await new GitHubSync({ owner: s.owner, repo: s.repo, token: s.token }).peekManifest(signal); return m ? { ...m, seen } : null;
  }

  private pausedUntil = 0; private manifestMemo: { rev?: string; m?: any } = {};
  private pulledAway = new Map<string, Card[]>();
  /** Deletions another device made, applied to memory: a note (with its cards) or a card goes when it was not changed after the deletion.
   *  2.2: one that an "Undo import" removed there stays here when its cards were studied here meanwhile (the other device could not
   *  know): it gets a fresh stamp, so it wins over that deletion everywhere. Returns what to delete and what to save. */
  private takePulledDeletions(got: Record<string, number>): { dn: string[]; dc: string[]; keptN: Note[]; keptC: Card[] } {
    const dn: string[] = [], dc: string[] = [], keptN: Note[] = [], keptC: Card[] = []; let byNote: Map<string, Card[]> | null = null;
    const studied = (c: Card) => c.state !== "new" || c.reps > 0; const undone = (k: string, t: number) => (got[UNDONE + k] ?? -1) >= t;
    for (const [k, t] of Object.entries(got)) {
      if (k.startsWith("n:")) {
        const id = k.slice(2); const n = this.notes.get(id); if (!n || n.modified > t) continue; byNote ??= this.cardsByNote(); const cs = byNote.get(id) ?? [];
        if (undone(k, t) && cs.some(studied)) { const at = Math.max(stamp(), t + 1); const m = { ...n, modified: at }; this.notes.set(id, m); keptN.push(m); continue; /* (its cards carry no deletion of their own: they follow the note) */ }
        { const studied = cs.filter((c) => (c.mod ?? c.lastReview) > t); if (studied.length) this.pulledAway.set(id, studied); }
        this.notes.delete(id); dn.push(id); for (const c of cs) { this.cards.delete(c.id); dc.push(c.id); }
      } else if (k.startsWith("c:")) {
        const id = k.slice(2); const c = this.cards.get(id); if (!c || (c.mod ?? c.lastReview) > t) continue;
        if (undone(k, t) && studied(c)) { const x = { ...c, mod: Math.max(stamp(), t + 1) }; this.cards.set(id, x); keptC.push(x); continue; }
        this.cards.delete(id); dc.push(id);
      }
    }
    return { dn, dc, keptN, keptC };
  }
  /** One sync at a time even with several tabs open (Web Locks), then the real work. */
  async sync(reason = "manual"): Promise<void> {
    // 2.18: never from a half-loaded library. A press waits for the load; the automatic ones follow by themselves once it is in.
    if (!this.loaded) { if (reason !== "manual") return; await this.whenLoaded(); }
    // 2.2: while an import is being recorded for "Undo import" no sync runs (what it pulls is not the import's work); it follows right after
    if (this.recDepth) { this.syncAfterRec = true; if (reason === "manual") this.setSync(this.syncStatus.state === "off" ? "off" : "idle", "Sync follows as soon as the import has finished"); return; }
    if (reason !== "manual" && Date.now() < this.pausedUntil) return; // waiting out a rate limit
    // A tap (Sync now, pull to sync, the coach) is the only moment a lapsed Google sign-in can renew on a phone.
    if (reason === "manual" && savedToken() && !tokenValid()) { if (await this.renewOnTap()) this.googleRefresh("tap").catch(() => {}); }
    const locks = (typeof navigator !== "undefined" ? (navigator as any).locks : null) as LockManager | null;
    if (!locks) await this.syncNow(reason);
    else await locks.request("yuzu-sync", { ifAvailable: true }, async (lock) => { if (!lock) { this.againAfter(reason); return; } await this.syncNow(reason); });
    // Pulled down / Sync now: Citrus's plan, the rota and the media come along (the same look at Drive's changes, so it costs nothing when nothing moved).
    if (reason === "manual" && this.syncBackend() === "drive" && tokenValid()) this.googleRefresh("pull").catch(() => {});
  }
  private async syncNow(reason: string): Promise<void> {
    if (!this.syncConfigured()) { this.setSync("off", "Not set up"); return; }
    await this.mediaReady;
    if (this.syncStatus.state === "syncing") { this.againAfter(reason); return; }
    if (typeof navigator !== "undefined" && !navigator.onLine) { this.setSync("error", "Offline — will sync when back online"); return; }
    const drive = this.syncBackend() === "drive";
    if (drive && !tokenValid() && !(await renewSilently())) { if (reason !== "manual" && savedToken()) this.needTap(); this.setSync(reason === "manual" ? "error" : "idle", this.dirty ? "Waiting for a tap: press Sync now (or pull down on Today) — changes are kept" : "Waiting for a tap: press Sync now (or pull down on Today)"); return; }
    if (drive && !Object.keys(this.gcache).length) this.gcache = await db.getMeta<Record<string, string>>("gcache", {});
    const cfg: SyncConfig = { owner: this.settings.sync.owner, repo: this.settings.sync.repo, token: this.settings.sync.token };
    const gh: GitHubSync | DriveSync = drive ? new DriveSync(this.gcache, this.settings.deviceName || "device", this.manifestMemo) : new GitHubSync(cfg);
    gh.writer = await this.deviceId();
    const t0 = Date.now();
    // 2.4: the data there was last seen written by a newer Yuzu. Nothing is sent, merged or deleted until this device is updated.
    // One look at the manifest alone (no lock, no inbox work): a tap looks at once, a sync that runs by itself at most every half hour.
    if (this.newerYuzu) {
      if (reason !== "manual" && Date.now() - this.newerYuzu.at < 30 * 60000) { this.setSync("error", NEWER_YUZU); return; }
      let still = true; try { still = await this.sawFormat(await gh.pullManifest()); } catch { /* could not look: it stands */ }
      if (still) { this.setSync("error", NEWER_YUZU); return; }
    }
    this.setSync("syncing", "Syncing…");
    // A lock this device left on Drive (its token was rejected mid-sync, or the page was killed): released first, so the other devices aren't kept waiting.
    let staleLock = false;
    if (drive && (await db.getMeta<boolean>("driveLockMine", false))) { try { await (gh as DriveSync).releaseOwnLock(this.settings.deviceName || "device", await this.deviceId()); } catch { staleLock = true; /* next time */ } }
    await this.flushInboxDeletes(gh, drive);
    let lastBump = 0;
    const progress = (m: string) => { if (this.syncStatus.state !== "syncing") return; this.syncStatus = { ...this.syncStatus, message: m }; const t = Date.now(); if (t - lastBump > 250) { lastBump = t; this.uiBump(); } };
    try {
      let summary = ""; let pulledNotes = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const known = await db.getMeta<Record<string, string>>("syncKnown", {});
        // Fast path: nothing changed here and the repository is exactly what we last saw → a couple of requests, no lock.
        const lastSeen = await db.getMeta<number>("syncSeenAt", 0);
        // Drive: the changes feed says whether another device synced or a pack landed in the inbox (one request, shared with the refresh).
        // (a look this device's last sync already used is never trusted again: another device may have pushed since)
        const w = drive ? await this.driveWatch(reason === "manual" || this.watchSyncAt === this.watch.at ? 0 : 4000) : null; const wasColl = w?.collection ?? true, wasInbox = w?.inbox ?? true;
        if (w) this.watchSyncAt = w.at;
        if (w) { w.collection = false; w.inbox = false; }
        if (!this.dirty && attempt === 0) {
          if (!this.shardCache.size) { const saved = await db.getMeta<[string, { fp: string; hash: string }][]>("shardCache", []); for (const [k, v] of saved) this.shardCache.set(k, v); }
          // (a full look at least once a day all the same, in case the feed ever missed something)
          const trust = !!w && lastSeen > 0 && this.shardCache.size > 0 && Date.now() - (await db.getMeta<number>("driveFullAt", 0)) < DAY;
          if (trust && !wasColl) { if (wasInbox) await this.checkInbox(gh); summary = "Up to date"; break; }
          const peek = await gh.pullManifest();
          if (await this.sawFormat(peek)) throw new SyncError(NEWER_YUZU, "newer"); // 2.4
          if (peek && peek.updatedAt === lastSeen && this.shardCache.size) { if (drive) { await db.setMeta("driveRev", (gh as DriveSync).rev() ?? ""); await db.setMeta("driveFullAt", Date.now()); await (gh as DriveSync).tidyDupes(this.settings.deviceName || "device", await this.deviceId()).catch(() => 0); } if (!w || wasInbox || !trust) await this.checkInbox(gh); summary = "Up to date"; break; }
        }
        // One device at a time: take the lock first; if another device holds it, come back in a minute instead of colliding.
        const lock = await gh.acquireLock(this.settings.deviceName || "device", await this.deviceId());
        if (!lock.held) {
          if (w) { w.collection = wasColl; w.inbox = wasInbox; }
          const l = lock as { by?: string; at?: number; until?: number }; const wait = l.until ? Math.max(5000, Math.min(60000, l.until - Date.now() + 1500)) : 60000; this.scheduleSync(wait);
          const hm = (t: number) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
          throw new SyncError(l.at ? `${l.by} started a sync at ${hm(l.at)} and hasn't finished; trying again at ${hm(Date.now() + wait)}.` : `${l.by} is syncing right now; this device will retry at ${hm(Date.now() + wait)}.`, "busy");
        }
        if (drive) await db.setMeta("driveLockMine", true);
        // (the folder was listed for the lock moments ago: one metadata read says whether that listing still stands)
        const remote = drive ? await (gh as DriveSync).pullManifest({ fresh: false }) : await gh.pullManifest();
        // 2.4: written by a newer Yuzu: stop before anything is downloaded, merged, uploaded or deleted (the lock is given back below).
        if (await this.sawFormat(remote)) throw new SyncError(NEWER_YUZU, "newer");
        let pulledGone: Record<string, number> = {}; let pulledN = 0, pulledC = 0, pulledR = 0; let got: Awaited<ReturnType<GitHubSync["pullChanged"]>> | Awaited<ReturnType<DriveSync["pullChanged"]>> | null = null;
        if (remote) {
          got = await gh.pullChanged(remote, known, progress);
          progress("Merging");
          // Keep our clock ahead of everything the other devices stamped.
          let maxT = 0; for (const n of got.notes ?? []) if (n.modified > maxT) maxT = n.modified; for (const c of got.cards ?? []) if ((c.mod ?? 0) > maxT) maxT = c.mod ?? 0; for (const r of got.reviews ?? []) if (r.ts > maxT) maxT = r.ts;
          observe(maxT); observe((got.settings as any)?.updatedAt);
          if (got.notetypes) { for (const nt of got.notetypes) this.notetypes.set(nt.id, nt); await db.putMany("notetypes", got.notetypes); }
          if (got.tombstones) {
            pulledGone = got.tombstones;
            this.tombstones = mergeTombstones(this.tombstones, got.tombstones); await db.setMeta("tombstones", this.tombstones);
            const { dn, dc, keptN, keptC } = this.takePulledDeletions(got.tombstones);
            // 2.2: what an "Undo import" elsewhere may not take from this device (cards studied here) goes back as a change
            if (keptN.length || keptC.length) { await db.putAtomic({ notes: keptN, cards: keptC }); this.dirty = true; }
            const rids = new Set(this.reviews.map((r) => r.id));
            const dr = Object.keys(got.tombstones).filter((k) => k.startsWith("r:")).map((k) => k.slice(2)).filter((id) => rids.has(id));
            if (dr.length) { const set = new Set(dr); this.reviews = this.reviews.filter((r) => !set.has(r.id)); await db.deleteMany("reviews", dr); }
            if (dn.length) await db.deleteMany("notes", dn); if (dc.length) { await db.deleteMany("cards", dc); this.dropUndo(new Set(dc)); }
          }
          if (got.notes) got.notes = got.notes.map((n) => cleanNote(n).note); // a wrongly typed value from another device must not crash this one
          // Notes merge per field and tag; an edit made here since the last sync that lost to another device's is kept as a copy.
          const revived: string[] = [];
          if (got.notes) { const changed: Note[] = [], conflicts: NoteConflict[] = []; pulledN = mergeNotes(this.notes, got.notes, this.tombstones, { changed, revived, conflicts, since: remote.by && remote.by === (await this.deviceId()) + ":" + remote.updatedAt ? Number.MAX_SAFE_INTEGER : await db.getMeta<number>("syncDoneAt", 0), from: remote.device || "another device" }); /* 2.14.3: what this device uploaded itself (the answer got lost on the way) replaces no one's edit */ await db.putMany("notes", changed); if (conflicts.length) await this.keepConflicts(conflicts); }
          // Cards: a note that came back (edited elsewhere after it was deleted here) brings its cards back too.
          if (got.cards) { const changed: Card[] = []; pulledC = mergeCards(this.cards, got.cards, this.tombstones, { notes: this.notes, changed }); await db.putMany("cards", changed); }
          if (revived.length) pulledC += await this.reviveCards(revived, gh, remote, got.files, progress);
          for (const id of revived) { for (const c of this.pulledAway.get(id) ?? []) { if ((this.tombstones["c:" + c.id] ?? -1) >= (c.mod ?? c.lastReview)) continue; const cur = this.cards.get(c.id); const m = cur ? mergeCard(cur, c) : c; if (m !== cur && this.notes.has(c.nid)) { this.cards.set(c.id, m); await db.putOne("cards", m); pulledC++; } } this.pulledAway.delete(id); }
          if (got.reviews) {
            // 2.1: saved first, merged after. The merged list used to be built before the save and put in place after it, so an
            // answer given during the save vanished from memory (Undo then said "too late"); and reviews that were undone here
            // were written back to this device's database from another device's file.
            const ids = new Set(this.reviews.map((r) => r.id)); const fresh = got.reviews.filter((r) => !ids.has(r.id) && !("r:" + r.id in this.tombstones));
            if (fresh.length) { await db.putMany("reviews", fresh); const m = mergeReviews(this.reviews, fresh, this.tombstones); pulledR = m.added; this.reviews = m.list; }
          }
          if (got.settings) {
            // Field by field: the later change of each setting wins; device-only fields never come from another device (05-2).
            const merged = mergeSettings(this.settings, got.settings as any);
            if (merged.changed.length || (merged.settings as any).updatedAt !== (this.settings as any).updatedAt) {
              const oldW = merged.changed.includes("scheduler") && ((this.settings.scheduler.w?.length ?? 0) < 21 || ((got.settings as any).scheduler?.w?.length ?? 21) < 21);
              this.settings = sanitizeSettings(merged.settings, DEFAULT_SETTINGS); this.settings.scheduler = { ...this.settings.scheduler, w: toFsrs6(this.settings.scheduler.w) }; if (oldW) this.settings.fit = null; setActiveWeights(this.settings.scheduler.w); await db.setMeta("settings", this.settings);
            }
          }
          if (got.mastery) {
            const ids = new Set(this.mastery.log.map((e) => e.id)); const back = (e: MasteredEntry) => { const c = this.cards.get(e.id); return !!c && (c.mod ?? 0) > e.at; }; // brought back after it was retired: not retired any more
            const log = [...this.mastery.log, ...got.mastery.log.filter((e) => !ids.has(e.id))].filter((e) => !back(e));
            const kept = { ...this.mastery.kept }; for (const [k, v] of Object.entries(got.mastery.kept ?? {})) kept[k] = Math.max(kept[k] ?? 0, v);
            this.mastery = { ...this.mastery, ...got.mastery, log, kept }; await db.setMeta("mastery", this.mastery); // (2.4: a part of the file this Yuzu has no name for comes along)
          }
          // (2.4: mergeStamped also keeps an entry without a time, which only a newer Yuzu can have written)
          if (got.improve) { const m = mergeStamped(this.improve, got.improve); if (m.changed) { this.improve = m.merged; await db.setMeta("improve", m.merged); } }
          if (got.hooks) { const m = mergeStamped(this.hooks, got.hooks as typeof this.hooks); if (m.changed) { this.hooks = m.merged; await db.setMeta("hooks", m.merged); } }
          if (got.media) { const blobs: { name: string; blob: Blob }[] = []; for (const [name, url] of Object.entries(got.media as Record<string, string>)) { if (this.media.has(name)) continue; const blob = await (await fetch(url)).blob(); this.media.set(name, blob); blobs.push({ name, blob }); } if (blobs.length) { await db.putMany("media", blobs); this.dropMediaUrls(); } }
          if (pulledN + pulledC + pulledR) { this.treeCache.clear(); this.dueByDay = null; }
          if (pulledN) pulledNotes = true;
        }
        if (!w || wasInbox || reason === "manual") await this.checkInbox(gh);
        // Shared images: merge the repository's index, pick what to upload from here (bounded per sync).
        let mediaIndex: MediaIndex = { ...(await db.getMeta<MediaIndex>("mediaIndex", {})), ...(got?.mediaIndex ?? {}) };
        const mediaBlobs: { path: string; bytes: Uint8Array }[] = [];
        if (this.settings.mediaSync && !drive) {
          let budget = MEDIA_BATCH_BYTES; let total = Object.values(mediaIndex).reduce((a, v) => a + v.s, 0);
          for (const [name, blob] of this.media) {
            if (budget <= 0) break;
            if (name.startsWith("pack-") || mediaIndex[name] || !/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(name) || blob.size > 4 * 1048576) continue;
            if (total + blob.size > 900 * 1048576) { if (!this.mediaCapWarned) { this.mediaCapWarned = true; this.log(false, "Shared images reached 900 MB; further images stay on this device only", 0); } break; }
            total += blob.size;
            const ext = name.split(".").pop()!.toLowerCase(); const path = `media/${hashName(name)}.${blob.type === "image/webp" ? "webp" : ext}`;
            mediaBlobs.push({ path, bytes: new Uint8Array(await blob.arrayBuffer()) }); mediaIndex = { ...mediaIndex, [name]: { p: path, s: blob.size } }; budget -= blob.size;
          }
        }
        // Media wants: each device says which files its cards use that it lacks; a PC with Anki's folder linked sends them.
        const me = await this.deviceId(); const myName = this.settings.deviceName || "Another device";
        // Other devices' lists are kept only while their file is in the repository: when a device stops wanting media it
        // removes its own file, and nobody else puts it back (no ping-pong between devices).
        const inRepo = new Set(Object.keys(remote?.files ?? {}));
        const wants: Record<string, MediaWant> = { ...(await db.getMeta<Record<string, MediaWant>>("mediaWants", {})), ...(got?.mediaWants ?? {}) };
        for (const [k, w] of Object.entries(wants)) if (!w.id || (k !== me && !inRepo.has(wantPath(k)))) delete wants[k]; // (lists from the first version had no id)
        const dir = drive ? null : await this.ankiFolder();
        const wantsKey = this.settings.mediaDownload && !dir ? `${this.refsKey()}|${this.media.size}|${Object.keys(mediaIndex).length}|${myName}` : "";
        if (drive) { for (const k of Object.keys(wants)) delete wants[k]; /* media goes through Drive, nobody needs a wants list */ }
        else if (this.settings.mediaDownload && !dir && wants[me] && wantsKey === this.lastWantsKey) { /* nothing changed: keep the list as it is */ }
        else if (this.settings.mediaDownload && !dir) {
          this.lastWantsKey = wantsKey;
          const miss: string[] = []; let total = 0;
          for (const r of this.mediaRefs()) if (!this.media.has(r) && !mediaIndex[r] && !/\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(r)) { total++; if (miss.length < 20000) miss.push(r); }
          const prev = wants[me]; if (!prev || prev.total !== total || prev.device !== myName) wants[me] = { id: me, device: myName, at: Date.now(), total, missing: miss };
        } else delete wants[me];
        // Senders: Anki's folder (PC, linked) or this device's own library (the phone as the master copy).
        if (!drive && (dir || this.media.size)) { const more = await this.sendWanted(dir, wants, me, mediaIndex, mediaBlobs, progress); mediaIndex = more.index; if (more.left) this.scheduleSync(4000); }
        this.mediaWants = wants;
        progress("Preparing upload"); const editsAtSnapshot = this.edits; const snapAt = stamp();
        if (!this.shardCache.size) { const saved = await db.getMeta<[string, { fp: string; hash: string }][]>("shardCache", []); for (const [k, v] of saved) this.shardCache.set(k, v); }
        const { hashes, make } = await GitHubSync.shard({
          notetypes: [...this.notetypes.values()], notes: [...this.notes.values()], cards: [...this.cards.values()], reviews: this.reviews, tombstones: this.tombstones, media: await this.packMedia(), mediaIndex, mediaWants: wants, mastery: this.mastery, improve: this.improve, hooks: this.hooks,
          settings: { ...shareable(this.settings), updatedAt: (this.settings as any).updatedAt ?? 0 } as any, // this device's own fields stay here
        }, this.shardCache);
        try {
          const counts = { notes: this.notes.size, cards: this.cards.size, reviews: this.reviews.length };
          // Safety stop: never replace a repository with a much smaller collection (a half-finished pull, a fresh browser).
          const rc0 = remote?.counts;
          let tooSmall = !!rc0 && rc0.cards > 1000 && counts.cards < rc0.cards * 0.5;
          if (tooSmall) {
            // 2.1: a deck deleted on purpose (here, or on another device and pulled just now) is not a half-finished pull. On a device
            // that has synced before, notes deleted since its last sync explain the difference; without this, deleting more than
            // half of the collection in one go stopped sync for good.
            const since = await db.getMeta<number>("syncDoneAt", 0); let gone = 0;
            /* only deletions made here: the ones just pulled are already missing from the remote count */
            if (since > 0) for (const k in this.tombstones) if (k.startsWith("n:") && this.tombstones[k] > since && !(k in pulledGone)) gone++;
            if (since > 0 && rc0!.notes && counts.notes + gone >= rc0!.notes * 0.5) tooSmall = false;
          }
          if (tooSmall && rc0) {
            await db.setMeta("syncKnown", {}); await gh.releaseLock();
            throw new SyncError(`This device has ${counts.cards.toLocaleString()} cards but the repository has ${rc0.cards.toLocaleString()}; nothing was uploaded. The next sync downloads everything first.`, "other");
          }
          const res = await gh.push(hashes, make, remote, this.settings.deviceName, progress, counts, mediaBlobs);
          if (!res.commit) await gh.releaseLock(); // nothing to push: the push did not make a commit, so remove the lock separately
          await db.setMeta("syncKnown", res.manifest.files); await db.setMeta("syncSeenAt", res.manifest.updatedAt); await db.setMeta("syncDoneAt", snapAt); if (drive) { await db.setMeta("driveRev", (gh as DriveSync).rev() ?? ""); await db.setMeta("driveFullAt", Date.now()); } await db.setMeta("mediaIndex", mediaIndex); await db.setMeta("mediaWants", wants);
          // Shared images missing here: fetch a batch now; the rest on the next sync.
          if (this.settings.mediaDownload && !drive) {
            const waiting = Object.entries(mediaIndex).filter(([name, v]) => v.p && !this.media.has(name)); const used = waiting.length ? this.mediaRefs() : null; const missing = waiting.filter(([name]) => used!.has(name)); let budget = MEDIA_BATCH_BYTES, done = 0; const got2: { name: string; blob: Blob }[] = [];
            const q = missing.filter(([, v]) => { if (budget - v.s < 0) return false; budget -= v.s; return true; });
            await Promise.all(Array.from({ length: 4 }, async () => { while (q.length) { const [name, v] = q.shift()!; try { const bytes = await gh.readBinary(v.p); if (bytes) { const blob = new Blob([bytes as BlobPart], { type: v.p.endsWith(".webp") ? "image/webp" : mimeFor(name) }); this.media.set(name, blob); got2.push({ name, blob }); } } catch { /* next time */ } progress(`Downloading images ${++done}/${q.length + done}`); } }));
            if (got2.length) { await db.putMany("media", got2); this.dropMediaUrls(); }
            if (missing.length > got2.length) this.scheduleSync(4000); // keep going in the background
            if (got2.length) this.log(true, `${got2.length} shared images and sounds downloaded`, 0);
          }
          await db.setMeta("shardCache", [...this.shardCache.entries()]);
          if (this.edits === editsAtSnapshot) { this.dirty = false; await db.setMeta("syncDirty", false); } else this.scheduleSync(3000); // changed during the upload: go again
          // Accuracy check: after a sync both sides must describe the same collection.
          const rc = res.manifest.counts;
          if (rc && !res.pushed && (rc.notes !== counts.notes || rc.cards !== counts.cards || rc.reviews !== counts.reviews)) {
            await db.setMeta("syncKnown", {}); this.dirty = true; await db.setMeta("syncDirty", true);
            throw new SyncError(`This device differs from the repository (${counts.cards.toLocaleString()} vs ${rc.cards.toLocaleString()} cards); the next sync re-checks every file.`, "other");
          }
          // Keep the repository from growing forever: every COMPACT_EVERY commits, fold the history into one commit.
          if (!drive && (res.manifest.commits ?? 0) >= COMPACT_EVERY) { progress("Compacting history"); try { if (await (gh as GitHubSync).compact(this.settings.deviceName)) this.log(true, "History compacted", 0); } catch { /* next time */ } }
          const parts = [];
          if (pulledN + pulledC + pulledR) parts.push(`pulled ${pulledC.toLocaleString()} cards, ${pulledR.toLocaleString()} reviews`);
          if (res.pushed) parts.push(`pushed ${res.pushed} files (${res.bytes > 1048576 ? (res.bytes / 1048576).toFixed(1) + " MB" : Math.round(res.bytes / 1024) + " KB"})`);
          summary = parts.length ? parts.join(", ") : "Up to date";
          break;
        } catch (e) {
          // Another device pushed in between: pull again and retry (already-uploaded files are reused).
          if (e instanceof SyncError && e.kind === "conflict" && attempt < 2) { progress("Another device synced at the same time — retrying"); continue; }
          await gh.releaseLock();
          throw e;
        }
      }
      this.log(true, summary, Date.now() - t0);
      this.syncedThisSession = true; this.setSync("ok", summary);
      // The rota may have arrived from another device with the settings; Citrus gets a fresh status after every sync that changed something.
      const rota = this.settings.google?.rota ?? {}; if (JSON.stringify(rota) !== JSON.stringify(this.rota)) { this.rota = rota; this.rebuildShiftWeights(); }
      if (tokenValid()) this.writeHubStatus(false).catch(() => {});
      if (this.reminders.on) this.updateNudge();
      if (drive && tokenValid()) { this.backupSoon(); this.flushOutbox().catch(() => {}); }
      if (tokenValid()) this.loopTick(false).catch(() => {});
      // New notes arrived (a new device's first sync, cards added elsewhere): fetch the media they use now, not at the next check.
      if (pulledNotes && tokenValid() && this.settings.google?.driveMedia) this.scheduleDrive(1500);
      this.autoMaster().catch(() => {});
      this.bump();
    } catch (e: any) {
      if (e instanceof SyncError && e.kind === "ratelimit" && e.resumeAt) { this.pausedUntil = e.resumeAt; this.scheduleSync(Math.max(60000, e.resumeAt - Date.now() + 5000)); }
      if (e instanceof SyncError && e.kind === "server") this.scheduleSync(10 * 60000);
      if (e instanceof SyncError && e.kind === "newer") { if (this.syncBackend() === "drive") { this.watch.collection = true; this.watch.inbox = true; } this.setSync("error", NEWER_YUZU); return; } // 2.4 (said once in the log, by sawFormat)
      if (e instanceof GoogleError && e.retryable) this.scheduleSync(60000);
      if (this.syncBackend() === "drive") { this.watch.collection = true; this.watch.inbox = true; } // look properly next time
      if (e instanceof GoogleError && e.auth) { this.setSync("idle", this.dirty ? "Waiting for a tap: press Sync now (or pull down on Today) — changes are kept" : "Waiting for a tap: press Sync now (or pull down on Today)"); return; }
      const msg = e?.message ?? String(e);
      this.log(e instanceof SyncError && e.kind === "busy", msg, Date.now() - t0);
      this.setSync(e instanceof SyncError && e.kind === "busy" ? "idle" : "error", msg);
    } finally {
      // Whatever happened — a failed download, a dropped connection — never leave the lock behind for 12 minutes.
      await gh.releaseLock().catch(() => {});
      if (drive) await db.setMeta("driveLockMine", (gh as DriveSync).lockLeft() || staleLock).catch(() => {});
      if (this.syncAgain) { const again = this.syncAgain; this.syncAgain = false; if (this.settings.sync.auto) this.scheduleSync(1000); else if (again === "manual") setTimeout(() => { this.sync("manual").catch(() => {}); }, 1000); } // 2.14.3: with automatic sync off a press made during a sync was dropped
    }
  }
  /** Notes brought back by an edit on another device after this device deleted them: put their cards back — from the deletion's undo
   *  copy when it is still here, else from the repository's card files (the ones this sync didn't download). */
  private async reviveCards(nids: string[], gh: GitHubSync | DriveSync, remote: { files: Record<string, string>; stored?: Record<string, string> } & Record<string, any>, pulled: Record<string, string>, progress: (m: string) => void): Promise<number> {
    const have = new Set<string>(); for (const c of this.cards.values()) have.add(c.nid);
    let need = new Set(nids.filter((id) => this.notes.has(id) && !have.has(id))); if (!need.size) return 0;
    const back: Card[] = [];
    for (const c of this.lastDeleted?.cards ?? []) if (need.has(c.nid) && !this.cards.has(c.id)) { this.cards.set(c.id, c); back.push(c); }
    for (const c of back) need.delete(c.nid);
    if (need.size) {
      progress("Bringing back the cards of a note edited on another device");
      const files: Record<string, string> = {}; for (const [p, h] of Object.entries(remote.files)) if (p.startsWith("cards/") && !(p in pulled)) files[p] = h;
      const more = await gh.pullChanged({ ...(remote as any), files }, {}, progress);
      const mine = (more.cards ?? []).filter((c) => need.has(c.nid));
      mergeCards(this.cards, mine, this.tombstones, { notes: this.notes, changed: back });
    }
    if (back.length) { await db.putMany("cards", back); this.treeCache.clear(); this.dueByDay = null; }
    return back.length;
  }
  /** Edits replaced by a newer edit of the same field on another device (newest first, at most 100). Settings → Sync shows them. */
  editConflicts: NoteConflict[] = [];
  private async keepConflicts(list: NoteConflict[]) {
    this.editConflicts = [...list.reverse(), ...this.editConflicts].slice(0, 100); await db.setMeta("editConflicts", this.editConflicts);
    const t = (c: NoteConflict) => { const n = this.notes.get(c.nid); return n ? `"${noteTitle(n).slice(0, 40)}"` : "a card"; };
    this.log(true, list.length === 1 ? `1 edit of ${t(list[0])} from ${list[0].lostOn} was replaced by ${list[0].keptOn}'s newer edit; a copy is kept under Replaced edits` : `${list.length} edits were replaced by newer edits from another device; copies are kept under Replaced edits`, 0);
  }
  /** Put a replaced edit back (it becomes the newest edit and syncs as one). */
  async useConflict(i: number) {
    const c = this.editConflicts[i]; const n = c && this.notes.get(c.nid); if (!n) return false;
    const fields = n.fields.slice(); if (c.field >= fields.length) return false; fields[c.field] = c.lost;
    await this.updateNote(n.id, fields, n.tags.filter((t) => !t.startsWith("auto::")));
    await this.dismissConflict(i); return true;
  }
  /** 2.14.3: the entries whose card still exists, each with its place in the stored list (an entry of a deleted card can not be put back, so it is not shown). */
  liveConflicts(): { c: NoteConflict; i: number }[] { return this.editConflicts.map((c, i) => ({ c, i })).filter((x) => this.notes.has(x.c.nid)); }
  async dismissConflict(i: number) { this.editConflicts = this.editConflicts.filter((_, k) => k !== i); await db.setMeta("editConflicts", this.editConflicts); this.bump(); }
  /** Forget the known remote hashes and the shard cache so the next sync compares everything again. */
  async resetSyncState() { await db.setMeta("syncKnown", {}); await db.setMeta("syncSeenAt", 0); await db.setMeta("shardCache", []); this.shardCache.clear(); this.dirty = true; await db.setMeta("syncDirty", true); }
  /** Compact the repository's history now (Settings). */
  async compactNow(): Promise<string> {
    if (!this.syncConfigured()) return "Sync is not set up";
    const gh = new GitHubSync({ owner: this.settings.sync.owner, repo: this.settings.sync.repo, token: this.settings.sync.token });
    if (isNewerFormat(await gh.pullManifest())) return NEWER_YUZU; // 2.4
    const before = await gh.repoSizeMB();
    const ok = await gh.compact(this.settings.deviceName);
    return ok ? `History compacted${before != null ? ` (repository was ${before.toFixed(0)} MB; GitHub reclaims the rest within a few days)` : ""}.` : "Another device was syncing; try again in a minute.";
  }
  private log(ok: boolean, message: string, ms: number) {
    this.syncLog = [{ at: Date.now(), ok, message, ms }, ...this.syncLog].slice(0, 20);
    db.setMeta("syncLog", this.syncLog).catch(() => {});
  }


  /** Paths a card belongs to in a given view (a card can sit in several categories). */
  paths(c: Card, view: View): string[] {
    if (view === "decks" || view === "smart") return [c.source];
    const n = this.notes.get(c.nid);
    if (!n) return [];
    if (view === "systems") {
      const p = n.tags.filter((t) => t.startsWith("auto::System::")).map((t) => t.slice(14));
      return p.length ? p : ["Unclassified"];
    }
    if (view === "specialties") {
      const p = n.tags.filter((t) => t.startsWith("auto::Specialty::")).map((t) => t.slice(17));
      return p.length ? p : ["Other"];
    }
    if (view === "exams") {
      const p = n.tags.filter((t) => t.startsWith("auto::Exam::") || t.startsWith("auto::Level::")).map((t) => t.startsWith("auto::Exam::") ? t.slice(12) : "German level::" + t.slice(13));
      return p.length ? p : ["No exam"];
    }
    const p = n.tags.filter((t) => !t.startsWith("auto::") && !t.startsWith("manual::"));
    return p.length ? p : ["Untagged"];
  }

  loadError: string | null = null;
  saveError: string | null = null;
  // ---- One writing tab (see lib/tabs.ts)
  storagePersisted: boolean | null = null;
  /** A sheet Today should open when it shows (deep links: capture, practice, workload). */
  pendingOpen: string | null = null;
  openOnToday(what: string) { this.pendingOpen = what; this.uiBump(); }
  takePendingOpen(what: string): boolean { if (this.pendingOpen !== what) return false; this.pendingOpen = null; return true; }
  /** When the study day turns over (the "new day starts at" hour) everything that counts "today" redraws, without reopening the app.
   *  A timer for the open app, plus a check on return (phones pause timers in the background). */
  private dayTurnTimer: ReturnType<typeof setTimeout> | null = null; private shownDay = 0;
  private watchDayTurn() {
    const check = () => { const d = this.dayStart(); if (d !== this.shownDay) { const first = !this.shownDay; this.shownDay = d; if (!first) this.dayTurned(); } };
    const arm = () => { if (this.dayTurnTimer) clearTimeout(this.dayTurnTimer); const next = this.dayStart() + DAY - Date.now(); this.dayTurnTimer = setTimeout(() => { check(); arm(); }, Math.max(1000, Math.min(next + 500, 6 * 3600e3))); };
    check(); arm();
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { check(); arm(); } });
  }
  /** The study day turned over: due counts and "today" numbers change, the notes and mastery don't (kept, not rebuilt). */
  dayTurned() { const m = this.mbsCache; this.dueByDay = null; this.bump(); if (m) this.mbsCache = { ...m, v: this.dataVersion }; }
  tabBusy = false; movedAway = false; startAfterTakeover: (() => Promise<void>) | null = null; lostTab: (() => void) | null = null;
  setTabBusy(v: boolean) { this.tabBusy = v; this.uiBump(); }
  /** "Use Yuzu here": take the lock from the other tab, then open the collection. */
  async useHere() { const { takeTab } = await import("./tabs"); this.tabBusy = false; this.movedAway = false; this.bump(); await takeTab(() => this.lostTab?.()); await this.startAfterTakeover?.(); }
  /** Another tab took over: stop writing. Reload, so this copy shows the "open elsewhere" screen with nothing stale in memory. */
  handedOff() { this.movedAway = true; this.bump(); setTimeout(() => whenIdle(() => location.reload()), 400); /* lets a save already under way finish */ }
  /** Problems found while loading (orphan cards dropped, bad values fixed). Shown in Settings → Diagnostics. */
  loadNotes: string[] = [];

  /** One-off data fixes, each run once per device (flag in meta). */
  private async migrations() {
    const done = await db.getMeta<string[]>("migrations", []);
    if (!done.includes("exam-not-specialty")) {
      // "USMLE Step 1" used to be assigned as a specialty; it is an exam (Exams view) and belongs nowhere else.
      const out: Note[] = []; const now = stamp();
      for (const n of this.notes.values()) if (n.tags.includes("auto::Specialty::USMLE Step 1")) { const m = { ...n, tags: n.tags.filter((t) => t !== "auto::Specialty::USMLE Step 1"), modified: now }; this.notes.set(n.id, m); out.push(m); }
      if (out.length) { await db.putMany("notes", out); this.dirty = true; }
      await db.setMeta("migrations", [...done, "exam-not-specialty"]);
    }
  }

  /**
   * Stored records a bad pack, curation file or backup could have broken: a number as a tag or an object as a field crashed
   * every screen at launch. They are made text again (and saved, so sync carries the fix). Notes from a pack that an interrupted
   * import left without cards get their cards back as new cards (mod 0: a real copy from another device always wins).
   */
  private async repairLoaded() {
    const now = stamp(); const notesOut: Note[] = []; const cardsOut: Card[] = [];
    let k = 0, t0 = tick(); // 2.18: these passes over the whole library give the page a turn every few ms (a session may be open on the ready cards)
    for (const n of this.notes.values()) { if ((++k & 2047) === 0 && tick() - t0 > 10) { await breath(); t0 = tick(); } const r = cleanNote(n); if (r.changed) { const m = { ...r.note, modified: now }; this.notes.set(n.id, m); notesOut.push(m); } }
    const withCards = new Set<string>(); let badSource = 0;
    for (const c of this.cards.values()) { if ((++k & 2047) === 0 && tick() - t0 > 10) { await breath(); t0 = tick(); } withCards.add(c.nid); if (typeof c.source !== "string") { const m = { ...cleanCardSource(c), mod: now }; this.cards.set(c.id, m); cardsOut.push(m); badSource++; } }
    // 2.1: a page that was read is parked far away (readonce.ts). Before 2.1 a re-tune of the scheduler could bring such pages
    // back as ordinary reviews; they are parked again here (not one reset to new, and not one given a date by hand).
    let reparked = 0;
    for (const c of this.cards.values()) {
      if ((++k & 2047) === 0 && tick() - t0 > 10) { await breath(); t0 = tick(); } 
      if (c.state === "new" || !c.lastReview || handScheduled(c)) continue; const read = this.notes.get(c.nid)?.read; if (!read) continue;
      if (c.reps > (read === "once" ? 1 : 2)) continue; // studied as an ordinary card before it became a page: its next reading parks it
      const want = readThrough(c, read, c.lastReview);
      if (c.state === "review" && Math.abs(c.due - want.due) < DAY) continue;
      const m = { ...want, mod: now }; this.cards.set(c.id, m); cardsOut.push(m); reparked++;
    }
    const kinds: Record<string, string> = { "yuzu-cloze": "cloze", "yuzu-basic": "basic", "yuzu-mcq": "mcq", "yuzu-io": "occlusion", "yuzu-vocab": "vocab" };
    let rebuilt = 0;
    for (const n of this.notes.values()) {
      if ((++k & 2047) === 0 && tick() - t0 > 10) { await breath(); t0 = tick(); } 
      const kind = n.ntid === IO_ID ? "occlusion" : kinds[n.ntid]; if (!kind || withCards.has(n.id)) continue;
      const ords = packOrds(kind, n.fields[0], kind === "occlusion" ? parseMasks(n.fields[1] ?? "").length : 0);
      let any = false;
      for (const ord of ords) { const id = `${n.id}-${ord}`; if (this.tombstones["c:" + id] !== undefined) continue; const c: Card = { id, nid: n.id, ord, state: "new", suspended: false, flag: 0, due: now, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: now, mod: 0, source: "Medicine::Inbox" }; this.cards.set(id, c); cardsOut.push(c); any = true; }
      if (any) rebuilt++;
    }
    if (notesOut.length) this.loadNotes.push(`${notesOut.length.toLocaleString()} ${notesOut.length === 1 ? "note had" : "notes had"} fields or tags that were not text and ${notesOut.length === 1 ? "was" : "were"} repaired`);
    if (badSource) this.loadNotes.push(`${badSource.toLocaleString()} ${badSource === 1 ? "card had" : "cards had"} a broken category and ${badSource === 1 ? "was" : "were"} put back in a readable one`);
    if (reparked) this.loadNotes.push(`${reparked.toLocaleString()} story ${reparked === 1 ? "page" : "pages"} you had already read had come back as ${reparked === 1 ? "a review" : "reviews"} and ${reparked === 1 ? "was" : "were"} put away again`);
    if (rebuilt) this.loadNotes.push(`${rebuilt.toLocaleString()} ${rebuilt === 1 ? "note" : "notes"} from a pack had no cards (an import was interrupted); ${rebuilt === 1 ? "its cards were" : "their cards were"} made again in Medicine::Inbox`);
    if (notesOut.length || cardsOut.length) { await this.persist("repairing damaged cards", db.putAtomic({ notes: notesOut, cards: cardsOut })); this.dirty = true; }
    // 2.1, once: before 2.1 a German pack that named no deck of its own set its language on Medicine::Inbox (see pack.ts), so the
    // Inbox was read aloud with the German voice. Taken off again only when nothing in that deck reads as German.
    // (The "done" mark is this device's own: stamping the synced `applied` list here would let a device that has not pulled yet overwrite the list from the others.)
    if (!(await db.getMeta<boolean>("inboxLang21", false).catch(() => true))) {
      const inbox = "Medicine::Inbox"; const mine = this.settings.deckOpts?.[inbox]; let patch: Partial<Settings> | null = null;
      if (mine && typeof mine.lang === "string" && /^de\b/i.test(mine.lang)) {
        const german = (s: string) => /[äöüß]/i.test(s) || /\b(der|die|das|und|ist|nicht|mit|ein|eine|ich|sie|wir)\b/i.test(s);
        let any = false; const seen = new Set<string>();
        for (const c of this.cards.values()) { if (c.source !== inbox && !c.source.startsWith(inbox + "::")) continue; if (seen.has(c.nid)) continue; seen.add(c.nid); const n = this.notes.get(c.nid); if (n && german(n.fields.map((f) => String(f ?? "")).join(" ").replace(/<[^>]*>/g, " "))) { any = true; break; } }
        if (!any) { const rest: Record<string, unknown> = { ...mine }; delete rest.lang; const all = { ...(this.settings.deckOpts ?? {}) }; all[inbox] = Object.keys(rest).length ? (rest as DeckOpts) : null; patch = { deckOpts: all }; this.loadNotes.push("Medicine::Inbox had been set to German by a card pack that belongs to another deck; it reads in your usual voice again"); }
      }
      if (patch) await this.saveSettings(patch);
      await db.setMeta("inboxLang21", true).catch(() => {});
    }
  }

  /** Run a persistence write; a failure is remembered and shown instead of silently losing data. */
  /** 2.1: answers whose save failed (a full disk, a connection the browser closed). They stay in memory; they are written again
   *  when a save works once more, and the warning stays up until they are. Before, the next successful save of anything cleared
   *  the warning although these answers never reached the disk. */
  private unsaved = { cards: new Set<string>(), reviews: new Set<string>() }; private retryTimer: ReturnType<typeof setTimeout> | null = null; private retrying = false;
  private keepForRetry(cardId: string, reviewId: string) {
    if (typeof indexedDB === "undefined") return; // (tests without a database)
    this.unsaved.cards.add(cardId); this.unsaved.reviews.add(reviewId); this.retryLater();
  }
  private retryLater() { if (this.retryTimer || typeof indexedDB === "undefined") return; this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.retrySaves(); }, 15000); (this.retryTimer as any)?.unref?.(); }
  private async retrySaves(): Promise<void> {
    if (this.retrying || (!this.unsaved.cards.size && !this.unsaved.reviews.size)) return; this.retrying = true;
    const cids = [...this.unsaved.cards], rids = new Set(this.unsaved.reviews);
    const cards = cids.map((id) => this.cards.get(id)).filter((c): c is Card => !!c); const reviews = this.reviews.filter((r) => rids.has(r.id));
    try {
      await db.putAtomic({ cards, reviews }); await db.setMeta("undoStack", this.undoStack);
      /* a card answered again while this was being written stays on the list unless that answer got through by itself */
      const wrote = new Map(cards.map((c) => [c.id, c]));
      for (const id of cids) { const w = wrote.get(id); if (!w || !this.cards.has(id) || this.cards.get(id) === w) this.unsaved.cards.delete(id); } for (const id of rids) this.unsaved.reviews.delete(id);
      if (this.unsaved.cards.size || this.unsaved.reviews.size) this.retryLater();
      if (!this.unsaved.cards.size && !this.unsaved.reviews.size && this.saveError) { this.saveError = null; this.uiBump(); }
    } catch { db.dropConnection(); this.retryLater(); }
    finally { this.retrying = false; }
  }
  protected async persist<T>(what: string, p: Promise<T>): Promise<T | undefined> {
    try {
      const r = await p;
      if (this.unsaved.cards.size || this.unsaved.reviews.size) void this.retrySaves(); // storage works again: the answers that didn't get through go first
      else if (this.saveError) { this.saveError = null; this.uiBump(); }
      return r;
    }
    catch (e: any) {
      if (/InvalidState|closing|closed/i.test(String(e?.name ?? "") + " " + String(e?.message ?? ""))) db.dropConnection(); // the next write opens a new connection
      const full = e?.name === "QuotaExceededError" || /quota|storage.*full|disk.*full/i.test(String(e?.message ?? ""));
      this.saveError = full ? `this device's storage for Yuzu is full (${what}). Free some space on the phone; until then, Back up now saves everything as a file` : `${what}: ${e?.message ?? e}`; console.error("save failed", what, e); this.uiBump();
      db.setMeta("lastError", { at: Date.now(), where: what, message: String(e?.message ?? e) }).catch(() => {});
      return undefined;
    }
  }

  async load() {
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    try { await this.loadInner(); if (t0) markTime("load", performance.now() - t0); }
    catch (e: any) { this.loadError = e?.message ?? String(e); console.error("load failed", e); this.bump(); throw e; }
  }
  /** 0…1 while the collection is read at start-up (the loading screen shows it). */
  loadProgress = 0;
  private lastInput = 0; // the last tap or key: start-up jobs wait until the user pauses
  /** Run `fn` after `ms`, once the user has paused (no tap or key for 2 s) and the browser is idle — for start-up jobs. */
  /** 2.1: run `fn` once nothing has been tapped or typed for `quietMs` (checked from `firstMs` on, then every half minute at most). */
  whenQuiet(fn: () => void, quietMs: number, firstMs: number) {
    const go = () => {
      const quiet = this.lastInput ? (typeof performance !== "undefined" ? performance.now() : Date.now()) - this.lastInput : Infinity;
      if (quiet < quietMs) { const t = setTimeout(go, Math.min(30000, Math.max(1000, quietMs - quiet + 200))); (t as any)?.unref?.(); return; }
      fn();
    };
    const t = setTimeout(go, firstMs); (t as any)?.unref?.();
  }
  whenIdle(fn: () => void, ms: number) {
    let waited = 0;
    const go = () => {
      const quiet = (typeof performance !== "undefined" ? performance.now() : Date.now()) - this.lastInput;
      if (this.lastInput && quiet < 2000 && waited < 30000) { waited += 2100 - quiet; setTimeout(go, 2100 - quiet); return; } // never put off for more than ~30 s
      const ric = (globalThis as any).requestIdleCallback; if (ric) ric(() => fn(), { timeout: 10000 }); else fn();
    };
    setTimeout(go, ms);
  }
  private async loadInner() {
    const mark = (n: string) => { try { performance.mark("yuzu:" + n); } catch { /* fine */ } };
    // Short pauses between the big steps let the loading screen paint (the read itself comes in chunks, see db.getAll).
    const pause = () => new Promise<void>((r) => { if (typeof MessageChannel === "undefined") { setTimeout(r, 0); return; } const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    let shown = 0; const progress = (f: number) => { this.loadProgress = f; const t = Date.now(); if (t - shown > 150) { shown = t; this.uiBump(); } };
    // Media (tens of thousands of files) is read after the screen is up, a chunk at a time; see loadMedia.
    // The small records are read together rather than one after another.
    const [saved, tombstones, dirty, syncLog, driveIndex, rs, pl, gcache, dismissed, inbox, undoStack, hooks, improve, mastery, packLog, mergeLog] = await Promise.all([
      db.getMeta<Partial<Settings>>("settings", {}), db.getMeta<Record<string, number>>("tombstones", {}), db.getMeta<boolean>("syncDirty", false), db.getMeta<SyncLogEntry[]>("syncLog", []),
      db.getMeta<DriveIndex | null>("driveMedia", null), db.getMeta<{ seen: Record<string, string>; on: string } | null>("rotaSeen", null), db.getMeta<{ plan: any; at: number } | null>("plan", null),
      db.getMeta<Record<string, string>>("gcache", {}), db.getMeta<string[]>("dismissedPairs", []), db.getMeta<typeof this.inbox>("inbox", []), db.getMeta<typeof this.undoStack>("undoStack", []),
      db.getMeta<typeof this.hooks>("hooks", {}), db.getMeta<typeof this.improve>("improve", {}), db.getMeta<typeof this.mastery>("mastery", { log: [], kept: {} }), db.getMeta<typeof this.packLog>("packLog", []), db.getMeta<typeof this.mergeLog>("mergeLog2", []),
    ]);
    this.editConflicts = await db.getMeta<NoteConflict[]>("editConflicts", []);
    this.captures = await db.getMeta<Capture[]>("captures", []); this.errors = await db.getMeta<LoopError[]>("errors", []); this.loopReviews = await db.getMeta<LoopReview[]>("loopReviews", []); this.loopMeta = { ...this.loopMeta, ...(await db.getMeta<any>("loopMeta", {})) }; this.reminders = { ...this.reminders, ...(await db.getMeta<any>("reminders", {})) };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && this.reminders.on) this.updateNudge(); });
    // 2.1: "Repair app" unregisters the service worker and with it the background wake-up for reminders; it is asked for again here (no prompt: only when already allowed).
    if (this.reminders.on && typeof Notification !== "undefined" && Notification.permission === "granted" && typeof navigator !== "undefined") navigator.serviceWorker?.ready.then((reg: any) => reg?.periodicSync?.register("yuzu-nudge", { minInterval: 3 * 3600e3 })).catch(() => { /* not installed, or not allowed */ });
    this.tombstones = tombstones; this.dirty = dirty; this.syncLog = syncLog; this.driveIndex = driveIndex;
    if (rs) { this.rotaSeen = rs.seen; this.rotaCheckedOn = rs.on; }
    if (pl) { this.plan = pl.plan; this.planAt = pl.at; }
    { const ob = await db.getMeta<{ taken: Record<string, OutboxTaken>; ids: string[] } | null>("outbox", null).catch(() => null); if (ob && ob.taken && typeof ob.taken === "object") { const now = Date.now(); for (const [id, t] of Object.entries(ob.taken)) if (t && (t.s === "done" || t.s === "no") && typeof t.at === "number" && now - t.at < OUTBOX_KEEP_MS) this.outboxTaken[id] = t; for (const id of Array.isArray(ob.ids) ? ob.ids.slice(-400) : []) if (typeof id === "string") this.outboxIds.add(id); } }
    { const os = await db.getMeta<{ shifts: OpusShifts | null; on: string } | null>("opusShifts", null).catch(() => null); if (os) { this.shifts = os.shifts && typeof os.shifts === "object" && os.shifts.days ? os.shifts : null; this.shiftsCheckedOn = String(os.on ?? ""); } }
    { const u = await db.getMeta<ImportUndoInfo | null>(UNDO_KEY, null).catch(() => null); this.importUndo = u && u.at && Array.isArray(u.lines) ? { at: u.at, doneAt: u.doneAt, name: String(u.name ?? ""), lines: u.lines, kept: "disk", chunks: Number(u.chunks) || 0 } : null; /* 2.2 */ }
    this.gcache = gcache; this.dismissedPairs = new Set(dismissed); this.inbox = inbox; this.undoStack = undoStack; this.hooks = hooks; this.improve = improve; this.mastery = mastery; this.packLog = packLog; this.mergeLog = mergeLog;
    this.settings = sanitizeSettings({ ...DEFAULT_SETTINGS, ...saved, sync: { ...DEFAULT_SETTINGS.sync, ...(saved.sync ?? {}) }, scheduler: { ...DEFAULT_CONFIG, ...(saved.scheduler ?? {}) }, google: { ...DEFAULT_SETTINGS.google, ...(saved.google ?? {}) } }, DEFAULT_SETTINGS);
    // 02/11/2026: the repositories moved from the Amaerys account to the Yuzu-cards organisation (a new token is needed too).
    // 2.4.3: done once per device, not at every start. Run every time, it would undo the owner "Amaerys" the day the repositories
    // go back to that account. The mark is this device's own (the synced `applied` list is not stamped from here, see below).
    {
      const was = await db.getMeta<boolean>("ownerMoved1102", false).catch(() => false); const o = ownerMoveOnce(this.settings.sync.owner, was);
      if (o.moved) { this.settings = { ...this.settings, sync: { ...this.settings.sync, owner: o.owner } }; this.syncOwnerMoved = true; await db.setMeta("settings", this.settings); }
      if (!was) await db.setMeta("ownerMoved1102", true).catch(() => {});
    }
    // The repositories went back to the Amaerys account (Yuzu-cards is closed): once per device, the same way.
    {
      const was = await db.getMeta<boolean>("ownerBack1223", false).catch(() => false); const o = ownerBackOnce(this.settings.sync.owner, was);
      if (o.moved) { this.settings = { ...this.settings, sync: { ...this.settings.sync, owner: o.owner } }; this.syncOwnerMoved = true; await db.setMeta("settings", this.settings); }
      if (!was) await db.setMeta("ownerBack1223", true).catch(() => {});
    }
    // FSRS-6 (28/10/2026): 19 saved weights → 21; re-tune on the user's history under FSRS-6 shortly after start.
    if ((this.settings.scheduler.w?.length ?? 0) < 21) { this.settings = { ...this.settings, scheduler: { ...this.settings.scheduler, w: toFsrs6(this.settings.scheduler.w) }, fit: null }; await db.setMeta("settings", this.settings); }
    // 12/11/2026, the user's answers in the Q&A: no "how long?" screen, no streak, retiring only on a tap, leeches to Claude, Citrus only reads numbers.
    if (!(this.settings.applied ?? []).includes("qa-2026-11-12")) { this.settings = { ...this.settings, planScreen: false, showStreak: false, retireAutoYears: 0, leechAction: "claude", citrusPlans: false, applied: [...(this.settings.applied ?? []), "qa-2026-11-12"] }; await db.setMeta("settings", this.settings); }
    setActiveWeights(this.settings.scheduler.w);
    this.rota = this.settings.google?.rota ?? {}; this.rebuildShiftWeights();
    // 2.18: with the small records in, the ready cards (if any, and not out of date) make Today's Study usable at once.
    await this.quickStart();
    { const gate = (globalThis as any).__YUZU_LOAD_GATE; if (typeof gate === "function") await gate(this); /* the tests hold the library back here */ }
    mark("load"); const snap = await db.loadSnapshot((f) => progress(f * 0.9), !!this.quick); mark("snapshot"); await pause();
    // 2.18: the maps are built beside the ones in use and swapped in together (a session may be running on the ready cards).
    const notesNew = new WatchedMap<Note>(); { let k = 0; for (const n of snap.notes) { notesNew.set(n.id, n); if (++k % 5000 === 0) await pause(); } } snap.notes = []; progress(0.93); await pause();
    // Validate: drop cards whose note is gone, repair impossible numbers so the scheduler can never choke on them.
    const cards = new WatchedMap<Card>(); let orphans = 0, repaired = 0; let i = 0; // (watched maps from the start: they are taken as they are, not copied once more)
    for (const c of snap.cards) {
      if (++i % 5000 === 0) await pause();
      if (!notesNew.has(c.nid)) { orphans++; continue; }
      let x = c;
      if (!Number.isFinite(x.due) || !Number.isFinite(x.stability) || !Number.isFinite(x.difficulty) || !Number.isFinite(x.mod ?? 0)) { x = { ...x, due: Number.isFinite(x.due) ? x.due : Date.now(), stability: Number.isFinite(x.stability) ? x.stability : 0, difficulty: Number.isFinite(x.difficulty) ? x.difficulty : 5, mod: Number.isFinite(x.mod ?? 0) ? x.mod : x.lastReview }; repaired++; }
      cards.set(x.id, x);
    }
    {
      // One step, nothing awaited inside it: what was answered or changed on the ready cards meanwhile goes on top of what was read.
      let revs = snap.reviews.filter((r) => Number.isFinite(r.ts));
      if (this.quick) revs = this.quickMerge(notesNew, cards, revs); else this.notetypes = new RevMap(snap.notetypes.map((n) => [n.id, n]));
      this.notes = notesNew; this.cards = cards; this.reviews = revs.sort((a, b) => a.ts - b.ts); this.dueByDay = null;
      if (this.quick) this.quick.merged = true;
      this.readySig = this.sigNow(); // the same collection in new maps: not a change
    }
    // 2.1: the edit clock starts from the newest change already stored here. A device whose clock runs behind (a wrong time zone,
    // a flat battery) used to stamp new edits earlier than the cards it had, and the sync then kept the older copy.
    { let newest = 0; const lim = Date.now() + DAY; /* one card stamped far in the future does not count, and does not hide the rest */ for (const c of cards.values()) { const m = c.mod ?? 0; if (m > newest && m < lim) newest = m; } for (const n of this.notes.values()) if (n.modified > newest && n.modified < lim) newest = n.modified; observe(newest); }
    await pause();
    if (orphans) this.loadNotes.push(`${orphans} cards without a note were ignored`);
    if (repaired) this.loadNotes.push(`${repaired} cards had invalid scheduling values and were repaired`);
    { const withCards = new Set<string>(); for (const c of cards.values()) withCards.add(c.nid); let empty = 0; for (const id of this.notes.keys()) if (!withCards.has(id)) empty++; if (empty) this.loadNotes.push(`${empty} notes have no cards (nothing to study; Library can delete them)`); }
    await pause(); snap.cards = []; progress(0.97); await pause();
    mark("maps"); progress(1);
    const dv0 = this.dataVersion;
    await this.repairLoaded();
    await this.migrations(); mark("meta");
    this.loaded = true;
    { const ran = !!this.quick; this.quick = null; this.quickBase = null; this.dueByDay = null; for (const w of this.loadWaiters.splice(0)) w(); for (const f of this.afterLoad.splice(0)) { try { f(); } catch { /* a put-off job */ } } this.readyAfterLoad(this.dataVersion !== dv0, ran); }
    this.watchDayTurn();
    this.copyBeforeUpdate().catch(() => {});
    // Ask the browser to keep Yuzu's storage when the device runs low (granted to installed apps); without it a full phone may clear it.
    try { (navigator as any).storage?.persist?.().then((ok: boolean) => { this.storagePersisted = ok; }).catch(() => {}); } catch { /* fine */ }
    if (this.syncConfigured()) this.syncStatus = { state: "idle", message: "Ready", at: 0 };
    // 2.4: a newer Yuzu's data was met before this start: the line stays up until a look finds otherwise.
    try { const nw = await db.getMeta<{ format: number; at: number } | null>("newerYuzu", null); if (nw && formatOf(nw) > DATA_FORMAT && this.syncConfigured()) { this.newerYuzu = nw; this.syncStatus = { state: "error", message: NEWER_YUZU, at: 0 }; } } catch { /* fine */ }
    this.readyHold++; this.bump(); this.readyHold--;
    if (typeof window !== "undefined") {
      for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, () => { this.lastInput = performance.now(); }, { capture: true, passive: true });
      // The media library (tens of thousands of files) is read once the first screen is up and the user pauses;
      // until then a card that needs a file reads just that one (see mediaUrl).
      this.mediaReady = new Promise<void>((res) => this.whenIdle(() => { this.loadMedia().then(res, res); }, 1500));
      if (db.journalSize() > 0) db.foldSoon(30000); // last session's answers into their buckets, in idle slices
      // Ask the browser not to evict our data under storage pressure (silently ignored where unsupported).
      navigator.storage?.persist?.().catch(() => {});
      // Look at the scheduler's fit in the background once enough new reviews have accumulated.
      // 2.1: it waits for a quiet minute (no tap or key). It used to start about 15 s after launch, which is when a study session
      // starts, and its ~13 s of work then ran under the first cards.
      // 2.4: the look is autoTune: it waits for enough history, checks the fit on cards it was not shown, and never re-dates a card.
      db.getMeta<number>("tuneLookedAt", 0).then((looked) => {
        const from = Math.max(looked, this.settings.fit?.at ?? 0); let since = 0; for (const r of this.reviews) if (r.ts > from) since++;
        if (since >= 1000) this.whenQuiet(() => { this.autoTune().catch(() => {}); }, 60000, 15000);
      }).catch(() => {});
      this.scheduleSync(1500);
      // Google: who is signed in, then the daily look round Drive (rota, Citrus's plan, media); status.json after syncs.
      // An expired token waits for a tap (phones block Google's window otherwise).
      this.googleBoot().then(() => { if (tokenValid()) setTimeout(() => { this.googleRefresh("start").catch(() => {}); }, 5000); }).catch(() => {});
      setInterval(() => { if (document.visibilityState === "visible" && tokenValid() && Date.now() - this.lastStatusAt > 30 * 60000) this.googleRefresh("poll").catch(() => {}); }, 10 * 60000);
      window.addEventListener("online", () => this.scheduleSync(2000));
      // While the app is open, look for changes from other devices every 5 minutes (one or two requests when nothing changed).
      setInterval(() => { if (document.visibilityState === "visible" && this.syncConfigured() && this.settings.sync.auto && this.syncStatus.state !== "syncing") this.sync("poll").catch(() => {}); }, 5 * 60000);
      // Leaving the app: push unsynced changes right away (the 8 s debounce would otherwise lose the last reviews
      // if the phone kills the tab). Coming back: pull what other devices did.
      this.whenIdle(() => { this.autoMaster().catch(() => {}); }, 3000); // retire cards past 20 years (after start-up settles)
      setTimeout(() => this.warmLibrary(), 8000); // Library tree shapes + search index, in idle slices
      db.getMeta<{ key: string; names: string[] } | null>("mediaRefs", null).then((r) => { if (r && !this.savedRefs) this.savedRefs = r; }).catch(() => {});
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") { this.readyOnHide(); if (this.dirty && this.syncConfigured()) { if (this.syncTimer) clearTimeout(this.syncTimer); this.syncTimer = null; this.sync("hidden").catch(() => {}); } }
        else { this.scheduleSync(this.dirty ? 500 : 2000); this.resumeMedia(); }
      });
      window.addEventListener("online", () => this.resumeMedia());
    } else this.mediaReady = this.loadMedia();
  }

  async saveSettings(patch: Partial<Settings>) {
    // Each synced field keeps its own change time; values are kept inside what the app can work with (05-2, 10-7).
    const prev = this.settings; const next = sanitizeSettings({ ...prev, ...patch } as Settings, DEFAULT_SETTINGS);
    // 2.1: the cleaner builds new deckOpts / deckStyles objects on every save. The caches that hang on them (deck options, story
    // roots, limits, the word dictionary and the der/die/das colours) were thrown away after every played card (its run counter is a
    // settings save) and rebuilt over the whole deck. A save that doesn't touch them keeps the objects it had.
    if (!("deckOpts" in patch) && prev.deckOpts) next.deckOpts = prev.deckOpts;
    if (!("deckStyles" in patch) && prev.deckStyles) next.deckStyles = prev.deckStyles;
    this.settings = stampChanges(prev, next, stamp(), Object.keys(patch));
    if (patch.scheduler && !this.dry) setActiveWeights(this.settings.scheduler.w);
    this.bump();
    await this.persist("saving settings", this.dbh.setMeta("settings", this.settings));
    if ((this.settings as any).updatedAt !== (prev as any).updatedAt) this.touch(); // a device-only change (colour, sound) has nothing to sync
  }

  /** Merge an import. Existing cards keep their Yuzu review state unless they had none. */
  async applyImport(res: ImportResult, onProgress?: (msg: string, frac: number) => void) {
    this.dueByDay = null; // due dates are about to change wholesale
    for (const nt of res.notetypes) this.notetypes.set(nt.id, nt);
    let newNotes = 0, newCards = 0, updated = 0, organized = 0;
    const notesOut: Note[] = []; const cardsOut: Card[] = [];
    const lastAt = (await db.getMeta<{ at: number } | null>("lastImport", null))?.at ?? 0;
    const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);
    for (const n of res.notes) {
      if (this.tombstones["n:" + n.id] !== undefined && !this.notes.has(n.id)) continue; // merged or removed in Yuzu: stays gone even when Anki edits it later (unless restored)
      const existing = this.notes.get(n.id);
      if (!existing) { newNotes++; const m = { ...n, ankiMod: n.modified }; this.notes.set(n.id, m); notesOut.push(m); continue; }
      // Did Anki change the note since the version Yuzu has? Compare with Anki's own time, not Yuzu's
      // (organizing or tagging in Yuzu must not block content fixes from the deck's author).
      const base = existing.ankiMod ?? (lastAt || existing.modified);
      if (n.modified <= base) continue;
      // Keep tags added in Yuzu (auto::…, needs-review, pack tags) when Anki's version of the note is newer.
      const keepTags = existing.tags.filter((t) => t.startsWith("auto::") || t.startsWith("needs-review::") || t.startsWith("manual::") || t.startsWith("leech") || t.startsWith("anki::") || t === "ask-claude");
      const importTags = existing.tags.includes("manual::classified") ? n.tags.filter((t) => !t.startsWith("auto::")) : n.tags;
      const userEdited = (existing.edited ?? 0) > base;
      const fields = userEdited ? existing.fields : n.fields;
      const tags = [...new Set([...importTags, ...keepTags, ...(userEdited && n.fields.join("\x1f") !== existing.fields.join("\x1f") ? ["needs-review::anki-changed"] : [])])];
      const changed = fields.join("\x1f") !== existing.fields.join("\x1f") || !sameTags(tags, existing.tags) || n.ntid !== existing.ntid;
      // stamp(): the update must win the sync against older copies on other devices.
      const merged = { ...existing, ntid: n.ntid, fields, tags, ankiMod: n.modified, modified: changed ? stamp() : existing.modified };
      if (changed) updated++;
      this.notes.set(n.id, merged); notesOut.push(merged);
    }
    const knownReviewIds = new Set(this.reviews.map((r) => r.id));
    for (const c of res.cards) {
      if ((this.tombstones["c:" + c.id] !== undefined && !this.cards.has(c.id)) || !this.notes.has(c.nid)) continue;
      const existing = this.cards.get(c.id);
      if (!existing) { const to = mapDeck(c.source, this.settings.deckMap); const m = to ? { ...c, source: to } : c; this.cards.set(c.id, m); cardsOut.push(m); newCards++; if (to) organized++; continue; }
      // Whichever side has the more recent review keeps its scheduling state. Yuzu owns the category (source) once imported.
      if (c.lastReview > existing.lastReview) { const m = { ...c, flag: existing.flag, source: existing.source, mod: stamp() /* 2.1: newer than any copy already on disk, so this one is kept */ }; this.cards.set(c.id, m); cardsOut.push(m); }
    }
    const addedReviews = res.reviews.filter((r) => !knownReviewIds.has(r.id));
    this.reviews = this.reviews.concat(addedReviews).sort((a, b) => a.ts - b.ts);
    onProgress?.("Saving note types", 0.05);
    await db.putMany("notetypes", res.notetypes);
    onProgress?.("Saving notes", 0.1);
    await db.putMany("notes", notesOut, 1000, (f) => onProgress?.("Saving notes", 0.1 + f * 0.4));
    onProgress?.("Saving cards", 0.5);
    await db.putMany("cards", cardsOut, 2000, (f) => onProgress?.("Saving cards", 0.5 + f * 0.3));
    onProgress?.("Saving reviews", 0.8);
    await db.putMany("reviews", addedReviews, 5000, (f) => onProgress?.("Saving reviews", 0.8 + f * 0.2));
    await db.setMeta("lastImport", { at: Date.now(), summary: res.summary });
    if (!this.keepSketchy) await this.stripSketchy(); // an Anki update must not bring Sketchy back
    this.bump(); this.touch();
    return { newNotes, newCards, updated, organized, reviews: addedReviews.length };
  }

  /**
   * The media library is read after start-up (a phone with 47,000 images spent seconds on it before the first screen).
   * Until it's all in, a card that needs a file reads just that one; everything that walks the whole library waits.
   */
  mediaLoaded = false; mediaReady: Promise<void> = Promise.resolve();
  private mediaEarly = new Set<string>(); private mediaMissed = false;
  private async loadMedia(): Promise<void> {
    if (typeof indexedDB === "undefined") { this.mediaLoaded = true; return; }
    try { await db.eachMediaChunk((rows) => { for (const m of rows) if (!this.media.has(m.name)) this.media.set(m.name, m.blob); }); }
    catch (e: any) { console.error("media load", e); }
    try { performance.mark("yuzu:media"); } catch { /* fine */ }
    this.mediaLoaded = true; this.dropMediaUrls(); this.mediaVersion++;
    // Redraw only when a screen asked for a file that wasn't there yet (it may now come from Drive); Today shows no media,
    // and redrawing every screen here cost up to 1.3 s on a phone right after start-up.
    if (this.mediaMissed) { this.mediaMissed = false; this.uiBump(); }
  }
  mediaUrl = (name: string): string | null => {
    const hit = this.mediaUrls.get(name); if (hit) { this.mediaUrls.delete(name); this.mediaUrls.set(name, hit); return hit; } // most recently used last
    const b = this.media.get(name);
    if (!b && !this.mediaLoaded) { // not read yet: this one file now
      if (!this.mediaEarly.has(name)) { this.mediaEarly.add(name); db.getOne<{ name: string; blob: Blob }>("media", name).then((r) => { if (r?.blob) { if (!this.media.has(name)) this.media.set(name, r.blob); this.mediaVersion++; this.uiBump(); } else this.mediaMissed = true; }).catch(() => { this.mediaMissed = true; }); }
      return null;
    }
    if (!b) { this.driveFetchOne(name); return null; }
    const u = URL.createObjectURL(b); this.mediaUrls.set(name, u);
    // Keep at most a few hundred live (a long session on the Deck shows thousands of pictures); the oldest is let go.
    if (this.mediaUrls.size > Store.MEDIA_URLS_KEPT) { const [oldName, oldUrl] = this.mediaUrls.entries().next().value!; this.mediaUrls.delete(oldName); this.revokeLater([oldUrl]); }
    return u;
  };
  private static MEDIA_URLS_KEPT = 400;
  /** Object URLs are let go a little later, so a picture still on screen (or still loading) is not cut off. */
  private revokeLater(urls: string[]) { if (urls.length && typeof URL !== "undefined" && URL.revokeObjectURL) setTimeout(() => { for (const u of urls) { try { URL.revokeObjectURL(u); } catch { /* fine */ } } }, 30000); }
  private dropMediaUrls() { const old = [...this.mediaUrls.values()]; this.mediaUrls.clear(); this.revokeLater(old); }

  /** Image occlusion from the editor: one picture, its boxes; each box is a card. */
  async addOcclusion(o: { title: string; image: string; masks: import("./occlusion").Mask[]; category: string }): Promise<string> {
    const msg = await this.importPack({ yuzu_pack: 1, id: "occlusion", category: o.category || "Medicine::Inbox", cards: [{ type: "occlusion", front: o.title || "Image occlusion", image: o.image, masks: o.masks }] });
    // the pack message counts notes; one picture is one note but a card per box
    return msg.replace(/^1 cards added/, `${o.masks.length} card${o.masks.length === 1 ? "" : "s"} added`);
  }
  async importPack(json: unknown, opts: { restoreDeleted?: boolean } = {}): Promise<string> { return (await this.importPackDetailed(json, opts)).message; }
  /**
   * Add a card pack and say exactly what happened (added / updated / unchanged / repaired / skipped and why).
   * Nothing changes in memory until the disk has all of it (one transaction): an interrupted or failed save leaves no half-import.
   * Notes the user deleted stay deleted unless `restoreDeleted`. Notes already here without cards get their cards back.
   */
  /** 2.1: the index packs are compared against (pack.ts), kept between imports while the notes stay as this import left them:
   *  a file of many packs, or card after card from the editor, no longer reads the whole collection again each time. Let go
   *  after a minute without an import (it is large). */
  private packIdx: { idx: PackIndex; key: string } | null = null; private packIdxTimer: ReturnType<typeof setTimeout> | null = null;
  /** 2.2.1: the same index as buildPackIndex(notes), made a few ms at a time with a breath between (36,000 notes took one unbroken
   *  2.8 s, most of an import). Notes go in in the same order through updatePackIndex, which files a new note exactly as a fresh
   *  build does. Null when the collection is small (built at once as before) or the notes changed during a breath. */
  private async packIndexInSlices(notesKey: () => string): Promise<PackIndex | null> {
    if (this.notes.size < 2000) return null;
    const key = notesKey(); const x = buildPackIndex([]); let batch: Note[] = []; let sliceFrom = tick();
    for (const n of this.notes.values()) {
      batch.push(n); if (batch.length < 32) continue;
      if (!updatePackIndex(x, batch)) return null; batch = [];
      if (tick() - sliceFrom > 12) { await breath(); sliceFrom = tick(); if (notesKey() !== key) return null; }
    }
    return updatePackIndex(x, batch) && notesKey() === key ? x : null;
  }
  async importPackDetailed(json: unknown, opts: { restoreDeleted?: boolean } = {}): Promise<PackSummary> {
    let withCards: Set<string> | null = null;
    const hasCards = (nid: string) => { if (!withCards) { withCards = new Set(); for (const c of this.cards.values()) withCards.add(c.nid); } return withCards.has(nid); };
    const notesKey = () => (this.notes as RevMap<string, Note>).id + ":" + (this.notes as RevMap<string, Note>).rev;
    // 2.2.1: a large collection's index is built in slices (see packIndexInSlices); the screen stays alive while it is made
    const idx = this.packIdx && this.packIdx.key === notesKey() ? this.packIdx.idx : ((await this.packIndexInSlices(notesKey)) ?? buildPackIndex(this.notes.values()));
    this.packIdx = null;
    // 2.2: cards that "Undo import" removed are not cards the user deleted: importing the file again brings them back.
    let tomb = this.tombstones; const undone = this.undoneKeys();
    if (undone.size && !opts.restoreDeleted) { tomb = Object.create(this.tombstones) as Record<string, number>; for (const key of undone) (tomb as any)[key] = undefined; }
    const r = parsePack(json, this.notes.values(), this.dry ? Date.now() : stamp(), { tombstones: tomb, restoreDeleted: opts.restoreDeleted, hasCards, index: idx });
    { let newest = 0; for (const n of r.notes) if (n.modified > newest) newest = n.modified; for (const c of r.cards) { const m = c.mod ?? 0; if (m > newest) newest = m; } if (!this.dry) observe(newest); }
    const summary = summarizePack(r);
    // Revised notes keep their existing cards (and scheduling); new cloze numbers get new cards,
    // cloze numbers that disappeared are suspended rather than deleted so sync stays consistent.
    // Existing cards are matched by note + template/cloze number, not by id: an Anki card keeps its Anki id
    // (and its scheduling) when a pack revises the note.
    const updated = new Set(r.updated); const cardsOut: Card[] = [];
    const byNoteOrd = new Map<string, Card>();
    if (updated.size) for (const c of this.cards.values()) if (updated.has(c.nid)) byNoteOrd.set(c.nid + "#" + c.ord, c);
    const kept = new Set<string>();
    for (const c of r.cards) {
      const prev = updated.has(c.nid) ? (this.cards.get(c.id) ?? byNoteOrd.get(c.nid + "#" + c.ord)) : this.cards.get(c.id);
      if (prev) { kept.add(prev.id); continue; }
      if (tomb["c:" + c.id] !== undefined && !opts.restoreDeleted) continue; // a card the user removed stays removed
      cardsOut.push(c); kept.add(c.id);
    }
    if (updated.size) {
      const now = stamp();
      for (const c of this.cards.values()) if (updated.has(c.nid) && !kept.has(c.id) && !c.suspended) cardsOut.push(stampCard(c, { ...c, suspended: true }, now, ["u"]));
    }
    const blobs: { name: string; blob: Blob }[] = [];
    for (const m of r.media) { try { const { mime, bytes } = dataUrlToBytes(m.dataUrl); blobs.push({ name: m.name, blob: new Blob([bytes as BlobPart], { type: mime }) }); } catch { /* checked by parsePack already */ } }
    const lift = [...r.notes.map((n) => "n:" + n.id), ...cardsOut.map((c) => "c:" + c.id)].filter((k) => this.tombstones[k] !== undefined && (opts.restoreDeleted || undone.has(k)));
    const saved = await this.persist("saving the new cards", (async () => {
      await this.dbh.putAtomic({ notetypes: r.notetypes, notes: r.notes, cards: cardsOut, media: blobs });
      if (lift.length) { const t = { ...this.tombstones }; for (const k of lift) { delete t[k]; if (undone.has(k)) delete t[UNDONE + k]; } await this.dbh.setMeta("tombstones", t); this.tombstones = t; }
      return true;
    })());
    if (!saved) throw new Error(`Nothing was added: ${this.saveError ?? "the cards could not be saved"}.`);
    for (const nt of r.notetypes) this.notetypes.set(nt.id, nt);
    for (const n of r.notes) this.notes.set(n.id, n);
    if (updatePackIndex(idx, r.notes)) {
      this.packIdx = { idx, key: notesKey() }; if (this.packIdxTimer) clearTimeout(this.packIdxTimer);
      this.packIdxTimer = setTimeout(() => { this.packIdx = null; this.packIdxTimer = null; }, 60000); (this.packIdxTimer as any)?.unref?.();
    }
    for (const c of cardsOut) this.cards.set(c.id, c);
    for (const b of blobs) this.media.set(b.name, b.blob);
    this.lastSimilar = r.notes.filter((n) => n.similarTo && n.tags.includes(SIMILAR_TAG) && !updated.has(n.id)).map((n) => n.id);
    this.bump(); this.touch();
    if (r.deck) await this.applyPackDeck(r.deck, String((json as any)?.id ?? (json as any)?.name ?? "pack"), summary);
    return summary;
  }
  /** A pack's deck-wide part: its look (stored for the deck; shown once the deck's look is its own) and the options it
   *  suggests, each taken only when the deck (or a deck above it) hasn't set that option: the person's choice always stands. */
  private async applyPackDeck(d: import("../import/pack").PackDeck, from: string, summary: PackSummary): Promise<void> {
    const s = this.settings; const patch: Partial<Settings> = {}; const said: string[] = [];
    const have = this.optsFor(d.path).opts; const mine = { ...(s.deckOpts?.[d.path] ?? {}) } as DeckOpts; let set = false;
    // 2.1: the language of a pack that names no deck of its own goes on the deck its cards share (d.langPath), not on the fallback deck.
    for (const k of ["ordered", "prevLine", "lang"] as const) if (d.hints[k] !== undefined && have[k] === undefined && !(k === "lang" && d.langPath && d.langPath !== d.path)) { (mine as any)[k] = d.hints[k]; set = true; }
    if (set) { patch.deckOpts = { ...(s.deckOpts ?? {}), [d.path]: mine }; if (mine.ordered && have.ordered === undefined) said.push("its new cards now come in the pack's order"); }
    if (d.hints.lang !== undefined && d.langPath && d.langPath !== d.path && this.optsFor(d.langPath).opts.lang === undefined && deckLang(s.deckOpts ?? {}, d.langPath) !== d.hints.lang) { // (not written where the deck's name already says it, like "German::…")
      const base = patch.deckOpts ?? s.deckOpts ?? {}; patch.deckOpts = { ...base, [d.langPath]: { ...(base[d.langPath] ?? {}), lang: d.hints.lang } as DeckOpts };
    }
    if (d.style) {
      const old = s.deckStyles?.[d.path];
      if (!old || old.css !== d.style.css) { patch.deckStyles = { ...(s.deckStyles ?? {}), [d.path]: { css: d.style.css, from, at: Date.now() } }; said.push(this.lookFor(d.path).own || have.look === "own" ? "its own look was updated" : "it has its own look (Deck options → Look to show it)"); }
    }
    if (Object.keys(patch).length) await this.saveSettings(patch);
    if (said.length) summary.message += ` — ${d.path.split("::").pop()}: ${said.join("; ")}`;
  }
  /** Notes the last pack import tagged as looking like an existing card (read once, by the card editor). */
  lastSimilar: string[] = [];
  takeSimilar(): string[] { const s = this.lastSimilar; this.lastSimilar = []; return s; }

  /** Apply a curation file made by Claude: deck moves, note merges (keep one note, drop the copies, union tags) and tag additions. */
  async importCuration(json: unknown, onProgress?: (msg: string, frac: number) => void): Promise<string> {
    const c = json as { yuzu_curation: 1; name?: string; decks?: Record<string, string | null>; merges?: { keep: string; drop: string[]; tags?: string[] }[]; review?: string[][]; deckopts?: Record<string, unknown>; untag?: Record<string, string[]>; tags?: Record<string, string[]>; suspend?: string[]; edits?: { id: string; fields: Record<string, string>; tags?: string[]; deck?: string }[]; packs?: unknown[]; inherit?: { from: string; to: string; word?: string }[] };
    if (!c || c.yuzu_curation !== 1) throw new Error("Not a Yuzu curation file");
    // Every part is checked: one number where text belongs used to break the collection for good (and "toString" is a deck name, not a built-in).
    const merges = (Array.isArray(c.merges) ? c.merges : []).filter((m) => m && typeof m.keep === "string").map((m) => ({ keep: m.keep, drop: strList(m.drop), tags: strTags(m.tags) }));
    const reviewGroups = (Array.isArray(c.review) ? c.review : []).map(strList).filter((g) => g.length);
    const tagMap: [string, string[]][] = c.tags && typeof c.tags === "object" && !Array.isArray(c.tags) ? Object.entries(c.tags).map(([t, ids]) => [t.trim(), strList(ids)] as [string, string[]]).filter(([t]) => !!t) : [];
    const edits = (Array.isArray(c.edits) ? c.edits : []).filter((e) => e && typeof e.id === "string" && (e.fields == null || typeof e.fields === "object")).map((e) => ({ id: e.id, fields: Object.fromEntries(Object.entries(e.fields ?? {}).filter(([, v]) => v != null).map(([k, v]) => [k, str(v)])), tags: strTags(e.tags), deck: typeof e.deck === "string" ? normCategory(e.deck) : "" }));
    const suspendIds = strList(c.suspend); const packs = Array.isArray(c.packs) ? c.packs : [];
    const now = stamp();
    const changedNotes = new Map<string, Note>(); const changedCards = new Map<string, Card>();
    const delNotes: string[] = []; const delCards: string[] = [];
    const touchNote = (id: string, f: (n: Note) => void) => { const n = changedNotes.get(id) ?? this.notes.get(id); if (!n) return; const m = { ...n, tags: [...n.tags] }; f(m); m.modified = now; changedNotes.set(id, m); this.notes.set(id, m); };
    // 1. merges
    onProgress?.("Merging duplicates", 0.1);
    let merged = 0, moved = 0, tagged = 0, dropped = 0;
    const log: { keep: string; dropped: Note[]; cards: Card[] }[] = [];
    const keepSnap = new Map<string, { note: Note; cards: Card[] }>();
    const byNid = new Map<string, Card[]>(); for (const card of this.cards.values()) (byNid.get(card.nid) ?? byNid.set(card.nid, []).get(card.nid)!).push(card);
    for (const m of merges) {
      if (!this.notes.has(m.keep)) continue;
      const entry = { keep: m.keep, dropped: [] as Note[], cards: [] as Card[] };
      if (!keepSnap.has(m.keep)) keepSnap.set(m.keep, { note: this.notes.get(m.keep)!, cards: byNid.get(m.keep) ?? [] });
      for (const d of m.drop) {
        const n = this.notes.get(d); if (!n || d === m.keep) continue;
        entry.dropped.push(n); delNotes.push(d); this.notes.delete(d);
        // 2.1: like a merge made in the app, the kept card takes over the progress of the copy when the copy was the one studied
        // (the stronger scheduling per card; before, a file's merge threw the removed copy's progress away).
        { const dropCards = byNid.get(d) ?? [];
          for (const k0 of byNid.get(m.keep) ?? []) { const kc = changedCards.get(k0.id) ?? this.cards.get(k0.id); if (!kc) continue; const dc = dropCards.find((x) => x.ord === kc.ord) ?? dropCards[0]; if (!dc || strength([dc]) <= strength([kc])) continue;
            const next = stampSchedule(kc, { ...kc, state: dc.state, due: dc.due, stability: dc.stability, difficulty: dc.difficulty, reps: dc.reps, lapses: dc.lapses, lastReview: dc.lastReview, step: dc.step }, now);
            this.cards.set(kc.id, next); changedCards.set(kc.id, next); } }
        for (const card of byNid.get(d) ?? []) { entry.cards.push(card); delCards.push(card.id); this.cards.delete(card.id); }
        this.tombstones["n:" + d] = now; dropped++;
      }
      if (entry.dropped.length) { log.push(entry); merged++; }
      if (m.tags.length) touchNote(m.keep, (n) => { for (const t of m.tags) if (!n.tags.includes(t)) n.tags.push(t); });
    }
    // 2. deck moves (exact deck path → new path; null = drop the deck)
    onProgress?.("Moving decks", 0.4);
    const decks = new Map<string, string | null>();
    if (c.decks && typeof c.decks === "object") for (const [k, v] of Object.entries(c.decks)) { if (v === null) decks.set(k, null); else { const to = normCategory(v); if (to) decks.set(k, to); } }
    for (const card of [...this.cards.values()]) {
      if (!decks.has(card.source)) continue;
      const to = decks.get(card.source)!;
      if (to === null) { delCards.push(card.id); this.cards.delete(card.id); this.tombstones["c:" + card.id] = now; const sibs = byNid.get(card.nid) ?? []; if (sibs.every((x) => !this.cards.has(x.id)) && this.notes.has(card.nid)) { delNotes.push(card.nid); this.notes.delete(card.nid); this.tombstones["n:" + card.nid] = now; } dropped++; continue; }
      if (to === card.source) continue;
      const m = stampCard(card, { ...card, source: to }, now, ["d"]); this.cards.set(card.id, m); changedCards.set(card.id, m); moved++;
    }
    // 3. tags
    let untagged = 0;
    onProgress?.("Tagging", 0.7);
    // 2.1: a tag, untag, edit or suspend that names a card this same file adds (in its packs) used to be dropped without a word,
    // because the packs come in last. What the first pass can't find is kept and applied once the packs are in (existing cards: as before).
    const lateTags: [string, string][] = []; const lateUntags: [string, string][] = []; const lateEdits: typeof edits = []; const lateSuspend: string[] = [];
    for (const [tag, ids] of tagMap) for (const id of ids) { const n = this.notes.get(id); if (!n) lateTags.push([tag, id]); if (n && !n.tags.includes(tag)) { touchNote(id, (x) => x.tags.push(tag)); tagged++; } }
    // "untag": { tag: [note ids] } takes a tag off again (e.g. needs-review::similar on lines a story repeats on purpose)
    if (c.untag && typeof c.untag === "object") for (const [tag, ids] of Object.entries(c.untag as Record<string, unknown>)) for (const id of strList(ids)) { const n = this.notes.get(id); if (!n) lateUntags.push([tag, id]); if (n && n.tags.includes(tag)) { touchNote(id, (x) => { x.tags = x.tags.filter((t) => t !== tag); if (tag === "needs-review::similar") delete x.similarTo; }); untagged++; } }
    // "after": { note id: note id | null } — a note's new cards wait until the other note has been started (null lifts it).
    // Either side may be a card of a pack in this same file, "pack:<pack id>#<card id>"; those are set once the packs are in (step 8).
    let gated = 0, lifted = 0;
    const packRef = (x: string) => (x.startsWith("pack:") ? Store.packNoteId(x.slice(5).split("#")[0], x.slice(5).split("#").slice(1).join("#")) : x);
    const waits: [string, string | undefined][] = (c as any).after && typeof (c as any).after === "object" ? Object.entries((c as any).after as Record<string, unknown>).map(([id, to]) => { const k = packRef(id.trim()); const w = typeof to === "string" && to.trim() ? packRef(to.trim()) : undefined; return [k, w && w !== k ? w : undefined]; }) : [];
    const laterWaits: typeof waits = [];
    for (const [id, want] of waits) { const n = this.notes.get(id); if (!n) { laterWaits.push([id, want]); continue; } if ((n.after ?? undefined) !== want) { touchNote(id, (x) => { if (want) x.after = want; else delete x.after; }); if (want) gated++; else lifted++; } }
    for (const g of reviewGroups) for (const id of g) { const n = this.notes.get(id); if (n && !n.tags.includes("needs-review::similar")) touchNote(id, (x) => x.tags.push("needs-review::similar")); }
    // "deckopts": { deck path: { story, tint, reward, lang, ordered, prevLine } } — what a deck file may say about a deck. The
    // story's own content (colours, reward lines) is updated; the other options are taken only where nothing is set yet.
    let deckSet = 0;
    if (c.deckopts && typeof c.deckopts === "object") {
      const clean = cleanDeckOpts(c.deckopts); const map = { ...(this.settings.deckOpts ?? {}) }; let diff = false;
      for (const [path, o] of Object.entries(clean)) { if (!o) continue; const mine = { ...(map[path] ?? {}) } as Record<string, unknown>; const have = this.optsFor(path).opts as Record<string, unknown>; let ch = false;
        for (const k of ["tint", "reward"] as const) if (o[k] !== undefined && JSON.stringify(mine[k]) !== JSON.stringify(o[k])) { mine[k] = o[k]; ch = true; }
        for (const k of ["story", "lang", "ordered", "prevLine"] as const) if (o[k] !== undefined && have[k] === undefined) { mine[k] = o[k]; ch = true; }
        // the look, a daily cap, an unlock rule, the clock and the ladder belong to the very deck they are written on (a cap inside a capped deck still counts), so they are taken where that deck itself has none
        for (const k of ["look", "newPerDay", "newPerChapter", "unlockAfter", "clock", "ladder", "side", "playInOrder"] as const) if (o[k] !== undefined && mine[k] === undefined) { mine[k] = o[k]; ch = true; }
        if (ch) { map[path] = mine as DeckOpts; diff = true; deckSet++; } }
      if (diff) await this.saveSettings({ deckOpts: map });
    }
    // 4. edits: rewrite fields of existing notes in place (note type, cards and review history stay).
    // Marked as edited, so a later Anki update of the same note is flagged instead of overwriting the fix.
    let edited = 0;
    for (const e of edits) {
      const n = changedNotes.get(e.id) ?? this.notes.get(e.id); if (!n) { lateEdits.push(e); continue; }
      const fields = [...n.fields]; let diff = false;
      for (const [k, v] of Object.entries(e.fields)) { const i = Number(k); if (Number.isInteger(i) && i >= 0 && i < fields.length && fields[i] !== v) { fields[i] = v; diff = true; } }
      // A single note can be sent to another deck (all its cards go; review history stays).
      if (e.deck) for (const card of byNid.get(e.id) ?? []) { const cur = changedCards.get(card.id) ?? this.cards.get(card.id); if (cur && cur.source !== e.deck) { const m = stampCard(cur, { ...cur, source: e.deck }, now, ["d"]); this.cards.set(card.id, m); changedCards.set(card.id, m); moved++; } }
      if (!diff && !e.tags.length) continue;
      // 2.1: an edit that is already in (same text, marked as edited, its tags there) writes nothing: importing a file a second
      // time used to stamp every such note again (and send them all through the next sync).
      if (!diff && e.tags.every((t) => n.tags.includes(t)) && (n.edited || !Object.keys(e.fields).length)) continue;
      touchNote(e.id, (x) => { x.fields = fields; x.edited = now; for (const t of e.tags) if (!x.tags.includes(t)) x.tags.push(t); });
      if (diff) edited++;
    }
    // 5. suspend (e.g. notes the deck's author removed in Anki): history kept, reversible from the Library.
    let suspended = 0;
    for (const id of suspendIds) if (!this.notes.has(id)) lateSuspend.push(id);
    for (const id of suspendIds) for (const card of byNid.get(id) ?? []) { const cur = changedCards.get(card.id) ?? this.cards.get(card.id); if (cur && !cur.suspended) { const m = stampCard(cur, { ...cur, suspended: true }, now, ["u"]); this.cards.set(card.id, m); changedCards.set(card.id, m); suspended++; } }
    // Remember where Anki decks belong, so later imports land new cards in the right category by themselves.
    const learned = Object.fromEntries([...decks].filter(([, v]) => typeof v === "string")) as Record<string, string>;
    if (Object.keys(learned).length) await this.saveSettings({ deckMap: { ...this.settings.deckMap, ...learned } });
    onProgress?.("Saving", 0.85);
    await this.dbh.putMany("notes", [...changedNotes.values()]); await this.dbh.putMany("cards", [...changedCards.values()]);
    if (delNotes.length) await this.dbh.deleteMany("notes", delNotes); if (delCards.length) await this.dbh.deleteMany("cards", delCards);
    await this.dbh.setMeta("tombstones", this.tombstones);
    this.mergeLog = [...log.map((e, i) => ({ at: now + i, keep: e.keep, dropped: e.dropped, cards: e.cards, keepBefore: keepSnap.get(e.keep)!.note, keepCardsBefore: keepSnap.get(e.keep)!.cards })), ...this.mergeLog].slice(0, 1000);
    await this.dbh.setMeta("mergeLog2", this.mergeLog);
    this.bump(); this.touch();
    // 6a. Marks "needs improving" on the notes this file dealt with are cleared.
    const dealt = [...new Set([...edits.map((e) => e.id), ...suspendIds, ...strList((c as any).resolved)])].filter((id) => this.improve[id]?.r.length || this.notes.get(id)?.tags.includes("ask-claude"));
    if (dealt.length) await this.clearImprove(dealt);
    // 6. card packs carried in the same file (new cards, placed by their own category)
    const packMsgs: string[] = [];
    for (const [i, p] of packs.entries()) { onProgress?.(`Adding cards (${i + 1}/${packs.length})`, 0.9 + (0.1 * i) / packs.length); packMsgs.push(`${str((p as any)?.name) || "Pack"}: ${await this.importPack(p).catch((e: any) => e?.message ?? String(e))}.`); }
    // 8. waits whose note came with a pack of this file (before 1.16 they only held on a second import)
    if (laterWaits.length) { const out: Note[] = []; for (const [id, want] of laterWaits) { const n = this.notes.get(id); if (!n || (n.after ?? undefined) === want) continue; const m = { ...n, modified: stamp() }; if (want) m.after = want; else delete m.after; this.notes.set(id, m); out.push(m); }
      if (out.length) { await this.dbh.putMany("notes", out); for (const m of out) { if (m.after) gated++; else lifted++; } this.bump(); } }
    // 2.1: the second pass (see step 3): only for notes that were not here before this file's packs.
    if (packs.length && (lateTags.length || lateUntags.length || lateEdits.length || lateSuspend.length)) {
      const t4 = stamp(); const outN = new Map<string, Note>(); const outC: Card[] = [];
      const touch2 = (id: string, f: (n: Note) => void) => { const n = outN.get(id) ?? this.notes.get(id); if (!n) return; const m = { ...n, tags: [...n.tags] }; f(m); m.modified = Math.max(t4, n.modified + 1); outN.set(id, m); this.notes.set(id, m); };
      for (const [tag, id] of lateTags) { const n = this.notes.get(id); if (n && !n.tags.includes(tag)) { touch2(id, (x) => x.tags.push(tag)); tagged++; } }
      for (const [tag, id] of lateUntags) { const n = this.notes.get(id); if (n && n.tags.includes(tag)) { touch2(id, (x) => { x.tags = x.tags.filter((t) => t !== tag); if (tag === "needs-review::similar") delete x.similarTo; }); untagged++; } }
      const want = new Set<string>([...lateEdits.filter((e) => e.deck).map((e) => e.id), ...lateSuspend]); const cardsNow = new Map<string, Card[]>();
      if (want.size) for (const card of this.cards.values()) if (want.has(card.nid)) (cardsNow.get(card.nid) ?? cardsNow.set(card.nid, []).get(card.nid)!).push(card);
      // An edit's tags and its deck move reach such a card. Its new text does not: the pack in this same file says what the card
      // reads, and on a second import of the file the pack (which comes after the edits) would put its own text back anyway.
      for (const e of lateEdits) {
        const n = this.notes.get(e.id); if (!n) continue;
        if (e.deck) for (const card of cardsNow.get(e.id) ?? []) { const cur = this.cards.get(card.id); if (cur && cur.source !== e.deck) { const m = stampCard(cur, { ...cur, source: e.deck }, t4, ["d"]); this.cards.set(card.id, m); outC.push(m); moved++; } }
        if (e.tags.some((t) => !n.tags.includes(t))) touch2(e.id, (x) => { for (const t of e.tags) if (!x.tags.includes(t)) x.tags.push(t); });
      }
      for (const id of lateSuspend) for (const card of cardsNow.get(id) ?? []) { const cur = this.cards.get(card.id); if (cur && !cur.suspended) { const m = stampCard(cur, { ...cur, suspended: true }, t4, ["u"]); this.cards.set(card.id, m); outC.push(m); suspended++; } }
      if (outN.size || outC.length) { await this.dbh.putMany("notes", [...outN.values()]); await this.dbh.putMany("cards", outC); this.bump(); this.touch(); }
    }
    // 2.0.7 "sequence": { root, order: [note ids] } (or a list of those): the order a deck set to Play in order goes through.
    // Each listed note that exists gets seq = its place (1..N), replacing any line number it had (scheduling untouched; syncs
    // like any note change). Unknown ids are skipped. Notes under the root that the list leaves out keep their old order
    // but move after the whole list, so a stale line number from an older pack can't cut in.
    let sequenced = 0;
    { const sq = (c as any).sequence; const list = (Array.isArray(sq) ? sq : sq && typeof sq === "object" ? [sq] : []) as Record<string, unknown>[]; const out: Note[] = []; const t3 = stamp();
      for (const x of list.slice(0, 20)) { const root = typeof x?.root === "string" ? normCategory(x.root) : ""; const order = Array.isArray(x?.order) ? x.order : []; if (!order.length) continue;
        const listed = new Set<string>(); let n = 0;
        for (const raw of order.slice(0, 500_000)) { if (typeof raw !== "string" || !raw.trim()) continue; const id = packRef(raw.trim()); if (listed.has(id)) continue; const note = this.notes.get(id); if (!note) continue; listed.add(id); n++;
          if (note.seq !== n) { const m = { ...note, seq: n, modified: Math.max(t3, note.modified + 1) }; this.notes.set(id, m); out.push(m); sequenced++; } }
        if (root && n) { const rest = new Set<string>(); for (const card of this.cards.values()) if ((card.source === root || card.source.startsWith(root + "::")) && !listed.has(card.nid) && this.notes.get(card.nid)?.seq !== undefined) rest.add(card.nid);
          const tail = [...rest].map((id) => this.notes.get(id)!).sort(compareLines);
          tail.forEach((note, i) => { const want = n + 1 + i; if (note.seq !== want) { const m = { ...note, seq: want, modified: Math.max(t3, note.modified + 1) }; this.notes.set(note.id, m); out.push(m); } }); } }
      if (out.length) { await this.dbh.putMany("notes", out); this.lineCache.clear(); this.bump(); this.touch(); } }
    // 2.0 (after the packs, so either side may name a card of a pack in this file as "pack:<pack id>#<card id>"):
    //   "accept": { note id: { c1: [...], word: [...], meaning: [...], answer: [...] } }  other right answers (null removes them)
    //   "read":   { note id: "once" | "recap:30" | null }  read-once pages
    //   "move":   { note id: "deck path" }  one note (all its cards, with their progress) to another deck
    //   "codex":  { root, entries: [...] } or a list of those  a story's codex (lib/codex.ts)
    let accepted = 0, paged = 0, codexed = 0; const extraNotes: Note[] = []; const cx = c as any; const t2 = stamp();
    const setNote = (id: string, f: (n: Note) => boolean) => { const n = this.notes.get(packRef(id.trim())); if (!n) return false; const m = { ...n }; if (!f(m)) return false; m.modified = t2; this.notes.set(m.id, m); extraNotes.push(m); return true; };
    if (cx.accept && typeof cx.accept === "object" && !Array.isArray(cx.accept)) for (const [id, v] of Object.entries(cx.accept as Record<string, unknown>).slice(0, 100_000)) if (setNote(id, (n) => { const a = v === null ? undefined : cleanAccept(v); if (JSON.stringify(n.accept ?? null) === JSON.stringify(a ?? null)) return false; if (a) n.accept = a; else delete n.accept; return true; })) accepted++;
    if (cx.read && typeof cx.read === "object" && !Array.isArray(cx.read)) for (const [id, v] of Object.entries(cx.read as Record<string, unknown>).slice(0, 100_000)) if (setNote(id, (n) => { const r = v === null ? undefined : cleanRead(v); if ((n.read ?? "") === (r ?? "")) return false; if (r) n.read = r; else delete n.read; return true; })) paged++;
    if (extraNotes.length) { await this.dbh.putMany("notes", extraNotes); this.bump(); this.touch(); }
    if (cx.move && typeof cx.move === "object" && !Array.isArray(cx.move)) { const out: Card[] = []; const byN = new Map<string, Card[]>(); for (const card of this.cards.values()) (byN.get(card.nid) ?? byN.set(card.nid, []).get(card.nid)!).push(card);
      for (const [id, to0] of Object.entries(cx.move as Record<string, unknown>).slice(0, 100_000)) { const to = typeof to0 === "string" ? normCategory(to0) : ""; if (!to) continue; for (const card of byN.get(packRef(id.trim())) ?? []) if (card.source !== to) { const m = stampCard(card, { ...card, source: to }, t2, ["d"]); this.cards.set(m.id, m); out.push(m); } }
      if (out.length) { await this.dbh.putMany("cards", out); moved += out.length; this.bump(); this.touch(); } }
    if (cx.codex && typeof cx.codex === "object") { const list = (Array.isArray(cx.codex) ? cx.codex : [cx.codex]) as Record<string, unknown>[]; const map = { ...(this.settings.codex ?? {}) }; let ch = false;
      for (const x of list.slice(0, 50)) { const root = typeof x?.root === "string" ? normCategory(x.root) : ""; if (!root) continue; if (x.entries === null) { if (map[root]) { map[root] = null; ch = true; } continue; }
        const entries = cleanCodex((x.entries as unknown[] | undefined)?.map((e: any) => (e && typeof e === "object" ? { ...e, unlock: typeof e.unlock === "string" ? e.unlock.replace(/^note:(pack:.+)$/, (_m: string, r: string) => "note:" + packRef(r)) : e.unlock, update: Array.isArray(e.update) ? e.update.map((u: any) => (u && typeof u.unlock === "string" ? { ...u, unlock: u.unlock.replace(/^note:(pack:.+)$/, (_m: string, r: string) => "note:" + packRef(r)) } : u)) : e.update } : e)));
        if (entries.length && JSON.stringify(map[root]) !== JSON.stringify(entries)) { map[root] = entries; ch = true; codexed += entries.length; } }
      if (ch) await this.saveSettings({ codex: map }); }
    // 7. inherit: a note hands its study progress to another note (a downloaded word → the same word in the owner's deck).
    // Directions are matched by what the question shows: the "from" card whose question template shows its `word` field
    // feeds the word → meaning card (first card) of "to", the other one feeds the second. Only real progress moves, and
    // only onto a card that knows less. "to" may name a card of a pack in this same file: "pack:<pack id>#<card id>".
    let inherited = 0;
    const inh = (Array.isArray(c.inherit) ? c.inherit : []).filter((x) => x && typeof x.from === "string" && typeof x.to === "string");
    if (inh.length) {
      const cardsOf = new Map<string, Card[]>(); for (const card of this.cards.values()) (cardsOf.get(card.nid) ?? cardsOf.set(card.nid, []).get(card.nid)!).push(card);
      const out: Card[] = []; const t = stamp();
      for (const x of inh) {
        const toId = x.to.startsWith("pack:") ? "p" + packHash(x.to.slice(5)) : x.to;
        const fromNote = this.notes.get(x.from); const toCards = (cardsOf.get(toId) ?? []).slice().sort((a, b) => a.ord - b.ord); if (!fromNote || !toCards.length) continue;
        const nt = this.notetypes.get(fromNote.ntid); const word = typeof x.word === "string" ? x.word.trim() : "";
        const shows = word ? new RegExp("\\{\\{[^}]*\\b" + word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\}\\}") : null;
        for (const fc of cardsOf.get(x.from) ?? []) {
          if (!fc.reps || fc.state === "new") continue;
          let ord = fc.ord; const q = nt?.templates[fc.ord]?.qfmt;
          if (shows && q != null && nt?.kind !== "cloze") ord = shows.test(q) ? 0 : 1;
          const cur0 = toCards.find((k) => k.ord === ord); const cur = cur0 && this.cards.get(cur0.id); if (!cur) continue;
          if (cur.reps && cur.stability >= fc.stability) continue;
          const next = stampSchedule(cur, { ...cur, state: fc.state, due: fc.due, stability: fc.stability, difficulty: fc.difficulty, reps: fc.reps, lapses: fc.lapses, lastReview: fc.lastReview, step: fc.step }, t);
          this.cards.set(next.id, next); out.push(next); inherited++;
        }
      }
      if (out.length) { await this.dbh.putMany("cards", out); this.bump(); this.touch(); }
    }
    // 9. "rename": { old deck path: new path } — a deck and everything under it, with its options and look (1.16)
    let renamed = 0;
    if ((c as any).rename && typeof (c as any).rename === "object" && !Array.isArray((c as any).rename)) for (const [from, to] of Object.entries((c as any).rename as Record<string, unknown>).slice(0, 200)) { const t = typeof to === "string" ? normCategory(to) : ""; if (from && t && from !== t && this.renameClash(from, t).moving > 0) { await this.renamePath(from, t); renamed++; } }
    if (renamed) this.lastRename = null; // one file's renames are not one Undo
    // 2.4: what the file named and found no card for (only counted, after everything is in: nothing is written here). A card
    // this same import removed (a merged copy, a dropped deck) is not a miss.
    { const gone = new Set(delNotes); const miss: Record<string, number> = {}; const cxm = c as any;
      // (looked up the way each part itself looks: edits, tags and pauses by the note's id as written, the rest also as "pack:<pack>#<card>")
      const look = (kind: string, id: unknown, asWritten = false) => { if (typeof id !== "string" || !id.trim()) return; const key = asWritten ? id : packRef(id.trim()); if (!this.notes.has(key) && !gone.has(key)) miss[kind] = (miss[kind] ?? 0) + 1; };
      const keysOf = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v as object).slice(0, 100_000) : []);
      for (const e of edits) look("edit", e.id, true);
      for (const [, ids] of tagMap) for (const id of ids) look("tag", id, true);
      for (const tag of keysOf(c.untag)) for (const id of strList((c.untag as Record<string, unknown>)[tag])) look("tag", id, true);
      for (const id of suspendIds) look("pause", id, true);
      for (const [id] of waits) look("wait", id);
      { const sq = cxm.sequence; for (const x of ((Array.isArray(sq) ? sq : sq && typeof sq === "object" ? [sq] : []) as Record<string, unknown>[]).slice(0, 20)) for (const raw of (Array.isArray(x?.order) ? x.order : []).slice(0, 500_000)) look("order", raw); }
      for (const id of keysOf(cxm.accept)) look("answer", id);
      for (const id of keysOf(cxm.read)) look("page", id);
      for (const id of keysOf(cxm.move)) look("move", id);
      this.importMiss = miss; }
    const missed = Store.missLine(this.importMiss, false);
    const k = countOf; const did = [sequenced ? `${k(sequenced, "note")} put in play order` : "", renamed ? `${k(renamed, "deck")} renamed` : "", accepted ? `${k(accepted, "note")} given other right answers` : "", paged ? `${k(paged, "page")} set to be read once` : "", codexed ? `${k(codexed, "codex entry", "codex entries")} written` : "", merged ? `${k(merged, "duplicate group")} merged (${k(dropped, "note")} removed)` : dropped ? `${k(dropped, "note")} removed` : "", moved ? `${k(moved, "card")} moved to new categories` : "", untagged ? `${k(untagged, "review flag")} cleared` : "", gated ? `${k(gated, "card")} set to wait for another card` : "", lifted ? `${k(lifted, "card")} no longer ${lifted === 1 ? "waits" : "wait"} for another card` : "", deckSet ? `${k(deckSet, "deck")} got story settings` : "", inherited ? `study progress carried over to ${k(inherited, "card")}` : "", tagged ? `${k(tagged, "tag")} added` : "", reviewGroups.length ? `${k(reviewGroups.length, "similar pair")} tagged needs-review::similar` : "", edited ? `${k(edited, "card")} improved` : "", suspended ? `${k(suspended, "card")} suspended` : ""].filter(Boolean);
    return `${did.length ? did.join(", ").replace(/^./, (x) => x.toUpperCase()) + "." : "Nothing to change."}${packMsgs.length ? " " + packMsgs.join(" ") : ""}${missed ? " " + missed : ""}`;
  }

  // ---- 2.2: look before an import, and take it back -------------------------------------------------------------
  // Preview: the file is applied to a throw-away copy of the collection (the same import code, every write dropped), and what
  // changed in the copy is told in plain lines. Nothing in this store or on the disk moves.
  // Undo: a recorded import keeps what each changed note, card and setting was before (only the parts that changed), on the
  // disk too, for the last import. "Undo import" puts those back as new changes, so they sync like any edit.
  importUndo: ImportUndoInfo | null = null;
  /** 2.4: what the last curation file named and found no card for, by kind (edit, tag, pause, wait, order, answer, page, move). */
  importMiss: Record<string, number> = {};
  /** Those misses in one plain line ("" when there are none). `would`: for the look before an import. */
  static missLine(miss: Record<string, number>, would: boolean): string {
    const k = countOf; const words: [string, (n: number) => string][] = [["edit", (n) => k(n, "text edit")], ["tag", (n) => k(n, "tag change")], ["pause", (n) => k(n, "pause")], ["wait", (n) => k(n, "waiting rule")], ["order", (n) => `${k(n, "place")} in the play order`], ["answer", (n) => `${k(n, "set")} of other right answers`], ["page", (n) => k(n, "read-once mark")], ["move", (n) => k(n, "move")]];
    const parts = words.filter(([key]) => miss[key] > 0).map(([key, f]) => f(miss[key])); if (!parts.length) return "";
    // (calm on purpose: a deck file lists the cards of its older versions too, so a normal import of one names thousands of cards that are not here)
    return `${would ? "Would be left out" : "Left out"}, as the cards they name are not in your collection (a deck file can also list cards of its older versions): ${parts.join(", ")}.`;
  }
  private importRec: ImportRecord | null = null; private recDepth = 0;
  /** The import being recorded right now (its own writes, and what landed from elsewhere meanwhile), and whether a sync asked to run during it. */
  private rec: ImportRec | null = null; private syncAfterRec = false;
  /** Notes ("n:<id>") and cards ("c:<id>") that are gone because an "Undo import" removed them, here or on another device, and
   *  that were not deleted by hand since: importing the file again brings them back. */
  private undoneKeys(): Set<string> {
    const out = new Set<string>(); const t = this.tombstones;
    for (const k in t) if (k.charCodeAt(0) === 117 && k.startsWith(UNDONE)) { const key = k.slice(UNDONE.length); if (t[key] !== undefined && t[k] >= t[key]) out.add(key); }
    return out;
  }
  private importSnap(): ImportSnap { return { notes: new Map(this.notes), cards: new Map(this.cards), settings: this.settings, at: stamp() }; }
  /** Start listening to the database: `own` hears what the import writes, `other` what anything else writes meanwhile. */
  private startRec(s: ImportSnap): ImportRec {
    const r: ImportRec = { notes: new Map(), cards: new Map(), baseN: new Map(), baseC: new Map(), improve: new Map(), improveNow: this.improve, own: () => {}, other: () => {} };
    const mine = <T extends { id: string }>(wrote: Map<string, { b: T | undefined; w: T | null }>, base: Map<string, T | null>, was: Map<string, T>, id: string, w: T | null) => {
      const e = wrote.get(id); if (e) e.w = w; else wrote.set(id, { b: base.has(id) ? base.get(id) ?? undefined : was.get(id), w });
    };
    r.own = (store, values, keys) => {
      if (store === "notes") { for (const v of values ?? []) mine(r.notes, r.baseN, s.notes, (v as Note).id, v as Note); for (const id of keys ?? []) mine(r.notes, r.baseN, s.notes, String(id), null); }
      else if (store === "cards") { for (const v of values ?? []) mine(r.cards, r.baseC, s.cards, (v as Card).id, v as Card); for (const id of keys ?? []) mine(r.cards, r.baseC, s.cards, String(id), null); }
      else if (store === "meta:improve") { const next = (values?.[0] ?? {}) as Record<string, ImproveMark>; for (const id of new Set([...Object.keys(next), ...Object.keys(r.improveNow)])) if (next[id] !== r.improveNow[id] && !r.improve.has(id)) r.improve.set(id, r.improveNow[id] ?? null); r.improveNow = next; }
    };
    r.other = (store, values, keys) => {
      if (store === "notes") { for (const v of values ?? []) if (!r.notes.has((v as Note).id)) r.baseN.set((v as Note).id, v as Note); for (const id of keys ?? []) if (!r.notes.has(String(id))) r.baseN.set(String(id), null); }
      else if (store === "cards") { for (const v of values ?? []) if (!r.cards.has((v as Card).id)) r.baseC.set((v as Card).id, v as Card); for (const id of keys ?? []) if (!r.cards.has(String(id))) r.baseC.set(String(id), null); }
      else if (store === "meta:improve") r.improveNow = (values?.[0] ?? {}) as Record<string, ImproveMark>;
    };
    return r;
  }
  /** A note or card before and after the import: from the import's own writes when it was recorded, else the snapshot against now. */
  private recView(s: ImportSnap, r: ImportRec | null) {
    return {
      nWas: (id: string): Note | undefined => { const e = r?.notes.get(id); return e ? e.b : s.notes.get(id); }, nNow: (id: string): Note | undefined => { const e = r?.notes.get(id); return e ? e.w ?? undefined : this.notes.get(id); },
      cWas: (id: string): Card | undefined => { const e = r?.cards.get(id); return e ? e.b : s.cards.get(id); }, cNow: (id: string): Card | undefined => { const e = r?.cards.get(id); return e ? e.w ?? undefined : this.cards.get(id); },
    };
  }
  /** What changed since the snapshot. With `r` (a recorded import): only what the import wrote itself, each from the value it had just
   *  before the import's first write of it; what only something else wrote or merged meanwhile (a review, an edit, a sync) is not in it. */
  private importDiff(s: ImportSnap, r: ImportRec | null = null): ImportDiff {
    const d: ImportDiff = { addedNotes: [], addedCards: [], removedNotes: [], removedCards: [], notes: [], cards: [], settings: [] };
    const part = <T extends object>(o: T, n: T, skip: Set<string>): ImportPart | null => {
      const b: Record<string, unknown> = {}; const x: string[] = []; const h: Record<string, string> = {};
      for (const k of new Set([...Object.keys(o), ...Object.keys(n)])) {
        if (skip.has(k)) continue; const ov = (o as any)[k], nv = (n as any)[k]; if (ov === nv) continue;
        const oj = JSON.stringify(ov), nj = JSON.stringify(nv); if (oj === nj) continue;
        if (ov === undefined) x.push(k); else b[k] = ov; h[k] = h32(nj ?? "u");
      }
      return x.length || Object.keys(b).length ? { id: (o as any).id, b, x, h } : null;
    };
    const each = <T extends { id: string }>(now: Map<string, T>, was: Map<string, T>, wrote: Map<string, { b: T | undefined; w: T | null }> | undefined, skip: Set<string>, added: string[], removed: T[], parts: ImportPart[]) => {
      const one = (id: string, o: T | undefined, n: T | null | undefined) => { if (o === n || (!o && !n)) return; if (!o) added.push(id); else if (!n) removed.push(o); else { const p = part(o, n, skip); if (p) parts.push(p); } };
      if (wrote) { for (const [id, e] of wrote) one(id, e.b, e.w); return; } /* a recorded import: exactly what went through its own writes, nothing else */
      for (const [id, n] of now) one(id, was.get(id), n);
      for (const [id, o] of was) if (!now.has(id)) one(id, o, undefined);
    };
    each(this.notes, s.notes, r?.notes, NOTE_SKIP, d.addedNotes, d.removedNotes, d.notes);
    each(this.cards, s.cards, r?.cards, CARD_SKIP, d.addedCards, d.removedCards, d.cards);
    if (s.settings !== this.settings) for (const k of new Set([...syncedKeys(s.settings as any), ...syncedKeys(this.settings as any)])) {
      const ov = settingAt(s.settings, k), nv = settingAt(this.settings, k); if (ov === nv) continue; const oj = JSON.stringify(ov), nj = JSON.stringify(nv); if (oj === nj || (ov == null && nv == null)) continue;
      d.settings.push({ k, b: ov ?? null, h: h32(nj ?? "u") });
    }
    return d;
  }
  /** What a diff comes to, in everyday words (used for the preview and for the line kept with the undo). */
  private describeImport(d: ImportDiff, s: ImportSnap, r: ImportRec | null = null): { lines: string[]; warn: string[]; counts: Record<string, number> } {
    const k = countOf; const { nWas, nNow, cWas, cNow } = this.recView(s, r); const c: Record<string, number> = {}; const add = (key: string, n = 1) => { c[key] = (c[key] ?? 0) + n; };
    const fresh = new Set(d.addedNotes); c.notesAdded = d.addedNotes.length;
    for (const id of d.addedCards) add(fresh.has(cNow(id)?.nid ?? "") ? "cardsAdded" : "cardsMade");
    c.notesRemoved = d.removedNotes.length; c.cardsRemoved = d.removedCards.length;
    for (const p of d.notes) {
      const o = nWas(p.id), n = nNow(p.id); if (!o || !n) continue;
      if ("fields" in p.h) { add("textEdited"); if (o.editBase !== undefined) add("handEdits"); }
      if ("tags" in p.h) { const was = new Set(o.tags), is = new Set(n.tags); if (n.tags.some((t) => !was.has(t))) add("tagged"); if (o.tags.some((t) => !is.has(t))) add("untagged"); }
      if ("seq" in p.h) add("placed"); if ("after" in p.h) add(n.after ? "waits" : "waitsLifted"); if ("accept" in p.h) add("answers"); if ("read" in p.h) add("pages");
    }
    for (const p of d.cards) {
      const o = cWas(p.id), n = cNow(p.id); if (!o || !n) continue;
      if ("suspended" in p.h) add(n.suspended ? "paused" : "unpaused"); if ("source" in p.h) add("moved"); if ("flag" in p.h) add("flagged");
      if (SCHED_KEYS.some((x) => x in p.h)) add("progress");
    }
    const decks = new Set<string>(); const optNames: string[] = [];
    for (const x of d.settings) {
      const i = x.k.indexOf("."); const top = i < 0 ? x.k : x.k.slice(0, i), sub = i < 0 ? "" : x.k.slice(i + 1);
      if (top === "deckOpts") { decks.add(sub); if (optNames.length < 3) optNames.push(sub.split("::").pop() ?? sub); } else if (top === "deckStyles") add("looks"); else if (top === "codex") add("codex"); else if (top !== "deckMap") add("otherSettings");
    }
    c.decksSet = decks.size;
    const lines: string[] = [];
    if (c.notesAdded) lines.push(c.notesAdded === (c.cardsAdded ?? 0) ? `Adds ${k(c.notesAdded, "card")}` : `Adds ${k(c.notesAdded, "note")} (${k(c.cardsAdded ?? 0, "card")})`);
    if (c.cardsMade) lines.push(`Makes ${k(c.cardsMade, "new card")} for notes you already have`);
    if (c.notesRemoved) lines.push(`Removes ${k(c.notesRemoved, "note")} (${k(c.cardsRemoved, "card")}): duplicates merged into another card, or a deck the file drops`);
    else if (c.cardsRemoved) lines.push(`Removes ${k(c.cardsRemoved, "card")}`);
    if (c.textEdited) lines.push(`Changes the text of ${k(c.textEdited, "note")}`);
    if (c.tagged) lines.push(`Adds tags to ${k(c.tagged, "note")}`);
    if (c.untagged) lines.push(`Takes tags off ${k(c.untagged, "note")}`);
    if (c.placed) lines.push(`Puts ${k(c.placed, "note")} in the play order`);
    if (c.waits) lines.push(`Makes ${k(c.waits, "note")} wait for another card first`);
    if (c.waitsLifted) lines.push(`Lifts the wait on ${k(c.waitsLifted, "note")}`);
    if (c.answers) lines.push(`Changes the other right answers of ${k(c.answers, "note")}`);
    if (c.pages) lines.push(`Changes which pages are read once (${k(c.pages, "note")})`);
    if (c.paused) lines.push(`Pauses ${k(c.paused, "card")}`);
    if (c.unpaused) lines.push(`Un-pauses ${k(c.unpaused, "card")}`);
    if (c.moved) lines.push(`Moves ${k(c.moved, "card")} to another deck`);
    if (c.flagged) lines.push(`Changes the flag on ${k(c.flagged, "card")}`);
    if (c.progress) lines.push(`Carries study progress over to ${k(c.progress, "card")}`);
    if (c.decksSet) lines.push(`Sets options on ${k(c.decksSet, "deck")} (${optNames.join(", ")}${c.decksSet > optNames.length ? ", …" : ""})`);
    if (c.looks) lines.push(`Gives ${k(c.looks, "deck")} ${c.looks === 1 ? "its" : "their"} own look`);
    if (c.codex) lines.push(`Writes the codex of ${k(c.codex, "story", "stories")}`);
    if (c.otherSettings) lines.push(`Changes ${k(c.otherSettings, "other setting")} (pins, saved searches or renamed decks)`);
    const warn: string[] = [];
    if (c.handEdits) warn.push(`${k(c.handEdits, "note")} you edited by hand would get the file's text in place of yours.`);
    return { lines, warn, counts: c };
  }
  /** A copy of this collection that an import can be tried on: its own maps, and a database handle that drops every write. */
  private scratchCopy(): Store {
    const s = new Store(); s.dry = true; s.dbh = DRY_DB; s.loaded = true;
    s.notes = new RevMap(this.notes); s.cards = new Map(this.cards); s.notetypes = new RevMap(this.notetypes); s.tombstones = { ...this.tombstones };
    s.settings = this.settings; s.reviews = this.reviews; s.improve = this.improve; s.mergeLog = this.mergeLog; s.hooks = this.hooks;
    (s as any).touch = () => {}; s.scheduleSync = () => {};
    return s;
  }
  /** What each of these files would do if imported now, one after the other (a pack or a curation file each). Nothing is written. */
  async previewImports(files: { name: string; json: unknown }[]): Promise<ImportPreview[]> {
    const sc = this.scratchCopy(); const out: ImportPreview[] = [];
    try {
      for (const f of files) {
        const snap = sc.importSnap(); let err = ""; sc.importMiss = {};
        try { if ((f.json as any)?.yuzu_curation === 1) await sc.importCuration(f.json); else await sc.importPackDetailed(f.json); } catch (e: any) { err = e?.message ?? String(e); }
        const r = sc.describeImport(sc.importDiff(snap), snap);
        { const missed = Store.missLine(sc.importMiss, true); if (missed) r.warn.push(missed); } // 2.4: what the file names and no card is found for
        if (err) r.warn.push(r.lines.length ? `This file would stop part-way: ${err}` : `Yuzu can't import this file: ${err}`);
        if (!r.lines.length && !err) r.lines.push("Nothing would change: everything in this file is already here.");
        out.push({ name: f.name, exact: true, ...r });
        await new Promise<void>((done) => setTimeout(done, 0));
      }
    } finally { if (sc.packIdxTimer) clearTimeout(sc.packIdxTimer); sc.packIdx = null; }
    return out;
  }
  /** For a very large file: what it carries, counted from the file alone (quick; the import itself still skips what is already here). */
  describeImportFile(json: unknown, name: string): ImportPreview {
    const j = (json ?? {}) as Record<string, any>; const k = countOf; const lines: string[] = []; const c: Record<string, number> = {};
    const len = (v: unknown) => (Array.isArray(v) ? v.length : v && typeof v === "object" ? Object.keys(v).length : 0);
    const ids = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.values(v as Record<string, unknown>).reduce<number>((n, x) => n + (Array.isArray(x) ? x.length : 0), 0) : 0);
    if (j.yuzu_curation === 1) {
      const packs = Array.isArray(j.packs) ? j.packs : []; c.packCards = packs.reduce((n: number, p: any) => n + (Array.isArray(p?.cards) ? p.cards.length : 0), 0);
      if (packs.length) lines.push(`Carries ${k(c.packCards, "card")} in ${k(packs.length, "pack")} (the ones you already have are skipped or updated)`);
      if ((c.edits = len(j.edits))) lines.push(`Rewrites the text of up to ${k(c.edits, "note")}`);
      if ((c.merges = len(j.merges))) lines.push(`Merges ${k(c.merges, "group")} of duplicates`);
      if ((c.decks = len(j.decks))) lines.push(`Moves or drops ${k(c.decks, "deck")}`);
      if ((c.tags = ids(j.tags))) lines.push(`Adds tags to up to ${k(c.tags, "note")}`);
      if ((c.untag = ids(j.untag))) lines.push(`Takes tags off up to ${k(c.untag, "note")}`);
      if ((c.suspend = len(j.suspend))) lines.push(`Pauses the cards of up to ${k(c.suspend, "note")}`);
      if ((c.after = len(j.after))) lines.push(`Sets which card waits for which, for ${k(c.after, "note")}`);
      if ((c.deckopts = len(j.deckopts))) lines.push(`Suggests options for ${k(c.deckopts, "deck")} (yours stay where you set them)`);
      const seq = Array.isArray(j.sequence) ? j.sequence : j.sequence ? [j.sequence] : []; if ((c.sequence = seq.reduce((n: number, x: any) => n + (Array.isArray(x?.order) ? x.order.length : 0), 0))) lines.push(`Sets the play order of ${k(c.sequence, "note")}`);
      if ((c.accept = len(j.accept))) lines.push(`Sets other right answers on ${k(c.accept, "note")}`);
      if ((c.read = len(j.read))) lines.push(`Marks ${k(c.read, "page")} to be read once`);
      if ((c.move = len(j.move))) lines.push(`Moves ${k(c.move, "note")} to another deck`);
      if ((c.codex = len(Array.isArray(j.codex) ? j.codex : j.codex ? [j.codex] : []))) lines.push(`Writes the codex of ${k(c.codex, "story", "stories")}`);
      if ((c.inherit = len(j.inherit))) lines.push(`Hands study progress from ${k(c.inherit, "note")} to another`);
      if ((c.rename = len(j.rename))) lines.push(`Renames ${k(c.rename, "deck")}`);
    } else if (Array.isArray(j.cards)) { c.packCards = j.cards.length; lines.push(`Carries ${k(c.packCards, "card")} (the ones you already have are skipped or updated)`); }
    if (!lines.length) lines.push("Yuzu doesn't see anything it can import in this file.");
    return { name, exact: false, lines, warn: [], counts: c };
  }
  /** Run an import (or several, one after the other) and keep what it changed for one "Undo import". Imports started inside
   *  another recorded one join it. The editor's own one-card packs are not recorded: they would replace a real import's undo.
   *  Only what the import itself writes is kept: a review or an edit that lands while it runs is not part of it, and no sync
   *  runs until the record is safe (a sync asked for meanwhile follows right after). */
  async recordImport<T>(name: string, job: () => Promise<T>): Promise<T> {
    if (this.dry || this.recDepth) return job();
    this.recDepth = 1;
    try {
      // a sync that is already under way finishes first (up to a minute; what it would still write is heard as "not the import's")
      for (let i = 0; i < 600 && this.syncStatus.state === "syncing"; i++) await new Promise<void>((done) => setTimeout(done, 100));
      const snap = this.importSnap(); const rec = this.startRec(snap); const dbh0 = this.dbh, tap0 = otherTap;
      this.rec = rec; this.dbh = tappedDb(() => rec.own); otherTap = rec.other;
      try { return await job(); }
      finally { this.dbh = dbh0; otherTap = tap0; this.rec = null; try { await this.keepImportRecord(name, snap, rec); } catch (e) { console.error("import record", e); } }
    } finally { this.recDepth = 0; if (this.syncAfterRec) { this.syncAfterRec = false; this.scheduleSync(1500); } }
  }
  private async keepImportRecord(name: string, snap: ImportSnap, r: ImportRec | null = null): Promise<void> {
    const d = this.importDiff(snap, r); const said = this.describeImport(d, snap, r); const { nNow, cNow } = this.recView(snap, r);
    const jh = (v: unknown) => h32(JSON.stringify(v) ?? "u");
    d.noteSigs = d.addedNotes.map((id) => sigOf(nNow(id), NOTE_SKIP)); d.cardSigs = d.addedCards.map((id) => sigOf(cNow(id), CARD_SKIP));
    d.improve = r ? [...r.improve].map(([id, b]) => ({ id, b, h: jh(r.improveNow[id]) })).filter((x) => jh(x.b ?? undefined) !== x.h) : [];
    if (!d.addedNotes.length && !d.addedCards.length && !d.removedNotes.length && !d.removedCards.length && !d.notes.length && !d.cards.length && !d.settings.length && !d.improve.length) return; // nothing changed: an earlier import's undo stays
    const rec: ImportRecord = { v: 1, at: snap.at, doneAt: stamp(), name, lines: said.lines, ...d };
    this.importRec = rec; const info: ImportUndoInfo = { at: rec.at, doneAt: rec.doneAt, name, lines: said.lines, kept: "memory", chunks: 0 };
    // On the disk in pieces (a big file changes tens of thousands of notes): a reload, or a closed tab, keeps the undo.
    try {
      const old = await db.getMeta<ImportUndoInfo | null>(UNDO_KEY, null); if (old?.chunks) await db.deleteMany("meta", Array.from({ length: old.chunks }, (_, i) => `${UNDO_KEY}:${i}`));
      const rows = chunkRecord(rec).map((value, i) => ({ key: `${UNDO_KEY}:${i}`, value }));
      await db.putMany("meta", rows, 2); info.chunks = rows.length; info.kept = "disk";
      await db.setMeta(UNDO_KEY, { ...info, settings: rec.settings, improve: rec.improve });
    } catch (e) { console.error("import undo not saved", e); await db.setMeta(UNDO_KEY, null).catch(() => {}); }
    this.importUndo = info; this.uiBump();
  }
  private async loadImportRecord(): Promise<ImportRecord | null> {
    const info = this.importUndo; if (!info) return null;
    if (this.importRec && this.importRec.at === info.at) return this.importRec;
    const head = await db.getMeta<(ImportUndoInfo & { settings: ImportRecord["settings"]; improve?: ImportRecord["improve"] }) | null>(UNDO_KEY, null); if (!head || head.at !== info.at) return null;
    const rec: ImportRecord = { v: 1, at: head.at, doneAt: head.doneAt, name: head.name, lines: head.lines, addedNotes: [], addedCards: [], removedNotes: [], removedCards: [], notes: [], cards: [], noteSigs: [], cardSigs: [], settings: head.settings ?? [], improve: head.improve ?? [] };
    for (let i = 0; i < head.chunks; i++) {
      const ch = await db.getMeta<Partial<ImportDiff> | null>(`${UNDO_KEY}:${i}`, null); if (!ch) return null; // a piece is missing: not safe to undo
      for (const key of CHUNKED) if (ch[key]) (rec[key] as unknown[]).push(...(ch[key] as unknown[]));
    }
    if (rec.noteSigs!.length !== rec.addedNotes.length || rec.cardSigs!.length !== rec.addedCards.length) return null; // (the lists belong together)
    return rec;
  }
  /** Forget the kept import (after an undo, or when the user says so). */
  async forgetImportUndo(): Promise<void> {
    const info = this.importUndo; this.importUndo = null; this.importRec = null;
    try { if (info?.chunks) await db.deleteMany("meta", Array.from({ length: info.chunks }, (_, i) => `${UNDO_KEY}:${i}`)); await db.setMeta(UNDO_KEY, null); } catch { /* the header is gone from memory; stale pieces are replaced by the next import */ }
    this.uiBump();
  }
  /**
   * Take the last recorded import back. Each note, card and setting goes back to what it was, part by part, and only where
   * it still is as the import left it: anything changed since (an edit, a move, a review) stays. Notes and cards the import added
   * are removed unless they were touched since in any way (studied, edited, tagged, flagged, moved, paused, given a note of yours).
   * Everything is written as a new change, so the other devices follow. With sync set up, this device syncs first and the
   * undo only goes ahead when that sync went through: what another device did since the import has to be here to be kept.
   * Throws with a plain reason when it can't be done safely; nothing is changed then, and the safety copy is kept.
   */
  async undoImport(): Promise<string> {
    if (!this.importUndo) throw new Error("There is no import to undo.");
    if (isBusy() || this.recDepth) throw new Error("Yuzu is in the middle of an import or a backup. Try again when it has finished.");
    if (this.syncStatus.state === "syncing") throw new Error("A sync is running. Try again when it has finished.");
    if (this.syncConfigured()) {
      const from = Date.now(); try { await this.sync("manual"); } catch { /* told below */ }
      const st = this.syncStatus;
      if (!(st.state === "ok" && st.at >= from)) {
        const why = st.at >= from && st.message ? st.message : st.state === "syncing" ? "a sync is still running" : "the sync did not start";
        throw new Error(`Sync first, then undo: this device has to be up to date before an import is taken back, and the sync did not go through just now (${why}). Nothing was changed, and the safety copy is kept.`);
      }
      if (!this.importUndo) throw new Error("There is no import to undo.");
      if (isBusy()) throw new Error("Yuzu is in the middle of an import or a backup. Try again when it has finished.");
    }
    return holdReloads(async () => {
      const rec = await this.loadImportRecord();
      if (!rec) throw new Error("The safety copy of that import is incomplete, so it can't be undone safely. Nothing was changed.");
      const t = stamp(); const jh = (v: unknown) => h32(JSON.stringify(v) ?? "u"); const k = countOf;
      const notesOut = new Map<string, Note>(); const cardsOut = new Map<string, Card>(); let leftAlone = 0, restoredNotes = 0, restoredCards = 0;
      // Memory changes first and the disk follows in one go; `was…` is what to put back if that save fails.
      const wasN = new Map<string, Note | undefined>(), wasC = new Map<string, Card | undefined>(); const tomb0 = this.tombstones, improve0 = this.improve; const tomb = { ...tomb0 };
      const setN = (m: Note) => { if (!wasN.has(m.id)) wasN.set(m.id, this.notes.get(m.id)); this.notes.set(m.id, m); notesOut.set(m.id, m); };
      const delN = (id: string) => { if (!wasN.has(id)) wasN.set(id, this.notes.get(id)); this.notes.delete(id); notesOut.delete(id); };
      const setC = (m: Card) => { if (!wasC.has(m.id)) wasC.set(m.id, this.cards.get(m.id)); this.cards.set(m.id, m); cardsOut.set(m.id, m); };
      const delC = (id: string) => { if (!wasC.has(id)) wasC.set(id, this.cards.get(id)); this.cards.delete(id); cardsOut.delete(id); };
      // 1. what the import changed
      for (const e of rec.notes) {
        const cur = this.notes.get(e.id); if (!cur) continue; const next: Record<string, unknown> = { ...cur }; let n = 0, left = 0;
        for (const key of Object.keys(e.h)) {
          if (jh((cur as any)[key]) !== e.h[key]) { left++; continue; }
          /* `edited` only ever grows between devices (sync keeps the later one), so the undo counts as an edit made now: the text it puts back stays put back everywhere */
          if (key === "edited") next.edited = Math.max(t, cur.modified + 1); else if (e.x.includes(key)) delete next[key]; else next[key] = e.b[key];
          n++;
        }
        if (left) leftAlone++; if (!n) continue;
        setN(stampNote(cur, next as unknown as Note, Math.max(t, cur.modified + 1))); restoredNotes++;
      }
      for (const e of rec.cards) {
        const cur = this.cards.get(e.id); if (!cur) continue; const ok = (key: string) => key in e.h && jh((cur as any)[key]) === e.h[key]; const was = (key: string) => (e.x.includes(key) ? undefined : e.b[key]);
        let next: Card = cur; const parts: ("u" | "d")[] = []; const u: Record<string, unknown> = {};
        for (const key of ["suspended", "flag"]) if (ok(key)) { u[key] = was(key); if (!parts.includes("u")) parts.push("u"); }
        if (ok("source")) { u.source = was("source"); parts.push("d"); }
        if (parts.length) next = stampCard(cur, clean({ ...cur, ...u }) as Card, t, parts);
        const sk = SCHED_KEYS.filter((key) => key in e.h);
        if (sk.length && sk.every(ok)) { const p: Record<string, unknown> = {}; for (const key of sk) p[key] = was(key); const hand = "hand" in e.h ? (was("hand") as Card["hand"]) : next.hand; next = stampSchedule(next, clean({ ...next, ...p }) as Card, t); if (hand === undefined) delete next.hand; else next.hand = hand; }
        for (const key of Object.keys(e.h)) { if (key === "suspended" || key === "flag" || key === "source" || key === "hand" || SCHED_KEYS.includes(key)) continue; if (ok(key)) next = clean({ ...next, [key]: was(key), mod: t }) as Card; }
        if (next === cur) { leftAlone++; continue; }
        setC(next); restoredCards++;
      }
      // 2. what it removed comes back (merged duplicates, a dropped deck)
      let broughtBack = 0;
      for (const n of rec.removedNotes) if (!this.notes.has(n.id)) { setN({ ...n, modified: Math.max(t, n.modified + 1) }); delete tomb["n:" + n.id]; delete tomb[UNDONE + "n:" + n.id]; broughtBack++; }
      for (const c of rec.removedCards) if (!this.cards.has(c.id) && this.notes.has(c.nid)) { setC({ ...c, mod: t }); delete tomb["c:" + c.id]; delete tomb[UNDONE + "c:" + c.id]; }
      // 3. what it added goes, unless it was touched since in any way
      const byNote = this.cardsByNote(); const dropNotes: Note[] = []; const dropCards: Card[] = []; const fresh = new Set(rec.addedNotes);
      const keptWhy = { studied: 0, changed: 0, noted: 0 }; const studied = (c: Card) => c.state !== "new" || c.reps > 0;
      const cardSig = new Map<string, string>(); rec.addedCards.forEach((id, i) => { const s = rec.cardSigs?.[i]; if (s !== undefined) cardSig.set(id, s); });
      const cardChanged = (c: Card) => { const s = cardSig.get(c.id); return s === undefined || sigOf(c, CARD_SKIP) !== s; /* (no hash: a card made after the import) */ };
      rec.addedNotes.forEach((id, i) => {
        const n = this.notes.get(id); if (!n) return; const cs = byNote.get(id) ?? [];
        const why = cs.some(studied) ? "studied" : sigOf(n, NOTE_SKIP) !== rec.noteSigs?.[i] || cs.some(cardChanged) ? "changed" : this.hooks[id]?.t ? "noted" : "";
        if (why) { keptWhy[why] += cs.length || 1; return; }
        dropNotes.push(n); dropCards.push(...cs);
      });
      for (const id of rec.addedCards) {
        const c = this.cards.get(id); if (!c || fresh.has(c.nid)) continue;
        if (studied(c)) { keptWhy.studied++; continue; } if (cardChanged(c)) { keptWhy.changed++; continue; }
        dropCards.push(c); tomb["c:" + c.id] = t; tomb[UNDONE + "c:" + c.id] = t;
      }
      for (const n of dropNotes) { delN(n.id); tomb["n:" + n.id] = t; tomb[UNDONE + "n:" + n.id] = t; }
      for (const c of dropCards) delC(c.id);
      // 4. the "needs improving" marks it cleared come back, where they are still as it left them
      let marksBack = 0; let improve = improve0;
      for (const x of rec.improve ?? []) { if (!x.b || jh(improve[x.id]) !== x.h || !this.notes.has(x.id)) continue; if (improve === improve0) improve = { ...improve0 }; improve[x.id] = { ...x.b, m: t }; marksBack++; }
      this.tombstones = tomb; this.improve = improve;
      const saved = await this.persist("undoing the import", (async () => {
        await db.putAtomic({ notes: [...notesOut.values()], cards: [...cardsOut.values()], meta: [{ key: "tombstones", value: tomb }, ...(marksBack ? [{ key: "improve", value: improve }] : [])] });
        if (dropNotes.length) await db.deleteMany("notes", dropNotes.map((n) => n.id)); if (dropCards.length) await db.deleteMany("cards", dropCards.map((c) => c.id));
        return true;
      })());
      if (!saved) {
        // The disk did not take it: memory goes back to what it was, the disk is put back as far as it answers, and the safety copy stays.
        for (const [id, n] of wasN) { if (n) this.notes.set(id, n); else this.notes.delete(id); } for (const [id, c] of wasC) { if (c) this.cards.set(id, c); else this.cards.delete(id); }
        this.tombstones = tomb0; this.improve = improve0;
        try {
          await db.putAtomic({ notes: [...wasN.values()].filter((n): n is Note => !!n), cards: [...wasC.values()].filter((c): c is Card => !!c), meta: [{ key: "tombstones", value: tomb0 }, ...(marksBack ? [{ key: "improve", value: improve0 }] : [])] });
          const goneN = [...wasN].filter(([, n]) => !n).map(([id]) => id), goneC = [...wasC].filter(([, c]) => !c).map(([id]) => id);
          if (goneN.length) await db.deleteMany("notes", goneN); if (goneC.length) await db.deleteMany("cards", goneC);
        } catch { /* storage is not answering: whatever part of the undo reached the disk is finished by pressing Undo import again */ }
        this.packIdx = null; this.lineCache.clear(); this.dueByDay = null; this.treeCache.clear(); this.bump();
        throw new Error("Yuzu could not save the undo on this device, so it was not done: your cards are as they were and the safety copy is kept. Check the storage message above, then press Undo import again.");
      }
      this.dropUndo(new Set(dropCards.map((c) => c.id)));
      // 5. the settings it set (deck options, looks, the codex), where they are still as it left them
      const patch: Record<string, any> = {}; let settingsBack = 0;
      for (const x of rec.settings) {
        if (jh(settingAt(this.settings, x.k)) !== x.h) { leftAlone++; continue; }
        const i = x.k.indexOf("."); if (i < 0) patch[x.k] = x.b ?? undefined; else { const top = x.k.slice(0, i); patch[top] = { ...(patch[top] ?? (this.settings as any)[top] ?? {}), [x.k.slice(i + 1)]: x.b }; }
        settingsBack++;
      }
      if (settingsBack) await this.saveSettings(patch as Partial<Settings>);
      const log = this.mergeLog.filter((m) => !(m.at >= rec.at && m.at <= rec.doneAt)); if (log.length !== this.mergeLog.length) { this.mergeLog = log; await db.setMeta("mergeLog2", log).catch(() => {}); }
      await this.forgetImportUndo();
      this.packIdx = null; this.lineCache.clear(); this.dueByDay = null; this.treeCache.clear(); this.bump(); this.touch();
      const did = [dropNotes.length ? `${k(dropNotes.length, "added note")} removed (${k(dropCards.length, "card")})` : dropCards.length ? `${k(dropCards.length, "added card")} removed` : "", restoredNotes ? `${k(restoredNotes, "note")} put back as ${restoredNotes === 1 ? "it was" : "they were"}` : "", restoredCards ? `${k(restoredCards, "card")} put back (deck, pause or progress)` : "", broughtBack ? `${k(broughtBack, "removed note")} brought back` : "", marksBack ? `${k(marksBack, "\"needs improving\" mark")} put back` : "", settingsBack ? `${k(settingsBack, "setting")} put back` : ""].filter(Boolean);
      const keptN = keptWhy.studied + keptWhy.changed + keptWhy.noted;
      const whys = [keptWhy.studied ? `${keptWhy.studied} studied since` : "", keptWhy.changed ? `${keptWhy.changed} changed since (edited, tagged, flagged, moved or paused)` : "", keptWhy.noted ? `${keptWhy.noted} with a note of yours` : ""].filter(Boolean);
      const kept = [keptN ? `${k(keptN, "added card")} ${keptN === 1 ? "was" : "were"} kept: ${whys.join(", ")}` : "", leftAlone ? `${k(leftAlone, "thing")} changed after the import ${leftAlone === 1 ? "was" : "were"} left as ${leftAlone === 1 ? "it is" : "they are"}` : ""].filter(Boolean);
      return `Import undone: ${did.length ? did.join(", ") : "nothing needed changing"}.${kept.length ? " " + kept.join("; ").replace(/^./, (x) => x.toUpperCase()) + "." : ""}`;
    });
  }

  // ---- hooks (personal notes on cards) --------------------------------------
  hooks: Record<string, { t: string; m: number }> = {};
  hookFor(nid: string): string { return this.hooks[nid]?.t ?? ""; }
  async setHook(nid: string, text: string) {
    const t = text.trim();
    if (!t && !this.hooks[nid]) return;
    this.hooks = { ...this.hooks, [nid]: { t, m: stamp() } }; // an empty text is kept as a tombstone so the deletion syncs
    await this.persist("saving your note", db.setMeta("hooks", this.hooks));
    this.bump(); this.touch();
  }

  // ---- "needs improving": cards the user wants Claude to rewrite or split ----------
  improve: Record<string, ImproveMark> = {};
  static IMPROVE_REASONS: Record<string, string> = { split: "Too much on one card — split it", unclear: "Unclear question or answer", wrong: "Wrong or outdated", format: "Messy formatting", media: "Picture/sound problem", confusion: "I mix it up with something similar", other: "Something else" };
  improveFor(nid: string): ImproveMark | null { const m = this.improve[nid]; return m && m.r.length ? m : null; }
  private askCache: { rev: string; notes: Note[] } | null = null;
  /** Notes tagged ask-claude: the walk over every note only after a note changed. */
  private askClaudeNotes(): Note[] {
    const rev = this.notesRev(); if (rev && this.askCache?.rev === rev) return this.askCache.notes;
    const notes: Note[] = []; for (const n of this.notes.values()) if (n.tags.includes("ask-claude")) notes.push(n);
    this.askCache = { rev, notes }; return notes;
  }
  /** Notes marked for improving (plus leeches marked "mixed up with something similar"), newest first. */
  private improveCache: { rev: number; marks: Record<string, ImproveMark>; out: { note: Note; mark: ImproveMark }[] } | null = null;
  improveList(): { note: Note; mark: ImproveMark }[] {
    const c = this.improveCache; if (c && c.rev === this.notes.rev && c.marks === this.improve) return c.out;
    const out = this.improveListRaw(); this.improveCache = { rev: this.notes.rev, marks: this.improve, out }; return out;
  }
  private improveListRaw(): { note: Note; mark: ImproveMark }[] {
    const out: { note: Note; mark: ImproveMark }[] = []; const seen = new Set<string>();
    for (const [nid, m] of Object.entries(this.improve)) { const n = this.notes.get(nid); if (n && m.r.length) { out.push({ note: n, mark: m }); seen.add(nid); } }
    for (const n of this.askClaudeNotes()) if (!seen.has(n.id)) out.push({ note: n, mark: { r: ["confusion"], t: "", m: n.modified } });
    return out.sort((a, b) => b.mark.m - a.mark.m);
  }
  async markImprove(nids: string[], reasons: string[], text = "") {
    const now = stamp(); const next = { ...this.improve };
    for (const nid of nids) next[nid] = { r: reasons, t: text.trim(), m: now }; // empty reasons = cleared (kept so the clearing syncs)
    this.improve = next; await this.persist("saving the mark", db.setMeta("improve", next)); this.bump(); this.touch();
  }
  /** Clear marks (and the leech "ask-claude" tag) for notes Claude has dealt with. */
  async clearImprove(nids: string[]) {
    const now = stamp(); const next = { ...this.improve }; let n = 0;
    for (const nid of nids) { if (next[nid]?.r.length) { next[nid] = { r: [], t: "", m: now }; n++; } const note = this.notes.get(nid); if (note?.tags.includes("ask-claude")) { const m = { ...note, tags: note.tags.filter((t) => t !== "ask-claude"), modified: now }; this.notes.set(nid, m); await this.dbh.putOne("notes", m); n++; } }
    this.improve = next; await this.persist("saving", this.dbh.setMeta("improve", next)); this.bump(); this.touch(); return n;
  }
  /** Everything Claude needs to rewrite or split the marked cards: full field HTML (picture/sound tags in place), note type, deck, reasons. */
  improveExport() {
    const list = this.improveList(); const byNote = this.cardsByNote(); const dmy = ((d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`)(new Date());
    return {
      yuzu_improve: 1, exported: dmy, count: list.length,
      for_claude: "Improve these flashcards and send back ONE Yuzu curation file (JSON): {\"yuzu_curation\":1, \"name\":\"…\", \"edits\":[{\"id\":noteId, \"fields\":{\"0\":html,…}}], \"packs\":[{\"yuzu_pack\":1, \"id\":\"improve-<date>\", \"name\":\"…\", \"cards\":[{\"id\", \"type\":\"cloze\"|\"basic\"|\"mcq\", \"text\"|\"front\"/\"back\"|(mcq: \"question\", \"options\":[\"…\"], \"answer\":0-based index, \"explanation\"), \"extra\", \"category\":deck}]}], \"suspend\":[noteIds], \"resolved\":[noteIds]}. Rules: an edit keeps the note's review history, so for cloze notes keep exactly the same cloze numbers; keep every <img> and [sound:] tag (same file names) and put each with the fact it illustrates — when splitting, move a picture onto the new card it belongs to (new pack cards may use <img src=\"same-name.jpg\">); one fact per card; context first; check doses and guidelines against current sources; list every handled note id in resolved.",
      reasons: Store.IMPROVE_REASONS,
      cards: list.map(({ note, mark }) => { const nt = this.notetypes.get(note.ntid); const cs = byNote.get(note.id) ?? []; return {
        id: note.id, deck: cs[0]?.source ?? "", notetype: nt?.name ?? "", kind: nt?.kind ?? "standard", fieldNames: nt?.fields.map((f: any) => (typeof f === "string" ? f : f.name)) ?? [], fields: note.fields,
        tags: note.tags.filter((t) => !t.startsWith("auto::")), reasons: mark.r, yourNote: mark.t, cards: cs.length, reviews: cs.reduce((a, c) => a + c.reps, 0), lapses: cs.reduce((a, c) => a + c.lapses, 0),
      }; }),
    };
  }

  /**
   * A deck (and the decks inside it) for Claude: every note with its full field HTML, in the deck's own order for an ordered deck,
   * else deck by deck in the order the notes were made. `request` is what the owner wants done ("add diagrams where they help").
   */
  deckExport(path: string, request = "") {
    const cards = this.cardsIn(path, "decks"); const byNote = new Map<string, Card[]>(); for (const c of cards) (byNote.get(c.nid) ?? byNote.set(c.nid, []).get(c.nid)!).push(c);
    const ordered = !!this.optsFor(path).opts.ordered; const pos = ordered ? this.lineOrder(this.optsFor(path).at.ordered ?? path).pos : null;
    const notes = [...byNote.keys()].map((id) => this.notes.get(id)).filter((n): n is Note => !!n).sort((a, b) => pos ? (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9) : comparePaths(byNote.get(a.id)![0].source, byNote.get(b.id)![0].source) || a.created - b.created);
    const dmy = ((d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`)(new Date());
    return {
      yuzu_deck: 1, exported: dmy, deck: path, count: notes.length, request: request.trim().slice(0, 1000),
      for_claude: "A whole Yuzu deck, sent by its owner. Do what `request` asks (if empty: improve unclear or overloaded cards and add a small inline SVG diagram where a picture helps recall) and send back ONE Yuzu curation file (JSON): {\"yuzu_curation\":1, \"name\":\"…\", \"edits\":[{\"id\":noteId, \"fields\":{\"0\":html,…}}], \"packs\":[{\"yuzu_pack\":1, \"id\":\"…\", \"name\":\"…\", \"cards\":[{\"id\", \"type\":\"cloze\"|\"basic\"|\"mcq\", \"text\"|\"front\"/\"back\", \"extra\", \"category\":deck}]}], \"suspend\":[noteIds]}. An edit may also carry \"deck\":\"A::B\" to move that one note. Rules: only list notes you change; an edit keeps the note's review history, so for cloze notes keep exactly the same cloze numbers; keep every <img> and [sound:] tag (same file names); inline <svg> is allowed (use currentColor so it follows the theme); never touch cards with their own inline design unless asked; check doses and guidelines against current sources and say what you changed.",
      cards: notes.map((note) => { const nt = this.notetypes.get(note.ntid); const cs = byNote.get(note.id) ?? []; return {
        id: note.id, deck: cs[0]?.source ?? "", notetype: nt?.name ?? "", kind: nt?.kind ?? "standard", fieldNames: nt?.fields.map((f: any) => (typeof f === "string" ? f : f.name)) ?? [], fields: note.fields,
        tags: note.tags.filter((t) => !t.startsWith("auto::")), cards: cs.length, reviews: cs.reduce((x, c) => x + c.reps, 0), lapses: cs.reduce((x, c) => x + c.lapses, 0),
      }; }),
    };
  }
  /** Write the deck to Drive (Yuzu → claude) in parts Claude can read; returns the file names. Needs Google. */
  async sendDeckToDrive(path: string, request = ""): Promise<{ names: string[]; count: number }> {
    if (!tokenValid()) throw new Error("Connect Google first (Settings → Google)");
    const data = this.deckExport(path, request); const { cards, ...head } = data; const parts = splitParts(cards); const d = new Date(); const names: string[] = [];
    if (!Object.keys(this.gcache).length) this.gcache = await db.getMeta<Record<string, string>>("gcache", {});
    for (const [i, part] of parts.entries()) { const name = deckFileName(path, d, i, parts.length); await writePacket(name, JSON.stringify({ ...head, part: i + 1, parts: parts.length, cards: part }, null, 1), this.gcache); names.push(name); }
    await db.setMeta("gcache", this.gcache); return { names, count: data.count };
  }

  // ---- inbox ---------------------------------------------------------------
  inbox: { file: string; sha: string; at: number; pack: any }[] = [];
  packLog: { id: string; name: string; at: number; noteIds: string[] }[] = [];
  /** Inbox files that couldn't be read as a pack (cut short, not JSON, not Yuzu's): shown in the Inbox with Remove, instead of ignored forever. */
  inboxBad: { file: string; sha: string; size: number; why: string; text: string }[] = [];
  private async checkInbox(gh: GitHubSync | DriveSync) {
    let files: { name: string; sha: string; size: number }[] = [];
    try { files = await gh.listInbox(); } catch { return; }
    const seen = new Set(await db.getMeta<string[]>("inboxSeen", []));
    const gone = new Set((await db.getMeta<{ sha: string }[]>("inboxDeletes", [])).map((d) => d.sha)); // handled here, its delete still waiting for a connection
    if (!this.inboxBad.length) this.inboxBad = await db.getMeta<typeof this.inboxBad>("inboxBad", []);
    let changed = false;
    for (const f of files) {
      if (seen.has(f.sha) || gone.has(f.sha) || this.inbox.some((x) => x.sha === f.sha) || this.inboxBad.some((x) => x.sha === f.sha)) continue;
      let t: string | null = null;
      try { t = await gh.readInbox(f.name); if (!t) continue; const pack = JSON.parse(t); if (pack?.yuzu_capture === 1) { await this.takeCapture(pack, gh, f); }
        else if (pack?.yuzu_pack === 1 || pack?.yuzu_curation === 1) { this.inbox.push({ file: f.name, sha: f.sha, at: Date.now(), pack }); changed = true; }
        else { this.inboxBad.push({ file: f.name, sha: f.sha, size: f.size, why: "not a Yuzu pack", text: t.slice(0, 4000) }); changed = true; }
        seen.add(f.sha); }
      catch (e: any) { if (e instanceof GoogleError && (e.auth || e.retryable)) continue; if (t != null) { this.inboxBad.push({ file: f.name, sha: f.sha, size: f.size, why: "cut short or not valid JSON", text: t.slice(0, 4000) }); changed = true; } }
    }
    // Files removed from the repo (handled on another device) leave the local inbox too.
    const remote = new Set(files.map((f) => f.sha)); const before = this.inbox.length + this.inboxBad.length;
    this.inbox = this.inbox.filter((x) => remote.has(x.sha)); this.inboxBad = this.inboxBad.filter((x) => remote.has(x.sha)); if (this.inbox.length + this.inboxBad.length !== before) changed = true;
    if (changed) { await db.setMeta("inbox", this.inbox); await db.setMeta("inboxBad", this.inboxBad); await db.setMeta("inboxSeen", [...seen]); this.bump(); }
  }
  /** Remove an unreadable inbox file from Drive (or the repository). */
  async removeBadInbox(sha: string) {
    const e = this.inboxBad.find((x) => x.sha === sha); if (!e) return;
    this.inboxBad = this.inboxBad.filter((x) => x.sha !== sha); await db.setMeta("inboxBad", this.inboxBad); this.bump();
    await this.deleteInboxFile(e.file, e.sha);
  }
  /** Delete an inbox file where it lives; offline (or the call failing) it waits in a queue that every sync works through first. */
  private async deleteInboxFile(file: string, sha: string) {
    const backend = this.syncBackend();
    try {
      if (backend === "drive") { if (!tokenValid()) throw new Error("no token"); await new DriveSync(this.gcache, this.settings.deviceName || "device", this.manifestMemo).deleteInbox(file, sha); }
      else if (this.syncConfigured()) { const cfg = this.settings.sync; await new GitHubSync({ owner: cfg.owner, repo: cfg.repo, token: cfg.token }).deleteInbox(file, sha); }
    } catch {
      const q = await db.getMeta<{ file: string; sha: string; backend: string }[]>("inboxDeletes", []);
      if (!q.some((x) => x.sha === sha)) await db.setMeta("inboxDeletes", [...q, { file, sha, backend }]);
    }
  }
  /** The inbox deletes that didn't reach Drive (offline, a lapsed token): retried at the start of every sync. */
  private async flushInboxDeletes(gh: GitHubSync | DriveSync, drive: boolean) {
    const q = await db.getMeta<{ file: string; sha: string; backend: string }[]>("inboxDeletes", []); if (!q.length) return;
    const left: typeof q = [];
    for (const d of q as (typeof q[number] & { n?: number })[]) { if ((d.backend === "drive") !== drive) { left.push(d); continue; } try { await gh.deleteInbox(d.file, d.sha); } catch { if ((d.n ?? 0) < 8) left.push({ ...d, n: (d.n ?? 0) + 1 } as any); } }
    await db.setMeta("inboxDeletes", left);
  }
  /** Add the chosen cards of an inbox pack, remember them for undo, and clear the file from the repo. */
  async acceptInbox(sha: string, keepIndexes: number[] | "all"): Promise<string> {
    const e = this.inbox.find((x) => x.sha === sha); if (!e) return "Not found";
    let msg: string;
    // 2.2: a file accepted from the inbox can be taken back like one chosen in Settings (Settings › Import › Undo import)
    await this.recordImport(String(e.pack?.name ?? e.file ?? "Inbox file"), async () => {
    if (e.pack.yuzu_curation === 1) msg = await this.importCuration(e.pack);
    else {
      const cards = keepIndexes === "all" ? e.pack.cards : e.pack.cards.filter((_: unknown, i: number) => keepIndexes.includes(i));
      const before = new Set(this.notes.keys());
      msg = await this.importPack({ ...e.pack, cards });
      const noteIds = [...this.notes.keys()].filter((id) => !before.has(id));
      this.packLog = [{ id: e.pack.id ?? e.file, name: e.pack.name ?? e.file, at: Date.now(), noteIds }, ...this.packLog].slice(0, 50);
      await db.setMeta("packLog", this.packLog);
    }
    });
    // (clearing the file from the inbox talks to the sync folder: not something an "Undo import" should wait for or record)
    await this.dismissInbox(sha);
    return msg!;
  }
  async dismissInbox(sha: string) {
    const e = this.inbox.find((x) => x.sha === sha); if (!e) return;
    this.inbox = this.inbox.filter((x) => x.sha !== sha); await db.setMeta("inbox", this.inbox); this.bump();
    await this.deleteInboxFile(e.file, e.sha);
  }
  // ---- Captures: a thought or a photo saved in a few seconds, left in Drive's outbox for Claude to turn into cards ------------------
  captures: Capture[] = [];
  /** Save a capture here at once; it goes to Drive's outbox (My Apps/Yuzu/collection/outbox) as soon as Google is connected. */
  async addCapture(c: { text: string; image?: string; source?: string }): Promise<void> {
    if (!c.text.trim() && !c.image) return;
    const cap: Capture = { id: "cap" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), text: c.text.trim(), image: c.image, source: c.source ?? "yuzu", sent: false };
    this.captures = [cap, ...this.captures]; await db.setMeta("captures", this.captures); this.bump();
    if (tokenValid()) this.flushOutbox().catch(() => {});
  }
  async removeCapture(id: string) { this.captures = this.captures.filter((c) => c.id !== id); await db.setMeta("captures", this.captures); this.bump(); }
  /** A capture another app dropped in the inbox as { yuzu_capture: 1, text, image?, app? }: kept here, the inbox file removed. */
  private async takeCapture(p: any, gh: GitHubSync | DriveSync, f: { name: string; sha: string }) {
    if (typeof p.text !== "string" && typeof p.image !== "string") return;
    const cap: Capture = { id: "cap" + (p.id ? String(p.id).replace(/\W/g, "") : Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), at: Date.now(), text: String(p.text ?? "").trim(), image: typeof p.image === "string" && /^data:image\//.test(p.image) ? p.image : undefined, source: String(p.app ?? "another app").slice(0, 40), sent: false };
    if (!this.captures.some((x) => x.id === cap.id)) { this.captures = [cap, ...this.captures]; await db.setMeta("captures", this.captures); }
    if (gh instanceof DriveSync) await gh.deleteInbox(f.name, f.sha).catch(() => {});
  }
  /** Leave pending captures and the improve list in Drive's outbox. Claude reads them, and answers through the inbox. */
  async flushOutbox(): Promise<number> {
    if (this.syncBackend() !== "drive" || !tokenValid() || this.outboxBusy) return 0; this.outboxBusy = true;
    try {
      const d = new DriveSync(this.gcache, this.settings.deviceName || "device", this.manifestMemo); let n = 0;
      for (const c of this.captures.filter((x) => !x.sent)) {
        await d.putOutbox(`capture-${c.id}.json`, JSON.stringify({ yuzu_capture: 1, id: c.id, at: new Date(c.at).toISOString(), from: c.source, text: c.text, image: c.image, for_claude: "Turn this note or photo into Yuzu cards (a pack: {\"yuzu_pack\":1, ...}) and put the JSON file in ../inbox. Delete this file when done. Two files with the same id are one capture: make its cards once." }), undefined, captureProps(c, this.settings.deviceName || "a device"));
        this.captures = this.captures.map((x) => (x.id === c.id ? { ...x, sent: true } : x)); n++;
      }
      if (n) await db.setMeta("captures", this.captures);
      // The cards marked for improving, as Yuzu's own export: rewritten when the list changes, removed when it empties.
      const list = this.improveList(); const fp = list.map((x) => x.note.id + ":" + x.mark.r.join(",") + x.mark.t + x.mark.m).sort().join("|"); const prev = await db.getMeta<string>("improveSent", "");
      if (fp !== prev) { const have = (await d.listOutbox()).find((f) => f.name === "improve.json"); if (list.length) await d.putOutbox("improve.json", JSON.stringify(this.improveExport()), have?.id); else if (have) await d.deleteOutbox(have.id); await db.setMeta("improveSent", fp); n++; }
      // "Explain it" answers, the same way
      const ex = this.explainExport(); const efp = ex.items.map((x: any) => x.id + ":" + x.at).sort().join("|"); const eprev = await db.getMeta<string>("explainSent", "");
      if (efp !== eprev) { const have = (await d.listOutbox()).find((f) => f.name === "explain.json"); if (ex.count) await d.putOutbox("explain.json", JSON.stringify(ex), have?.id); else if (have) await d.deleteOutbox(have.id); await db.setMeta("explainSent", efp); n++; }
      if (n) this.bump(); return n;
    } finally { this.outboxBusy = false; }
  }
  private outboxBusy = false;
  /** Captures waiting in Drive's outbox that this device didn't make or take (another device's, or another app's taken there), read from one listing. */
  outboxCaptures: { id: string; text: string; source: string; device: string; image: boolean; at: number }[] = [];
  async refreshOutbox(): Promise<void> {
    if (this.syncBackend() !== "drive" || !tokenValid()) return;
    try {
      const list = await new DriveSync(this.gcache, this.settings.deviceName || "device", this.manifestMemo).listOutbox(); const mine = new Set(this.captures.map((c) => c.id));
      this.outboxCaptures = list.filter((f) => /^capture-.+\.json$/.test(f.name)).map((f) => ({ id: f.name.slice(8, -5), text: f.props?.t ?? "", source: f.props?.src ?? "", device: f.props?.dev ?? "", image: f.props?.img === "1", at: Number(f.props?.at) || 0 })).filter((c) => !mine.has(c.id));
      this.bump();
    } catch { /* offline: the list stays as it was */ }
  }
  /** Delete notes with all their cards (synced; later Anki imports don't bring them back). Returns the last deletion for undo. */
  lastDeleted: { notes: Note[]; cards: Card[]; undo?: { reviewId: string; card: Card }[] } | null = null;
  /** note id → its cards, built once (cardsOfNote scans all cards; fine for one note, not for thousands). */
  private cardsByNote(): Map<string, Card[]> { const m = new Map<string, Card[]>(); for (const c of this.cards.values()) (m.get(c.nid) ?? m.set(c.nid, []).get(c.nid)!).push(c); return m; }
  private newMemo: { v: number; n: number; size: number; set: Set<string> } | null = null;
  /** Notes that still have a card never shown (1.15, for "waits until that note has been started"); worked out once per change. */
  private newNotes(): Set<string> { const m = this.newMemo; if (m && m.v === this.version && m.n === this.reviews.length && m.size === this.cards.size) return m.set; const set = new Set<string>(); for (const c of this.cards.values()) if (c.state === "new" && !c.suspended) set.add(c.nid); this.newMemo = { v: this.version, n: this.reviews.length, size: this.cards.size, set }; return set; }
  /** A new card whose note waits for another note that has not been started yet. */
  /** 2.16: does any note wait for another one ("after")? Few libraries have one; asked once per change to the notes, not per card. */
  private afterMemo: { rev: string; any: boolean } | null = null;
  private anyAfter(): boolean {
    const rev = this.notesRev(); if (rev && this.afterMemo?.rev === rev) return this.afterMemo.any;
    let any = false; for (const n of this.notes.values()) if (n.after) { any = true; break; }
    if (rev) this.afterMemo = { rev, any }; return any;
  }
  waitsFor(c: Card): string | null { const a = this.notes.get(c.nid)?.after; return a && a !== c.nid && this.newNotes().has(a) ? a : null; }
  /** Forget review-undo entries for cards that no longer exist (↶ must never resurrect a deleted card). */
  private dropUndo(cardIds: Set<string>): { reviewId: string; card: Card }[] { const out = this.undoStack.filter((u) => cardIds.has(u.card.id)); if (out.length) { this.undoStack = this.undoStack.filter((u) => !cardIds.has(u.card.id)); db.setMeta("undoStack", this.undoStack).catch(() => {}); } return out; }
  /** Put review-undo entries back (a deletion or retirement was undone), in the order their reviews were made. */
  private restoreUndo(back: { reviewId: string; card: Card }[] | undefined) {
    if (!back?.length) return; const have = new Set(this.undoStack.map((u) => u.reviewId)); const add = back.filter((u) => !have.has(u.reviewId)); if (!add.length) return;
    const pos = new Map<string, number>(); for (let i = this.reviews.length - 1, k = 0; i >= 0 && k < 2000; i--, k++) pos.set(this.reviews[i].id, i); // the entries are recent: the tail is enough
    this.undoStack = [...this.undoStack, ...add].filter((u) => pos.has(u.reviewId)).sort((a, b) => pos.get(a.reviewId)! - pos.get(b.reviewId)!).slice(-20);
  }
  async deleteNotes(nids: string[]) {
    const now = stamp(); const notes: Note[] = [], cards: Card[] = []; const byNote = this.cardsByNote();
    for (const nid of new Set(nids)) { const n = this.notes.get(nid); if (!n) continue; notes.push(n); this.notes.delete(nid); this.tombstones["n:" + nid] = now; for (const c of byNote.get(nid) ?? []) { cards.push(c); this.cards.delete(c.id); } }
    if (!notes.length) return 0;
    const undo = this.dropUndo(new Set(cards.map((c) => c.id)));
    this.lastDeleted = { notes, cards, undo };
    await this.persist("deleting", (async () => { await db.deleteMany("notes", notes.map((n) => n.id)); await db.deleteMany("cards", cards.map((c) => c.id)); await db.setMeta("tombstones", this.tombstones); })());
    this.treeCache.clear(); this.bump(); this.touch(); return notes.length;
  }
  /** Undo a deletion: the last one, or the one `deleteNotes` left in `lastDeleted` at the time (Study keeps its own). */
  async undoDelete(which?: Store["lastDeleted"]) {
    const d = which ?? this.lastDeleted; if (!d) return 0; if (this.lastDeleted === d) this.lastDeleted = null; if (d.notes.length && this.notes.has(d.notes[0].id)) return 0; const now = stamp();
    const notes = d.notes.map((n) => ({ ...n, modified: now })), cards = d.cards.map((c) => ({ ...c, mod: now }));
    for (const n of notes) { this.notes.set(n.id, n); delete this.tombstones["n:" + n.id]; } for (const c of cards) { this.cards.set(c.id, c); delete this.tombstones["c:" + c.id]; }
    this.restoreUndo(d.undo); // the review just before the deletion can be undone again
    await this.persist("restoring", (async () => { await db.putMany("notes", notes); await db.putMany("cards", cards); await db.setMeta("tombstones", this.tombstones); await db.setMeta("undoStack", this.undoStack); })());
    this.treeCache.clear(); this.bump(); this.touch(); return notes.length;
  }
  // ---- A full copy before an update: the first time a new version (1.13 → 1.14) opens on cards that exist, everything
  // is copied into the device's own storage once the app is idle, before anyone studies. One copy is kept (the newest
  // update's). Settings → Backups and data offers it as a file.
  updateCopy: { from: string; to: string; at: number; cards: number } | null = null;
  private updateCopyTries = 0;
  private async copyBeforeUpdate(): Promise<void> {
    const now = (typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev").split("-")[0]; const minor = (v: string) => v.split(".").slice(0, 2).join(".");
    this.updateCopy = await db.getMeta<typeof this.updateCopy>("updateCopyInfo", null);
    const last = await db.getMeta<string | null>("lastVersion", null);
    if (last === now) return;
    if (now === "dev" || this.cards.size === 0 || (last && minor(last) === minor(now))) { await db.setMeta("lastVersion", now); return; }
    this.whenIdle(async () => {
      try {
        const blob = await this.backupBlob(false);
        await db.setMeta("updateCopy", blob); const info = { from: last ?? "an earlier version", to: now, at: Date.now(), cards: this.cards.size };
        await db.setMeta("updateCopyInfo", info); await db.setMeta("lastVersion", now); this.updateCopy = info; this.uiBump();
      } catch {
        // storage full or the tab closed: tried again on the next open, and (2.1) a few times in this session too, a few
        // minutes apart: a copy that failed once at start-up used to wait for the next launch, which on a phone can be days.
        if (this.updateCopyTries < 3) { this.updateCopyTries++; const t = setTimeout(() => { this.copyBeforeUpdate().catch(() => {}); }, 5 * 60000); (t as any)?.unref?.(); }
      }
    }, 1500);
  }
  async updateCopyBlob(): Promise<Blob | null> { const b = await db.getMeta<Blob | null>("updateCopy", null); return b instanceof Blob ? b : null; }

  // ---- Rolling Drive backups: one dated copy a day (server-side), 7 days + 4 weeks kept; restore brings back what's missing -------------
  backups: { list: BackupInfo[]; busy: boolean; message: string; at: string } = { list: [], busy: false, message: "", at: "" };
  private backupTimer: ReturnType<typeof setTimeout> | null = null;
  private backupSoon() { if (this.backupTimer || this.backups.busy) return; this.backupTimer = setTimeout(() => { this.backupTimer = null; this.backupNow(false).catch(() => {}); }, 20000); }
  /** Take today's backup when the collection changed since the last one (`force`: now, whatever the day). */
  async backupNow(force = true): Promise<string> {
    if (this.backups.busy) return "A backup is already running";
    if (this.syncBackend() !== "drive" || !tokenValid()) return "Connect Google first";
    const last = await db.getMeta<{ day: string; rev: string | null } | null>("backupAt", null); const day = todayName();
    if (!force && last?.day === day) return "Today's backup exists";
    // 2.1: a backup copies what is already on Drive, so unsynced answers no longer put it off (in a long session they did, all day).
    if (!force && this.syncStatus.state === "syncing") { if (!this.backupTimer) this.backupTimer = setTimeout(() => { this.backupTimer = null; this.backupNow(false).catch(() => {}); }, 60000); return "Waiting for the sync"; }
    this.backups = { ...this.backups, busy: true, message: "Backing up…" }; this.uiBump();
    const sync = new DriveSync(this.gcache, this.settings.deviceName || "device", this.manifestMemo);
    try {
      const m = await sync.pullManifest(); const rev = m ? ((m as any).rev ?? String(m.updatedAt)) : null;
      if (!m) return "Nothing on Drive to back up yet";
      if (isNewerFormat(m)) return NEWER_YUZU; // 2.4: a newer Yuzu's collection is backed up by that Yuzu
      if (!force && last?.rev === rev) { await db.setMeta("backupAt", { day, rev }); return "Unchanged since the last backup"; }
      const lock = await sync.acquireLock(this.settings.deviceName || "device", await this.deviceId()); if (!lock.held) return `${lock.by ?? "Another device"} is syncing; backup later`;
      try { const r = await sync.snapshot(day, (t) => { this.backups = { ...this.backups, message: t }; this.uiBump(); }); await db.setMeta("backupAt", { day, rev: r?.rev ?? rev }); } finally { await sync.releaseLock(); }
      await pruneBackups(this.gcache); this.backups.list = await listBackups(this.gcache); this.backups.at = new Date().toISOString();
      this.log(true, `Backup ${day}`, 0); return `Backed up (${day})`;
    } catch (e: any) { return "Backup failed: " + (e?.message ?? e); }
    finally { this.backups = { ...this.backups, busy: false, message: "" }; this.uiBump(); }
  }
  async refreshBackups(): Promise<BackupInfo[]> { if (!tokenValid()) return this.backups.list; this.backups.list = await listBackups(this.gcache); this.backups.at = new Date().toISOString(); this.uiBump(); return this.backups.list; }
  /**
   * What putting a backup back would do (the counts the question before it shows; the same plan restoreBackup applies).
   * `missing` ("Bring back deleted"): notes, cards and reviews deleted since, except cards retired as mastered and merged duplicates
   * (those were removed on purpose; they are counted so the question can say so). `all` ("Roll back"): the collection as it was in
   * the backup — every note and card back to its backed-up state (retired and merged ones too), notes added since deleted, and
   * reviews made since removed, so the history matches the cards. Settings and the Mastered log of other cards are not touched.
   */
  async previewBackup(name: string, mode: "missing" | "all") { const { plan } = await this.planBackup(name, mode); return plan.counts; }
  private backupRead: { name: string; at: number; snap: Awaited<ReturnType<typeof readBackup>>["snap"] } | null = null;
  private async planBackup(name: string, mode: "missing" | "all") {
    if (!tokenValid()) throw new Error("Google needs a tap to reconnect first");
    if (!this.backupRead || this.backupRead.name !== name || Date.now() - this.backupRead.at > 10 * 60000) this.backupRead = { name, at: Date.now(), snap: (await readBackup(this.gcache, name)).snap }; // the question, then the restore: read once
    const snap = this.backupRead.snap;
    const retired = new Set(this.mastery.log.map((e) => e.id)); const mergedNotes = new Set<string>(), mergedCards = new Set<string>();
    for (const e of this.mergeLog) { for (const n of e.dropped ?? []) mergedNotes.add(n.id); for (const c of e.cards ?? []) mergedCards.add(c.id); }
    const cardsOf = new Map<string, Card[]>(); for (const c of snap.cards ?? []) { const l = cardsOf.get(c.nid); if (l) l.push(c); else cardsOf.set(c.nid, [c]); }
    const noteDiffers = (l: Note, n: Note) => JSON.stringify([l.fields, l.tags, l.ntid]) !== JSON.stringify([n.fields, n.tags, n.ntid]);
    const cardDiffers = (l: Card, c: Card) => l.due !== c.due || l.state !== c.state || l.stability !== c.stability || l.difficulty !== c.difficulty || l.reps !== c.reps || l.lapses !== c.lapses || l.lastReview !== c.lastReview || !!l.suspended !== !!c.suspended || (l.flag ?? 0) !== (c.flag ?? 0);
    const notes: Note[] = [], cards: Card[] = []; let skipRetired = 0, skipMerged = 0;
    const isRetiredNote = (nid: string) => { const cs = cardsOf.get(nid) ?? []; return cs.length > 0 && cs.every((c) => retired.has(c.id)); };
    for (const n of snap.notes ?? []) {
      const l = this.notes.get(n.id);
      if (l) { if (mode === "all" && noteDiffers(l, n)) notes.push(n); continue; }
      if (mode === "missing" && mergedNotes.has(n.id)) { skipMerged++; continue; }
      if (mode === "missing" && isRetiredNote(n.id)) continue; // counted with its cards below
      notes.push(n);
    }
    const have = new Set([...notes.map((n) => n.id), ...this.notes.keys()]);
    for (const c of snap.cards ?? []) {
      if (!have.has(c.nid)) { if (mode === "missing" && retired.has(c.id)) skipRetired++; else if (mode === "missing" && mergedCards.has(c.id) && !mergedNotes.has(c.nid)) skipMerged++; continue; }
      const l = this.cards.get(c.id);
      if (l) { if (mode === "all" && cardDiffers(l, c)) cards.push(c); continue; }
      if (mode === "missing" && retired.has(c.id)) { skipRetired++; continue; }
      if (mode === "missing" && mergedCards.has(c.id)) { skipMerged++; continue; }
      cards.push(c);
    }
    // Roll back: what was added since goes (notes not in the backup, with their cards; reviews not in the backup).
    const inSnapNotes = new Set((snap.notes ?? []).map((n) => n.id)); const dropNotes = mode === "all" ? [...this.notes.keys()].filter((id) => !inSnapNotes.has(id)) : [];
    const inSnapCards = new Set((snap.cards ?? []).map((c) => c.id)); const dropNoteSet = new Set(dropNotes);
    const dropCards = mode === "all" ? [...this.cards.values()].filter((c) => dropNoteSet.has(c.nid) || !inSnapCards.has(c.id)).map((c) => c.id) : [];
    const inSnapRevs = new Set((snap.reviews ?? []).map((r) => r.id)); const dropRevs = mode === "all" ? this.reviews.filter((r) => !inSnapRevs.has(r.id)).map((r) => r.id) : [];
    const rids = new Set(this.reviews.map((r) => r.id)); const gone = new Set(dropCards); const cardWillBe = new Set([...cards.map((c) => c.id), ...[...this.cards.keys()].filter((id) => !gone.has(id))]);
    const revs = (snap.reviews ?? []).filter((r) => !rids.has(r.id) && cardWillBe.has(r.cid));
    const unretire = cards.filter((c) => retired.has(c.id)).map((c) => c.id);
    return { plan: { notes, cards, revs, dropNotes, dropCards, dropRevs, unretire, counts: { notes: notes.length, cards: cards.length, reviews: revs.length, retiredSkipped: skipRetired, mergedSkipped: skipMerged, notesRemoved: dropNotes.length, cardsRemoved: dropCards.length, reviewsRemoved: dropRevs.length, unretired: unretire.length } } };
  }
  /**
   * Put a backup's records back (see previewBackup for exactly what each mode does). Restored records get fresh change stamps and
   * removed ones tombstones, so they win over other devices at the next sync.
   */
  async restoreBackup(name: string, mode: "missing" | "all") {
    const { plan } = await this.planBackup(name, mode); const now = stamp();
    const nts = (this.backupRead!.snap.notetypes ?? []).filter((nt) => !this.notetypes.has(nt.id)); for (const nt of nts) this.notetypes.set(nt.id, nt); if (nts.length) await db.putMany("notetypes", nts);
    const notes = plan.notes.map((n) => ({ ...n, modified: now })), cards = plan.cards.map((c) => ({ ...c, mod: now }));
    for (const n of notes) { this.notes.set(n.id, n); delete this.tombstones["n:" + n.id]; } for (const c of cards) { this.cards.set(c.id, c); delete this.tombstones["c:" + c.id]; }
    for (const id of plan.dropNotes) { this.notes.delete(id); this.tombstones["n:" + id] = now; }
    for (const id of plan.dropCards) { this.cards.delete(id); this.tombstones["c:" + id] = now; }
    if (plan.dropRevs.length) { const set = new Set(plan.dropRevs); this.reviews = this.reviews.filter((r) => !set.has(r.id)); for (const id of plan.dropRevs) this.tombstones["r:" + id] = now; }
    for (const r of plan.revs) delete this.tombstones["r:" + r.id]; if (plan.revs.length) this.reviews = this.reviews.concat(plan.revs).sort((a, b) => a.ts - b.ts);
    // A retired card that is back is no longer retired (the Mastered log stops listing it; see the mastery merge in sync).
    if (plan.unretire.length) { const set = new Set(plan.unretire); this.mastery = { ...this.mastery, log: this.mastery.log.filter((e) => !set.has(e.id)) }; }
    if (plan.dropCards.length) this.dropUndo(new Set(plan.dropCards));
    await this.persist("restoring", (async () => {
      await db.putMany("notes", notes); await db.putMany("cards", cards); if (plan.revs.length) await db.putMany("reviews", plan.revs);
      if (plan.dropNotes.length) await db.deleteMany("notes", plan.dropNotes); if (plan.dropCards.length) await db.deleteMany("cards", plan.dropCards); if (plan.dropRevs.length) await db.deleteMany("reviews", plan.dropRevs);
      await db.setMeta("tombstones", this.tombstones); if (plan.unretire.length) await db.setMeta("mastery", this.mastery);
    })());
    this.backupRead = null; this.treeCache.clear(); this.dueByDay = null; this.bump(); this.touch(); return plan.counts;
  }
  // ---- Reminders: a notification at your time if cards are due and today's goal isn't met -------------------------------------------
  // A web app has no server to push from. Yuzu leaves the facts (cards due, goal met, light days) where its service worker can read
  // them, and Android Chrome's periodic background sync wakes the worker a few times a day; the worker decides (see sw.js). Where that
  // isn't offered (iPhone, desktop Safari, Chrome not installed) nothing can wake Yuzu: Citrus Maxima's calendar block is the dependable one.
  reminders: { on: boolean; at: string; skipLight: boolean } = { on: false, at: "19:00", skipLight: true };
  /** Turn reminders on/off or change them. Call from a tap (the notification permission prompt needs one). Returns what to tell the user. */
  async setReminders(patch: Partial<{ on: boolean; at: string; skipLight: boolean }>): Promise<string> {
    this.reminders = { ...this.reminders, ...patch }; let msg = this.reminders.on ? "Reminders on." : "Reminders off.";
    if (this.reminders.on) {
      let perm: string = typeof Notification !== "undefined" ? Notification.permission : "denied";
      if (perm === "default") perm = await Notification.requestPermission().catch(() => "denied");
      if (perm !== "granted") { this.reminders.on = false; msg = "Notifications are blocked for Yuzu: allow them in the browser's site settings first."; }
      else {
        const reg = await navigator.serviceWorker?.ready.catch(() => null) as any;
        let periodic = false; try { if (reg?.periodicSync) { await reg.periodicSync.register("yuzu-nudge", { minInterval: 3 * 3600e3 }); periodic = true; } } catch { /* not installed, or not allowed */ }
        msg = periodic ? `Reminders on: around ${this.reminders.at} if cards are due and today's goal isn't met. Android decides the exact moment (usually within a few hours).` : "Notifications are allowed, but this browser can't wake Yuzu in the background (it needs the installed app on Android Chrome). Use Citrus Maxima's calendar block for an exact-time reminder.";
      }
    } else { try { const reg = await navigator.serviceWorker?.ready as any; await reg?.periodicSync?.unregister("yuzu-nudge"); } catch { /* fine */ } }
    await db.setMeta("reminders", this.reminders); await this.updateNudge(); this.bump(); return msg;
  }
  /** Leave the numbers the service worker needs. Called when the app goes to the background and after a sync. */
  async updateNudge(): Promise<void> {
    if (!this.loaded) return;
    try {
      const r = this.reminders; const now = Date.now(); const today = this.isoToday(); const s = this.hubStatus(); const st = this.stats(now);
      const light: Record<string, boolean> = {}; for (let i = 0; i < 3; i++) { const iso = this.isoToday(new Date(now + i * DAY)); light[iso] = (this.shiftWeights[iso] ?? 1) < 1; }
      const prev = await db.getMeta<any>("nudge", {});
      await db.setMeta("nudge", { on: r.on, at: r.at, skipLight: r.skipLight, due: s.due, minutes: s.estimatedMinutes ?? (s.extra as any).minutesNeeded, goalMet: st.goal > 0 && st.today >= st.goal, light, date: today, notifiedOn: prev.notifiedOn ?? "" });
    } catch { /* best effort */ }
  }
  /**
   * The facts behind cards (a question and its answer as plain text, and the topic), as plain text.
   * Source/reference fields are left out, vocabulary is always asked word → meaning (never the reversed card), an MCQ
   * explanation that only repeats the question and answer is dropped, and the facts come grouped by topic. Image-only cards are left out.
   */
  factsOf(cards: Card[]): { q: string; a: string; topic: string }[] {
    const out: { q: string; a: string; topic: string }[] = []; const seen = new Set<string>();
    const words = (t: string) => new Set(t.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((w) => w.length > 2));
    for (const c of cards) {
      const note0 = this.notes.get(c.nid); const nt = note0 && this.notetypes.get(note0.ntid); if (!note0 || !nt || nt.id === "yuzu-io") continue;
      const isVocab = nt.id === "yuzu-vocab"; const ord = isVocab ? 0 : c.ord; if (seen.has(c.nid + ":" + ord)) continue; seen.add(c.nid + ":" + ord);
      // a copy of the note with its source / reference fields emptied, so "NICE CG126" isn't glued onto the fact
      const note = { ...note0, fields: note0.fields.map((f, i) => (/^(source|sources|quelle|ref|refs|reference|references)$/i.test(nt.fields[i] ?? "") ? "" : f)) };
      const topic = this.topicOf(c);
      if (nt.id === MCQ_ID) {
        const opts = parseOptions(note.fields[1] ?? ""); const q = spokenText(note.fields[0] ?? ""); const ans = opts.find((o) => o.correct)?.text ?? ""; const ex = spokenText(note.fields[4] ?? "");
        const known = words(q + " " + ans); const exNew = [...words(ex)].some((w) => !known.has(w)); // keep an explanation only when it adds something
        out.push({ q, a: `${ans}${ex && exNew ? ". " + ex : ""}`, topic }); continue;
      }
      const r = renderCard({ note, notetype: nt, ord, deck: c.source }); const q = spokenText(r.front).replace(/ blank /g, " … ").replace(/\bblank\b/g, "…"); const a = backOnly(r.back);
      if (nt.kind === "cloze") out.push({ q: a, a: "", topic }); else if (q) out.push({ q, a: a === q ? "" : a, topic });
    }
    const order = new Map<string, number>(); for (const f of out) if (!order.has(f.topic)) order.set(f.topic, order.size);
    return out.filter((f) => f.q).sort((x, y) => order.get(x.topic)! - order.get(y.topic)!); // grouped by topic, weakest topic first
  }
  /** A card's topic for grouping: its system tag, else the deck below the top level. */
  topicOf(c: Card): string { const n = this.notes.get(c.nid); const sys = n?.tags.find((t) => t.startsWith("auto::System::"))?.slice(14); if (sys) return sys; const p = (c.source || "").split("::"); return p.length > 1 ? p.slice(1, 3).join(" › ") : p[0] || "Other"; }
  /** German (or another language's) vocabulary rather than a medical fact: a vocab note, or a top-level deck named for a language. */
  isLanguageCard(c: Card): boolean { const n = this.notes.get(c.nid); return n?.ntid === "yuzu-vocab" || /^(german|deutsch|languages?|sprache)/i.test((c.source || "").split("::")[0]); }
  /** The cards you are most likely to have forgotten right now (lowest recall first), or the weakest for an exam; `keep` narrows them (an area, a subject). */
  weakestCards(n = 10, exam?: Deadline, now = Date.now(), keep?: (c: Card) => boolean): Card[] {
    if (exam) return this.examWeakest(exam, n, now);
    return [...this.cards.values()].filter((c) => !c.suspended && c.state !== "new" && c.lastReview && (!keep || keep(c))).map((c) => ({ c, r: retrievability((now - c.lastReview) / DAY, c.stability) })).sort((a, b) => a.r - b.r).slice(0, n * 3).map((x) => x.c).filter((c, i, a) => a.findIndex((d) => d.nid === c.nid) === i).slice(0, n);
  }
  // ---- "Why so many reviews?" (lib/diagnose.ts): ranked causes from your own data; a fix only on a tap, always with an Undo --------
  diagnose(now = Date.now()) {
    const tree = this.tree(); return diagnoseWorkload({ now, cards: this.cards.values(), reviews: this.reviews, newPerDay: this.settings.newPerDay, desiredRetention: this.settings.scheduler.desiredRetention, decay: this.settings.scheduler.w?.[20] ?? 0.5, leechThreshold: this.settings.leechThreshold, fitAt: this.settings.fit?.at ?? null, overdue: this.overdueCount(), dueToday: tree.due, remindersOn: this.reminders.on, dayOf: (t) => this.isoToday(new Date(this.dayStart(t))) });
  }
  async applyFix(c: Cause): Promise<{ message: string; undo?: () => Promise<void> }> {
    const f = c.fix; if (!f) return { message: "Nothing to change" };
    if (f.kind === "spread") { const r = await this.postponeOverdue(7); return r ? { message: `${r.moved.toLocaleString()} overdue cards spread over 7 days`, undo: async () => { await r.undo(); } } : { message: "Nothing overdue now" }; }
    if (f.kind === "newPerDay") { const prev = this.settings.newPerDay; await this.saveSettings({ newPerDay: f.value! }); return { message: `New cards: ${f.value} a day`, undo: async () => { await this.saveSettings({ newPerDay: prev }); } }; }
    if (f.kind === "retention") { const prev = this.settings.scheduler.desiredRetention; await this.saveSettings({ scheduler: { ...this.settings.scheduler, desiredRetention: f.value! } }); return { message: `Target recall: ${Math.round(f.value! * 100)}%`, undo: async () => { await this.saveSettings({ scheduler: { ...this.settings.scheduler, desiredRetention: prev } }); } }; }
    if (f.kind === "suspendLeeches") { const ids = f.ids ?? []; await this.bulk(ids, { suspended: true }); return { message: `${ids.length} leeches paused (Library → Leeches to see them)`, undo: async () => { await this.bulk(ids, { suspended: false }); } }; }
    if (f.kind === "tune") return { message: await this.optimizeScheduler() };
    if (f.kind === "reminders") { const m = await this.setReminders({ on: true }); return { message: m, undo: this.reminders.on ? async () => { await this.setReminders({ on: false }); } : undefined }; }
    return { message: "" };
  }

  // ---- Sketchy out (12/11/2026, the user's call): empty every field named "Sketchy…" and drop every tag with "sketchy" in it.
  // The notes' previous fields and tags are kept on this device (meta "sketchyUndo") so "Put Sketchy back" can restore them.
  private static isSketchyTag(t: string) { return /sketchy/i.test(t); }
  private sketchyMemo: { at: string; out: { notes: number; tags: number } } | null = null;
  sketchyCount(): { notes: number; tags: number } {
    const at = `${this.notes.rev}:${this.notetypes.rev}:${this.notes.size}`; if (this.sketchyMemo?.at === at) return this.sketchyMemo.out;
    const out = this.sketchyCountRaw(); this.sketchyMemo = { at, out }; return out;
  }
  private sketchyCountRaw(): { notes: number; tags: number } {
    let notes = 0, tags = 0; const idx = this.sketchyFieldIdx();
    for (const n of this.notes.values()) { const fi = idx.get(n.ntid) ?? []; const hasF = fi.some((i) => (n.fields[i] ?? "").trim()); const ts = n.tags.filter(Store.isSketchyTag).length; if (hasF || ts) notes++; tags += ts; }
    return { notes, tags };
  }
  private sketchyFieldIdx(): Map<string, number[]> {
    const m = new Map<string, number[]>();
    for (const nt of this.notetypes.values()) { const ids = nt.fields.map((f: any, i: number) => [String(typeof f === "string" ? f : f?.name ?? ""), i] as const).filter(([name]) => /sketchy/i.test(name)).map(([, i]) => i); if (ids.length) m.set(nt.id, ids); }
    return m;
  }
  async stripSketchy(): Promise<{ notes: number; tags: number }> {
    if (this.keepSketchy) await this.saveSettings({ applied: (this.settings.applied ?? []).filter((x) => x !== "keep-sketchy") });
    const idx = this.sketchyFieldIdx(); const now = stamp(); const changed: Note[] = []; const undo: { id: string; fields: string[]; tags: string[] }[] = []; let tags = 0;
    for (const n of this.notes.values()) {
      const fi = idx.get(n.ntid) ?? []; const hasF = fi.some((i) => (n.fields[i] ?? "").trim()); const keep = n.tags.filter((t) => !Store.isSketchyTag(t));
      if (!hasF && keep.length === n.tags.length) continue;
      undo.push({ id: n.id, fields: n.fields, tags: n.tags }); tags += n.tags.length - keep.length;
      const fields = n.fields.map((f, i) => (fi.includes(i) ? "" : f)); changed.push({ ...n, fields, tags: keep, modified: now, edited: now });
    }
    if (!changed.length) return { notes: 0, tags: 0 };
    const prev = await db.getMeta<{ id: string; fields: string[]; tags: string[] }[]>("sketchyUndo", []); const seen = new Set(prev.map((x) => x.id));
    const kept = [...prev, ...undo.filter((x) => !seen.has(x.id))];
    await db.setMeta("sketchyUndo", kept); // the first copy of a note wins: it's the one with Sketchy in it
    this.sketchyKept = kept.length; await db.setMeta("sketchyUndoN", kept.length);
    for (const n of changed) this.notes.set(n.id, n);
    await this.persist("removing Sketchy", db.putMany("notes", changed)); this.treeCache.clear(); this.touch(); this.bump();
    return { notes: changed.length, tags };
  }
  /** How many notes the device copy holds: a small key of its own (the copy is ~24k notes with every field; Settings asked on every change). */
  private sketchyKept: number | null = null;
  async sketchyBackupSize(): Promise<number> {
    if (this.sketchyKept !== null) return this.sketchyKept;
    let n = await db.getMeta<number | null>("sketchyUndoN", null);
    if (n === null) { n = (await db.getMeta<any[]>("sketchyUndo", [])).length; await db.setMeta("sketchyUndoN", n).catch(() => {}); } // once, for a copy made before the count was kept
    return (this.sketchyKept = n);
  }
  /** Put the Sketchy fields and tags back from this device's copy. */
  async restoreSketchy(): Promise<number> {
    const prev = await db.getMeta<{ id: string; fields: string[]; tags: string[] }[]>("sketchyUndo", []); const now = stamp(); const back: Note[] = []; const fieldIdx = this.sketchyFieldIdx();
    for (const p of prev) { const n = this.notes.get(p.id); if (!n) continue; const idx = fieldIdx.get(n.ntid) ?? []; back.push({ ...n, fields: n.fields.map((f, i) => (idx.includes(i) ? p.fields[i] ?? f : f)), tags: [...new Set([...n.tags, ...p.tags.filter(Store.isSketchyTag)])], modified: now }); }
    for (const n of back) this.notes.set(n.id, n);
    if (!this.keepSketchy) await this.saveSettings({ applied: [...(this.settings.applied ?? []), "keep-sketchy"] });
    if (back.length) await this.persist("putting Sketchy back", db.putMany("notes", back)); this.treeCache.clear(); this.touch(); this.bump(); return back.length;
  }
  /** Sketchy stays out unless the user put it back (synced "keep-sketchy"): checked after start-up and after every import.
   *  The first real strip on a Drive-connected device takes a Drive backup first. */
  get keepSketchy() { return (this.settings.applied ?? []).includes("keep-sketchy"); }
  async stripSketchyOnce(): Promise<{ notes: number; tags: number } | null> {
    if (this.keepSketchy) return null;
    // A clean collection is remembered by its notes' fingerprint: later starts skip the 100k-note count unless notes changed
    // (an import, a sync from another device). The fingerprint is also what media checks use, so it is usually ready.
    const key = this.refsKey(); if ((await db.getMeta<string>("sketchyClean", "")) === key) return null;
    if (!this.sketchyCount().notes) { await db.setMeta("sketchyClean", key).catch(() => {}); return null; }
    if (this.syncBackend() === "drive" && tokenValid() && !(await this.sketchyBackupSize())) await this.backupNow(true).catch(() => "");
    const r = await this.stripSketchy();
    if (!this.sketchyCount().notes) await db.setMeta("sketchyClean", this.refsKey()).catch(() => {});
    return r;
  }


  // ---- Areas side by side (Progress): each top-level deck's due, new left, recall and mastery, so the parts of the collection compare at a glance
  areaStats(now = Date.now()): { name: string; total: number; due: number; fresh: number; learned: number; mastered: number; recall: number | null; reviews30: number; minutes30: number }[] {
    const top = (c: Card) => (c.source || "Other").split("::")[0]; const end = this.dayStart(now) + DAY; const m = new Map<string, any>();
    const get = (k: string) => m.get(k) ?? m.set(k, { name: k, total: 0, due: 0, fresh: 0, learned: 0, mastered: 0, ok: 0, all: 0, reviews30: 0, ms: 0 }).get(k);
    for (const c of this.cards.values()) { if (c.suspended) continue; const a = get(top(c)); a.total++; if (c.state === "new") a.fresh++; else { a.learned++; if (c.due < end) a.due++; if (c.stability >= this.settings.mastery.mastered) a.mastered++; } }
    const from = now - 30 * DAY;
    for (let i = this.reviews.length - 1; i >= 0; i--) { const r = this.reviews[i]; if (r.ts < from) { if (r.ts < from - 30 * DAY) break; continue; } const c = this.cards.get(r.cid); if (!c) continue; const a = get(top(c)); a.reviews30++; a.ms += Math.min(r.durationMs || 0, 120000); if (r.state === "review") { a.all++; if (r.rating > 1) a.ok++; } }
    return [...m.values()].filter((a) => a.total).map((a) => ({ name: a.name, total: a.total, due: a.due, fresh: a.fresh, learned: a.learned, mastered: a.mastered, recall: a.all >= 10 ? Math.round((a.ok / a.all) * 100) : null, reviews30: a.reviews30, minutes30: Math.round(a.ms / 60000) })).sort((x, y) => y.total - x.total);
  }

  // ---- Exam countdown and mixed drills ---------------------------------------------------------------------------------------
  private examMemo = new Map<string, { key: string; e: ExamStatus; full: boolean }>();
  /** Where a deadline stands: how much of its scope is introduced, how many new cards a day it needs, and what you'd remember on the day if you stopped reviewing today. */
  examStatus(d: Deadline, now = Date.now(), opts: { setTo?: boolean } = {}): ExamStatus {
    // hubStatus asks up to four times per deadline and the replay below walks the whole collection: same data, same answer
    const key = `${d.path}|${d.view}|${d.date}|${this.version}|${this.cards.size}|${this.reviews.length}|${this.settings.newPerDay}|${this.settings.burySiblings}|${this.dayStart(now)}`;
    const hit = this.examMemo.get(d.id); if (hit && hit.key === key && (hit.full || !opts.setTo)) return hit.e;
    const e = this.examStatusNow(d, now, opts); this.examMemo.set(d.id, { key, e, full: !!opts.setTo }); return e;
  }
  private examStatusNow(d: Deadline, now: number, opts: { setTo?: boolean }): ExamStatus {
    const examT = new Date(d.date + "T00:00:00").getTime(); const daysLeft = Math.max(0, Math.ceil((examT - this.dayStart(now)) / DAY));
    const cards = this.cardsIn(d.path, d.view).filter((c) => !c.suspended); const unseen = cards.filter((c) => c.state === "new").length; const seen = cards.length - unseen;
    // the last days before the exam are for review only (up to 5, fewer when the exam is close)
    const reviewDays = Math.min(5, Math.floor(daysLeft / 3)); const newDays = Math.max(1, daysLeft - reviewDays);
    const needPerDay = unseen ? Math.ceil(unseen / newDays) : 0; const limit = Math.max(0, this.settings.newPerDay);
    let sum = 0, n = 0, weak = 0;
    for (const c of cards) if (c.state !== "new" && c.lastReview) { const r = retrievability(Math.max(0, (examT - c.lastReview) / DAY), c.stability); sum += r; n++; if (r < 0.8) weak++; }
    const tooLate = unseen > 0 && daysLeft <= 1; // the exam is today or tomorrow: no point starting new cards
    // The exam's real share: today's queue shares the new-card budget in turns across categories, so replay that (lib/examshare.ts).
    let share = 0, lastNewIn: number | null = unseen ? null : 0, setTo: number | null = null;
    if (unseen) {
      const cats = this.newShareCats(cards); const usedToday = this.reviewedToday(now).newCards; const bury = this.settings.burySiblings;
      const budget = (L: number) => (day: number) => (day === 0 ? Math.max(0, L - usedToday) : L);
      const run = simulateNewShare(cats, budget(limit), 366, bury); lastNewIn = run.finishDay;
      share = run.perDay.length > 1 ? run.perDay[1] : run.perDay[0] ?? 0;
      const fits = (L: number) => { const r = simulateNewShare(cats, budget(L), newDays, bury).finishDay; return r !== null && r < newDays; };
      if (opts.setTo && !tooLate && !(lastNewIn !== null && lastNewIn < newDays) && fits(999)) { let lo = limit + 1, hi = 999; while (lo < hi) { const mid = (lo + hi) >> 1; if (fits(mid)) hi = mid; else lo = mid + 1; } setTo = lo; }
    }
    const onTrack = !unseen || (!tooLate && lastNewIn !== null && lastNewIn < newDays);
    const fin = new Date(this.dayStart(now)); if (lastNewIn !== null) fin.setDate(fin.getDate() + lastNewIn);
    return { daysLeft, total: cards.length, seen, unseen, coverage: cards.length ? seen / cards.length : 0, predicted: n ? sum / n : null, weak, needPerDay, finishOn: unseen && lastNewIn !== null ? this.isoToday(fin) : null, onTrack, reviewDays, share, lastNewIn, setTo, tooLate };
  }
  /** Every category holding new cards, in the order queue("") takes them in turns; the ones with cards of `scope` list their new cards oldest first. */
  private newShareCats(scope: Card[]): ShareCat[] {
    const inScope = new Set<Card>(); for (const c of scope) if (c.state === "new") inScope.add(c);
    const catOf = (src: string) => { let i = src.indexOf("::"); if (i >= 0) i = src.indexOf("::", i + 2); if (i >= 0) i = src.indexOf("::", i + 2); return i < 0 ? src : src.slice(0, i); }; // = split("::").slice(0, 3)
    const cats = new Map<string, { list: Card[]; exam: boolean }>();
    for (const c of this.cards.values()) if (c.state === "new" && !c.suspended) { const k = catOf(c.source); let e = cats.get(k); if (!e) cats.set(k, (e = { list: [], exam: false })); e.list.push(c); if (!e.exam && inScope.has(c)) e.exam = true; }
    return [...cats.values()].map(({ list, exam }) => { if (!exam) return { count: list.length }; list.sort((a, b) => a.due - b.due || a.created - b.created); return { count: list.length, cards: list.map((c) => ({ nid: c.nid, scope: inScope.has(c) })) }; });
  }
  /** The cards of a deadline's scope you'd most likely have forgotten by exam day, weakest first (a drill). */
  examWeakest(d: Deadline, n = 30, now = Date.now()): Card[] {
    const examT = new Date(d.date + "T00:00:00").getTime();
    return this.cardsIn(d.path, d.view).filter((c) => !c.suspended && c.state !== "new" && c.lastReview).map((c) => ({ c, r: retrievability(Math.max(0, (examT - c.lastReview) / DAY), c.stability) })).sort((a, b) => a.r - b.r).slice(0, n).map((x) => x.c);
  }
  /** Mixed drill: cards from different systems taken strictly in turns (never two of one system in a row while others remain), due first, then the least secure. */
  drillQueue(n = 30, now = Date.now()): Card[] {
    const sysOf = (c: Card) => this.notes.get(c.nid)?.tags.find((t) => t.startsWith("auto::System::")) ?? c.source.split("::").slice(0, 3).join("::");
    const live = [...this.cards.values()].filter((c) => !c.suspended && c.state !== "new" && c.lastReview);
    const score = (c: Card) => retrievability((now - c.lastReview) / DAY, c.stability) - (c.due <= now ? 1 : 0); // due cards first, then the shakiest
    // 2.2.1: each card's score is worked out once and the cards sorted on it (the same order: the sort is stable and compares
    // the same numbers); it was worked out twice in every comparison
    const scored = live.map((c) => ({ c, v: score(c) })); scored.sort((a, b) => a.v - b.v); const seenNotes = new Set<string>(); const pool: Card[] = [];
    for (const { c } of scored) { if (seenNotes.has(c.nid)) continue; seenNotes.add(c.nid); pool.push(c); if (pool.length >= n * 6) break; }
    const groups = new Map<string, Card[]>(); for (const c of pool) (groups.get(sysOf(c)) ?? groups.set(sysOf(c), []).get(sysOf(c))!).push(c);
    const lists = [...groups.values()]; const out: Card[] = [];
    for (let i = 0; out.length < n && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.length < n) out.push(l[i]);
    return out;
  }
  /** The system a mixed drill takes turns over (the auto::System:: tag, else the first three deck levels). */
  drillSystem(c: Card): string { return this.notes.get(c.nid)?.tags.find((t) => t.startsWith("auto::System::")) ?? c.source.split("::").slice(0, 3).join("::"); }
  drillSystems(cards: Card[]): number { return new Set(cards.map((c) => this.notes.get(c.nid)?.tags.find((t) => t.startsWith("auto::System::")) ?? c.source.split("::").slice(0, 3).join("::"))).size; }

  // ---- Mastery: retire cards whose next review is years away ----------------------------------------
  mastery: { log: MasteredEntry[]; kept: Record<string, number> } = { log: [], kept: {} };
  private get askDays() { return (this.settings.retireAskYears ?? 5) * 365.25; }
  private get autoDays() { const y = this.settings.retireAutoYears ?? 20; return y > 0 ? y * 365.25 : Infinity; }
  /** Days from the last review to the next one (0 for cards not in review). */
  intervalDays(c: Card) { return c.state === "review" && c.lastReview && !this.notes.get(c.nid)?.read ? (c.due - c.lastReview) / 86400000 : 0; } // a page that was read (2.0) is parked far away, not mastered: never offered for retiring
  /** Cards whose next review is beyond the "offer" line (and under the automatic line), not kept, not paused. */
  masteryCandidates(): Card[] {
    const out: Card[] = [];
    for (const c of this.cards.values()) { const d = this.intervalDays(c); if (d > this.askDays && d <= this.autoDays && !c.suspended && !this.mastery.kept[c.id]) out.push(c); }
    return out.sort((a, b) => this.intervalDays(b) - this.intervalDays(a));
  }
  /** What a card asks and answers, as plain text (cloze: this card's gap shown as […], the answer separately). */
  cardText(c: Card): { front: string; back: string } {
    const n = this.notes.get(c.nid); if (!n) return { front: "", back: "" };
    const plain = (h: string) => htmlText(h).replace(/\s+/g, " ").trim(); // 2.14.3: the shared reader, so a heading or a table cell no longer runs into the next word
    const all = n.fields.join(" ");
    if (hasCloze(all)) {
      const k = c.ord + 1; const answers: string[] = []; const txt = n.fields.find((f) => clozeNumbers(f).includes(k)) ?? n.fields[0];
      const front = mapClozes(txt, (ans, hint, nums) => { if (nums.includes(k)) { answers.push(ans); return hint ? `[${hint}]` : "[…]"; } return ans; });
      return { front: plain(front).slice(0, 400), back: plain(answers.join(" · ")).slice(0, 300) };
    }
    return { front: plain(n.fields[0] ?? "").slice(0, 400), back: plain(n.fields[1] ?? "").slice(0, 300) };
  }
  /** Retire cards as mastered: log what they were, then delete them (the note goes when its last card goes). Synced. */
  async masterCards(ids: string[], by: "auto" | "you") {
    const now = stamp(); const entries: MasteredEntry[] = []; const delCards: string[] = [], delNotes: string[] = [];
    const want = new Set(ids); const firstSeen = new Map<string, number>(); const gone = new Map<string, Card>(), goneNotes = new Map<string, Note>();
    for (const r of this.reviews) if (want.has(r.cid) && !firstSeen.has(r.cid)) firstSeen.set(r.cid, r.ts);
    const left = new Map<string, number>(); for (const c of this.cards.values()) left.set(c.nid, (left.get(c.nid) ?? 0) + 1);
    for (const id of ids) {
      const c = this.cards.get(id); if (!c) continue; const n = this.notes.get(c.nid); const t = this.cardText(c);
      const first = firstSeen.get(id) ?? 0;
      entries.push({ id, nid: c.nid, deck: c.source, front: t.front, back: t.back, tags: (n?.tags ?? []).filter((x) => !x.startsWith("auto::")).slice(0, 12), reps: c.reps, lapses: c.lapses, firstReview: first, lastReview: c.lastReview, intervalDays: Math.round(this.intervalDays(c)), at: now, by });
      gone.set(id, c); this.cards.delete(id); this.tombstones["c:" + id] = now; delCards.push(id); left.set(c.nid, (left.get(c.nid) ?? 1) - 1);
      if (n && (left.get(n.id) ?? 0) <= 0) { goneNotes.set(n.id, n); this.notes.delete(n.id); this.tombstones["n:" + n.id] = now; delNotes.push(n.id); }
    }
    if (!entries.length) return 0;
    const undo = this.dropUndo(new Set(delCards));
    this.lastMastered = { cards: delCards.map((id) => gone.get(id)!).filter(Boolean), notes: delNotes.map((id) => goneNotes.get(id)!).filter(Boolean), entries: entries.map((e) => e.id + ":" + e.at), undo };
    this.mastery = { ...this.mastery, log: [...this.mastery.log, ...entries] };
    await this.persist("retiring mastered cards", (async () => { await db.deleteMany("cards", delCards); if (delNotes.length) await db.deleteMany("notes", delNotes); await db.setMeta("tombstones", this.tombstones); await db.setMeta("mastery", this.mastery); })());
    this.treeCache.clear(); this.bump(); this.touch();
    this.pruneMedia().catch(() => {}); // free the pictures and sounds only these cards used
    return entries.length;
  }
  /** The last retirement, for Undo right after (Study's ↶): the cards and notes as they were, and which log entries it added. */
  lastMastered: { cards: Card[]; notes: Note[]; entries: string[]; undo: { reviewId: string; card: Card }[] } | null = null;
  /** Bring retired cards back (fresh `mod`, tombstones lifted) and take their entries out of the Mastered log. */
  async undoMaster(which?: Store["lastMastered"]) {
    const m = which ?? this.lastMastered; if (!m || !m.cards.length || this.cards.has(m.cards[0].id)) return 0; if (this.lastMastered === m) this.lastMastered = null; const now = stamp();
    const notes = m.notes.map((n) => ({ ...n, modified: now })), cards = m.cards.map((c) => ({ ...c, mod: now })); const drop = new Set(m.entries);
    for (const n of notes) { this.notes.set(n.id, n); delete this.tombstones["n:" + n.id]; } for (const c of cards) { this.cards.set(c.id, c); delete this.tombstones["c:" + c.id]; }
    this.mastery = { ...this.mastery, log: this.mastery.log.filter((e) => !drop.has(e.id + ":" + e.at)) };
    this.restoreUndo(m.undo);
    await this.persist("bringing the card back", (async () => { if (notes.length) await db.putMany("notes", notes); await db.putMany("cards", cards); await db.setMeta("tombstones", this.tombstones); await db.setMeta("mastery", this.mastery); await db.setMeta("undoStack", this.undoStack); })());
    this.treeCache.clear(); this.bump(); this.touch(); return cards.length;
  }
  /** How many cards automatic retirement would take at `years` (for the confirmation before changing the setting). */
  countBeyond(years: number) { const d = years * 365.25; let n = 0; for (const c of this.cards.values()) if (this.intervalDays(c) > d && !c.suspended && !this.mastery.kept[c.id]) n++; return n; }
  /** "Keep studying these": they leave the list for good. */
  async keepCards(ids: string[]) { const kept = { ...this.mastery.kept }; const now = stamp(); for (const id of ids) kept[id] = now; this.mastery = { ...this.mastery, kept }; await this.persist("saving", db.setMeta("mastery", this.mastery)); this.bump(); this.touch(); }
  /** Cards past 20 years retire on their own (run at start and after a sync, never mid-session so ↶ still works). */
  async autoMaster() { const recent = Date.now() - 3600000; const ids = [...this.cards.values()].filter((c) => this.intervalDays(c) > this.autoDays && c.lastReview < recent && !c.suspended && !this.mastery.kept[c.id]).map((c) => c.id); return ids.length ? this.masterCards(ids, "auto") : 0; }
  /** Remove every note a pack added (cards and history go with them). */
  async removePack(id: string) {
    const e = this.packLog.find((x) => x.id === id); if (!e) return 0;
    const now = stamp(); const dc: string[] = []; const byNote = this.cardsByNote();
    for (const nid of e.noteIds) { if (!this.notes.has(nid)) continue; this.notes.delete(nid); this.tombstones["n:" + nid] = now; for (const c of byNote.get(nid) ?? []) { this.cards.delete(c.id); dc.push(c.id); } }
    this.dropUndo(new Set(dc));
    this.packLog = this.packLog.filter((x) => x.id !== id);
    await this.persist("removing the pack", (async () => { await db.deleteMany("notes", e.noteIds); await db.deleteMany("cards", dc); await db.setMeta("tombstones", this.tombstones); await db.setMeta("packLog", this.packLog); })());
    this.bump(); this.touch();
    return e.noteIds.length;
  }

  // ---- media ---------------------------------------------------------------
  /** Field filter for hidden fields (per note type, by field name). */
  skipHidden(): ((n: Note, i: number) => boolean) | undefined {
    const names = new Set(this.settings.hiddenFields.map((x) => x.trim().toLowerCase())); if (!names.size) return undefined;
    const idx = new Map<string, Set<number>>();
    for (const nt of this.notetypes.values()) { const set = new Set<number>(); nt.fields.forEach((f, i) => { if (names.has(f.trim().toLowerCase())) set.add(i); }); if (set.size) idx.set(nt.id, set); }
    return (n, i) => idx.get(n.ntid)?.has(i) ?? false;
  }
  /** Delete stored media no visible card uses (e.g. after hiding Sketchy). Pack images and template files stay. */
  async pruneMedia(): Promise<{ files: number; bytes: number }> {
    await this.mediaReady;
    const refs = this.mediaRefs(); const del: string[] = []; let bytes = 0;
    for (const [name, blob] of this.media) if (!refs.has(name) && !name.startsWith("pack-") && !name.startsWith("_")) { del.push(name); bytes += blob.size; }
    for (const n of del) this.media.delete(n);
    if (del.length) { await db.deleteMany("media", del); this.dropMediaUrls(); this.bump(); }
    return { files: del.length, bytes };
  }
  /** Media the cards reference vs what this device holds. */
  private refsCache: { key: string; refs: Set<string> } | null = null;
  /** Fingerprint of everything media references depend on: every note's edit time, the note types, the hidden fields. Cheap (no regexes). */
  /** Changes whenever a note is added, replaced or removed ("" when that can't be told: then nothing is cached). */
  notesRev(): string { const m = this.notes; return m instanceof RevMap ? `${m.id}.${m.rev}` : ""; }
  private refsKeyMemo: { at: string; key: string } | null = null;
  refsKey(): string {
    // Walk the notes only when one was written since the last call (the maps count their writes).
    const at = `${this.notes.rev}:${this.notetypes.rev}:${this.settings.hiddenFields.join("|")}`;
    if (this.refsKeyMemo?.at === at) return this.refsKeyMemo.key;
    const key = this.refsKeyRaw(); this.refsKeyMemo = { at, key }; return key;
  }
  private refsKeyRaw(): string {
    let sig = 0; for (const n of this.notes.values()) sig = (sig + n.modified + n.fields.length) % 1e15;
    let ntSig = 0; for (const nt of this.notetypes.values()) ntSig += nt.css.length + nt.templates.length;
    return `${this.notes.size}:${sig}:${this.notetypes.size}:${ntSig}:${this.settings.hiddenFields.join("|")}`;
  }
  private savedRefs: { key: string; names: string[] } | null = null; // the last scan, kept in the database across launches
  mediaRefs(): Set<string> {
    // Re-scan only when card text can have changed (a review or flag changes no fields). The result is also kept in the
    // database, so a fresh launch — Android often restarts the app in the background — doesn't re-scan 100k notes.
    const key = this.refsKey();
    if (this.refsCache?.key === key) return this.refsCache.refs;
    if (this.savedRefs?.key === key) { this.refsCache = { key, refs: new Set(this.savedRefs.names) }; return this.refsCache.refs; }
    this.refsCache = { key, refs: mediaRefs(this.notes.values(), this.notetypes.values(), this.skipHidden()) };
    const names = [...this.refsCache.refs]; this.savedRefs = { key, names }; db.setMeta("mediaRefs", { key, names }).catch(() => {});
    return this.refsCache.refs;
  }
  private mediaStatCache: { refs: Set<string>; size: number; mv: number; out: ReturnType<Store["mediaStatus"]> } | null = null;
  mediaStatus(): { total: number; stored: number; bytes: number; images: { total: number; stored: number }; sounds: { total: number; stored: number }; missing: string[] } {
    let bytes = 0; for (const b of this.media.values()) bytes += b.size;
    const refs = this.mediaRefs(); const c = this.mediaStatCache; // the walk over every referenced file only when files or references changed
    if (c && c.refs === refs && c.size === this.media.size && c.mv === this.mediaVersion) return { ...c.out, bytes };
    const images = { total: 0, stored: 0 }, sounds = { total: 0, stored: 0 }; let total = 0, stored = 0; const missing: string[] = [];
    for (const r of refs) {
      const has = this.media.has(r); total++; if (has) stored++; else if (missing.length < 200) missing.push(r);
      const k = IMG.test(r) ? images : AUDIO.test(r) ? sounds : null; if (k) { k.total++; if (has) k.stored++; }
    }
    const out = { total, stored, bytes, images, sounds, missing }; this.mediaStatCache = { refs, size: this.media.size, mv: this.mediaVersion, out };
    return out;
  }
  /** Remember Anki's media folder (PC). From then on every sync sends the other devices what they are missing. */
  async linkAnkiFolder(handle: any) { this.ankiDir = handle; this.ankiList = null; await db.setMeta("ankiDir", handle); this.ankiDirName = handle?.name ?? ""; this.ankiDirAccess = handle ? "granted" : "none"; this.bump(); if (handle) this.scheduleSync(1000); }
  async unlinkAnkiFolder() { await this.linkAnkiFolder(null); }
  /** After a browser restart Chrome may ask again; this must run from a tap. */
  async allowAnkiFolder() { const h = this.ankiDir ?? (await db.getMeta<any>("ankiDir", null)); if (!h) return false; const p = await h.requestPermission?.({ mode: "read" }); this.ankiDir = h; this.ankiDirAccess = p === "granted" ? "granted" : "prompt"; this.bump(); if (p === "granted") this.scheduleSync(1000); return p === "granted"; }
  async loadAnkiFolderState() { await this.deviceId(); if (this.ankiDir === undefined) { this.ankiDir = await db.getMeta<any>("ankiDir", null); this.mediaWants = await db.getMeta<Record<string, MediaWant>>("mediaWants", {}); } const h = this.ankiDir; this.ankiDirName = h?.name ?? ""; if (!h) { this.ankiDirAccess = "none"; return; } try { this.ankiDirAccess = (await h.queryPermission?.({ mode: "read" })) === "granted" ? "granted" : "prompt"; } catch { this.ankiDirAccess = "prompt"; } }
  private async ankiFolder(): Promise<any | null> { await this.loadAnkiFolderState(); return this.ankiDirAccess === "granted" ? this.ankiDir : null; }
  /** Other devices' missing media, as the sender sees it. */
  otherWants(): MediaWant[] { const me = this.myId; return Object.entries(this.mediaWants).filter(([k]) => k !== me).map(([, w]) => w); }
  private myId = "";
  /** A random id for this browser (kept in its database), so devices with the same or no name never mix up. */
  async deviceId(): Promise<string> { if (this.myId) return this.myId; let id = await db.getMeta<string>("deviceId", ""); if (!id) { id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); await db.setMeta("deviceId", id); } this.myId = id; return id; }
  private async ankiFile(dir: any, name: string): Promise<File | null> {
    try { return await (await dir.getFileHandle(name)).getFile(); } catch { /* not under that exact name */ }
    if (!this.ankiList) { const m = new Map<string, string>(); for await (const [n, h] of dir.entries()) if (h.kind === "file") m.set(n, n); this.ankiList = forgiving(m); }
    const real = this.ankiList(name); if (!real) return null;
    try { return await (await dir.getFileHandle(real)).getFile(); } catch { return null; }
  }
  /** Read what the other devices lack from Anki's folder, shrink pictures, and queue them for this sync (bounded per sync). */
  private async sendWanted(dir: any | null, wants: Record<string, MediaWant>, me: string, index: MediaIndex, out: { path: string; bytes: Uint8Array }[], progress: (m: string) => void): Promise<{ index: MediaIndex; left: number }> {
    const need = new Set<string>(); let biggest: MediaWant | null = null;
    for (const [k, w] of Object.entries(wants)) { if (k === me) continue; if (w.total > 4000) { if (!biggest || w.total > biggest.total) biggest = w; continue; } for (const n of w.missing) if (!index[n] && (dir || this.media.has(n))) need.add(n); }
    this.sendNote = biggest ? `${biggest.device} is missing ${biggest.total.toLocaleString()} files — too many for sync. ${dir ? "Make a phone media file once (above)" : "Press “Save media file” here and choose it there once"}; after that new media goes automatically.` : "";
    let budget = MEDIA_BATCH_BYTES - out.reduce((a, b) => a + b.bytes.length, 0); let sent = 0, notFound = 0; const list = [...need];
    for (const name of list) {
      if (budget <= 0) break;
      let blob: Blob;
      const own = this.media.get(name);
      if (own) { blob = own; } // already phone-sized: send as stored
      else {
        const f = dir ? await this.ankiFile(dir, name) : null; if (!f) { notFound++; if (dir) index = { ...index, [name]: { p: "", s: 0 } }; continue; } // not in Anki either: don't ask again
        if (f.size > 20 * 1048576) { notFound++; index = { ...index, [name]: { p: "", s: 0 } }; continue; } // too big for sync
        try { const bytes = new Uint8Array(await f.arrayBuffer()); blob = IMG.test(name) ? await shrinkImage(bytes, name) : new Blob([bytes as BlobPart], { type: mimeFor(name) }); }
        catch { notFound++; continue; }
      }
      if (blob.size > 20 * 1048576) { notFound++; continue; }
      const ext = blob.type === "image/webp" ? "webp" : (name.split(".").pop() || "bin").toLowerCase();
      let data: Uint8Array; try { data = new Uint8Array(await blob.arrayBuffer()); } catch { notFound++; continue; }
      const path = `media/${hashName(name)}.${ext}`;
      out.push({ path, bytes: data }); index = { ...index, [name]: { p: path, s: data.length } }; budget -= data.length; sent++;
      if (sent % 10 === 0) progress(`Sending media to your other devices · ${sent}`);
    }
    const left = list.length - sent - notFound;
    if (sent) this.log(true, `Sent ${sent} new media file${sent === 1 ? "" : "s"} to your other devices${left > 0 ? ` (${left} more next sync)` : ""}`, 0);
    return { index, left: sent ? Math.max(0, left) : 0 }; // only keep going while something is moving
  }
  /** Every file the cards use that isn't on this device, with where it is used (for the missing list / CSV). */
  missingMedia(): { name: string; kind: "image" | "sound" | "other"; notes: number; deck: string; example: string; noteId: string }[] {
    const have = (n: string) => this.media.has(n); const out = new Map<string, { name: string; kind: "image" | "sound" | "other"; notes: number; deck: string; example: string; noteId: string }>();
    const deckOf = new Map<string, string>(); for (const c of this.cards.values()) if (!deckOf.has(c.nid)) deckOf.set(c.nid, c.source);
    const skip = this.skipHidden(); const kind = (n: string) => (IMG.test(n) ? "image" : AUDIO.test(n) ? "sound" : "other") as "image" | "sound" | "other";
    const text = (h: string) => h.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
    for (const n of this.notes.values()) for (const r of mediaRefs([n], [], skip)) {
      if (have(r)) continue; const m = out.get(r);
      if (m) m.notes++; else out.set(r, { name: r, kind: kind(r), notes: 1, deck: deckOf.get(n.id) ?? "", example: text(n.fields.find((f) => text(f)) ?? ""), noteId: n.id });
    }
    for (const nt of this.notetypes.values()) for (const r of mediaRefs([], [nt])) if (!have(r) && !out.has(r)) out.set(r, { name: r, kind: kind(r), notes: 0, deck: `Note type “${nt.name}” (template file)`, example: "", noteId: "" });
    return [...out.values()].sort((a, b) => a.deck.localeCompare(b.deck) || a.name.localeCompare(b.name));
  }
  /** Add media from an Anki export with media, a Yuzu media file, or files picked from Anki's media folder. Stopping keeps what is stored; running it again resumes. */
  async addMediaFrom(input: Blob | File[] | FolderHandles, env: MediaEnv) {
    await this.mediaReady;
    // A file counts only once the database has it and it reads back in full; until then it is not in
    // `this.media`, so nothing exists only in memory. If the browser refuses to save, the import stops
    // with the browser's own reason instead of carrying on.
    const batch: { name: string; blob: Blob }[] = []; const pending = new Set<string>(); let unreadable = 0;
    const flush = async () => {
      if (!batch.length) return; const items = batch.splice(0);
      try { await db.putMany("media", items); }
      catch (e: any) {
        for (const { name } of items) pending.delete(name);
        const why = `${e?.name ?? "Error"}${e?.message ? ": " + e.message : ""}`;
        db.setMeta("lastError", { at: Date.now(), where: "save media", message: why }).catch(() => {});
        throw Object.assign(new Error(`The browser refused to save more media (${why}). What was saved before this is kept.`), { fatal: true, cause: e });
      }
      for (const { name } of items) {
        pending.delete(name);
        try { const row = await db.getOne<{ name: string; blob: Blob }>("media", name); if (row?.blob) { await row.blob.arrayBuffer(); this.media.set(name, row.blob); continue; } } catch { /* not readable */ }
        unreadable++; try { await db.deleteMany("media", [name]); } catch { /* best effort */ }
      }
    };
    try { await navigator.storage?.persist?.(); } catch { /* best effort: keeps the browser from evicting a big library */ }
    try {
      const r = await importMedia(input, this.notes.values(), (n) => this.media.has(n) || pending.has(n), async (name, blob) => { pending.add(name); batch.push({ name, blob }); if (batch.length >= 40) await flush(); }, env, { notetypes: this.notetypes.values(), skipField: this.skipHidden() });
      await flush();
      const kept = r.stored - unreadable; r.failed += unreadable; r.stored = kept; return r;
    } finally { this.dropMediaUrls(); this.bump(); }
  }
  /**
   * PC: make the phone's media file straight from Anki's media folder — pictures are shrunk and written into
   * the file on disk, nothing is stored in this browser. Parts of up to 1.8 GB go into `dest`.
   */
  async mediaFileFromFolder(src: FolderHandles, dest: any, env: MediaEnv) {
    const stampDate = ((d) => `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`)(new Date());
    const mark = new TextEncoder().encode(JSON.stringify({ yuzu_media: 1, at: Date.now() }));
    const open = async (n: number) => { const name = `yuzu-media-${stampDate}-${n}.zip`; const fh = await dest.getFileHandle(name, { create: true }); const w = await fh.createWritable(); return { name, write: (c: Uint8Array) => w.write(c), close: () => w.close(), abort: () => w.abort() }; };
    const zip = new ZipParts(open, { name: YUZU_MEDIA_MARK, data: mark });
    let r; try { r = await importMedia(src, this.notes.values(), () => false, async (name, blob) => { await zip.add("m/" + name, new Uint8Array(await blob.arrayBuffer())); }, env, { notetypes: this.notetypes.values(), skipField: this.skipHidden() }); }
    catch (e) { await zip.abort(); throw e; } // the finished parts stay; the half-written one is discarded
    const parts = await zip.finish();
    return { ...r, parts };
  }
  /** Read every stored file once, in full, and report the ones the browser can no longer read. Deletes nothing. */
  async checkMedia(onProgress?: (msg: string) => void): Promise<{ checked: number; unreadable: string[]; errors: Record<string, number> }> {
    const unreadable: string[] = []; const errors: Record<string, number> = {}; let checked = 0; const names = [...this.media.keys()];
    for (const name of names) {
      try { await this.media.get(name)!.arrayBuffer(); }
      catch {
        try { const row = await db.getOne<{ name: string; blob: Blob }>("media", name); if (!row?.blob) throw new Error("NotInDatabase"); await row.blob.arrayBuffer(); this.media.set(name, row.blob); }
        catch (e: any) { unreadable.push(name); const k = e?.name || e?.message || "Error"; errors[k] = (errors[k] ?? 0) + 1; }
      }
      if (++checked % 500 === 0) onProgress?.(`Checked ${checked.toLocaleString()} of ${names.length.toLocaleString()}${unreadable.length ? ` · ${unreadable.length.toLocaleString()} unreadable` : ""}`);
    }
    return { checked, unreadable, errors };
  }
  /** Forget only the given files (after a check) so "Choose media folder" adds them again. */
  async dropMedia(names: string[]) { for (const n of names) this.media.delete(n); await db.deleteMany("media", names); this.dropMediaUrls(); this.bump(); return names.length; }
  /** This device's media (already shrunk) as one or more Yuzu media files, to carry to another device. */
  /**
   * Pack this device's media into Yuzu media files (split at 1.8 GB / 60k files).
   * With `dir` (a folder picked on a PC) each part is streamed straight to disk; otherwise Blobs are returned
   * for download. A file that can't be read is re-read from the database and skipped if that fails too.
   */
  async exportMedia(onProgress?: (msg: string) => void, dir?: any): Promise<{ files: { name: string; blob?: Blob; size: number }[]; skipped: string[] }> {
    await this.mediaReady;
    const refs = this.mediaRefs();
    const all = [...this.media].filter(([n]) => refs.has(n) || n.startsWith("pack-"));
    const out: { name: string; blob?: Blob; size: number }[] = []; const skipped: string[] = []; const PART = 1800 * 1048576, MAX = 60000;
    const groups: [string, Blob][][] = []; let group: [string, Blob][] = [], size = 0;
    for (const [n, b] of all) { if (group.length && (size + b.size > PART || group.length >= MAX)) { groups.push(group); group = []; size = 0; } group.push([n, b]); size += b.size; }
    if (group.length) groups.push(group);
    const stampDate = ((d) => `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`)(new Date());
    const reread = async (zipName: string) => {
      const name = zipName.slice(2); const row = await db.getOne<{ name: string; blob: Blob }>("media", name);
      if (row?.blob) this.media.set(name, row.blob);
      return row?.blob;
    };
    let done = 0;
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g]; const name = `yuzu-media-${stampDate}${groups.length > 1 ? "-" + (g + 1) : ""}.zip`;
      const mark = new TextEncoder().encode(JSON.stringify({ yuzu_media: 1, files: grp.length, at: Date.now() }));
      const files = [{ name: YUZU_MEDIA_MARK, data: mark }, ...grp.map(([n, b]) => ({ name: "m/" + n, data: b }))];
      const opts = { reread, skipped, onFile: () => { if (++done % 200 === 0) onProgress?.(`Packing ${done.toLocaleString()} of ${(all.length + groups.length).toLocaleString()} files${groups.length > 1 ? ` · part ${g + 1} of ${groups.length}` : ""}`); } };
      if (dir) {
        const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable();
        let bytes = 0; const sink = { write: async (c: Uint8Array | Blob) => { bytes += c instanceof Blob ? c.size : c.length; await w.write(c); } };
        let n = 0;
        try { n = await streamZip(files, sink, opts); await w.close(); } catch (e) { try { await w.abort(); } catch { /* already closed */ } throw e; }
        if (n <= 1) { try { await dir.removeEntry(name); } catch { /* leave it */ } continue; } // nothing readable in this part
        out.push({ name, size: bytes });
      } else {
        const before = skipped.length; const blob = await writeZip(files, opts);
        if (skipped.length - before < grp.length) out.push({ name, blob, size: blob.size }); // skip a part with nothing readable
      }
    }
    // Nothing is deleted here: a file that can't be read is only left out of the media file and reported.
    return { files: out, skipped };
  }
  async clearMedia(keepPacks = true) {
    await this.mediaReady;
    const del: string[] = []; for (const name of this.media.keys()) if (!(keepPacks && name.startsWith("pack-"))) { del.push(name); this.media.delete(name); }
    await db.deleteMany("media", del); this.dropMediaUrls(); this.bump(); return del.length;
  }
  /** Small images from packs, as data URLs, for sync (cached per name). */
  private packMediaCache = new Map<string, string>();
  async packMedia(): Promise<Record<string, string>> {
    const out: Record<string, string> = {}; let total = 0;
    for (const [name, blob] of this.media) {
      if (!name.startsWith("pack-")) continue;
      let u = this.packMediaCache.get(name);
      if (!u) { u = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); }); this.packMediaCache.set(name, u); }
      total += u.length; if (total > 25 * 1048576) break;
      out[name] = u;
    }
    return out;
  }

  // ---- duplicates --------------------------------------------------------
  dismissedPairs = new Set<string>();
  mergeLog: { at: number; keep: string; dropped: Note[]; cards: Card[]; keepBefore: Note; keepCardsBefore: Card[]; /** 2.2.1: the times the merge wrote on the kept note and on each kept card it changed */ w?: { n: number; c: Record<string, number> } }[] = [];
  cardsOfNote(nid: string): Card[] { const out: Card[] = []; for (const c of this.cards.values()) if (c.nid === nid) out.push(c); return out; }
  /** Pairs of look-alike notes, worked out once per change to the notes or the dismissed pairs. */
  similarPairs() { const key = this.notesRev() + "|" + this.notes.size + "|" + this.dismissedPairs.size; if (this.simCache?.key !== key) this.simCache = { key, pairs: similarPairs(this.notes.values(), this.dismissedPairs, (id) => this.notes.get(id)) }; return this.simCache.pairs; }
  private simCache: { key: string; pairs: [string, string, number][] } | null = null;
  /** Merge note `drop` into `keep` (tags united, stronger scheduling kept); the dropped note can be restored from the merge log. */
  async mergeNotes(keepId: string, dropId: string) {
    const keep = this.notes.get(keepId), drop = this.notes.get(dropId); if (!keep || !drop || keepId === dropId) return;
    const now = stamp(); const keepCards = this.cardsOfNote(keepId), dropCards = this.cardsOfNote(dropId);
    const m = mergeInto(keep, keepCards, drop, dropCards, now);
    this.notes.set(keepId, m.note); for (const c of m.cards) this.cards.set(c.id, c);
    this.notes.delete(dropId); for (const c of dropCards) this.cards.delete(c.id);
    this.dropUndo(new Set([...dropCards, ...keepCards].map((c) => c.id))); // 2.1: an answer given just before the merge can't be "undone" onto cards the merge changed
    this.tombstones["n:" + dropId] = now;
    const w = { n: m.note.modified, c: Object.fromEntries(m.cards.filter((c, i) => c !== keepCards[i]).map((c) => [c.id, c.mod ?? 0])) };
    this.mergeLog = [{ at: now, keep: keepId, dropped: [drop], cards: dropCards, keepBefore: keep, keepCardsBefore: keepCards, w }, ...this.mergeLog].slice(0, 200);
    await this.persist("merging the cards", (async () => {
      await db.putOne("notes", m.note); await db.putMany("cards", m.cards); await db.deleteMany("notes", [dropId]); await db.deleteMany("cards", dropCards.map((c) => c.id));
      await db.setMeta("tombstones", this.tombstones); await db.setMeta("mergeLog2", this.mergeLog);
    })());
    this.bump(); this.touch();
  }
  /** Keep both notes: drop the review tag and remember the pair so it is not offered again. */
  async keepBoth(a: string, b: string) {
    const now = stamp(); const out: Note[] = [];
    for (const id of [a, b]) { const n = this.notes.get(id); if (n && n.tags.includes(SIMILAR_TAG)) { const m = { ...n, tags: n.tags.filter((t) => t !== SIMILAR_TAG), modified: now }; this.notes.set(id, m); out.push(m); } }
    this.dismissedPairs.add([a, b].sort().join("|"));
    await this.persist("updating the cards", (async () => { await db.putMany("notes", out); await db.setMeta("dismissedPairs", [...this.dismissedPairs]); })());
    this.bump(); this.touch();
  }
  async undoMerge(at: number) {
    const e = this.mergeLog.find((x) => x.at === at); if (!e) return;
    const now = stamp();
    // 2.1: the kept note and its cards go back to how they were before the merge only if nothing has touched them since. Undoing
    // an old merge used to rewind the kept card to that day (two weeks of reviews gone, a later edit of its text reverted).
    const keepNow = this.notes.get(e.keep); const keptBack: string[] = [];
    // (2.2.1: "untouched" is judged by the times the merge itself wrote, which need not be the merge's own time, and the note's tags go back stamped, so the merge's tags don't return at the next sync)
    if (keepNow && keepNow.modified === (e.w?.n ?? e.at)) this.notes.set(e.keep, stampNote(keepNow, { ...e.keepBefore }, now));
    for (const c of e.keepCardsBefore) { const cur = this.cards.get(c.id); if (cur && (cur.mod ?? 0) === (e.w ? e.w.c[c.id] : e.at)) { this.cards.set(c.id, putBackCard(cur, c, now)); keptBack.push(c.id); } }
    // (2.2.1: a dropped note or card that is here again already, back by a sync from a device that still had it, stays as it is:
    // the copy in the log is older, and writing it over the one here took back what was done to it since)
    for (const n of e.dropped) { if (!this.notes.has(n.id)) this.notes.set(n.id, { ...n, modified: now }); delete this.tombstones["n:" + n.id]; }
    for (const c of e.cards) if (!this.cards.has(c.id)) this.cards.set(c.id, { ...c, mod: now });
    this.mergeLog = this.mergeLog.filter((x) => x.at !== at);
    await this.persist("undoing the merge", (async () => {
      await db.putMany("notes", [this.notes.get(e.keep), ...e.dropped.map((n) => this.notes.get(n.id))].filter((n): n is Note => !!n));
      await db.putMany("cards", [...keptBack, ...e.cards.map((c) => c.id)].map((id) => this.cards.get(id)).filter((c): c is Card => !!c));
      await db.setMeta("tombstones", this.tombstones); await db.setMeta("mergeLog2", this.mergeLog);
    })());
    this.bump(); this.touch();
  }

  async wipe() {
    await db.clearAll();
    this.notetypes.clear(); this.notes.clear(); this.cards.clear(); this.reviews = []; this.media.clear();
    // 2.2: an import kept for Undo belonged to the collection that is gone
    this.importUndo = null; this.importRec = null; this.rec = null;
    this.bump();
  }

  // ---- derived -------------------------------------------------------------

  dayStart(now = Date.now()): number {
    const d = new Date(now);
    d.setHours(this.settings.rollover, 0, 0, 0);
    if (d.getTime() > now) d.setDate(d.getDate() - 1);
    return d.getTime();
  }

  /** Category tree for a view. Counts are per card; a card in two categories is counted in both.
   *  The shape (which categories exist, which card sits where) is built once per structureVersion (treeShape); a
   *  review or flag only recounts, which is a walk over flat arrays. */
  tree(view: View = "decks"): TreeNode {
    const cached = this.treeCache.get(view);
    // 2.1: the counts also depend on the time. The cache is good until the next card falls due (it was kept until the next change
    // of data, so the deck rows showed old "due" numbers after a pause or overnight, and "Study" was greyed on a deck that had fallen due).
    if (cached && cached.v === this.dataVersion && Date.now() < cached.until) return cached.tree;
    let sh = this.treeShape(view);
    const now = Date.now(); let until = Infinity;
    const count = (node: TreeNode, c: Card) => {
      node.total++;
      if (c.suspended) { node.suspended++; return; }
      if (c.state === "new") node.newCount++;
      else if (c.due > now) { if (c.due < until) until = c.due; }
      else { node.due++; if (c.state === "review") node.reviewDue = (node.reviewDue ?? 0) + 1; else node.learningDue = (node.learningDue ?? 0) + 1; }
      if (c.state === "learning" || c.state === "relearning") node.learning++;
      if (c.reps > 0) node.reviewed++;
    };
    let nodes: TreeNode[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      nodes = sh.paths.map((path, i) => ({ name: sh.names[i], path, children: [], total: 0, due: 0, newCount: 0, learning: 0, suspended: 0, reviewed: 0 }));
      // The cards map keeps its order while the structure is unchanged; a mismatch means a change slipped past the watch.
      let i = 0, ok = true; const root = nodes[0];
      for (const c of this.cards.values()) {
        if (sh.ids[i] !== c.id) { ok = false; break; }
        count(root, c); const l = sh.lists[i++]; for (let k = 0; k < l.length; k++) count(nodes[l[k]], c);
      }
      if (ok && i === sh.ids.length) break;
      this.shapes.delete(view === "smart" ? "decks" : view); sh = this.treeShape(view);
    }
    for (const j of sh.order) nodes[sh.parent[j]].children.push(nodes[j]); // `order` is sorted by name, so children come out sorted
    this.treeCache.set(view, { v: this.dataVersion, tree: nodes[0], until });
    return nodes[0];
  }

  /** The tree's shape for a view: node paths (0 = root), parents, and per card (in cards-map order) the nodes it counts in. */
  private shapes = new Map<View, TreeShape>();
  private shapeJobs = new Map<View, ShapeJob>();
  private treeShape(view: View): TreeShape {
    const v = view === "smart" ? "decks" : view;
    const have = this.shapes.get(v); if (have && have.sv === this.structureVersion) return have;
    let job = this.shapeJobs.get(v); if (!job || job.sv !== this.structureVersion) job = this.shapeJob(v);
    this.runShapeJob(job, Infinity); return this.shapes.get(v)!;
  }
  private shapeJob(view: View): ShapeJob {
    const job: ShapeJob = { view, sv: this.structureVersion, it: this.cards.values(), paths: [""], names: ["All"], index: new Map([["", 0]]), parent: [-1], ids: [], lists: [], byKey: new Map(), done: false };
    this.shapeJobs.set(view, job); return job;
  }
  /** Works on a shape for up to `budget` ms; true when finished. Cheap per card: siblings and same-deck cards share one node list. */
  private runShapeJob(job: ShapeJob, budget: number): boolean {
    if (job.done) return true;
    if (job.sv !== this.structureVersion) { job = this.shapeJob(job.view); }
    const t0 = performance.now(); const { view, paths, names, index, parent, ids, lists, byKey } = job;
    const nodeOf = (p: string): number => {
      let j = index.get(p); if (j !== undefined) return j;
      const parts = p.split("::"); const par = parts.length < 2 ? 0 : nodeOf(parts.slice(0, -1).join("::"));
      j = paths.length; paths.push(p); names.push(parts[parts.length - 1]); parent.push(par); index.set(p, j); return j;
    };
    const chainKey = (ps: string[]): Int32Array => {
      const out: number[] = [];
      for (const p of ps) { let j = nodeOf(p); const from = out.length; while (j > 0) { out.push(j); j = parent[j]; } if (ps.length > 1) { /* drop nodes already counted through another path */ const seen = new Set(out.slice(0, from)); let w = from; for (let r = from; r < out.length; r++) if (!seen.has(out[r])) out[w++] = out[r]; out.length = w; } }
      return Int32Array.from(out);
    };
    const empty = new Int32Array(0);
    // 2.2.1: cards of one deck come in runs and share a node list, so the list is looked up once per run (it was a new key
    // string and a look-up for every card)
    let runSrc: unknown = NO_RUN; let runList: Int32Array = empty;
    for (let n = 0; ; n++) {
      if ((n & 1023) === 0 && n && performance.now() - t0 > budget) return false;
      const r = job.it.next(); if (r.done) break; const c = r.value;
      if (view === "decks" && c.source === runSrc) { ids.push(c.id); lists.push(runList); continue; }
      const key = view === "decks" ? "d" + c.source : c.nid; let l = byKey.get(key);
      if (!l) { const ps = this.paths(c, view); l = ps.length ? chainKey(ps) : empty; byKey.set(key, l); }
      ids.push(c.id); lists.push(l); if (view === "decks") { runSrc = c.source; runList = l; }
    }
    const order = paths.map((_, i) => i).slice(1).sort((a, b) => names[a].localeCompare(names[b]));
    job.done = true; this.shapeJobs.delete(view);
    if (job.sv === this.structureVersion) this.shapes.set(view, { sv: job.sv, paths, names, index, parent: Int32Array.from(parent), order, ids, lists, members: new Map(), spots: new Map() });
    return true;
  }
  /** Builds the Library's tree shapes and search index in small slices while the app is idle, so the first visit is instant. */
  warmLibrary() {
    if (typeof window === "undefined" || this.warming) return; this.warming = true;
    const views: View[] = ["systems", "tags", "specialties", "exams", "decks"];
    const idle = (f: () => void) => { const ric = (window as any).requestIdleCallback; if (ric) ric(f, { timeout: 2000 }); else setTimeout(f, 50); };
    const step = () => {
      const v = views.find((x) => this.shapes.get(x)?.sv !== this.structureVersion);
      if (!v) { this.warming = false; this.searchIndex().catch(() => {}); return; }
      let job = this.shapeJobs.get(v); if (!job || job.sv !== this.structureVersion) job = this.shapeJob(v);
      this.runShapeJob(job, 8); idle(step);
    };
    idle(step);
  }
  private warming = false;

  /** Cards matching a smart deck: AND across groups, OR within a group. */
  cardsMatching(sd: SmartDeck): Card[] {
    const out: Card[] = [];
    for (const c of this.cards.values()) {
      if (sd.states.length && !sd.states.includes(c.state)) continue;
      if (sd.decks.length && !sd.decks.some((d) => c.source === d || c.source.startsWith(d + "::"))) continue;
      const n = this.notes.get(c.nid); if (!n) continue;
      if (sd.systems.length && !sd.systems.some((x) => n.tags.includes("auto::System::" + x))) continue;
      if (sd.specialties.length && !sd.specialties.some((x) => n.tags.includes("auto::Specialty::" + x))) continue;
      if (sd.tags.length && !sd.tags.some((x) => n.tags.some((t) => t === x || t.startsWith(x + "::")))) continue;
      out.push(c);
    }
    return out;
  }

  cardsIn(path: string, view: View = "decks"): Card[] {
    if (view === "smart") { const sd = this.settings.smart.find((x) => x.id === path); return sd ? this.cardsMatching(sd) : []; }
    if (!path) return [...this.cards.values()];
    // From the tree's shape: the node's members are found once per structure, then only looked up (current card objects).
    const sh = this.treeShape(view); const j = sh.index.get(path); if (j === undefined) return [];
    let ids = sh.members.get(j);
    if (!ids) { ids = []; for (let i = 0; i < sh.ids.length; i++) { const l = sh.lists[i]; for (let k = 0; k < l.length; k++) if (l[k] === j) { ids.push(sh.ids[i]); break; } } sh.members.set(j, ids); }
    // 2.2.1: a large deck is read off the cards map in one walk (the map keeps its order while the structure stands, and the
    // shape knows where each member sits), not looked up id by id: the queue of a 50,000-card deck asked 50,000 times on every call.
    // Each member is checked by id as it is passed; anything unexpected and the look-ups below answer as before.
    if (ids.length >= 512 && ids.length * 8 >= sh.ids.length && this.cards.size === sh.ids.length) {
      let at = sh.spots.get(j);
      if (!at) { at = new Int32Array(ids.length); let p = 0; for (let i = 0; i < sh.ids.length && p < at.length; i++) { const l = sh.lists[i]; for (let k = 0; k < l.length; k++) if (l[k] === j) { at[p++] = i; break; } } sh.spots.set(j, at); }
      const got: Card[] = []; const n = ids.length; let i = 0, p = 0, ok = true;
      for (const c of this.cards.values()) { if (p === n) break; if (i++ !== at[p]) continue; if (c.id !== ids[p]) { ok = false; break; } got.push(c); p++; }
      if (ok && p === n) return got;
    }
    const out: Card[] = []; for (const id of ids) { const c = this.cards.get(id); if (c) out.push(c); }
    return out;
  }

  /** Cards reviewed today (count), for the daily goal and new-card budget. */
  reviewedToday(now = Date.now()): { reviews: number; newCards: number } {
    const start = this.dayStart(now);
    let reviews = 0; const newIds = new Set<string>();
    for (let i = this.reviews.length - 1; i >= 0; i--) {
      const r = this.reviews[i];
      if (r.ts < start) break;
      reviews++;
      if (r.state === "new") newIds.add(r.cid);
    }
    return { reviews, newCards: newIds.size };
  }

  // ---- 1.15: unlock rules, missed steps, links, save files, explain-it ----
  private lockMemo: { v: number; n: number; map: Map<string, { locked: boolean; after: string; left: number }> } | null = null;
  /** A deck whose new cards wait for another deck (or one note) to be started in full. `left` = cards of that deck still new. */
  lockOf(source: string): { locked: boolean; after: string; left: number } | null {
    const r = this.optsFor(source); const after = r.opts.unlockAfter; if (!after) return null;
    if (!this.lockMemo || this.lockMemo.v !== this.version || this.lockMemo.n !== this.reviews.length) this.lockMemo = { v: this.version, n: this.reviews.length, map: new Map() };
    const hit = this.lockMemo.map.get(after); if (hit) return hit; let left = 0;
    if (after.startsWith("note:")) { const nid = after.slice(5); for (const c of this.cards.values()) if (c.nid === nid && !c.suspended && c.state === "new") left++; }
    else for (const c of this.cardsIn(after)) if (!c.suspended && c.state === "new") left++;
    const out = { locked: left > 0, after, left }; this.lockMemo.map.set(after, out); return out;
  }
  lockedDeck(source: string): boolean { return !!this.lockOf(source)?.locked; }
  /** The id a pack gives one of its cards (import/pack.ts). */
  static packNoteId(packId: string, cardId: string) { return "p" + packHash(packId + "#" + cardId); }
  static STEP_PACK = "scene-steps";
  /** A scene's missed steps come back alone: each becomes a small card in the same deck (made once; missed again → Again on it).
   *  Notes the scene's card links to are brought forward too. Returns how many step cards were made or re-armed. */
  async sceneMisses(cardId: string, steps: { id: string; front: string; back: string }[]): Promise<number> {
    if (!this.loaded) { this.afterLoad.push(() => { void this.sceneMisses(cardId, steps).catch(() => {}); }); return 0; } // 2.18: these cards are looked up in the whole library
    const card = this.cards.get(cardId); const note = card && this.notes.get(card.nid); if (!card || !note || !steps.length) return 0; let n = 0; const fresh: { id: string; type: "basic"; front: string; back: string; tags: string[]; links: string[] }[] = [];
    for (const st of steps.slice(0, 12)) { const cid = `${note.id}~${st.id}`; const nid = Store.packNoteId(Store.STEP_PACK, cid); const have = this.cardsByNote().get(nid)?.[0];
      if (have && this.notes.has(nid)) { if (!have.suspended && have.state !== "new" && have.state !== "learning") { await this.answer(have.id, 1, 0, stamp(), { a: "missed again in the case" }); n++; } }
      else if (!this.tombstones["n:" + nid]) fresh.push({ id: cid, type: "basic", front: st.front, back: st.back, tags: ["scene-step"], links: [note.id] }); }
    if (fresh.length) { await this.importPack({ yuzu_pack: 1, id: Store.STEP_PACK, name: "Missed steps", category: card.source, cards: fresh }); n += fresh.length; }
    await this.pullForward(note.links ?? []);
    return n;
  }
  /** Linked notes' review cards that are not due yet become due now (a fact behind something just missed). */
  async pullForward(nids: string[]): Promise<number> {
    const now = stamp(); const out: Card[] = []; const by = this.cardsByNote();
    for (const nid of nids.slice(0, 12)) for (const c of by.get(nid) ?? []) if (!c.suspended && c.state === "review" && c.due > now) out.push(stampSchedule(c, { ...c, due: now }, now));
    if (!out.length) return 0; for (const c of out) this.cards.set(c.id, c); this.dueByDay = null; await this.persist("bringing linked cards forward", db.putMany("cards", out)); this.bump(); this.touch(); return out.length;
  }
  /** The deck whose save file a card uses: its story's root, else its top-level deck. */
  private saveRoot(source: string) { return this.storyRoot(source) ?? source.split("::")[0]; }
  /** The story a deck path belongs to (cached per path until the deck options change: queue() asks once per new card). */
  storyRoot(source: string): string | null {
    const map = this.settings.deckOpts ?? {}; if (this.rootCache.map !== map) this.rootCache = { map, by: new Map(), kind: new Map() };
    let r = this.rootCache.by.get(source); if (r === undefined) { r = storyRootOf(map, source); this.rootCache.by.set(source, r); } return r;
  }
  /** storyKind, cached the same way. */
  storyKindOf(path: string): "story" | "course" | null {
    const map = this.settings.deckOpts ?? {}; if (this.rootCache.map !== map) this.rootCache = { map, by: new Map(), kind: new Map() };
    let k = this.rootCache.kind.get(path); if (k === undefined) { k = storyKind(map, path); this.rootCache.kind.set(path, k); } return k;
  }
  private rootCache: { map: DeckOptsMap | null; by: Map<string, string | null>; kind: Map<string, "story" | "course" | null> } = { map: null, by: new Map(), kind: new Map() };
  deckFlags(source: string): Record<string, string> { return this.settings.deckSave?.[this.saveRoot(source)] ?? {}; }
  async setDeckFlags(source: string, flags: Record<string, string>): Promise<void> {
    const root = this.saveRoot(source); const cur = this.settings.deckSave?.[root] ?? {}; const next = { ...cur }; let ch = false;
    for (const [k, v] of Object.entries(flags).slice(0, 20)) { const key = k.trim().slice(0, 40), val = String(v).trim().slice(0, 80); if (!/^[\w.-]+$/.test(key) || next[key] === val) continue; if (Object.keys(next).length >= 200 && !(key in next)) continue; next[key] = val; ch = true; }
    if (ch) await this.saveSettings({ deckSave: { ...(this.settings.deckSave ?? {}), [root]: next } });
  }
  explainFor(nid: string): string { return this.settings.explains?.[nid]?.t ?? ""; }
  async setExplain(nid: string, text: string): Promise<void> {
    const t = text.slice(0, 4000); const cur = this.settings.explains?.[nid]?.t ?? ""; if (t.trim() === cur.trim()) return;
    await this.saveSettings({ explains: { ...(this.settings.explains ?? {}), [nid]: t.trim() ? { t, at: stamp() } : null } });
  }
  /** The explain-it answers as a file for Claude (outbox "explain.json"). */
  explainExport() {
    const items = Object.entries(this.settings.explains ?? {}).filter(([, v]) => v && v.t.trim()).map(([nid, v]) => { const note = this.notes.get(nid); const nt = note && this.notetypes.get(note.ntid); const text = (h: string) => h.replace(/<span[^>]*data-yuzu[^>]*>[\s\S]*?<\/span>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500);
      return note ? { id: nid, at: new Date(v!.at).toISOString(), deck: this.cardsByNote().get(nid)?.[0]?.source ?? "", question: text(note.fields[0] ?? ""), model_answer: text(note.fields[nt?.id === "yuzu-mcq" ? 2 : 1] ?? ""), my_answer: v!.t } : null; }).filter(Boolean);
    return { yuzu_explain: 1, count: items.length, for_claude: "These are the owner's own-words explanations of flashcards. For each: say what is right, what is missing or wrong (be specific and plain), and if a gap shows, add one small card to a Yuzu pack ({\"yuzu_pack\":1, ...}) that fixes exactly that gap. Put the pack in ../inbox.", items };
  }

  /** 2.1: how many cards queue() would give right now, remembered for a few seconds while nothing in the collection changes. For
   *  screens that only show the number (the end of a session asked for the whole queue again on every repaint). */
  private queueSizeMemo: { key: string; v: number; at: number; n: number } | null = null;
  queueSize(path: string, view: View = "decks", only: "all" | "due" | "new" = "all"): number {
    const now = Date.now(); const key = path + "\u0001" + view + "\u0001" + only; const m = this.queueSizeMemo;
    if (m && m.key === key && m.v === this.dataVersion && now - m.at < 5000 && now >= m.at) return m.n;
    const n = this.queue(path, now, view, only).length; this.queueSizeMemo = { key, v: this.dataVersion, at: now, n }; return n;
  }
  /** Build today's queue for a scope: learning due → reviews due → new (within budget). */
  queue(path: string, now = Date.now(), view: View = "decks", only: "all" | "due" | "new" = "all"): Card[] {
    // One pass over the scope (the whole collection for "", without copying it): due learning, due reviews, new cards by category.
    // 2.0.3: no limit (the setting at "no limit", or Keep going today) takes new cards a batch at a time, past every cap;
    // a deck set to "no limit" does the same for its own cards and they don't use up the other decks' share.
    const allFree = this.newUnlimited(now); const freePaths = allFree ? [] : this.freeDecks();
    const budget = only === "due" ? 0 : allFree ? Store.NEW_BATCH : Math.max(0, this.settings.newPerDay - this.newCountedToday(now, freePaths));
    const canNew = only !== "due" && (budget > 0 || freePaths.length > 0);
    const learning: Card[] = []; let review: Card[] = []; const byCat = new Map<string, Card[]>(); const play = new Map<string, Card[]>();
    // A deck set to strict order is one stream of its own (its subdecks don't take turns); a deck's new-card cap holds
    // for it and everything under it, inside the overall budget.
    const caps = canNew && !allFree ? this.capsLeft(now) : null;
    // 2.2.1: cards of one deck come in runs, so the deck's play root (and its list) is looked up once per run, not once per card
    let runSrc: unknown = NO_RUN; let runRoot: string | null = null; let runList: Card[] | null = null; let runKey: string | null | undefined = undefined; const anyAfter = this.anyAfter();
    for (const c of path || view === "smart" ? this.cardsIn(path, view) : this.cards.values()) {
      if (c.suspended) continue;
      if (c.state === "new") {
        if (only === "due") continue;
        // 2.16: whether a deck is locked and which turn-taking group its new cards belong to hang on the deck alone, so they are
        // worked out once per run of cards from one deck (they were worked out for every new card: 190,000 times a pass)
        if (c.source !== runSrc) { runSrc = c.source; runRoot = this.playRoot(c.source); runList = runRoot ? (play.get(runRoot) ?? play.set(runRoot, []).get(runRoot)!) : null; runKey = undefined; }
        if (runRoot) runList!.push(c);
        else if (canNew) {
          if (runKey === undefined) { if (this.lockedDeck(c.source)) runKey = null; else { const o = this.optsFor(c.source); const side = o.opts.side === true ? o.at.side : undefined; const sr = side ? null : this.storyRoot(c.source); runKey = side ? "§~" + side : sr ? "§§" + sr : o.opts.ordered ? "§" + o.at.ordered : this.catOf(c.source); } }
          if (runKey !== null && !(anyAfter && this.waitsFor(c))) (byCat.get(runKey) ?? byCat.set(runKey, []).get(runKey)!).push(c);
        }
      }
      else if (only === "new" || c.due > now) continue;
      else if (c.state === "review") review.push(c);
      else learning.push(c);
    }
    learning.sort((a, b) => a.due - b.due);
    const order = this.settings.dueOrder;
    // 2.2.1: each card's recall is worked out once and the list sorted on that number (the same order: the sort is stable and
    // compares the same numbers); it was worked out twice in every comparison, about 25 times per card
    if (order === "forgotten" || order === "rescue") {
      const keyed = review.map((c) => ({ c, r: retrievability((now - c.lastReview) / DAY, c.stability) }));
      if (order === "forgotten") keyed.sort((a, b) => a.r - b.r); else keyed.sort((a, b) => b.r - a.r); // rescue (a backlog): save the most memory per minute
      review = keyed.map((x) => x.c);
    }
    else if (order === "shuffle") { for (let i = review.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [review[i], review[j]] = [review[j], review[i]]; } }
    else review.sort((a, b) => a.due - b.due);
    if (this.settings.maxReviewsPerDay > 0) review = review.slice(0, Math.max(0, this.settings.maxReviewsPerDay - this.reviewedToday(now).reviews));
    review = interleaveBySystem(review, (c) => this.notes.get(c.nid)?.tags.find((t) => t.startsWith("auto::System::")) ?? this.catOf(c.source));
    // New cards: oldest first within each category, categories taken in turns so one deck can't hog the daily budget.
    // Only the first few of each category are ever taken, so they are picked in order rather than sorting 100k new cards.
    const lists = [...byCat].map(([k, l]) => { const side = k.startsWith("§~"); const story = side || k.startsWith("§§"); const root = story ? k.slice(2) : k.startsWith("§") ? k.slice(1) : null;
      let cmp = (a: Card, b: Card) => a.due - b.due || a.created - b.created;
      if (root !== null) { const nc = this.noteOrder(root); const sub = story || this.optsFor(root).opts.orderBy === "subdeck"; cmp = (a, b) => (sub ? comparePaths(a.source, b.source) : 0) || nc(this.notes.get(a.nid), this.notes.get(b.nid)) || a.ord - b.ord || a.created - b.created; }
      const key = root ?? k; const mayFree = freePaths.some((p) => p === key || p.startsWith(key + "::") || key.startsWith(p + "::"));
      return Object.assign(Store.orderedTaker(l, cmp), { key, mayFree, side, dead: false, first: !side && (this.optsFor(root ?? k).opts.priority ?? this.storyKindOf(root ?? k) === "story") }); });   // a story leads the day's new cards unless its deck says otherwise
    lists.sort((a, b) => Number(b.first) - Number(a.first)); // priority decks first (their turn comes before the others' in every round)
    // Bury siblings: one card per note a day (notes seen today and learning cards count). Reviews are filtered; new cards are
    // picked around it, so a buried sibling's place goes to the next new card and the day's new-card count stays full.
    const seenNotes = new Set<string>(); const bury = this.settings.burySiblings;
    if (bury) {
      const start = this.dayStart(now);
      for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts >= start; i--) { const c = this.cards.get(this.reviews[i].cid); if (c) seenNotes.add(c.nid); }
      for (const c of learning) seenNotes.add(c.nid);
      review = review.filter((c) => { if (seenNotes.has(c.nid)) return false; seenNotes.add(c.nid); return true; });
    }
    // 2.0.7 Play in order: a deck's whole stream, note by note in its sequence, a batch at a time (Study asks for the next
    // batch when one runs out). No cap, no waits, no turns; siblings come one after the other in card order.
    const playFresh: Card[] = [];
    // 2.2.1: the batch is the first NEW_BATCH cards of the deck in line order, as before (orderedTaker with a whole batch kept),
    // picked in one pass that looks each card's note up once: the comparison looked two notes up for every card of the deck
    let runNid: string | undefined; let runNote: Note | undefined; /* (a note's cards sit side by side: one look-up for them) */
    const noteOnce = (c: Card) => { if (c.nid !== runNid) { runNid = c.nid; runNote = this.notes.get(c.nid); } return runNote; };
    // 2.3: with "Space out a note's cards" (on unless the deck turns it off) a note's later cards come a few lines on; a deck
    // where nothing moves takes the 2.2.1 path below unchanged
    for (const [root, l] of play) { for (const c of this.firstSpaced(root, l, Store.NEW_BATCH) ?? Store.firstInLine(l, noteOnce, Store.NEW_BATCH)) { playFresh.push(c); seenNotes.add(c.nid); } }
    let fresh: Card[] = [];
    const firstN = lists.filter((l) => l.first).length;
    let freeTaken = 0;
    for (let i = 0; lists.some((l) => !l.dead && l.left() > 0); i++) {
      const room = fresh.length - freeTaken < budget, freeRoom = freePaths.length > 0 && freeTaken < Store.NEW_BATCH;
      if (!room && !freeRoom) break;
      // a priority deck is drained (to its cap) before the round robin of the rest begins
      const live = firstN ? lists.slice(0, firstN).find((l) => !l.dead && l.left() > 0) : undefined;
      const l = live ?? lists[i % lists.length]; if (l.dead || !l.left()) continue;
      if (!room && !l.mayFree) { l.dead = true; continue; } // the day's share is used and nothing here is set to no limit
      const c = l.take();
      const free = freePaths.length > 0 && this.noLimitDeck(c.source);
      if (free ? !freeRoom : !room) continue;
      if (free) { if (bury) { if (seenNotes.has(c.nid)) continue; seenNotes.add(c.nid); } fresh.push(c); freeTaken++; continue; }
      const capped = caps ? this.capPaths(c.source).find((p) => Store.capStart(caps, p) <= 0) : undefined;
      if (capped !== undefined) { if (l.key === capped || l.key.startsWith(capped + "::")) l.dead = true; continue; } // this deck's day is full (the whole list, when the cap covers it)
      if (bury) { if (seenNotes.has(c.nid)) continue; seenNotes.add(c.nid); }
      if (caps) for (const p of this.capPaths(c.source)) caps.set(p, Store.capStart(caps, p) - 1);
      fresh.push(c);
    }
    // A story opens the session (1.15): today's new story lines come before anything else, so the day starts with the story and
    // not with whichever word happens to be due. Settings → "Stories open the session" turns it off.
    let lead: Card[] = [];
    if (this.settings.storyFirst !== false && fresh.length) { const isStory = (c: Card) => { if (this.optsFor(c.source).opts.side === true) return false; const r = this.storyRoot(c.source); return !!r && this.storyKindOf(r) === "story"; }; lead = fresh.filter(isStory); if (lead.length) fresh = fresh.filter((c) => !isStory(c)); }
    if (playFresh.length) fresh = [...playFresh, ...fresh];
    // Interleave new cards among reviews so a session isn't all-new at the end.
    const out: Card[] = [...lead, ...learning];
    const step = fresh.length ? Math.max(1, Math.floor((review.length + fresh.length) / fresh.length)) : Infinity;
    let fi = 0;
    for (let i = 0; i < review.length; i++) {
      out.push(review[i]);
      if ((i + 1) % step === 0 && fi < fresh.length) out.push(fresh[fi++]);
    }
    while (fi < fresh.length) out.push(fresh[fi++]);
    return out;
  }

  /** Top-three-level category of a deck path (cached: the same few hundred paths repeat across 146k cards). */
  private catCache = new Map<string, string>();
  private catOf(source: string): string { let k = this.catCache.get(source); if (k === undefined) { k = source.split("::").slice(0, 3).join("::"); this.catCache.set(source, k); } return k; }

  // ---- Per-deck options (lib/deckopts.ts) ----
  private optCache: { map: DeckOptsMap | null; by: Map<string, Resolved> } = { map: null, by: new Map() };
  /** The options in force for a deck path (cached per path until the options change). */
  optsFor(source: string): Resolved {
    const map = this.settings.deckOpts ?? {};
    if (this.optCache.map !== map) this.optCache = { map, by: new Map() };
    let r = this.optCache.by.get(source); if (!r) { r = resolveOpts(map, source); this.optCache.by.set(source, r); } return r;
  }
  /** The decks above (and at) a path that cap their new cards a day. */
  capPaths(source: string): string[] {
    const map = this.settings.deckOpts ?? {}; if (this.capCache.map !== map) this.capCache = { map, by: new Map() };
    const hit = this.capCache.by.get(source); if (hit) return hit; const out = this.capPathsOf(map, source); this.capCache.by.set(source, out); return out;
  }
  private capCache: { map: DeckOptsMap | null; by: Map<string, string[]> } = { map: null, by: new Map() };
  private capPathsOf(map: DeckOptsMap, source: string): string[] {
    const o = this.optsFor(source); const side = o.opts.side === true ? o.at.side : undefined; // a side deck's cards count only against its own caps
    const out = ancestors(source).filter((p) => typeof map[p]?.newPerDay === "number" && map[p]!.newPerDay! < Store.NO_LIMIT && (!side || p === side || p.startsWith(side + "::")));
    // 2.0: a root's cap per chapter ("§N§chapter path"): each chapter under it gets its own N a day, unless it has a cap of its own
    for (const p of ancestors(source)) { const per = map[p]?.newPerChapter; if (typeof per !== "number" || !source.startsWith(p + "::")) continue; const chapter = p + "::" + source.slice(p.length + 2).split("::")[0];
      if (typeof map[chapter]?.newPerDay !== "number" && (!side || chapter === side || chapter.startsWith(side + "::") || side.startsWith(chapter + "::"))) out.push(`§${per}§${chapter}`); }
    return out;
  }
  /** What a cap starts the day at: its own number, or the root's per-chapter number for a chapter cap. */
  static capStart(caps: Map<string, number>, p: string): number { const v = caps.get(p); if (v !== undefined) return v; return p.startsWith("§") ? Number(p.slice(1, p.indexOf("§", 1))) : 0; }
  static NEW_BATCH = 100; static NO_LIMIT = 9999;
  /** No new-card limit right now: the setting is at "no limit", or Keep going was pressed today (this device). */
  newUnlimited(now = Date.now()): boolean { if (this.settings.newPerDay >= Store.NO_LIMIT) return true; try { return localStorage.getItem("yuzu-keep-going") === String(this.dayStart(now)); } catch { return false; } } // 2.1: the study day (it ended at midnight, and one pressed after midnight covered the next day too)
  /** Keep going: no new-card limit for the rest of today on this device. */
  keepGoing(now = Date.now()) { try { localStorage.setItem("yuzu-keep-going", String(this.dayStart(now))); } catch { /* fine */ } this.treeCache.clear(); this.bump(); }
  /** "No limits" (2.0.3): new cards without a daily limit, no cap on reviews, and every deck's own caps cleared in one go. Returns an undo. */
  async setNoLimits(on: boolean): Promise<() => Promise<void>> {
    const prev = { newPerDay: this.settings.newPerDay, maxReviewsPerDay: this.settings.maxReviewsPerDay, deckOpts: this.settings.deckOpts, limitsBefore: this.settings.limitsBefore ?? null };
    if (on) {
      const deckOpts: DeckOptsMap = {}; const decks: Record<string, { newPerDay?: number; newPerChapter?: number }> = {};
      for (const [p, o] of Object.entries(this.settings.deckOpts ?? {})) { if (!o) continue; const { newPerDay: _a, newPerChapter: _b, ...rest } = o as DeckOpts; deckOpts[p] = Object.keys(rest).length ? (rest as DeckOpts) : null;
        if ((_a !== undefined && _a < Store.NO_LIMIT) || _b !== undefined) decks[p] = { ...(_a !== undefined && _a < Store.NO_LIMIT ? { newPerDay: _a } : {}), ...(_b !== undefined ? { newPerChapter: _b } : {}) }; }
      try { if (prev.newPerDay < Store.NO_LIMIT) localStorage.setItem("yuzu-last-new-limit", String(prev.newPerDay)); } catch { /* fine */ }
      // 2.1: what the limits were is kept (and synced), so unticking brings back the review cap and each deck's own caps too,
      // not only the overall number on the device that ticked it. Ticking it again while it is on keeps the first record.
      const limitsBefore = prev.newPerDay < Store.NO_LIMIT ? { newPerDay: prev.newPerDay, maxReviewsPerDay: prev.maxReviewsPerDay, decks } : (prev.limitsBefore ?? undefined);
      await this.saveSettings({ newPerDay: Store.NO_LIMIT, maxReviewsPerDay: 0, deckOpts, ...(limitsBefore ? { limitsBefore } : {}) });
    } else {
      const b = this.settings.limitsBefore;
      let back = 20; try { back = Number(localStorage.getItem("yuzu-last-new-limit")) || 20; } catch { /* fine */ }
      if (b) {
        const deckOpts: DeckOptsMap = { ...(this.settings.deckOpts ?? {}) }; let ch = false;
        for (const [p, caps] of Object.entries(b.decks ?? {})) { const cur = (deckOpts[p] ?? {}) as DeckOpts; const next = { ...cur }; /* a cap set by hand since stays */ if (caps.newPerDay !== undefined && cur.newPerDay === undefined) next.newPerDay = caps.newPerDay; if (caps.newPerChapter !== undefined && cur.newPerChapter === undefined) next.newPerChapter = caps.newPerChapter; if (next.newPerDay !== cur.newPerDay || next.newPerChapter !== cur.newPerChapter) { deckOpts[p] = next; ch = true; } }
        await this.saveSettings({ newPerDay: Math.min(b.newPerDay, Store.NO_LIMIT - 1), maxReviewsPerDay: b.maxReviewsPerDay, ...(ch ? { deckOpts } : {}), limitsBefore: null });
      } else await this.saveSettings({ newPerDay: back });
    }
    this.treeCache.clear();
    return async () => { await this.saveSettings(prev); this.treeCache.clear(); };
  }
  /** 2.0.7: the deck set to Play in order that a deck sits in (null: none, or a deck under it turned it off). */
  playRoot(source: string): string | null { const r = this.optsFor(source); return r.opts.playInOrder === true ? (r.at.playInOrder ?? null) : null; }
  /** Some deck is set to Play in order. */
  anyPlay(): boolean { for (const o of Object.values(this.settings.deckOpts ?? {})) if (o?.playInOrder) return true; return false; }
  // ---- 2.15: the story switch (lib/storymode.ts says which cards are story) ----
  private storyMemo: { v: number; map: unknown; out: Map<string, StoryDeck> } | null = null;
  /** 2.16: which cards are story is kept until a note or a card is added, edited or moved (not per answer: with 190,000 cards
   *  the walk over all of them ran each time Today was drawn after an answer). Only the counts follow the answers. */
  private storyParts: { sv: number; map: unknown; raw: Map<string, { story: string[]; check: string[]; marked: boolean }> } | null = null;
  /** The deck a card's story switch belongs to: the deck played in order, else the deck set as a story, else the second level of its path. */
  storyHome(source: string): string { return this.playRoot(source) ?? this.storyRoot(source) ?? secondLevel(source); }
  /** Every deck that holds story cards, with its cards by part. A deck that carries the tags is read by its tags alone. */
  storyDecks(): Map<string, StoryDeck> {
    const map = this.settings.deckOpts ?? {};
    if (this.storyMemo && this.storyMemo.v === this.dataVersion && this.storyMemo.map === map) return this.storyMemo.out;
    let parts = this.storyParts;
    if (!parts || parts.sv !== this.structureVersion || parts.map !== map) {
    const raw = new Map<string, { story: string[]; check: string[]; gStory: string[]; gCheck: string[] }>();
    const under = new Map<string, boolean>(); const homeOf = new Map<string, string>(); const partOf = new Map<string, StoryPart | null | 0>(); // 0: no mark, guess not made yet
    for (const c of this.cards.values()) {
      const n = this.notes.get(c.nid); if (!n) continue;
      let marked = partOf.get(n.id); if (marked === undefined) { marked = markedPart(n.tags) ?? 0; partOf.set(n.id, marked); }
      let guess: StoryPart | null = null;
      if (marked === 0) { let u = under.get(c.source); if (u === undefined) { u = this.storyKindOf(c.source) === "story"; under.set(c.source, u); } if (!u) continue; guess = guessedPart(n, n.ntid === MCQ_ID); if (!guess) continue; }
      let h = homeOf.get(c.source); if (h === undefined) { h = this.storyHome(c.source); homeOf.set(c.source, h); }
      let e = raw.get(h); if (!e) { e = { story: [], check: [], gStory: [], gCheck: [] }; raw.set(h, e); }
      if (marked) (marked === "story" ? e.story : e.check).push(c.id); else (guess === "story" ? e.gStory : e.gCheck).push(c.id);
    }
    const kept = new Map<string, { story: string[]; check: string[]; marked: boolean }>();
    for (const [home, e] of raw) { const marked = e.story.length + e.check.length > 0; const story = marked ? e.story : e.gStory, check = marked ? e.check : e.gCheck; if (story.length || check.length) kept.set(home, { story, check, marked }); }
    parts = this.storyParts = { sv: this.structureVersion, map, raw: kept };
    }
    const out = new Map<string, StoryDeck>();
    for (const [home, e] of parts.raw) {
      const { marked, story, check } = e;
      const own = (map[home] ?? {}) as DeckOpts; let total = 0, newLeft = 0; for (const c of this.cardsIn(home)) { total++; if (c.state === "new" && !c.suspended) newLeft++; }
      out.set(home, { home, story, check, marked, total, newLeft, mode: own.storyMode === "learning" ? "learning" : "all", asked: own.storyAsked === true });
    }
    this.storyMemo = { v: this.dataVersion, map, out }; return out;
  }
  /** Learning only: the deck's story cards and plot questions are paused (the Library's own pause: nothing is deleted, no date
   *  changes, and an unlock rule that waited on one of them opens, see lockOf). Everything: exactly those are un-paused; a card
   *  that was paused before the switch stays paused. Returns how many cards changed. */
  async setStoryMode(home: string, mode: "all" | "learning"): Promise<number> {
    const d = this.storyDecks().get(home); if (!d) return 0; const own = (this.settings.deckOpts?.[home] ?? {}) as DeckOpts; const ids = [...d.story, ...d.check];
    const keptBefore = Array.isArray(own.storyKept) ? own.storyKept.filter((x): x is string => typeof x === "string") : [];
    let n = 0;
    if (mode === "learning") {
      const kept = own.storyMode === "learning" ? keptBefore : ids.filter((id) => this.cards.get(id)?.suspended);
      const todo = ids.filter((id) => { const c = this.cards.get(id); return !!c && !c.suspended; });
      if (todo.length) { n = await this.bulk(todo, { suspended: true }); this.lastBulkEdit = null; }
      await this.setDeckOpts(home, { storyMode: "learning", storyKept: kept.length ? kept.slice(0, 20000) : undefined, storyAsked: true });
    } else {
      const keep = new Set(keptBefore);
      const todo = own.storyMode === "learning" ? ids.filter((id) => { const c = this.cards.get(id); return !!c && !!c.suspended && !keep.has(id); }) : [];
      if (todo.length) { n = await this.bulk(todo, { suspended: false }); this.lastBulkEdit = null; }
      await this.setDeckOpts(home, { storyMode: undefined, storyKept: undefined, storyAsked: true });
    }
    return n;
  }
  /** The offer was seen and the story stays. */
  async keepStory(home: string): Promise<void> { await this.setDeckOpts(home, { storyAsked: true }); }
  /** After an import: a deck set to learning only pauses the story cards the import brought. */
  async storyAfterImport(): Promise<void> {
    try { for (const d of this.storyDecks().values()) if (d.mode === "learning" && [...d.story, ...d.check].some((id) => { const c = this.cards.get(id); return !!c && !c.suspended && c.state === "new"; })) {
      const todo = [...d.story, ...d.check].filter((id) => { const c = this.cards.get(id); return !!c && !c.suspended && c.state === "new"; }); await this.bulk(todo, { suspended: true }); this.lastBulkEdit = null; } } catch { /* the import itself is done */ }
  }
  /** The story itself in deck order (pages, titles, decisions; not the plot questions), paused or not: what "Read the story" plays. */
  storyCards(home: string): Card[] {
    const d = this.storyDecks().get(home); if (!d) return [];
    const o = this.optsFor(home).opts; const playing = o.playInOrder === true; const nc = playing ? compareLines : this.noteOrder(home); const bySub = !playing && o.orderBy === "subdeck";
    const rows = d.story.map((id) => this.cards.get(id)).filter((c): c is Card => !!c).map((c) => ({ c, note: this.notes.get(c.nid) }));
    rows.sort((a, b) => (bySub ? comparePaths(a.c.source, b.c.source) : 0) || nc(a.note, b.note) || a.c.ord - b.c.ord);
    return rows.map((r) => r.c);
  }
  /** New cards from here don't count against the overall limit or the caps: a no-limit deck, or a deck played in order. */
  private uncounted(source: string): boolean { return this.noLimitDeck(source) || this.playRoot(source) !== null; }
  /** Decks set to "no limit" in their options. */
  freeDecks(): string[] { const out: string[] = []; for (const [p, o] of Object.entries(this.settings.deckOpts ?? {})) if (o && (o.newPerDay ?? 0) >= Store.NO_LIMIT) out.push(p); return out; }
  /** A deck's new cards come without a daily limit (its own setting, or the nearest one above it). */
  noLimitDeck(source: string): boolean { const v = this.optsFor(source).opts.newPerDay; return typeof v === "number" && v >= Store.NO_LIMIT; }
  /** New cards started today that count against the overall limit (those from no-limit decks don't). */
  newCountedToday(now = Date.now(), free = this.freeDecks()): number {
    if (!free.length && !this.anyPlay()) return this.reviewedToday(now).newCards;
    const start = this.dayStart(now); const seen = new Set<string>(); let n = 0;
    for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts >= start; i--) { const r = this.reviews[i]; if (r.state !== "new" || seen.has(r.cid)) continue; seen.add(r.cid); const c = this.cards.get(r.cid); if (!c || !this.uncounted(c.source)) n++; }
    return n;
  }
  /** Whether a scope still has new cards a limit is holding back (for the Keep going button). */
  newWaiting(path: string, view: View = "decks"): boolean {
    for (const c of path || view === "smart" ? this.cardsIn(path, view) : this.cards.values()) if (c.state === "new" && !c.suspended && this.playRoot(c.source) === null && !this.lockedDeck(c.source) && !this.waitsFor(c)) return true;
    return false;
  }
  /** Each capped deck's new cards left today (cap minus new cards from it seen today). */
  capsLeft(now = Date.now()): Map<string, number> {
    const map = this.settings.deckOpts ?? {}; const out = new Map<string, number>();
    for (const [p, o] of Object.entries(map)) if (o && typeof o.newPerDay === "number" && o.newPerDay < Store.NO_LIMIT) out.set(p, o.newPerDay);
    if (!out.size && !Object.values(map).some((o) => typeof o?.newPerChapter === "number")) return out;
    const start = this.dayStart(now); const seen = new Set<string>();
    for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts >= start; i--) {
      const r = this.reviews[i]; if (r.state !== "new" || seen.has(r.cid)) continue; seen.add(r.cid);
      const c = this.cards.get(r.cid); if (!c || this.uncounted(c.source)) continue;
      for (const p of this.capPaths(c.source)) out.set(p, Store.capStart(out, p) - 1);
    }
    return out;
  }
  /** Change one deck's own options (only that deck: decks under it inherit). An empty set clears the deck's entry. */
  async setDeckOpts(path: string, patch: Partial<Record<keyof DeckOpts, unknown>>): Promise<void> {
    const cur = { ...(this.settings.deckOpts?.[path] ?? {}) } as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) { if (v === undefined || v === null) delete cur[k]; else cur[k] = v; }
    const next = { ...(this.settings.deckOpts ?? {}), [path]: Object.keys(cur).length ? (cur as DeckOpts) : null };
    await this.saveSettings({ deckOpts: next });
  }
  /** The deck's language for reading aloud and word meanings (null: not a language deck). */
  langFor(source: string): string | null {
    const map = this.settings.deckOpts ?? {}; if (this.langCache.map !== map) this.langCache = { map, by: new Map() };
    let l = this.langCache.by.get(source); if (l === undefined) { l = deckLang(map, source); this.langCache.by.set(source, l); } return l;
  }
  private langCache: { map: DeckOptsMap | null; by: Map<string, string | null> } = { map: null, by: new Map() };
  /** Build the dictionary ahead of the first tap, in slices of ~8 ms so a phone never stutters (a language deck's session asks). */
  warmLexicon(): void {
    const key = `${this.notesRev()}|${this.structureVersion}`; const opts = this.settings.deckOpts;
    if ((this.lex && this.lex.key === key && this.lex.opts === opts) || this.lexWarming === key) return; this.lexWarming = key;
    void (async () => {
      const deck = new Map<string, string>(); let t = performance.now(), i = 0;
      for (const c of this.cards.values()) { if (!deck.has(c.nid)) deck.set(c.nid, c.source); if ((++i & 1023) === 0 && performance.now() - t > 8) { await new Promise((r) => setTimeout(r, 0)); t = performance.now(); } }
      const lex: Lexicon = new Map();
      for (const n of this.notes.values()) {
        addToLexicon(lex, n, (id) => this.notetypes.get(id), (nid) => { const d = deck.get(nid); return d ? this.langFor(d) : null; }, (nid) => deck.get(nid) ?? "");
        if ((++i & 127) === 0 && performance.now() - t > 8) { await new Promise((r) => setTimeout(r, 0)); t = performance.now(); if (this.lexWarming !== key || `${this.notesRev()}|${this.structureVersion}` !== key || this.settings.deckOpts !== opts) { if (this.lexWarming === key) this.lexWarming = ""; return; } }
      }
      if (!(this.lex && this.lex.key === key && this.lex.opts === opts)) this.lex = { key, opts, lex };
      this.lexWarming = "";
    })();
  }
  private lexWarming = "";
  /** How a deck's cards look: their own look (and the deck's shared CSS) or the Yuzu reading style. */
  lookFor(source: string): { own: boolean; css: string; at?: string } {
    const look = this.optsFor(source).opts.look; const own = look === "own" ? true : look === "yuzu" ? false : this.settings.cardStyle === "deck";
    const st = own ? resolveStyle(this.settings.deckStyles ?? {}, source) : null;
    return { own, css: st?.style.css ?? "", at: st?.at };
  }
  /** The decks with a shared look of their own (for the Deck options sheet). */
  styleFor(path: string) { return resolveStyle(this.settings.deckStyles ?? {}, path); }
  private lex: { key: string; opts: unknown; lex: Lexicon } | null = null;
  /** Your own dictionary from your vocab cards (lib/lexicon.ts), built on first use and kept until a note or deck option changes. */
  lexicon(): Lexicon {
    const key = `${this.notesRev()}|${this.structureVersion}`; const opts = this.settings.deckOpts;
    if (this.lex && this.lex.key === key && this.lex.opts === opts) return this.lex.lex;
    const deck = new Map<string, string>(); for (const c of this.cards.values()) if (!deck.has(c.nid)) deck.set(c.nid, c.source);
    const lex = buildLexicon(this.notes.values(), (id) => this.notetypes.get(id), (nid) => { const d = deck.get(nid); return d ? this.langFor(d) : null; }, (nid) => deck.get(nid) ?? "");
    this.lex = { key, opts, lex }; return lex;
  }
  private gmap: { lex: Lexicon; map: Map<string, "m" | "f" | "n"> } | null = null;
  /** The gender of each noun your vocab cards teach with one clear article (1.16, der/die/das colours); null until the
   *  dictionary is built (it is then built in the background, so the next card has it). */
  genders(): Map<string, "m" | "f" | "n"> | null {
    const key = `${this.notesRev()}|${this.structureVersion}`; const opts = this.settings.deckOpts;
    if (!(this.lex && this.lex.key === key && this.lex.opts === opts)) { this.warmLexicon(); return null; }
    const lex = this.lex.lex; if (this.gmap?.lex === lex) return this.gmap.map;
    const map = new Map<string, "m" | "f" | "n">(); const G = { der: "m", die: "f", das: "n" } as const;
    for (const [k, list] of lex) {
      let g: "m" | "f" | "n" | undefined; let clash = false;
      for (const e of list) { if (e.gloss) continue; /* 2.5: the article colours keep coming from your word cards only */ const a = /^(der|die|das)\s+\p{Lu}[\p{L}-]*\s*$/u.exec(e.word.split(/[,(]/)[0].trim()); if (!a) continue; const x = G[a[1].toLowerCase() as keyof typeof G]; if (g && g !== x) clash = true; g = x; }
      if (g && !clash) map.set(k, g);
    }
    this.gmap = { lex, map }; return map;
  }
  /** What your own cards say a word means (best first). */
  meaningOf(word: string, near?: string, not?: string): Entry[] { return lookup(this.lexicon(), word, { near, not }); }
  /** How an ordered deck sorts its notes: by a number field when it says so (notes without one after, by line), else by line. */
  noteOrder(root: string): (a: Note | undefined, b: Note | undefined) => number {
    const o = this.optsFor(root).opts; if (o.orderBy !== "field" || !o.orderField) return compareLines;
    const name = o.orderField; const idx = new Map<string, number>();
    const num = (n: Note | undefined) => { if (!n) return Infinity; let i = idx.get(n.ntid); if (i === undefined) { i = this.notetypes.get(n.ntid)?.fields.indexOf(name) ?? -1; idx.set(n.ntid, i); } if (i < 0) return Infinity; const m = /-?\d+(?:[.,]\d+)?/.exec((n.fields[i] ?? "").replace(/<[^>]+>/g, "")); return m ? Number(m[0].replace(",", ".")) : Infinity; };
    return (a, b) => { const x = num(a), y = num(b); return x !== y ? (x === Infinity ? 1 : y === Infinity ? -1 : x - y) : compareLines(a, b); };
  }
  /** The fields of the notes in a deck (for "order by a field"), most common first. */
  deckFields(root: string): string[] { const n = new Map<string, number>(); let k = 0; for (const c of this.cardsIn(root, "decks")) { if (++k > 3000) break; const nt = this.notetypes.get(this.notes.get(c.nid)?.ntid ?? ""); for (const f of nt?.fields ?? []) n.set(f, (n.get(f) ?? 0) + 1); } return [...n].sort((a, b) => b[1] - a[1]).map((x) => x[0]); }
  private lineCache = new Map<string, { sv: number; pv: number; by: unknown; nids: string[]; pos: Map<string, number>; deck: Map<string, string> }>();
  // (2.3: which subdecks opt in or out of Play in order is part of the key: a deck option does not move the structure version, and the order now decides where a note's later cards go)
  private playSigMemo: { map: unknown; by: Map<string, string> } = { map: null, by: new Map() };
  private playSig(root: string): string { const map = this.settings.deckOpts ?? {}; if (this.playSigMemo.map !== map) this.playSigMemo = { map, by: new Map() }; let g = this.playSigMemo.by.get(root); if (g === undefined) { g = Object.entries(map).filter(([p, o]) => !!o && o.playInOrder !== undefined && p.startsWith(root + "::")).map(([p, o]) => p + "=" + o!.playInOrder).sort().join("\u0001"); this.playSigMemo.by.set(root, g); } return g; }
  /** The notes of an ordered deck in line order (cached per structure version). */
  lineOrder(root: string, bySubdeck = false): { nids: string[]; pos: Map<string, number>; deck: Map<string, string> } {
    const o = this.optsFor(root).opts; const playing = o.playInOrder === true && !bySubdeck; const by = playing ? "play|" + this.playSig(root) : `${bySubdeck ? "subdeck" : o.orderBy ?? "line"}|${o.orderField ?? ""}`;
    const hit = this.lineCache.get(root); if (hit && hit.sv === this.structureVersion && hit.pv === this.pauseVersion && hit.by === by) return hit;
    const deck = new Map<string, string>(); const stream = playing && this.playRoot(root) === root; // (the deck that is played in order itself, not a story under it that only inherits the option)
    let runSrc: unknown = NO_RUN; let runIn = false; /* 2.2.1: a deck's play root is asked for once per run of its cards */
    for (const c of this.cardsIn(root, "decks")) { if (stream) { if (c.suspended) continue; if (c.source !== runSrc) { runSrc = c.source; runIn = this.playRoot(c.source) === root; } if (!runIn) continue; } // 2.1: "line N of M" counts what the stream really plays (not paused notes, not a deck that opted out)
      const d = deck.get(c.nid); if (d === undefined || comparePaths(c.source, d) < 0) deck.set(c.nid, c.source); }
    const nc = playing ? compareLines : this.noteOrder(root);
    // 2.2.1: each note is looked up once before the sort (the same comparisons on the same notes, so the same order): sorting
    // 66,000 lines looked two notes and two decks up in each of a million comparisons
    const bySub = !playing && (bySubdeck || o.orderBy === "subdeck");
    const rows: { id: string; src: string; note: Note | undefined }[] = []; for (const [id, src] of deck) rows.push({ id, src, note: this.notes.get(id) });
    rows.sort((a, b) => (bySub ? comparePaths(a.src, b.src) : 0) || nc(a.note, b.note));
    const nids = rows.map((r) => r.id);
    const pos = new Map<string, number>(); nids.forEach((id, i) => pos.set(id, i));
    const out = { sv: this.structureVersion, pv: this.pauseVersion, by, nids, pos, deck }; if (this.lineCache.size > 12 && !this.lineCache.has(root)) { const oldest = this.lineCache.keys().next().value; if (oldest !== undefined) this.lineCache.delete(oldest); } // 2.1: the oldest one goes, not all of them (the 66k-line play order was rebuilt each time)
    this.lineCache.delete(root); this.lineCache.set(root, out); return out;
  }
  /** Where a card's note sits in its ordered deck ("line 12 of 340") and the line before it (when the deck shows it). */
  lineOf(card: Card): { n: number; total: number; root: string; prev: Note | null; prevs: Note[]; showNo: boolean } | null {
    const r = this.optsFor(card.source); const pr = this.playRoot(card.source); if (!r.opts.ordered && !r.opts.prevLine && !pr) return null;
    // 2.0.7: in a deck played in order the count is the whole sequence ("line 1,204 of 61,380"); the line before still comes from the story's own order
    let count: { n: number; total: number } | null = null;
    // (2.3: a card that "Space out a note's cards" moved counts as the line it is played at, so the number never steps back)
    if (pr) { const po = this.lineOrder(pr); const pi = po.pos.get(card.nid); if (pi !== undefined) count = { n: (this.playSpacing(pr)?.slot.get(card.id) ?? pi) + 1, total: po.nids.length }; }
    const root0 = r.at.ordered ?? r.at.prevLine;
    if (!root0 || !r.opts.prevLine) return count && pr ? { ...count, root: pr, prev: null, prevs: [], showNo: r.opts.lineNo !== false } : !root0 ? null : (() => { const o = this.lineOrder(root0); const i = o.pos.get(card.nid); return i === undefined ? null : { n: i + 1, total: o.nids.length, root: root0, prev: null, prevs: [], showNo: r.opts.lineNo !== false }; })();
    const root = root0; const o = this.lineOrder(root); const i = o.pos.get(card.nid); if (i === undefined) return count && pr ? { ...count, root: pr, prev: null, prevs: [], showNo: r.opts.lineNo !== false } : null;
    // 2.0.6: the line before comes from the same story only (the deck one level under the ordered one, or the same deck),
    // never the end of another story that happens to sort just before this one.
    // A chapter deck ("1 · Die Wörter", "Kapitel 3", "Teil 2") reads on from the chapter before it; any other deck is a
    // story of its own. The whole ordered deck counts as one story when the chapters sit right under it.
    const deckOf = o.deck.get(card.nid) ?? card.source; const segs = deckOf.split("::"); const rootDepth = root.split("::").length;
    const chapter = /^\s*(\d+\b|(kapitel|teil|chapter|part|akt|szene|lektion|lesson|tag|day)\b)/i.test(segs[segs.length - 1] ?? "");
    const unit = segs.length <= rootDepth ? root : chapter ? (segs.length - 1 <= rootDepth ? root : segs.slice(0, -1).join("::")) : deckOf;
    const inUnit = (src: string | undefined) => !!src && (src === unit || src.startsWith(unit + "::"));
    // 2.4: the line before is the last line of the story (narrative.ts), found by walking back over the exercises between; a
    // drill's instruction or a quiz question used to stand there as if it had been said in the story.
    const prevs: Note[] = []; if (r.opts.prevLine) { const want = r.opts.prevLines ?? 1; for (let k = i - 1, looked = 0; k >= 0 && prevs.length < want && looked < 80; k--, looked++) { const id = o.nids[k]; if (!inUnit(o.deck.get(id))) break; const n = this.notes.get(id); if (n && isNarrative(n, this.notetypes.get(n.ntid))) prevs.unshift(n); } }
    return { n: count?.n ?? i + 1, total: count?.total ?? o.nids.length, root: count ? pr! : root, prev: prevs[prevs.length - 1] ?? null, prevs, showNo: r.opts.lineNo !== false };
  }
  /** Cards to practise without touching the schedule: the shakiest seen ones, new ones to preview (in the deck's order),
   *  a random mix, or the whole deck (in line order for an ordered deck, else shuffled). Paused cards are left out. */
  practiceCards(path: string, kind: "weakest" | "new" | "random" | "all" | "missed", n = 30, view: View = "decks", now = Date.now()): Card[] {
    const all = this.cardsIn(path, view).filter((c) => !c.suspended);
    if (kind === "missed") { const ids = new Set(this.missedToday(now).map((c) => c.id)); return all.filter((c) => ids.has(c.id)).slice(0, 200); } // 2.7: today's misses once more, dates untouched
    const shuffle = (l: Card[]) => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const ordered = !!this.optsFor(path).opts.ordered; const line = (a: Card, b: Card) => compareLines(this.notes.get(a.nid), this.notes.get(b.nid)) || a.ord - b.ord;
    if (kind === "weakest") return all.filter((c) => c.state !== "new").map((c) => [c, retrievability(Math.max(0, now - c.lastReview) / DAY, c.stability)] as const).sort((a, b) => a[1] - b[1]).slice(0, n).map((x) => x[0]);
    if (kind === "new") { const l = all.filter((c) => c.state === "new"); return (ordered ? l.sort(line) : l.sort((a, b) => a.due - b.due || a.created - b.created)).slice(0, n); }
    if (kind === "random") return shuffle(all).slice(0, n);
    return ordered ? all.sort(line) : shuffle(all);
  }
  // ---- 2.9: the hand-over from Citrus (lib/outbox.ts). One typed line there is one card in the "Inbox" deck here.
  /** Each item taken (or refused) in the last 60 days, for the status file: Citrus stops offering what is listed here. Kept on this device. */
  outboxTaken: Record<string, OutboxTaken> = {};
  /** The ids seen in Citrus's own file: a link that carries one of these was typed by him in Citrus and needs no second tap. */
  private outboxIds = new Set<string>();
  outboxKnows(id: string): boolean { return this.outboxIds.has(id); }
  /** Make the cards. A card that is already here, or that he deleted, is left alone (the usual import's rule), and counts as
   *  taken either way. Nothing about limits or dates is touched: the card is new in its deck like any card he writes. */
  async takeOutbox(cards: OutboxCard[], fromFile: boolean): Promise<{ added: number; noteIds: string[] }> {
    if (fromFile) for (const c of cards) this.outboxIds.add(c.id);
    const fresh = cards.filter((c) => !this.outboxTaken[c.id]); let added = 0; let noteIds: string[] = [];
    if (fresh.length) {
      try { const r = await this.importPackDetailed(outboxPack(fresh)); added = r.added; noteIds = (r.noteIds ?? []).slice(0, r.added); /* (the new notes come first in that list) */
        const bad = new Set((r.invalid ?? []).map((x) => x.index)); fresh.forEach((c, i) => { this.outboxTaken[c.id] = bad.has(i) ? { s: "no", at: c.at, why: "Yuzu could not make a card from it" } : { s: "done", at: c.at }; }); }
      catch (e: any) { this.log(false, `From Citrus: ${e?.message ?? e}`, 0); return { added: 0, noteIds: [] }; }
    }
    const now = Date.now(); for (const [id, t] of Object.entries(this.outboxTaken)) if (now - t.at > OUTBOX_KEEP_MS) delete this.outboxTaken[id];
    if (fresh.length || fromFile) await db.setMeta("outbox", { taken: this.outboxTaken, ids: [...this.outboxIds].slice(-400) }).catch(() => {});
    if (added) { this.log(true, `From Citrus: ${added} card${added === 1 ? "" : "s"} in ${OUTBOX_DECK}`, 0); this.fromCitrus = { n: added, noteIds, at: now }; this.bump(); }
    return { added, noteIds };
  }
  /** What just came in, for one quiet line with Undo (the screen takes it once). */
  fromCitrus: { n: number; noteIds: string[]; at: number } | null = null;
  /** 2.7: how far each deck that is played in order has come in its levels (A1 … C2): per level its lines, the lines started
   *  (any card of the line seen) and the lines that have settled (a card in review whose memory holds three weeks or more).
   *  Shown on Today and Progress and written into the status file for the other apps. One pass over the deck's cards, kept
   *  until a review or a change to the decks. Decks with fewer than two levels are left out. */
  levelProgress(): LevelProgress[] {
    const roots = Object.entries(this.settings.deckOpts ?? {}).filter(([p, o]) => !!o && o.playInOrder === true && this.playRoot(p) === p).map(([p]) => p).sort();
    const sig = `${this.structureVersion}|${this.pauseVersion}|${this.reviews.length}|${roots.join("\u0001")}`;
    if (this.levelMemo && this.levelMemo.sig === sig) return this.levelMemo.out;
    const out: LevelProgress[] = [];
    for (const root of roots) {
      const order = this.lineOrder(root); if (order.nids.length < 2) continue;
      const m = levelsOf(order, (id) => this.notes.get(id)); if (!m) continue;
      const started = new Set<string>(), settled = new Set<string>();
      for (const c of this.cardsIn(root, "decks")) { if (c.state === "new") continue; started.add(c.nid); if (c.state === "review" && c.stability >= 21) settled.add(c.nid); }
      const per = m.present.map((l) => ({ level: LEVELS[l], lines: m.counts[l], started: 0, settled: 0 })); const slot = new Map(m.present.map((l, i) => [l, i]));
      let next: number | null = null;
      for (let i = 0; i < order.nids.length; i++) { const id = order.nids[i]; const row = per[slot.get(m.at[i])!]; if (started.has(id)) { row.started++; if (settled.has(id)) row.settled++; } else if (next === null) next = i; }
      const seen = per.reduce((a, r) => a + r.started, 0);
      out.push({ deck: root, title: root.split("::").pop() ?? root, lang: this.langFor(root) ?? null, current: next === null ? per[per.length - 1].level : LEVELS[m.at[next]], line: next === null ? order.nids.length : next + 1, lines: order.nids.length, started: seen, finished: next === null, levels: per });
    }
    this.levelMemo = { sig, out }; return out;
  }
  private levelMemo: { sig: string; out: LevelProgress[] } | null = null;
  /** 2.7: reviews and minutes per month, the last 14 months, for the year page of the hub ("YYYY-MM" in local time). Kept until a review is added. */
  monthTotals(): Record<string, { minutes: number; reviews: number }> {
    if (this.monthMemo && this.monthMemo.n === this.reviews.length) return this.monthMemo.out;
    const from = new Date(); from.setDate(1); from.setHours(0, 0, 0, 0); from.setMonth(from.getMonth() - 13); const t0 = from.getTime();
    const acc = new Map<string, { ms: number; reviews: number }>(); let key = "", lo = 0, hi = 0, cur: { ms: number; reviews: number } | null = null;
    for (const r of this.reviews) { if (r.ts < t0) continue;
      if (r.ts < lo || r.ts >= hi) { const d = new Date(r.ts); key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; lo = new Date(d.getFullYear(), d.getMonth(), 1).getTime(); hi = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(); cur = acc.get(key) ?? acc.set(key, { ms: 0, reviews: 0 }).get(key)!; }
      cur!.reviews++; cur!.ms += Math.min(r.durationMs ?? 0, 120000); }
    const out: Record<string, { minutes: number; reviews: number }> = {}; for (const k of [...acc.keys()].sort()) { const v = acc.get(k)!; out[k] = { minutes: Math.round(v.ms / 60000), reviews: v.reviews }; }
    this.monthMemo = { n: this.reviews.length, out }; return out;
  }
  private monthMemo: { n: number; out: Record<string, { minutes: number; reviews: number }> } | null = null;
  /** Where a deck is in its order: lines started (any card of the note seen) and the next new line. */
  lineProgress(root: string): { started: number; total: number; next: number | null } {
    const o = this.lineOrder(root); const started = new Set<string>(); const fresh = new Set<string>();
    for (const c of this.cardsIn(root, "decks")) { if (c.state !== "new") started.add(c.nid); else if (!c.suspended) fresh.add(c.nid); }
    let next: number | null = null; for (let i = 0; i < o.nids.length; i++) if (fresh.has(o.nids[i]) && !started.has(o.nids[i])) { next = i + 1; break; }
    return { started: started.size, total: o.nids.length, next };
  }
  /** Hands out a list's items in sorted order (stable, like Array.sort) without sorting all of it while only a few are taken. */
  static orderedTaker<T>(list: T[], cmp: (a: T, b: T) => number, first = 32): { left: () => number; take: () => T } {
    // One pass keeps the `first` smallest (ties in list order, as a stable sort would); the rest is sorted only if ever reached.
    let left = list.length, buf: number[] | null = null, k = 0, rest: T[] | null = null, r = 0;
    return {
      left: () => left,
      take: () => {
        left--;
        if (!buf) {
          buf = [];
          for (let i = 0; i < list.length; i++) {
            if (buf.length === first && cmp(list[i], list[buf[first - 1]]) >= 0) continue;
            let j = buf.length; while (j > 0 && cmp(list[i], list[buf[j - 1]]) < 0) j--;
            buf.splice(j, 0, i); if (buf.length > first) buf.pop();
          }
        }
        if (k < buf.length) return list[buf[k++]];
        if (!rest) { const inBuf = new Set(buf); rest = list.filter((_, i) => !inBuf.has(i)).sort(cmp); }
        return rest[r++];
      },
    };
  }

  /** 2.2.1: the first `n` cards of a list in play order (line, then card number, then age; ties in list order, as a stable sort
   *  gives them), each card's note looked up once. The same cards in the same order as sorting the whole list. */
  static firstInLine(list: Card[], noteOf: (c: Card) => Note | undefined, n: number): Card[] {
    const bc: Card[] = []; const bn: (Note | undefined)[] = []; if (n <= 0) return bc;
    for (let i = 0; i < list.length; i++) {
      const c = list[i]; const note = noteOf(c);
      if (bc.length === n) { const w = bc[n - 1]; if ((compareLines(note, bn[n - 1]) || c.ord - w.ord || c.created - w.created) >= 0) continue; }
      let j = bc.length; while (j > 0 && (compareLines(note, bn[j - 1]) || c.ord - bc[j - 1].ord || c.created - bc[j - 1].created) < 0) j--;
      bc.splice(j, 0, c); bn.splice(j, 0, note); if (bc.length > n) { bc.pop(); bn.pop(); }
    }
    return bc;
  }

  /** 2.3 "Space out a note's cards" (deck option spaceCards, on unless a deck sets it off), for a deck that is played in order:
   *  where each later card of a note is played. A note's first card keeps its line. Its k-th further card moves k × SIBLING_GAP
   *  lines on and comes up right after that line's own first card, but never past the last line before the next story chapter
   *  begins: a chapter still ends with its own cards, so the "Go on / Stop here" question and the chapter's title screen fall
   *  where they did. Cards that meet at one line go by which further card they are, then by their own line, so two notes at a
   *  chapter's end take turns (A1 B1 A2 B2) and a chapter of one note keeps the plain order.
   *  The place depends only on which cards the deck holds, never on what has been studied: it is the same on every device,
   *  after a reload, and from one batch of the session to the next. Kept per line order (rebuilt with it) and deck options.
   *  `slot`: card id → the line (0-based) it is played at; `k`: card id → which further card of its note it is (1, 2, …).
   *  Null when no card moves (no note with two cards, or the option off): the order is then 2.2.1's, by its own code. */
  static SIBLING_GAP = 5;
  private spacedCache = new Map<string, { lo: object; opts: unknown; slot: Map<string, number> | null; k: Map<string, number> | null }>();
  private spacingAsked: { opts: unknown; roots: Map<string, boolean> } = { opts: null, roots: new Map() };
  playSpacing(root: string): { pos: Map<string, number>; slot: Map<string, number>; k: Map<string, number> } | null {
    if (this.playRoot(root) !== root) return null;
    // turned off for the deck and not on again anywhere inside it: nothing to work out, the line order is not even asked for (2.2.1's cost)
    let w = this.spacingAsked; if (w.opts !== this.settings.deckOpts) w = this.spacingAsked = { opts: this.settings.deckOpts, roots: new Map() };
    let asked = w.roots.get(root); if (asked === undefined) { asked = this.optsFor(root).opts.spaceCards !== false; if (!asked) for (const [p, o] of Object.entries(this.settings.deckOpts ?? {})) if (o?.spaceCards === true && p.startsWith(root + "::")) { asked = true; break; } w.roots.set(root, asked); }
    if (!asked) return null;
    const lo = this.lineOrder(root); const hit = this.spacedCache.get(root);
    if (hit && hit.lo === lo && hit.opts === this.settings.deckOpts) return hit.slot && hit.k ? { pos: lo.pos, slot: hit.slot, k: hit.k } : null;
    // the notes with more than one card in the stream (the cards lineOrder counts: not paused, in a deck that plays with this one)
    const first = new Map<string, Card>(); const more = new Map<string, Card[]>(); let runSrc: unknown = NO_RUN; let runIn = false;
    for (const c of this.cardsIn(root, "decks")) {
      if (c.suspended) continue; if (c.source !== runSrc) { runSrc = c.source; runIn = this.playRoot(c.source) === root; } if (!runIn) continue;
      const f = first.get(c.nid); if (f === undefined) first.set(c.nid, c); else { const l = more.get(c.nid); if (l) l.push(c); else more.set(c.nid, [f, c]); }
    }
    let slot: Map<string, number> | null = null, k: Map<string, number> | null = null;
    if (more.size) {
      const n = lo.nids.length; let end: Int32Array | null = null; const wants = new Map<string, boolean>();
      // the last line of the story chapter each line is in: a line whose deck is a story chapter other than the one running begins the next
      const ends = () => {
        const e = new Int32Array(n); const isStory = new Map<string, boolean>(); const starts: number[] = []; let cur: string | null = null;
        for (let i = 0; i < n; i++) { const d = lo.deck.get(lo.nids[i]) ?? ""; let st = isStory.get(d); if (st === undefined) { st = this.storyKindOf(d) !== null; isStory.set(d, st); } if (st && d !== cur) { if (i > 0) starts.push(i); cur = d; } }
        let s = 0, next = starts.length ? starts[0] : n; for (let i = 0; i < n; i++) { if (i === next) { s++; next = s < starts.length ? starts[s] : n; } e[i] = next - 1; }
        return e;
      };
      for (const [nid, cards] of more) {
        const line = lo.pos.get(nid); if (line === undefined) continue;
        cards.sort((a, b) => a.ord - b.ord || a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        for (let j = 1; j < cards.length; j++) {
          const c = cards[j]; let on = wants.get(c.source); if (on === undefined) { on = this.optsFor(c.source).opts.spaceCards !== false; wants.set(c.source, on); } if (!on) continue;
          end ??= ends(); (slot ??= new Map()).set(c.id, Math.min(line + j * Store.SIBLING_GAP, end[line])); (k ??= new Map()).set(c.id, j);
        }
      }
    }
    if (this.spacedCache.size > 12 && !this.spacedCache.has(root)) { const oldest = this.spacedCache.keys().next().value; if (oldest !== undefined) this.spacedCache.delete(oldest); }
    this.spacedCache.delete(root); this.spacedCache.set(root, { lo, opts: this.settings.deckOpts, slot, k });
    return slot && k ? { pos: lo.pos, slot, k } : null;
  }
  /** The line (0-based) of its play-in-order deck at which a card is played, or null outside such a deck. */
  playLine(card: Card): number | null { const pr = this.playRoot(card.source); if (!pr) return null; const pi = this.lineOrder(pr).pos.get(card.nid); return pi === undefined ? null : (this.playSpacing(pr)?.slot.get(card.id) ?? pi); }
  /** 2.3: the first `n` cards of a play list in spaced order: the line played at, then which further card of its note, then its own
   *  line, card number and age (for cards that were not moved this is 2.2.1's order: line, card number, age). One pass, like
   *  firstInLine. Null when nothing in this deck moves. A card whose note the kept line order doesn't know (a note un-paused
   *  since: pauses don't rebuild it) has the order rebuilt once. */
  private firstSpaced(root: string, list: Card[], n: number, again = false): Card[] | null {
    const sp = this.playSpacing(root); if (!sp || n <= 0) return null;
    const { pos, slot, k } = sp; const bc: Card[] = []; const bs: number[] = []; const bl: number[] = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i]; const line = pos.get(c.nid);
      if (line === undefined) { if (again) return null; this.lineCache.delete(root); return this.firstSpaced(root, list, n, true); }
      const sl = slot.get(c.id); const s = sl === undefined ? line * 64 : sl * 64 + Math.min(63, k.get(c.id) ?? 1);
      if (bc.length === n) { const w = bc[n - 1]; if ((s - bs[n - 1] || line - bl[n - 1] || c.ord - w.ord || c.created - w.created) >= 0) continue; }
      let j = bc.length; while (j > 0 && (s - bs[j - 1] || line - bl[j - 1] || c.ord - bc[j - 1].ord || c.created - bc[j - 1].created) < 0) j--;
      bc.splice(j, 0, c); bs.splice(j, 0, s); bl.splice(j, 0, line); if (bc.length > n) { bc.pop(); bs.pop(); bl.pop(); }
    }
    return bc;
  }

  /** Learning cards that are due later today (shown after the main queue drains). */
  learningAhead(path: string, now = Date.now(), view: View = "decks"): Card[] {
    const end = this.dayStart(now) + DAY;
    return this.cardsIn(path, view).filter((c) => !c.suspended && (c.state === "learning" || c.state === "relearning") && c.due > now && c.due < end).sort((a, b) => a.due - b.due);
  }

  lastMatured: string | null = null; // the card just answered crossed a 21-day interval (a small celebration)
  // ---- load balancer (Anki 24.11 idea): within the scheduler's normal ±spread, pick the quietest day --------------
  private dueByDay: Map<number, number> | null = null; private dueByDayAt = -1;
  private dayIndex(ts: number) { return Math.floor((ts - this.settings.rollover * 3600000 - new Date(ts).getTimezoneOffset() * 60000) / DAY); }
  /** How many review cards fall due each day (built once per data version; kept up to date by balance()). */
  private loadMap() {
    if (this.quick && !this.quick.merged) return this.quick.load; // 2.18: on the ready cards alone the counts would be wrong, so the saved ones are used
    if (!this.dueByDay || this.dueByDayAt !== this.cards.size) { const m = new Map<number, number>(); for (const c of this.cards.values()) if (!c.suspended && c.state === "review") { const d = this.dayIndex(c.due); m.set(d, (m.get(d) ?? 0) + 1); } this.dueByDay = m; this.dueByDayAt = this.cards.size; }
    return this.dueByDay;
  }
  /** A day's weight for the balancer: light weekdays and break days look "fuller". */
  dayWeight(ts: number) {
    const dt = new Date(ts); const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`; const s = this.settings;
    if (s.breakFrom && s.breakTo && iso >= s.breakFrom && iso <= s.breakTo) return 0;
    const weekly = s.easyDays?.[new Date(ts).getDay()] ?? 1;
    const shift = s.google?.shiftDays ? this.shiftWeights[iso] : undefined; // a night shift (Citrus or the rota) makes that day and the next light
    return shift === undefined ? weekly : Math.min(weekly, shift);
  }
  private balance(next: Card, review: Review, now: number): Card {
    if (next.state !== "review") return next;
    const ivl = Math.round((next.due - now) / DAY); if (ivl < 3) return next;
    // Fuzz range as Anki uses it: ±15% up to a week, ±10% up to 20 days, ±5% beyond (at least ±1 day).
    const spread = Math.max(1, Math.round(ivl * (ivl <= 7 ? 0.15 : ivl <= 20 ? 0.1 : 0.05)));
    const lo = Math.max(2, ivl - spread), hi = Math.min(this.settings.scheduler.maximumInterval, ivl + spread);
    const m = this.loadMap(); let best = ivl, bestScore = Infinity;
    for (let d = lo; d <= hi; d++) {
      const ts = now + d * DAY; const w = this.dayWeight(ts); const load = (m.get(this.dayIndex(ts)) ?? 0) + 1;
      const score = (w <= 0 ? 1e9 : load / w) * (1 + Math.abs(d - ivl) * 0.02); // a little preference for the exact day
      if (score < bestScore) { bestScore = score; best = d; }
    }
    const out = { ...next, due: now + best * DAY };
    const day = this.dayIndex(out.due); m.set(day, (m.get(day) ?? 0) + 1);
    review.scheduledDays = best;
    return out;
  }
  /**
   * Spread overdue cards over the next `days` days (FSRS Helper's "postpone", simplified): the cards that lose least by
   * waiting (high stability) go furthest. Returns an undo function.
   */
  async postponeOverdue(days: number) {
    const now = stamp(); const day0 = this.dayStart(now); const due = [...this.cards.values()].filter((c) => !c.suspended && c.state === "review" && c.due < day0);
    if (!due.length) return null;
    due.sort((a, b) => a.stability - b.stability); // most fragile first: they stay soonest
    const before = due.map((c) => ({ ...c })); const per = Math.ceil(due.length / days); const out: Card[] = [];
    due.forEach((c, i) => { const k = Math.floor(i / per); out.push(stampSchedule(c, { ...c, due: day0 + k * DAY + 60000 }, now)); });
    for (const c of out) this.cards.set(c.id, c); this.dueByDay = null;
    await this.persist("postponing", db.putMany("cards", out)); this.bump(); this.touch();
    return { moved: out.length, undo: async () => { const t = stamp(); const back = before.map((c) => ({ ...c, mod: t })); for (const c of back) this.cards.set(c.id, c); this.dueByDay = null; await this.persist("undoing", db.putMany("cards", back)); this.bump(); this.touch(); } };
  }
  /** Overdue review cards (due before today began). */
  overdueCount() { const day0 = this.dayStart(Date.now()); let n = 0; for (const c of this.cards.values()) if (!c.suspended && c.state === "review" && c.due < day0) n++; return n; }
  /** "You know about N cards right now": the sum of every learned card's current recall probability (Anki 24.11's estimated total knowledge). */
  knowledgeNow(now = Date.now()) { let k = 0, n = 0; for (const c of this.cards.values()) if (!c.suspended && c.lastReview && c.state !== "new") { k += retrievability((now - c.lastReview) / DAY, c.stability); n++; } return { known: Math.round(k), of: n }; }
  // ---- card-quality check (Wozniak's minimum-information rule): cards that cram too much ----------------------
  // 2.4: (a) what is not a fact card is never "overfilled": a read-once page, a pick-one question, a picture card, an exercise
  // with its own engine (tables, rewrite, scenes…), build/match notes, and every card of a deck that is played in order (a
  // course is laid out by its author). The tip on Today said "1,704 cards look overfilled" on day one of a story deck: its
  // pages and tables. (b) A large collection is measured in idle slices, off the first paint: the scan of every note took
  // 250 ms on the Mephisto deck and seconds on 80,000 notes, at each cold start. Until it is done the last answer stands.
  private overCache: { key: string; opts: unknown; ids: string[] } | null = null;
  private overJob: { key: string; opts: unknown } | null = null;
  private overMeasure = new WeakMap<Note, boolean>();
  /** Above this many notes the scan runs in slices and overfilled() answers with what it knew until then. */
  static OVER_SYNC = 4000;
  private overNote(n: Note): boolean {
    let crammed = this.overMeasure.get(n); // per note object: an edit makes a new object, so only edited notes are measured again
    if (crammed === undefined) {
      const nt = this.notetypes.get(n.ntid);
      if (!nt || nt.kind === "cloze" || n.fields.length < 2 || n.read || nt.id === MCQ_ID || nt.id === IO_ID || nt.id === "yuzu-order" || nt.id === "yuzu-match" || n.fields.some((f) => !!f && /\sdata-yuzu(?:-(?:case|sim|scene|lab|model|bench|listen|ecg|explain|faces|spot))?=/i.test(f))) crammed = false;
      else {
        const plain = (h: string) => h.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<img[^>]*>/gi, "").replace(/\[sound:[^\]]+\]/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
        const back = n.fields[1] ?? ""; const items = (back.match(/<li\b/gi)?.length ?? 0) + (back.match(/<br\s*\/?>\s*[-•·*]|(^|>)\s*[-•·*]\s/gi)?.length ?? 0);
        crammed = plain(back).length > 700 || items >= 8; // clearly crammed only — a long explanation alone isn't a problem
      }
      this.overMeasure.set(n, crammed);
    }
    return crammed;
  }
  /** The notes whose cards sit in a deck that is played in order (none when no deck is). */
  private overPlayed(): Set<string> {
    const out = new Set<string>(); if (!this.anyPlay()) return out; let src: unknown = NO_RUN; let inPlay = false;
    for (const c of this.cards.values()) { if (c.source !== src) { src = c.source; inPlay = this.playRoot(c.source) !== null; } if (inPlay) out.add(c.nid); }
    return out;
  }
  overfilled(): string[] {
    const key = this.refsKey() + "|" + this.structureVersion; const opts = this.settings.deckOpts; if (this.overCache?.key === key && this.overCache.opts === opts) return this.overCache.ids;
    if (this.notes.size > Store.OVER_SYNC && !this.dry) { this.overWarm(key, opts); return this.overCache?.ids ?? Store.NONE_OVER; }
    const played = this.overPlayed(); const ids: string[] = [];
    for (const n of this.notes.values()) if (!played.has(n.id) && this.overNote(n)) ids.push(n.id);
    this.overCache = { key, opts, ids }; return ids;
  }
  /** The same scan in slices of a few milliseconds; the screens are told when the answer changed. */
  private overWarm(key: string, opts: unknown): void {
    if (this.overJob && this.overJob.key === key && this.overJob.opts === opts) return; const job = (this.overJob = { key, opts });
    void (async () => {
      await idle(); if (this.overJob !== job) return;
      const played = this.overPlayed(); const ids: string[] = []; let t = performance.now(); let n = 0;
      for (const note of this.notes.values()) {
        if (!played.has(note.id) && this.overNote(note)) ids.push(note.id);
        if ((++n & 127) === 0 && performance.now() - t > 6) { await idle(); if (this.overJob !== job) return; t = performance.now(); }
      }
      this.overJob = null;
      if (this.refsKey() + "|" + this.structureVersion !== key || this.settings.deckOpts !== opts) return; // changed meanwhile: the next call starts over
      const was = this.overCache?.ids; this.overCache = { key, opts, ids };
      if (!was || was.length !== ids.length || was.some((id, i) => id !== ids[i])) this.uiBump();
    })();
  }
  /** For tests and the Library's filter: the scan, finished (resolves at once when the answer is fresh). */
  async overfilledReady(): Promise<string[]> { for (let i = 0; i < 2000; i++) { const ids = this.overfilled(); if (!this.overJob) return ids; await new Promise((r) => setTimeout(r, 5)); } return this.overfilled(); }
  private runs: { n: number; last: string; map: Map<string, number> } | null = null;
  /** 2.5: how many answers in a row this card was last got right (0 after an Again, or never answered). Read from the review log,
   *  re-read whenever the log changed (an answer, an undo, a sync, a restore), so it can't drift from it. */
  rightRun(cardId: string): number {
    const n = this.reviews.length, last = n ? this.reviews[n - 1].id : "";
    if (!this.runs || this.runs.n !== n || this.runs.last !== last) this.runs = { n, last, map: rightRuns(this.reviews) };
    return this.runs.map.get(cardId) ?? 0;
  }
  /** 2.5: is "Harder as you learn" on for a card's deck: the deck's own choice first, else the setting (on unless switched off). */
  ladderOn(source: string): boolean { return this.optsFor(source).opts.ladder ?? this.settings.ladder ?? true; }
  /** 2.5: this one card always shows its options (or, with `on` false, follows "Harder as you learn" again). */
  async setOptsShown(cardId: string, on: boolean) { await this.saveSettings({ optsShown: { ...(this.settings.optsShown ?? {}), [cardId]: on ? Date.now() : null } }); }
  async answer(cardId: string, g: Rating, durationMs = 0, now = stamp(), extra?: { /** what was answered (kept with the review) */ a?: string }) {
    const card = this.cards.get(cardId);
    if (!card) return;
    const { card: next0, review } = rate(card, g, now, this.settings.scheduler, durationMs);
    if (extra?.a) review.a = String(extra.a).slice(0, 600);
    const next1 = this.balance(next0, review, now);
    // a read-once page (2.0) leaves the reviews after its reading (or comes back once for its recap)
    const pageOf = this.notes.get(card.nid)?.read; const next = pageOf ? stampSchedule(card, readThrough(next1, pageOf, now), now) : next1;
    const matured = card.state === "review" && (card.due - card.lastReview) / DAY < 21 && next.state === "review" && (next.due - now) / DAY >= 21;
    this.lastMatured = matured ? cardId : null;
    this.cards.set(cardId, next);
    this.reviews.push(review);
    this.readyUse(card, next);
    // Leech: every `leechThreshold` lapses, mark the note and let the UI ask what went wrong.
    let leech = false;
    const note = this.notes.get(card.nid);
    if (g === 1 && note && next.lapses >= this.settings.leechThreshold && next.lapses % this.settings.leechThreshold === 0) {
      leech = true;
      if (!note.tags.includes("leech")) { const m = { ...note, tags: [...note.tags, "leech"], modified: now }; this.notes.set(note.id, m); await this.persist("tagging a leech", db.putOne("notes", m)); }
      // what the user chose (Settings → Studying): Claude rewrites it (marked to improve → outbox), or it's paused; "ask" leaves it to the sheet
      const act = this.settings.leechAction ?? "claude";
      if (act === "claude") { const prev = this.improveFor(note.id); this.markImprove([note.id], [...new Set([...(prev?.r ?? []), "confusion"])], prev?.t || `Forgotten ${next.lapses} times`).catch(() => {}); }
    }
    this.lastAnswer = { cardId, leech, lapses: next.lapses };
    this.undoStack = [...this.undoStack.slice(-19), { reviewId: review.id, card }];
    // The next card shows at once: the save runs in the background (the database applies writes in the order they're
    // made, and a failed save still raises the red banner). `flushWrites()` waits for it where that matters.
    this.pendingWrite = this.persist("saving the review", db.putAnswer(next, review, this.undoStack).catch((e) => { this.keepForRetry(next.id, review.id); throw e; })); // 2.1: one transaction; a failed one is kept and retried
    const mbsFresh = this.mbsCache?.v === this.dataVersion;
    this.readyHold++; try { this.bump(); } finally { this.readyHold--; } this.readyMoved(); this.touch();
    if (mbsFresh && this.mbsCache) { this.masteryAfterAnswer(card, next, review, now); this.mbsCache.v = this.dataVersion; }
    return next;
  }
  lastAnswer: { cardId: string; leech: boolean; lapses: number } | null = null;
  // ---------------------------------------------------------------------------------------------- 2.18: ready to go
  /** Set while a session can run on the ready cards and the library is still being read. `ids`: the cards to study, in order. */
  quick: { path: string; view: View; only: "all" | "due" | "new"; ids: string[]; load: Map<number, number>; at: number; merged: boolean } | null = null;
  private quickBase: { cards: Map<string, Card>; notes: Map<string, Note> } | null = null;
  private afterLoad: (() => void)[] = []; private loadWaiters: (() => void)[] = [];
  /** Resolves once the whole library is in memory. */
  whenLoaded(): Promise<void> { return this.loaded ? Promise.resolve() : new Promise<void>((r) => { this.loadWaiters.push(r); }); }
  private readyJ: ReadyJournal | null = null; private readyHold = 0; private readyTimer: ReturnType<typeof setTimeout> | null = null; private readySaving = false; private sessions = 0;
  /** How often the ready cards were marked out of date and written (for the tests and Diagnostics). */
  readyCounts = { stale: 0, saved: 0, quick: 0 };
  /** What the ready cards were worked out from: the card and note maps as they stand (every set or delete moves their count), the answers, the settings.
   *  A redraw, a finished sync that brought nothing, a status line: none of these moves it, so none of them marks the record out of date. */
  private readySig: { c: string; r: Review[]; n: number; s: Settings } | null = null;
  private sigNow() { const c = this._cards as unknown as RevMap<string, Card>; return { c: `${c.id}.${c.rev}|${this._notes.id}.${this._notes.rev}`, r: this.reviews, n: this.reviews.length, s: this.settings }; }
  private sameSig(a: { c: string; r: Review[]; n: number; s: Settings } | null, b: { c: string; r: Review[]; n: number; s: Settings }) { return !!a && a.c === b.c && a.r === b.r && a.n === b.n && a.s === b.s; }
  private readyMoved(): boolean { const now = this.sigNow(); if (this.sameSig(this.readySig, now)) return false; this.readySig = now; return true; }
  private readJournal(): ReadyJournal | null { try { const j = JSON.parse(localStorage.getItem(READY_KEY) ?? "null"); return j && typeof j.id === "string" && Array.isArray(j.used) && typeof j.day === "number" ? { id: j.id, day: j.day, stale: j.stale ? 1 : 0, used: j.used.filter((u: unknown) => Array.isArray(u) && typeof u[0] === "string") } : null; } catch { return null; } }
  private writeJournal() { try { if (this.readyJ) localStorage.setItem(READY_KEY, JSON.stringify(this.readyJ)); else localStorage.removeItem(READY_KEY); } catch { /* storage full or off: the next start reads the library as before */ } }
  /** Something other than an answer changed the collection: the ready cards no longer match it. They are written again soon. */
  private readyStale() { if (typeof localStorage === "undefined") return; const j = this.readyJ; if (j && !j.stale) { j.stale = 1; j.used = []; this.writeJournal(); this.readyCounts.stale++; } this.readySoon(8000); }
  /** An answer: the card is noted (it is not offered again from the record), with the days it left and entered for the balancer. */
  private readyUse(prev: Card, next: Card) {
    const j = this.readyJ; if (!j || j.stale) return; const d = (c: Card) => (!c.suspended && c.state === "review" ? this.dayIndex(c.due) : null);
    j.used.push([prev.id, d(prev), d(next)]); if (j.used.length > 500) { j.stale = 1; j.used = []; } this.writeJournal();
  }
  private readyUnuse(id: string) { const j = this.readyJ; if (!j || j.stale) return; let k = -1; for (let i = j.used.length - 1; i >= 0; i--) if (j.used[i][0] === id) { k = i; break; } if (k < 0) { this.readyStale(); return; } j.used.splice(k, 1); this.writeJournal(); }
  /** The session scope the ready cards are kept for: the one last studied (all decks when none was). */
  private lastScope(): { path: string; view: View; only: "all" | "due" | "new" } {
    try { const x = JSON.parse(localStorage.getItem(SCOPE_KEY) ?? "null"); if (x && typeof x.path === "string") return { path: x.path, view: (typeof x.view === "string" ? x.view : "decks") as View, only: x.only === "due" || x.only === "new" ? x.only : "all" }; } catch { /* none kept */ }
    return { path: "", view: "decks", only: "all" };
  }
  /** A session of the deck's own stream was opened (not a fixed list, not practice): the ready cards follow it. */
  noteScope(path: string, view: View = "decks", only: "all" | "due" | "new" = "all") {
    if (typeof localStorage === "undefined") return;
    const cur = this.lastScope(); const same = cur.path === path && cur.view === view && cur.only === only;
    try { const next = JSON.stringify({ path, view, only }); if (localStorage.getItem(SCOPE_KEY) !== next) localStorage.setItem(SCOPE_KEY, next); } catch { return; }
    if (same) return;
    const j = this.readyJ; if (j && !j.stale) { j.stale = 1; j.used = []; this.writeJournal(); }
  }
  /** A study session opened or closed. The ready cards are written after it, never under it (the work would be felt). */
  sessionOpen(on: boolean) { this.sessions = Math.max(0, this.sessions + (on ? 1 : -1)); if (!on && this.sessions === 0) this.readySoon(2500); }
  private readyNeeded(): boolean { const j = this.readyJ; return !j || !!j.stale || j.used.length > 0 || j.day !== this.dayStart(); }
  readySoon(ms = 4000) {
    if (typeof localStorage === "undefined") return;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = setTimeout(() => {
      this.readyTimer = null; if (!this.readyNeeded()) return;
      if (!this.loaded || this.sessions > 0 || isBusy()) { this.readySoon(5000); return; }
      const quiet = this.lastInput ? (typeof performance !== "undefined" ? performance.now() : Date.now()) - this.lastInput : Infinity; if (quiet < 1500) { this.readySoon(1600); return; }
      void this.saveReady();
    }, ms); (this.readyTimer as any)?.unref?.();
  }
  private readyOnHide() { if (this.loaded && !isBusy() && this.readyNeeded()) { if (this.readyTimer) { clearTimeout(this.readyTimer); this.readyTimer = null; } void this.saveReady(); } }
  private readyAfterLoad(changedByRepair: boolean, ranQuick: boolean) {
    if (typeof localStorage === "undefined") return;
    if (!ranQuick) this.readyJ = this.readJournal();
    this.readySig = this.sigNow();
    if (changedByRepair && this.readyJ && !this.readyJ.stale) { this.readyJ.stale = 1; this.readyJ.used = []; this.writeJournal(); }
    if (this.readyNeeded()) this.readySoon(9000);
  }
  /** Write the ready cards: two passes of the session queue (today, and the start of the next study day), one small record. */
  async saveReady(): Promise<boolean> {
    if (!this.loaded || this.readySaving || typeof localStorage === "undefined") return false; this.readySaving = true;
    try {
      const pause = () => new Promise<void>((r) => setTimeout(r, 0));
      const now = Date.now(); const day = this.dayStart(now); const nextDay = this.dayStart(day + 36 * 3600000); const g0 = this.sigNow(); const moved = () => !this.sameSig(g0, this.sigNow()); const sc = this.lastScope();
      const today = this.queue(sc.path, now, sc.view, sc.only).slice(0, READY_N); await pause();
      if (moved()) { this.readySoon(3000); return false; }
      const next = this.queue(sc.path, nextDay + 1000, sc.view, sc.only).slice(0, READY_N); await pause();
      if (moved()) { this.readySoon(3000); return false; }
      const nids = new Set<string>(); for (const c of today) nids.add(c.nid); for (const c of next) nids.add(c.nid);
      const cards: Card[] = []; const load = new Map<number, number>();
      for (const c of this.cards.values()) { if (nids.has(c.nid)) cards.push(c); if (!c.suspended && c.state === "review") { const d = this.dayIndex(c.due); load.set(d, (load.get(d) ?? 0) + 1); } }
      const notes: Note[] = []; for (const id of nids) { const n = this.notes.get(id); if (n) notes.push(n); }
      const reviews: Review[] = []; for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts >= day && reviews.length < 3000; i--) reviews.push(this.reviews[i]); reviews.reverse();
      const id = Math.random().toString(36).slice(2) + now.toString(36);
      const rec: ReadyRecord = { v: 1, id, at: now, day, nextDay, path: sc.path, view: sc.view, only: sc.only, today: today.map((c) => c.id), next: next.map((c) => c.id), cards, notes, load: [...load], reviews, clock: stamp() };
      await db.setMeta("ready", rec);
      this.saveWaitWords(day);
      const same = !moved(); this.readyJ = { id, day, stale: same ? 0 : 1, used: [] }; this.writeJournal(); this.readyCounts.saved++; this.readySig = this.sigNow();
      if (!same) this.readySoon(3000);
      return same;
    } catch (e) { console.warn("ready cards not written", e); return false; }
    finally { this.readySaving = false; }
  }
  /** Nouns from the cards of the last sessions, with their article and meaning, for the waiting scenes (ui/Waiting.tsx). Only when the word
   *  list of the decks is already worked out (nothing is computed for this), and only words: no sentence, nothing of a story. */
  private saveWaitWords(day: number) {
    try {
      const lx = this.lex; if (!lx || lx.key !== `${this.notesRev()}|${this.structureVersion}`) return;
      const nids = new Set<string>(); for (let i = this.reviews.length - 1; i >= 0 && nids.size < 80 && this.reviews[i].ts >= day - 2 * DAY; i--) { const c = this.cards.get(this.reviews[i].cid); if (c) nids.add(c.nid); }
      if (!nids.size) return; const out: [string, string, string][] = []; const seen = new Set<string>();
      for (const es of lx.lex.values()) { if (out.length >= 16) break; for (const e of es) { if (!nids.has(e.nid)) continue; const m = /^(der|die|das)\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß-]{1,24})$/.exec(String(e.word ?? "").trim()); if (!m || seen.has(m[2])) continue; const mean = String(e.meaning ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim(); if (!mean || mean.length > 40) continue; seen.add(m[2]); out.push([m[2], m[1], mean]); if (out.length >= 16) break; } }
      if (out.length >= 3) localStorage.setItem("yuzu-wait-words", JSON.stringify(out));
    } catch { /* the scenes have their own words */ }
  }
  /** At the start, with settings and the other small records in: put the ready cards into memory when the record still matches the device. */
  private async quickStart(): Promise<void> {
    try {
      if (typeof localStorage === "undefined") return;
      const j = this.readJournal(); this.readyJ = j; if (!j || j.stale) return;
      const s = this.settings; const capped = s.newPerDay < Store.NO_LIMIT || s.maxReviewsPerDay > 0;
      if (capped && j.used.length) return; // a daily cap may have been used up by those answers: the whole library decides
      const r = await db.getMeta<ReadyRecord | null>("ready", null);
      if (!r || r.v !== 1 || r.id !== j.id || !Array.isArray(r.cards) || !Array.isArray(r.notes) || !Array.isArray(r.today) || !Array.isArray(r.next) || !Array.isArray(r.load)) return;
      const now = Date.now(); const day = this.dayStart(now); if (now < r.at) return; // the clock went back
      const ids = r.day === day ? r.today : r.nextDay === day ? r.next : null; if (!ids || !ids.length) return;
      observe(r.clock); // edits made on the ready cards are stamped after everything the device already held
      const nts = await db.getAll<Notetype>("notetypes");
      const cards = new Map<string, Card>(r.cards.map((c) => [c.id, c])); const notes = new Map<string, Note>(r.notes.map((n) => [n.id, n]));
      // Cards answered since the record was written are read as they are now (the record holds them as they were before).
      const usedIds = [...new Set(j.used.map((u) => u[0]))].filter((id) => cards.has(id));
      const fresh = await Promise.all(usedIds.map((id) => db.getOne<Card>("cards", id)));
      const used = new Set<string>(j.used.map((u) => u[0])); const usedNotes = new Set<string>();
      for (let i = 0; i < usedIds.length; i++) { const c = fresh[i]; if (c && notes.has(c.nid)) { cards.set(c.id, c); usedNotes.add(c.nid); } else cards.delete(usedIds[i]); }
      const load = new Map<number, number>(r.load);
      for (const u of j.used) { const from = u[1], to = u[2]; if (typeof from === "number") load.set(from, Math.max(0, (load.get(from) ?? 0) - 1)); if (typeof to === "number") load.set(to, (load.get(to) ?? 0) + 1); }
      const bury = s.burySiblings;
      const ntKnown = new Set<string>(nts.map((n) => n.id)); // 2.19.3: a card whose card type is not on the device would open as an empty card; it waits for the whole library
      const list = ids.filter((id) => {
        const c = cards.get(id); if (!c || used.has(id) || c.suspended || !notes.has(c.nid) || !ntKnown.has(notes.get(c.nid)!.ntid)) return false;
        if (c.state !== "new" && c.due > now) return false;
        // one card per note a day, as the queue has it; a deck played in order shows a note's cards one after the other
        if (bury && usedNotes.has(c.nid) && (c.state === "new" || c.state === "review") && this.playRoot(c.source) === null) return false;
        return true;
      });
      if (!list.length) return;
      this.notetypes = new RevMap(nts.map((n) => [n.id, n]));
      this.notes = new RevMap(notes); this.cards = cards;
      this.reviews = r.day === day ? r.reviews.filter((x) => x && Number.isFinite(x.ts)) : [];
      this.quickBase = { cards: new Map(this.cards), notes: new Map(this.notes) };
      this.quick = { path: r.path, view: r.view, only: r.only, ids: list, load, at: stamp(), merged: false };
      this.dueByDay = null; this.readyCounts.quick++; this.readySig = this.sigNow();
      this.uiBump();
    } catch (e) { console.warn("ready cards not used", e); this.quick = null; this.quickBase = null; }
  }
  /** The library has been read while a session ran on the ready cards: what that session changed goes on top of what was read. */
  private quickMerge(notes: Map<string, Note>, cards: Map<string, Card>, reviews: Review[]): Review[] {
    const b = this.quickBase; const q = this.quick; if (!b || !q) return reviews;
    for (const [id, n] of this.notes) if (b.notes.get(id) !== n || !notes.has(id)) notes.set(id, n);
    for (const id of b.notes.keys()) if (!this.notes.has(id)) notes.delete(id);
    for (const [id, c] of this.cards) if ((b.cards.get(id) !== c || !cards.has(id)) && notes.has(c.nid)) cards.set(id, c);
    for (const id of b.cards.keys()) if (!this.cards.has(id)) cards.delete(id);
    for (const [id, c] of cards) if (!notes.has(c.nid)) cards.delete(id);
    const have = new Set<string>(); for (const r of reviews) have.add(r.id);
    for (const r of this.reviews) if (!have.has(r.id)) { reviews.push(r); have.add(r.id); }
    // an answer taken back meanwhile may still have been read from the device
    return reviews.filter((r) => !((this.tombstones["r:" + r.id] ?? 0) >= q.at));
  }
  private pendingWrite: Promise<unknown> = Promise.resolve();
  /** Wait until the last answer is on disk (before a reload, an export, leaving the app). */
  // ---------------------------------------------------------------------------------------------- the weekly Claude loop
  errors: LoopError[] = []; loopReviews: LoopReview[] = [];
  /** packet fingerprint and time, review check time, review files read (id → mark), the week whose final packet went out */
  loopMeta: { fp: string; at: number; readAt: number; seen: Record<string, string>; finalFor: string; bad: number } = { fp: "", at: 0, readAt: 0, seen: {}, finalFor: "", bad: 0 };
  /** Remember an uncaught error for Settings → Diagnostics and the weekly packet (counted, the 20 newest). */
  async noteError(where: string, e: unknown) {
    const msg = (e as any)?.message ?? String(e); const stack = (e as any)?.stack;
    this.errors = addError(this.errors, { where, msg, stack, v: typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev" }); await db.setMeta("errors", this.errors).catch(() => {});
  }
  /** The packet for the week holding `at` (this week by default). */
  loopPacket(at = Date.now(), final = false) {
    const week = loopWeek(this.dayStart(at)); const now = Date.now(); const s = this.settings;
    const leeches = [...this.cards.values()].filter((c) => c.lapses >= s.leechThreshold).sort((a, b) => b.lapses - a.lapses).slice(0, 20).map((c) => { const n = this.notes.get(c.nid); return { cardId: c.id, noteId: c.nid, deck: c.source, text: n ? noteTitle(n).slice(0, 200) : "", lapses: c.lapses, suspended: c.suspended }; });
    const byNote = this.improveList().length ? this.cardsByNote() : new Map<string, Card[]>();
    const improve = this.improveList().slice(0, 20).map(({ note, mark }) => { const c = byNote.get(note.id)?.[0]; return { noteId: note.id, deck: c?.source ?? "", text: noteTitle(note).slice(0, 200), reasons: mark.r, note: mark.t.slice(0, 300) }; });
    const firstSeen = new Map<string, number>(); for (const r of this.reviews) if (!firstSeen.has(r.cid)) firstSeen.set(r.cid, r.ts);
    let newSeen = 0; for (const t of firstSeen.values()) if (t >= week.startMs && t < week.endMs) newSeen++;
    const today = this.isoToday(); const hs = this.hubStatus(); const exams = ((hs.extra as any)?.exams ?? []).map((e: any) => ({ name: e.name, date: e.date, daysLeft: e.daysLeft, covered: e.covered, onTrack: e.onTrack, needNewPerDay: e.needNewPerDay }));
    const deckNew: Record<string, number> = {}; for (const [k, v] of Object.entries(s.deckOpts ?? {})) if (typeof (v as any)?.newPerDay === "number") deckNew[k] = (v as any).newPerDay;
    const prev = this.loopReviews.find((r) => r.week.start < week.start);
    const lastReview = prev ? { week: prev.week.start, answers: prev.answers.map((a) => ({ q: a.q, action: a.action ? a.action.kind : "", status: s.loopDone?.[prev.week.start]?.[a.q] ?? "open" })) } : null;
    return buildPacket({ version: typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev", now, week, final, wants: new Date(week.endMs).getDate() <= 7 ? "month" : "week",
      reviews: this.reviews, cardDeck: (cid) => this.cards.get(cid)?.source ?? "", settings: { newPerDay: s.newPerDay, dailyGoal: s.dailyGoal, desiredRetention: s.scheduler.desiredRetention, leechThreshold: s.leechThreshold },
      due: this.tree().due, overdue: this.overdueCount(), totalCards: this.cards.size, newCardsSeenThisWeek: newSeen, leeches, improve, exams: today ? exams : [], deckNewPerDay: deckNew,
      errors: this.errors, failedSyncs: this.syncLog.filter((l) => !l.ok && l.at >= week.startMs - 7 * DAY).map((l) => ({ at: l.at, msg: String(l.message).slice(0, 200) })), note: s.loopNote ?? "", lastReview });
  }
  /**
   * After a good sync (or "Send now"): this week's packet out when it changed (at most every 10 minutes), last week's once more as
   * final on the first sync of a new week, and Claude's reviews in (every 30 minutes). Returns what happened, in words.
   */
  async loopTick(force: boolean): Promise<string> {
    if (!this.settings.claudeLoop || !tokenValid()) return this.settings.claudeLoop ? "Connect Google first (Settings → Google)" : "The weekly review is off";
    if (this.loopBusy) return "Already sending"; this.loopBusy = true;
    try {
      if (!Object.keys(this.gcache).length) this.gcache = await db.getMeta<Record<string, string>>("gcache", {});
      const now = Date.now(); const m = this.loopMeta; let said = "";
      const lastWeek = loopWeek(this.dayStart(now) - 7 * DAY);
      if (m.finalFor !== lastWeek.start && this.reviews.some((r) => r.ts >= lastWeek.startMs && r.ts < lastWeek.endMs)) {
        const pk = this.loopPacket(lastWeek.startMs + DAY, true); await writePacket(`yuzu-packet-${pk.week.start}.json`, JSON.stringify(pk, null, 1), this.gcache); m.finalFor = lastWeek.start;
      }
      if (force || now - m.at >= 10 * 60000) {
        const pk = this.loopPacket(now); const fp = packetFingerprint(pk);
        if (force || fp !== m.fp) { await idle(); await writePacket(`yuzu-packet-${pk.week.start}.json`, JSON.stringify(pk, null, 1), this.gcache); m.fp = fp; m.at = now; said = "Sent this week's numbers"; }
      }
      if (force || now - m.readAt >= 30 * 60000) {
        m.readAt = now; const got = await readReviews(this.gcache, m.seen); let added = 0;
        for (const f of got) {
          m.seen[f.id] = f.mark; const r = f.text ? parseReview(f.text) : null; if (!r) { m.bad++; continue; }
          const rank = reviewRank(f.name); const cur = this.loopReviews.findIndex((x) => x.week.start === r.week.start);
          const tagged = { ...r, rank } as LoopReview & { rank: number };
          if (cur < 0) { this.loopReviews.push(tagged); added++; } else if (rank >= ((this.loopReviews[cur] as any).rank ?? 1)) { this.loopReviews[cur] = tagged; added++; }
        }
        this.loopReviews.sort((a, b) => (a.week.start < b.week.start ? 1 : -1)); this.loopReviews = this.loopReviews.slice(0, 26);
        if (added) { await db.setMeta("loopReviews", this.loopReviews); said = (said ? said + "; " : "") + `${added} review${added === 1 ? "" : "s"} from Claude`; this.bump(); }
      }
      await db.setMeta("loopMeta", m); await db.setMeta("gcache", this.gcache);
      return said || "Up to date";
    } catch (e: any) { this.log(false, `weekly review: ${e?.message ?? e}`, 0); return `Couldn't reach Drive: ${e?.message ?? e}`; }
    finally { this.loopBusy = false; }
  }
  private loopBusy = false;
  /** The newest review not fully dealt with: answers with an action still open, or written in the last 7 days. */
  loopLatest(): LoopReview | null { return this.loopReviews[0] ?? null; }
  loopOpen(r: LoopReview): number { const d = this.settings.loopDone?.[r.week.start] ?? {}; return r.answers.filter((a) => a.action && !d[a.q]).length; }
  async loopMark(week: string, q: string, how: "done" | "dismissed") { const all = { ...(this.settings.loopDone ?? {}) }; all[week] = { ...(all[week] ?? {}), [q]: how }; const keep = Object.keys(all).sort().slice(-12); await this.saveSettings({ loopDone: Object.fromEntries(keep.map((k) => [k, all[k]])) }); }
  /** Do what an answer's action says, after checking it still fits; returns the message and an undo when there is one. */
  async loopAct(week: string, q: string, a: LoopAction): Promise<{ message: string; undo?: () => Promise<void> }> {
    const fits = (): string | null => {
      if (a.kind === "suspend") { const c = this.cards.get(a.cardId); return !c ? "That card is gone" : c.suspended ? "Already paused" : null; }
      if (a.kind === "improve") return this.notes.has(a.noteId) ? null : "That card is gone";
      if (a.kind === "deckNew") return [...this.cards.values()].some((c) => c.source === a.path || c.source.startsWith(a.path + "::")) ? null : "That deck is gone";
      return null;
    };
    const why = fits(); if (why) { await this.loopMark(week, q, "dismissed"); return { message: `No longer fits: ${why.toLowerCase()}` }; }
    let undo: (() => Promise<void>) | undefined;
    if (a.kind === "suspend") { await this.setSuspended(a.cardId, true); undo = async () => { await this.setSuspended(a.cardId, false); }; }
    else if (a.kind === "improve") { const before = this.improve[a.noteId]; await this.markImprove([a.noteId], ["claude"], a.note); undo = async () => { await this.markImprove([a.noteId], before?.r ?? [], before?.t ?? ""); }; }
    else if (a.kind === "newPerDay") { const prev = this.settings.newPerDay; await this.saveSettings({ newPerDay: a.value }); undo = async () => { await this.saveSettings({ newPerDay: prev }); }; }
    else if (a.kind === "deckNew") { const prev = (this.settings.deckOpts?.[a.path] as any)?.newPerDay ?? null; await this.setDeckOpts(a.path, { newPerDay: a.value }); undo = async () => { await this.setDeckOpts(a.path, { newPerDay: prev }); }; }
    else if (a.kind === "retention") { const prev = this.settings.scheduler.desiredRetention; await this.saveSettings({ scheduler: { ...this.settings.scheduler, desiredRetention: a.value } }); undo = async () => { await this.saveSettings({ scheduler: { ...this.settings.scheduler, desiredRetention: prev } }); }; }
    else if (a.kind === "postpone") { const r = await this.postponeOverdue(a.days); if (r) undo = async () => { await r.undo(); }; }
    await this.loopMark(week, q, "done");
    return { message: actionLabel(a) + " — done", undo };
  }

  /** About how long n cards take, in minutes, from the median of your last 200 answers (9 s a card before there are 10). */
  minutesFor(n: number): number { const rs = this.reviews.slice(-200).map((r) => r.durationMs).filter((d) => d > 500 && d < 120000).sort((a, b) => a - b); const secs = rs.length >= 10 ? rs[Math.floor(rs.length / 2)] / 1000 : 9; return Math.max(1, Math.round((n * secs) / 60)); }
  flushWrites(): Promise<unknown> { return this.pendingWrite; }
  undoStack: { reviewId: string; card: Card }[] = [];

  /** Record why a leech was missed; tags drive later remediation (packs from Claude, suspension). */
  async leechReason(cardId: string, reason: "knowledge" | "retrieval" | "confusion" | "suspend") {
    const c = this.cards.get(cardId); const n = c && this.notes.get(c.nid); if (!c || !n) return;
    if (reason === "suspend") { await this.setSuspended(cardId, true); return; }
    const tags = n.tags.filter((t) => !t.startsWith("leech::")).concat("leech::" + reason, ...(reason === "confusion" ? ["ask-claude"] : []));
    await this.updateNote(n.id, n.fields, tags.filter((t) => !t.startsWith("auto::")));
  }

  /** Language note types (standard, single template) that can get reverse cards. */
  reversibleNotetypes(): { nt: Notetype; notes: number; on: boolean }[] {
    const count = new Map<string, number>();
    for (const c of this.cards.values()) { if (!c.source.startsWith("Languages") || c.ord !== 0) continue; const n = this.notes.get(c.nid); if (n) count.set(n.ntid, (count.get(n.ntid) ?? 0) + 1); }
    return [...count].map(([id, n]) => ({ nt: this.notetypes.get(id)!, notes: n, on: !!this.notetypes.get(id)?.templates.some((t) => t.name === "Yuzu reverse") })).filter((x) => x.nt && x.nt.kind === "standard" && x.nt.fields.length >= 2 && x.nt.fields.length <= 4 && !/occlusion|image/i.test(x.nt.name) && (x.nt.templates.length === 1 || x.on)).sort((a, b) => b.notes - a.notes);
  }
  /** Add (or suspend) reverse cards for a language note type: back → front. */
  async setReverse(ntid: string, on: boolean) {
    const nt = this.notetypes.get(ntid); if (!nt) return; const now = stamp();
    const hasRev = nt.templates.some((t) => t.name === "Yuzu reverse");
    if (on && !hasRev) {
      const [f1, f2] = nt.fields;
      const next = { ...nt, templates: [...nt.templates, { name: "Yuzu reverse", qfmt: `{{${f2}}}`, afmt: `{{FrontSide}}<hr id=answer>{{${f1}}}` }] };
      this.notetypes.set(ntid, next); await db.putOne("notetypes", next);
    }
    const ord = nt.templates.findIndex((t) => t.name === "Yuzu reverse"); const revOrd = ord >= 0 ? ord : nt.templates.length;
    const out: Card[] = [];
    for (const c of [...this.cards.values()]) {
      if (c.ord !== 0) continue; const n = this.notes.get(c.nid); if (!n || n.ntid !== ntid) continue;
      if (!c.source.startsWith("Languages")) continue; // packs share note types ("Yuzu Basic") with medical cards: those never get a reverse
      const id = `${c.nid}-r${revOrd}`; const existing = this.cards.get(id);
      if (on) { if (existing) { if (existing.suspended) out.push(stampCard(existing, { ...existing, suspended: false }, now, ["u"])); } else out.push({ id, nid: c.nid, ord: revOrd, state: "new", suspended: false, flag: 0, due: now, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: now, mod: now, source: c.source }); }
      else if (existing && !existing.suspended) out.push(stampCard(existing, { ...existing, suspended: true }, now, ["u"]));
    }
    for (const c of out) this.cards.set(c.id, c);
    await this.persist("updating reverse cards", db.putMany("cards", out));
    this.bump(); this.touch();
    return out.length;
  }
  /** Rename or move a deck node: every card under `from` gets the same path with `to` in its place. Pins, smart decks,
   *  exam deadlines, boss records and the editor's remembered deck follow. `undoRename()` puts it all back. */
  async renamePath(from: string, to: string): Promise<number> {
    to = normPath(to); if (!from || !to || from === to) return 0;
    const re = (p: string) => (p === from || p.startsWith(from + "::") ? to + p.slice(from.length) : p);
    const now = stamp(); const out: Card[] = []; const was: [string, string][] = [];
    for (const c of this.cards.values()) if (c.source === from || c.source.startsWith(from + "::")) { out.push(stampCard(c, { ...c, source: re(c.source) }, now, ["d"])); /* 2.1: stamped as a deck change, so a review of the same card on another device and this move both survive the sync */ was.push([c.id, c.source]); }
    for (const c of out) this.cards.set(c.id, c);
    const s = this.settings; const before = { pins: s.pins, smart: s.smart, deadlines: s.deadlines, bosses: s.bosses, deckOpts: s.deckOpts, deckStyles: s.deckStyles };
    const pins = s.pins.map((p) => (p.view === "decks" && re(p.path) !== p.path ? { ...p, path: re(p.path) } : p));
    const smart = s.smart.map((sd) => (sd.decks.some((d) => re(d) !== d) ? { ...sd, decks: [...new Set(sd.decks.map(re))] } : sd));
    const deadlines = (s.deadlines ?? []).map((d) => (d.view === "decks" && re(d.path) !== d.path ? { ...d, path: re(d.path) } : d));
    let bosses = s.bosses;
    for (const k of Object.keys(s.bosses)) { if (!k.startsWith("decks:")) continue; const nk = "decks:" + re(k.slice(6)); if (nk === k) continue;
      const a = s.bosses[k], b = bosses[nk]; bosses = { ...bosses }; delete bosses[k];
      bosses[nk] = b ? { at: Math.max(a.at, b.at), score: a.at > b.at ? a.score : b.score, best: Math.max(a.best, b.best), passed: a.passed || b.passed } : a; }
    let editDeck: string | null = null; try { editDeck = localStorage.getItem("yuzu-edit-deck"); if (!this.dry && editDeck && re(editDeck) !== editDeck) localStorage.setItem("yuzu-edit-deck", re(editDeck)); } catch { /* storage unavailable */ }
    this.lastRename = { from, to, was, settings: before, editDeck };
    await this.persist("renaming the category", this.dbh.putMany("cards", out));
    // deck options and a deck's own look follow the deck (the old place is cleared, so the move syncs too)
    let deckOpts = renameKeys(s.deckOpts ?? {}, from, to); const deckStyles = renameKeys(s.deckStyles ?? {}, from, to);
    // 2.1: a story's save file (its flags) and its codex are kept under the deck's name too, and so is "opens after <deck>" on
    // another deck. They follow the rename; before, a renamed story started again without its flags and its codex.
    const deckSave = renameKeys(s.deckSave ?? {}, from, to), codex = renameKeys(s.codex ?? {}, from, to);
    for (const [k, v] of Object.entries(deckOpts ?? s.deckOpts ?? {})) { const a = v?.unlockAfter; if (a && !a.startsWith("note:") && re(a) !== a) { deckOpts ??= { ...(s.deckOpts ?? {}) }; deckOpts[k] = { ...v, unlockAfter: re(a) }; } }
    const changed = pins.some((p, i) => p !== s.pins[i]) || smart.some((x, i) => x !== s.smart[i]) || deadlines.some((d, i) => d !== (s.deadlines ?? [])[i]) || bosses !== s.bosses || !!deckOpts || !!deckStyles || !!deckSave || !!codex;
    if (changed) await this.saveSettings({ pins, smart, deadlines, bosses, ...(deckOpts ? { deckOpts } : {}), ...(deckStyles ? { deckStyles } : {}), ...(deckSave ? { deckSave } : {}), ...(codex ? { codex } : {}) });
    this.bump(); this.touch();
    return out.length;
  }
  /** Cards that already sit at `to` (or under it) and would not move: a rename onto them merges the two categories. */
  renameClash(from: string, to: string): { existing: number; moving: number } {
    to = normPath(to); let existing = 0, moving = 0;
    for (const c of this.cards.values()) { const mine = c.source === from || c.source.startsWith(from + "::"); if (mine) moving++; else if (c.source === to || c.source.startsWith(to + "::")) existing++; }
    return { existing, moving };
  }
  lastRename: { from: string; to: string; was: [string, string][]; settings: Pick<Settings, "pins" | "smart" | "deadlines" | "bosses" | "deckOpts" | "deckStyles">; editDeck: string | null } | null = null;
  /** Undo the last rename or move: every moved card goes back to its own old path (so a merge comes apart again). */
  async undoRename(): Promise<number> {
    const r = this.lastRename; if (!r) return 0; this.lastRename = null;
    const now = stamp(); const out: Card[] = [];
    for (const [id, src] of r.was) { const c = this.cards.get(id); if (c) out.push(stampCard(c, { ...c, source: src }, now, ["d"])); }
    for (const c of out) this.cards.set(c.id, c);
    await this.persist("undoing the rename", db.putMany("cards", out));
    const gone = <T,>(old: Record<string, T | null> | undefined, cur: Record<string, T | null> | undefined) => { const o: Record<string, T | null> = { ...(old ?? {}) }; for (const k of Object.keys(cur ?? {})) if (!(k in o)) o[k] = null; return o; }; // keys the rename made are cleared, so the undo syncs too
    // 2.1: the story's flags and codex go back under the old name as they are now (what was played since the rename is kept)
    const deckSave = renameKeys(this.settings.deckSave ?? {}, r.to, r.from), codex = renameKeys(this.settings.codex ?? {}, r.to, r.from);
    await this.saveSettings({ ...r.settings, deckOpts: gone(r.settings.deckOpts, this.settings.deckOpts), deckStyles: gone(r.settings.deckStyles, this.settings.deckStyles), ...(deckSave ? { deckSave } : {}), ...(codex ? { codex } : {}) });
    try { if (r.editDeck !== null) localStorage.setItem("yuzu-edit-deck", r.editDeck); } catch { /* storage unavailable */ }
    this.bump(); this.touch();
    return out.length;
  }
  /** Add or remove a classification tag (auto::System::X / auto::Specialty::Y) on the notes of the given cards. Manual choices survive re-imports. */
  async classify(cardIds: string[], kind: "System" | "Specialty", name: string, on: boolean): Promise<number> {
    const tag = `auto::${kind}::${name}`; const now = stamp(); const out: Note[] = []; const seen = new Set<string>();
    for (const id of cardIds) { const c = this.cards.get(id); if (!c || seen.has(c.nid)) continue; seen.add(c.nid); const n = this.notes.get(c.nid); if (!n) continue;
      const manual = n.tags.includes("manual::classified") ? [] : ["manual::classified"]; // from now on the automatic classifier leaves this note alone
      if (on && !n.tags.includes(tag)) out.push({ ...n, tags: [...n.tags, tag, ...manual], modified: now }); else if (!on && n.tags.includes(tag)) out.push({ ...n, tags: [...n.tags.filter((t) => t !== tag), ...manual], modified: now }); }
    for (const n of out) this.notes.set(n.id, n);
    await this.persist("updating categories", db.putMany("notes", out));
    this.bump(); this.touch();
    return out.length;
  }
  cardsOfNoteType(ntid: string, ord: number): Card[] { const out: Card[] = []; for (const c of this.cards.values()) if (c.ord === ord) { const n = this.notes.get(c.nid); if (n?.ntid === ntid) out.push(c); } return out; }
  async recordBoss(key: string, score: number, passed: boolean) {
    const prev = this.settings.bosses[key]; await this.saveSettings({ bosses: { ...this.settings.bosses, [key]: { at: Date.now(), score, best: Math.max(score, prev?.best ?? 0), passed: passed || !!prev?.passed } } });
  }

  /** Median answer time over the last 200 reviews (ms), or 8 s when there is no history. */
  typicalAnswerMs(): number {
    const d = this.reviews.slice(-200).map((r) => r.durationMs).filter((x) => x > 500 && x < 120000).sort((a, b) => a - b);
    return d.length >= 20 ? d[Math.floor(d.length / 2)] : 8000;
  }

  // ---- learning engine ----------------------------------------------------
  fitting: { progress: number } | null = null;
  // 2.4: the timing (the scheduler's weights) is fitted to his history with a check, and nothing that runs by itself moves a
  // card he has studied. Until 2.3.1 a fit ran by itself every 1,000 reviews from 400 scored reviews on, was kept on a 0.5% gain
  // measured on the very reviews it was fitted to, and then re-dated every review card: with a week or two of history that
  // fit follows noise (see scheduler/optimize.ts, fitChecked), and the re-dating put cards days or months off.
  //  - autoTune (by itself): waits for AUTO_GATE, keeps a fit only when it predicts cards it was not shown better, and then
  //    only the answers given from then on use it. No card is re-dated.
  //  - tunePlan / tuneApply (his press): the same check; before anything moves he is told how many cards would move and by how
  //    much, and chooses "new answers only" or "re-date my cards too".
  //  - defaultPlan / defaultApply: the published defaults back, with the same two choices.
  //  - optimizeScheduler (the "Why so many reviews?" advice): a checked fit for new answers only.
  /** Whose timing is in use, for Settings and Progress. */
  timing(): { kind: "default" | "fitted"; at?: number; n?: number; by?: "auto" | "hand" } {
    const w = toFsrs6(this.settings.scheduler.w); const dflt = w.every((x, i) => Math.abs(x - DEFAULT_W[i]) < 1e-9); const f = this.settings.fit;
    return dflt ? { kind: "default" } : { kind: "fitted", at: f?.at, n: f?.n, by: f?.by };
  }
  /** One plain sentence on the timing in use. */
  timingLine(): string {
    const t = this.timing(); const day = (ts: number) => new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    if (t.kind === "default") return "Timing in use: the standard one (FSRS-6 as published), not fitted to you.";
    return t.at ? `Timing in use: fitted to your own answers on ${day(t.at)}, from ${(t.n ?? 0).toLocaleString()} reviews${t.by === "auto" ? " (by Yuzu itself)" : t.by === "hand" ? " (you pressed Tune)" : ""}.` : "Timing in use: fitted to your own answers (the date was not kept).";
  }
  private async checkedFit(): Promise<CheckedFit> {
    return fitChecked(this.reviews, this.settings.scheduler.w, { iterations: 120, yieldEvery: 1, onProgress: (i) => { if (i % 10 === 0) { this.fitting = { progress: i / 120 }; this.uiBump(); } } });
  }
  /** Why a checked fit was not kept, in his words. */
  private static noFit(res: CheckedFit): string {
    if (res.why === "few") return `Not enough history yet: ${(res.n + res.held.n).toLocaleString()} reviews can be scored so far, and a fit needs about ${MANUAL_MIN.toLocaleString()} (reviews made a day or more after the one before). Nothing changed.`;
    if (res.why === "wild") return "The fit would have changed your gaps more than fourfold, which this much history cannot support. Nothing changed.";
    return "A fit to your history predicts your answers no better than the timing in use, on cards it was not shown. Nothing changed.";
  }
  /** The background look. Never re-dates a card; a fit it keeps applies to answers given from now on. */
  async autoTune(): Promise<"waiting" | "kept" | "not kept" | "busy"> {
    if (this.fitting) return "busy";
    if (this.settings.fit?.by === "hand" && this.timing().kind === "default") return "waiting"; // he chose the standard timing himself
    const ev = fitEvidence(this.reviews);
    if (ev.scored < AUTO_GATE.scored || ev.days < AUTO_GATE.days || ev.long < AUTO_GATE.long) { await db.setMeta("tuneLookedAt", Date.now()).catch(() => {}); return "waiting"; } // (asked again once 1,000 more reviews are in, not at every start)
    this.fitting = { progress: 0 }; this.uiBump();
    try {
      const res = await this.checkedFit(); await db.setMeta("tuneLookedAt", Date.now()).catch(() => {});
      if (!res.ok) return "not kept";
      await this.saveSettings({ scheduler: { ...this.settings.scheduler, w: res.w }, fit: { at: Date.now(), n: res.n, before: res.before, after: res.after, by: "auto", held: res.held } });
      this.log(true, `Timing fitted to your history for the answers you give from now on (${res.n.toLocaleString()} reviews); no card was moved`, 0);
      return "kept";
    } finally { this.fitting = null; this.uiBump(); }
  }
  /** His press, first half: the checked fit and what re-dating with it would move. Changes nothing. */
  async tunePlan(): Promise<{ ok: false; message: string } | { ok: true; fit: CheckedFit; gain: number; moves: RetimeMoves }> {
    if (this.fitting) return { ok: false, message: "A fit is already running." };
    this.fitting = { progress: 0 }; this.uiBump();
    try {
      const res = await this.checkedFit(); await db.setMeta("tuneLookedAt", Date.now()).catch(() => {});
      if (!res.ok) return { ok: false, message: Store.noFit(res) };
      const moves = await this.retimeMoves(res.w);
      return { ok: true, fit: res, gain: (1 - res.held.after / res.held.before) * 100, moves };
    } finally { this.fitting = null; this.uiBump(); }
  }
  /** His press, second half. `redate`: his cards are re-dated with the new timing too; otherwise only answers from now on use it. */
  async tuneApply(res: CheckedFit, redate: boolean): Promise<string> {
    await this.saveSettings({ scheduler: { ...this.settings.scheduler, w: res.w }, fit: { at: Date.now(), n: res.n, before: res.before, after: res.after, by: "hand", held: res.held } });
    if (!redate) return "Timing tuned to your history for the answers you give from now on. No card was moved.";
    const st: RetimeMoves = { studied: 0, moved: 0, later: 0, earlier: 0, medianDays: 0, maxDays: 0 }; await this.rebuildMemory({ stats: st }); const n = st.moved; // (the count he was shown: cards whose date moved)
    return `Timing tuned to your history, and ${n.toLocaleString()} ${n === 1 ? "card" : "cards"} re-dated with it.`;
  }
  /** What going back to the published timing would move. Changes nothing. */
  async defaultPlan(): Promise<{ same: boolean; moves: RetimeMoves }> {
    const same = this.timing().kind === "default"; return { same, moves: same ? { studied: 0, moved: 0, later: 0, earlier: 0, medianDays: 0, maxDays: 0 } : await this.retimeMoves(DEFAULT_W) };
  }
  async defaultApply(redate: boolean): Promise<string> {
    // (the choice is kept: Yuzu does not fit again by itself after he went back to the standard timing; "Tune to my history" still does)
    await this.saveSettings({ scheduler: { ...this.settings.scheduler, w: DEFAULT_W.slice() }, fit: { at: Date.now(), n: 0, before: 0, after: 0, by: "hand" } });
    if (!redate) return "The standard timing is back for the answers you give from now on. No card was moved.";
    const st: RetimeMoves = { studied: 0, moved: 0, later: 0, earlier: 0, medianDays: 0, maxDays: 0 }; await this.rebuildMemory({ stats: st }); const n = st.moved;
    return `The standard timing is back, and ${n.toLocaleString()} ${n === 1 ? "card" : "cards"} re-dated with it.`;
  }
  /** How many studied cards a re-dating with weights `w` would move, and by how much. Changes nothing. */
  async retimeMoves(w: number[]): Promise<RetimeMoves> { const stats: RetimeMoves = { studied: 0, moved: 0, later: 0, earlier: 0, medianDays: 0, maxDays: 0 }; await this.rebuildMemory({ w, dry: true, stats }); return stats; }
  /** The "Why so many reviews?" advice: a checked fit that only the answers given from now on use. No card is re-dated. */
  async optimizeScheduler(): Promise<string> {
    const p = await this.tunePlan(); if (!p.ok) return p.message;
    return (await this.tuneApply(p.fit, false)) + " To re-date your cards with it too, use Settings, Daily study, Tune to my history.";
  }
  /** Recompute stability/difficulty/due for every reviewed card from its review log with the current weights.
   *  2.4: called only on his own press (Tune, Back to standard timing, an Undo of those); nothing that runs by itself calls it.
   *  `opts.w`: with these weights instead of the ones in use; `opts.dry`: work it out, write nothing; `opts.stats`: filled with
   *  how many studied cards it moves (a date an hour or more away) and by how much. */
  async rebuildMemory(opts: { w?: number[]; dry?: boolean; stats?: RetimeMoves } = {}): Promise<number> {
    const by = new Map<string, Review[]>();
    for (const r of this.reviews) (by.get(r.cid) ?? by.set(r.cid, []).get(r.cid)!).push(r);
    let now = stamp(); const out: Card[] = [];
    // 2.2.1: the cards are worked through in slices of about 12 ms with a breath between them (50,000 studied cards took one
    // unbroken half second on a phone). If anything in the collection changed during a breath (an answer, an undo, an edit, a
    // sync), all of it is worked out again in one go from what is there then, exactly as before: nothing newer is written over.
    // (cards and notes count every write as it is made, so a change is seen even before the screens are told of it)
    const mark = () => `${this.dataVersion}:${(this.cards as RevMap<string, Card>).id}:${(this.cards as RevMap<string, Card>).rev}:${(this.notes as RevMap<string, Note>).id}:${(this.notes as RevMap<string, Note>).rev}:${this.reviews.length}`;
    let w = opts.w ?? this.settings.scheduler.w, retention = this.settings.scheduler.desiredRetention; const startedAt = mark(), log = this.reviews, tuned = this.settings.scheduler; let sliceFrom = tick(), k = 0;
    const one = (c: Card, list: Review[]): Card | null => {
      if (c.state === "new") return null;
      // 2.1: the log alone doesn't describe every card. A page that was read is parked on purpose (readonce.ts), so it stays parked.
      if (this.notes.get(c.nid)?.read) return null;
      // 2.4: nor a card whose memory was handed over (a deck file's "inherit", a duplicate merge, an import without its log):
      // it has more repetitions than this log holds, and replaying the log alone threw that progress away.
      if (c.reps > list.length) return null;
      list.sort((a, b) => a.ts - b.ts);
      // A Reset shows in the log as a later review made from "new": what came before it no longer describes this card.
      let from = 0; for (let i = list.length - 1; i > 0; i--) if (list[i].state === "new") { from = i; break; }
      const r = replay(c, from ? list.slice(from) : list, w, retention);
      if ((c.mod ?? 0) > (r.lastReview ?? 0) && c.lastReview > r.lastReview) return null; // has a review this replay doesn't know yet
      // The memory (stability, difficulty) always follows the new weights. The date follows only for a card that is in review on
      // both sides and wasn't given its date by hand (Set due date, postpone, bring forward): a card still in its learning steps
      // keeps its step and its minutes, and a hand-set date stays where it was put.
      const keepDate = c.state !== "review" || r.state !== "review" || handScheduled(c);
      const next: Card = keepDate ? { ...c, stability: r.stability, difficulty: r.difficulty } : { ...c, stability: r.stability, difficulty: r.difficulty, due: r.due };
      // Only cards whose schedule really moved get a new edit time (so a re-tune never overrides another device's newer reviews).
      if (Math.abs(next.due - c.due) < 3600000 && Math.abs(next.stability - c.stability) < 1e-3 && Math.abs(next.difficulty - c.difficulty) < 1e-3) return null;
      // (2.4: stamped just after this card's own last change, not "now": a re-date stamped now beat an answer given on the other
      // device before the press and not yet synced, and that answer's scheduling was gone on both)
      return handScheduled(c) ? stampSchedule(c, next, 0) : { ...next, mod: (c.mod ?? c.lastReview) + 1 };
    };
    for (const [cid, list] of by) {
      if ((++k & 63) === 0 && tick() - sliceFrom > 12) { await breath(); sliceFrom = tick(); }
      const c = this.cards.get(cid); if (!c) continue;
      const next = one(c, list); if (next) out.push(next);
    }
    if (mark() !== startedAt || this.reviews !== log || this.settings.scheduler !== tuned) { // (rare: the job runs when nothing has been tapped for a minute)
      now = stamp(); w = opts.w ?? this.settings.scheduler.w; retention = this.settings.scheduler.desiredRetention; out.length = 0; by.clear();
      for (const r of this.reviews) (by.get(r.cid) ?? by.set(r.cid, []).get(r.cid)!).push(r);
      for (const [cid, list] of by) { const c = this.cards.get(cid); if (!c) continue; const next = one(c, list); if (next) out.push(next); }
    }
    if (opts.stats) {
      const st = opts.stats; const shifts: number[] = []; st.studied = by.size; st.moved = st.later = st.earlier = 0;
      for (const c of out) { const cur = this.cards.get(c.id); if (!cur) continue; const d = (c.due - cur.due) / DAY; if (Math.abs(d) * 24 < 1) continue; st.moved++; if (d > 0) st.later++; else st.earlier++; shifts.push(Math.abs(d)); }
      shifts.sort((a, b) => a - b); st.medianDays = shifts.length ? shifts[Math.floor(shifts.length / 2)] : 0; st.maxDays = shifts.length ? shifts[shifts.length - 1] : 0;
    }
    if (opts.dry) return out.length;
    for (const c of out) this.cards.set(c.id, c);
    await this.persist("rescheduling cards", db.putMany("cards", out));
    this.bump(); this.touch();
    return out.length;
  }
  calibration() { return calib(this.reviews, this.settings.scheduler.w); }
  /** Mastery label of a card from its stability and current recall. */
  masteryOf(c: Card, now = Date.now()): "unseen" | "learning" | "developing" | "mastered" | "durable" {
    if (c.state === "new" || c.reps === 0) return "unseen";
    const t = this.settings.mastery; const s = c.stability;
    if (s < t.developing) return "learning";
    if (s < t.mastered) return "developing";
    const r = retrievability((now - c.lastReview) / DAY, s);
    if (s >= t.durable && r >= 0.8) return "durable";
    return "mastered";
  }
  /** Mastery distribution and average answer time (last 30 days) per system. */
  private mbsCache: { v: number; at: number; out: ReturnType<Store["masteryBySystemRaw"]>; sum: Map<string, { ms: number; n: number }> } | null = null;
  /** Per-system mastery, cached per data version (Today and Progress both ask on every render). An answer moves one card
   *  between buckets, so `answer()` adjusts the counts instead of a 146k-card rescan; a full recount runs when other data changes or after 6 hours (durable vs mastered drifts over days, not minutes). */
  masteryBySystem(now = Date.now()) {
    const c = this.mbsCache; if (c && c.v === this.dataVersion && Math.abs(now - c.at) < 6 * 3600000) return c.out;
    const sum = new Map<string, { ms: number; n: number }>();
    const out = this.masteryBySystemRaw(now, sum); this.mbsCache = { v: this.dataVersion, at: now, out, sum }; return out;
  }
  private static systemsOf(n: Note | undefined): string[] { const out: string[] = []; if (n) for (const t of n.tags) if (t.startsWith("auto::System::")) out.push(t.slice(14)); return out; }
  /** One answer: move the card from its old mastery bucket to its new one and add the answer time (keeps the cache exact enough). */
  private masteryAfterAnswer(before: Card, after: Card, r: Review, now: number) {
    const c = this.mbsCache; if (!c) return;
    const systems = Store.systemsOf(this.notes.get(before.nid)); if (!systems.length) return;
    const out = new Map(c.out); const was = this.masteryOf(before, c.at), is = this.masteryOf(after, now);
    for (const k of systems) {
      const e = { ...(out.get(k) ?? { unseen: 0, learning: 0, developing: 0, mastered: 0, durable: 0, total: 0, secs: null }) };
      if (!before.suspended) { e[was]--; e.total--; }
      if (!after.suspended) { e[is]++; e.total++; }
      if (r.durationMs && r.durationMs <= 120000) { const sm = c.sum.get(k) ?? { ms: 0, n: 0 }; sm.ms += r.durationMs; sm.n++; c.sum.set(k, sm); if (sm.n >= 5) e.secs = sm.ms / sm.n / 1000; }
      out.set(k, e);
    }
    c.out = out;
  }
  private masteryBySystemRaw(now: number, sum = new Map<string, { ms: number; n: number }>()) {
    const out = new Map<string, { unseen: number; learning: number; developing: number; mastered: number; durable: number; total: number; secs: number | null }>();
    const get = (k: string) => out.get(k) ?? out.set(k, { unseen: 0, learning: 0, developing: 0, mastered: 0, durable: 0, total: 0, secs: null }).get(k)!;
    for (const c of this.cards.values()) {
      if (c.suspended) continue;
      const n = this.notes.get(c.nid); if (!n) continue;
      // 2.2.1: the card's mastery (a recall calculation) is worked out only when its note is filed under a system
      let m: ReturnType<Store["masteryOf"]> | undefined;
      for (const t of n.tags) if (t.startsWith("auto::System::")) { m ??= this.masteryOf(c, now); const e = get(t.slice(14)); e[m]++; e.total++; }
    }
    for (const r of this.reviews) {
      if (r.ts < now - 30 * DAY || !r.durationMs || r.durationMs > 120000) continue;
      const n = this.notes.get(this.cards.get(r.cid)?.nid ?? ""); if (!n) continue;
      for (const t of n.tags) if (t.startsWith("auto::System::")) { const e = sum.get(t.slice(14)) ?? sum.set(t.slice(14), { ms: 0, n: 0 }).get(t.slice(14))!; e.ms += r.durationMs; e.n++; }
    }
    for (const [k, v] of sum) if (out.has(k) && v.n >= 5) out.get(k)!.secs = v.ms / v.n / 1000;
    return out;
  }

  /** Whether ↶ can still take back the last review (the card it would restore), without changing anything. */
  canUndoLast(): string | null {
    const last = this.reviews[this.reviews.length - 1]; const u = this.undoStack[this.undoStack.length - 1];
    return last && u && u.reviewId === last.id && last.ts >= Date.now() - 10 * 60000 && this.cards.has(u.card.id) ? u.card.id : null;
  }
  /** Undo the last review: restore the card (with a fresh `mod` so the undo wins on sync) and tombstone the review. */
  async undoLast(): Promise<Card | null> {
    const last = this.reviews[this.reviews.length - 1];
    const u = this.undoStack[this.undoStack.length - 1];
    if (!last || !u || u.reviewId !== last.id || last.ts < Date.now() - 10 * 60000) return null;
    const now = stamp();
    // 2.1: only the scheduling goes back. The card as it is now keeps its deck, pause and star: a rename, a move or an import
    // between the answer and the undo used to be undone with it (and a card whose note had gone came back without one).
    const cur = this.cards.get(u.card.id);
    if (!cur || !this.notes.has(cur.nid)) { this.undoStack = this.undoStack.slice(0, -1); return null; }
    const prev: Card = { ...cur, state: u.card.state, due: u.card.due, stability: u.card.stability, difficulty: u.card.difficulty, reps: u.card.reps, lapses: u.card.lapses, lastReview: u.card.lastReview, step: u.card.step, mod: now };
    this.cards.set(prev.id, prev);
    this.reviews.pop(); this.undoStack = this.undoStack.slice(0, -1);
    this.tombstones["r:" + last.id] = now;
    await this.persist("undoing the review", Promise.all([db.putOne("cards", prev), db.deleteMany("reviews", [last.id]), db.setMeta("undoStack", this.undoStack), db.setMeta("tombstones", this.tombstones)]));
    this.readyUnuse(prev.id); this.readyHold++; try { this.bump(); } finally { this.readyHold--; } this.readyMoved(); this.touch();
    return prev;
  }

  async bulk(cardIds: string[], action: { suspended?: boolean; flag?: number; addTag?: string; source?: string }) {
    const now = stamp(); const cards: Card[] = []; const notes: Note[] = []; const beforeC: Card[] = []; const beforeN: Note[] = [];
    for (const id of cardIds) {
      const c = this.cards.get(id); if (!c) continue; beforeC.push(c);
      const next = { ...c, mod: now };
      if (action.suspended !== undefined) next.suspended = action.suspended;
      if (action.flag !== undefined) next.flag = action.flag;
      if (action.source) next.source = action.source;
      const parts: ("u" | "d")[] = []; if (action.suspended !== undefined || action.flag !== undefined) parts.push("u"); if (action.source) parts.push("d");
      const out = parts.length ? stampCard(c, next, now, parts) : next;
      this.cards.set(id, out); cards.push(out);
      if (action.addTag) { const n = this.notes.get(c.nid); if (n && !n.tags.includes(action.addTag)) { beforeN.push(n); const nn = { ...n, tags: [...n.tags, action.addTag], modified: now }; this.notes.set(n.id, nn); notes.push(nn); } }
    }
    await this.persist("saving the bulk change", (async () => { await db.putMany("cards", cards); if (notes.length) await db.putMany("notes", notes); })());
    // 2.2: what the cards were is kept for one Undo (Library: the message after Pause, Flag, Tag or Move)
    this.lastBulkEdit = cards.length ? { kind: "bulk", cards: beforeC, notes: beforeN, what: action } : null;
    this.bump(); this.touch(); return cards.length;
  }

  // ---- Bulk tools (1.10.0, from Anki): Find & Replace, Set due date, Reset. Each keeps what it changed for one Undo.
  lastBulkEdit: { kind: "replace" | "due" | "reset" | "bulk"; notes?: Note[]; cards?: Card[]; what?: { suspended?: boolean; flag?: number; addTag?: string; source?: string } } | null = null;
  /** Find text in notes (only in the text, never inside HTML tags): how many notes and places would change. */
  findMatches(nids: string[], find: string, opts: { field?: string; regex?: boolean; caseSensitive?: boolean } = {}): { notes: number; places: number } {
    const re = this.findRe(find, opts); if (!re) return { notes: 0, places: 0 }; let notes = 0, places = 0;
    for (const id of new Set(nids)) { const n = this.notes.get(id); if (!n) continue; let k = 0; for (const i of this.fieldIdx(n, opts.field)) k += replaceText(n.fields[i] ?? "", re, null).count; if (k) { notes++; places += k; } }
    return { notes, places };
  }
  private findRe(find: string, opts: { regex?: boolean; caseSensitive?: boolean }): RegExp | null {
    if (!find) return null; try { return new RegExp(opts.regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g" + (opts.caseSensitive ? "" : "i") + "u"); } catch { return null; }
  }
  private fieldIdx(n: Note, field?: string): number[] { const nt = this.notetypeFor(n); const all = n.fields.map((_, i) => i); if (!field) return all; const i = nt?.fields.indexOf(field) ?? -1; return i >= 0 ? [i] : []; }
  /** Replace in the notes' text (tags and markup untouched); the edit syncs field by field and can be undone once. */
  async findReplace(nids: string[], find: string, repl: string, opts: { field?: string; regex?: boolean; caseSensitive?: boolean } = {}): Promise<number> {
    const re = this.findRe(find, opts); if (!re) return 0; const t = stamp(); const out: Note[] = []; const before: Note[] = [];
    for (const id of new Set(nids)) {
      const n = this.notes.get(id); if (!n) continue; const fields = [...n.fields]; let hit = 0;
      for (const i of this.fieldIdx(n, opts.field)) { const r = replaceText(fields[i] ?? "", re, repl); if (r.count) { fields[i] = r.text; hit += r.count; } }
      if (!hit) continue; before.push(n); const next = stampNote(n, { ...n, fields, modified: t, edited: t }, t); this.notes.set(id, next); out.push(next);
    }
    if (!out.length) return 0;
    await this.persist("replacing text", db.putMany("notes", out)); this.lastBulkEdit = { kind: "replace", notes: before }; this.bump(); this.touch(); return out.length;
  }
  /** Set when cards come back: in `from`–`to` days (a spread when they differ). New cards are left as they are (study or Reset decide those). */
  async setDueDays(cardIds: string[], from: number, to = from): Promise<{ changed: number; skippedNew: number }> {
    const now = stamp(); const out: Card[] = [], before: Card[] = []; let skippedNew = 0;
    const lo = Math.max(0, Math.min(from, to)), hi = Math.max(from, to);
    for (const id of cardIds) {
      const c = this.cards.get(id); if (!c) continue; if (c.state === "new") { skippedNew++; continue; }
      const d = lo + Math.floor(Math.random() * (hi - lo + 1)); const due = d === 0 ? this.dayStart(now) : this.dayStart(now) + d * DAY + 60_000; // today: due at once (the edit clock can run a few ms ahead of now)
      before.push(c); const next = stampSchedule(c, { ...c, due, ...(c.state !== "review" ? { state: "review" as const, step: 0, stability: Math.max(c.stability, d || 1) } : {}) }, now); this.cards.set(id, next); out.push(next);
    }
    if (out.length) { await this.persist("setting due dates", db.putMany("cards", out)); this.lastBulkEdit = { kind: "due", cards: before }; this.dueByDay = null; this.bump(); this.touch(); }
    return { changed: out.length, skippedNew };
  }
  /** Reset cards to new (their review history stays in the log; counts kept). */
  async resetCards(cardIds: string[]): Promise<number> {
    const now = stamp(); const out: Card[] = [], before: Card[] = [];
    for (const id of cardIds) { const c = this.cards.get(id); if (!c || c.state === "new") continue; before.push(c); const next = stampSchedule(c, { ...c, state: "new", due: now, stability: 0, difficulty: 0, step: 0, lastReview: 0 }, now); this.cards.set(id, next); out.push(next); }
    if (out.length) { await this.persist("resetting cards", db.putMany("cards", out)); this.lastBulkEdit = { kind: "reset", cards: before }; this.dueByDay = null; this.bump(); this.touch(); }
    return out.length;
  }
  /** Undo the last Find & Replace, Set due date or Reset (as a new change, so it syncs). */
  async undoBulkEdit(): Promise<number> {
    const u = this.lastBulkEdit; if (!u) return 0; this.lastBulkEdit = null; const t = stamp();
    if (u.kind === "bulk") {
      // only the parts the bulk change set go back, and only on cards that still are as it left them (a card paused, then studied or moved since keeps that)
      const w = u.what ?? {}; const outC: Card[] = []; const outN: Note[] = [];
      for (const old of u.cards ?? []) {
        const cur = this.cards.get(old.id); if (!cur) continue; const next = { ...cur }; const parts: ("u" | "d")[] = [];
        if (w.suspended !== undefined && cur.suspended === w.suspended && old.suspended !== cur.suspended) { next.suspended = old.suspended; parts.push("u"); }
        if (w.flag !== undefined && cur.flag === w.flag && old.flag !== cur.flag) { next.flag = old.flag; if (!parts.includes("u")) parts.push("u"); }
        if (w.source && cur.source === w.source && old.source !== cur.source) { next.source = old.source; parts.push("d"); }
        if (!parts.length) continue; const c = stampCard(cur, next, t, parts); this.cards.set(c.id, c); outC.push(c);
      }
      if (w.addTag) for (const old of u.notes ?? []) { const cur = this.notes.get(old.id); if (!cur || !cur.tags.includes(w.addTag)) continue; const n = stampNote(cur, { ...cur, tags: cur.tags.filter((x) => x !== w.addTag) }, Math.max(t, cur.modified + 1)); this.notes.set(n.id, n); outN.push(n); }
      await this.persist("undoing", (async () => { await db.putMany("cards", outC); if (outN.length) await db.putMany("notes", outN); })());
      this.bump(); this.touch(); return outC.length || outN.length;
    }
    if (u.notes) { const out = u.notes.map((old) => { const cur = this.notes.get(old.id); if (!cur) return null; const n = stampNote(cur, { ...cur, fields: old.fields, modified: t, edited: t }, t); this.notes.set(old.id, n); return n; }).filter(Boolean) as Note[]; await this.persist("undoing", db.putMany("notes", out)); this.bump(); this.touch(); return out.length; }
    const out = (u.cards ?? []).map((old) => { const cur = this.cards.get(old.id); if (!cur) return null; const c = stampSchedule(cur, { ...cur, state: old.state, due: old.due, stability: old.stability, difficulty: old.difficulty, step: old.step, lastReview: old.lastReview }, t); this.cards.set(old.id, c); return c; }).filter(Boolean) as Card[];
    await this.persist("undoing", db.putMany("cards", out)); this.dueByDay = null; this.bump(); this.touch(); return out.length;
  }

  // ---- 2.5: everything in one file ----------------------------------------------------------------------------------------
  /** What the full backup never held, small enough for one JSON file. No sign-in, token or key is in it. */
  private async extras() {
    const { loadLocal } = await import("../reader/books");
    const device: Record<string, unknown> = {}; for (const k of DEVICE_ONLY_SETTINGS) if (k !== "sync" && k !== "deviceName" && k !== "mediaDownload") device[k] = (this.settings as any)[k];
    return { app: "yuzu", kind: "extras", at: Date.now(), packLog: this.packLog, captures: this.captures, dismissedPairs: [...this.dismissedPairs], reminders: this.reminders, loopReviews: this.loopReviews, reader: loadLocal(), device };
  }
  /**
   * Everything on this device as one zip: the full backup, the extras, the Read shelf, every picture and sound, and a README
   * with the way back. Past about 1.8 GB it goes on in further parts (each can be restored alone). Nothing is deleted or changed.
   */
  async exportEverything(onProgress?: (msg: string, frac?: number) => void, limits?: { bytes?: number; files?: number }): Promise<{ files: { name: string; blob: Blob; size: number }[]; skipped: string[]; manifest: EverythingManifest }> {
    await this.mediaReady;
    const enc = new TextEncoder(); const body: ZipPlanEntry[] = [];
    onProgress?.("Writing your cards and history", 0);
    const collection = await this.backupBlob(false, (f) => onProgress?.("Writing your cards and history", f * 0.3));
    body.push({ name: "collection.json", data: collection, size: collection.size });
    const extras = enc.encode(JSON.stringify(await this.extras())); body.push({ name: "extras.json", data: extras, size: extras.length });
    let books = 0; let bookIndex: Uint8Array | null = null;
    try {
      const B = await import("../reader/books"); const infos = await B.listBooks(); const index: unknown[] = [];
      for (const info of infos) { const b = await B.getBook(info.id); if (!b?.blob || !safeName(info.id)) continue; index.push(info); body.push({ name: "books/" + info.id, data: b.blob, size: b.blob.size }); books++; }
      if (index.length) bookIndex = enc.encode(JSON.stringify(index)); // into every part (below), so a part that holds books can put them back by itself
    } catch { /* no shelf on this device (or the browser keeps it closed): the rest is still a whole backup */ }
    const skipped: string[] = []; const media = [...this.media].filter(([n]) => { if (safeName(n)) return true; skipped.push("m/" + n.slice(0, 80)); return false; }); // (a name no zip can carry safely is reported, not dropped in silence)
    for (const [n, b] of media) body.push({ name: "m/" + n, data: b, size: b.size });
    const counts = { notes: this.notes.size, cards: this.cards.size, reviews: this.reviews.length, media: media.length, books };
    const base = { app: "yuzu" as const, kind: "backup" as const, contract: EVERYTHING_CONTRACT, appVersion: typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev", format: DATA_FORMAT, at: Date.now(), device: this.settings.deviceName || "", counts,
      files: { collection: "collection.json", extras: "extras.json", media: "m/", books: "books/" }, restore: "Yuzu > Settings > Sync & backups > Backups and data > Restore backup" };
    const groups = planParts(body, 4096 + (bookIndex?.length ?? 0), bookIndex ? 4 : 3, limits?.bytes, limits?.files); // (the limits are only ever passed by the tests)
    const stampDate = ((d) => `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`)(new Date());
    const total = body.length; let done = 0; const out: { name: string; blob: Blob; size: number }[] = [];
    const reread = async (zipName: string) => { if (!zipName.startsWith("m/")) return null; const name = zipName.slice(2); const row = await db.getOne<{ name: string; blob: Blob }>("media", name); if (row?.blob) this.media.set(name, row.blob); return row?.blob; };
    for (let g = 0; g < groups.length; g++) {
      const manifest: EverythingManifest = { ...base, part: g + 1, parts: groups.length };
      const mark = enc.encode(JSON.stringify({ yuzu_media: 1, files: groups[g].filter((e) => e.name.startsWith("m/")).length, at: base.at }));
      const head = [{ name: EVERYTHING_MANIFEST, data: enc.encode(JSON.stringify(manifest, null, 1)) }, { name: "README.txt", data: enc.encode(readmeText(manifest)) }, { name: YUZU_MEDIA_MARK, data: mark }, ...(bookIndex ? [{ name: "books/index.json", data: bookIndex }] : [])];
      const blob = await writeZip([...head, ...groups[g]], { reread, skipped, onFile: (i) => { if (i > head.length && ++done % 100 === 0) onProgress?.(`Packing ${done.toLocaleString()} of ${total.toLocaleString()} files${groups.length > 1 ? ` · part ${g + 1} of ${groups.length}` : ""}`, 0.3 + 0.7 * (done / total)); } });
      out.push({ name: `yuzu-everything-${stampDate}${groups.length > 1 ? `-part-${g + 1}` : ""}.zip`, blob, size: blob.size });
    }
    return { files: out, skipped, manifest: { ...base, part: 1, parts: groups.length } };
  }
  /** What a "yuzu-everything" file says it holds, for the question before restoring. Throws when it isn't one. */
  async describeEverything(file: Blob, inflateRaw: Inflate): Promise<EverythingManifest & { has: { collection: boolean; media: number; books: number } }> {
    let list; const zip = new ZipFile(file, inflateRaw); try { list = await zip.list(); } catch { throw new Error("This is not a Yuzu backup file"); }
    const m = list.find((e) => e.name === EVERYTHING_MANIFEST); if (!m) throw new Error(list.some((e) => e.name === YUZU_MEDIA_MARK) ? "This is a Yuzu media file (pictures and sounds only). Add it in Settings, Media." : "This is not a Yuzu backup file");
    const man = parseManifest(new TextDecoder().decode(await zip.read(m)));
    return { ...man, has: { collection: list.some((e) => e.name === man.files.collection), media: list.filter((e) => e.name.startsWith(man.files.media) && e.name.length > man.files.media.length).length, books: list.filter((e) => e.name.startsWith(man.files.books) && !e.name.endsWith("/index.json")).length } };
  }
  /**
   * Put a "yuzu-everything" file (or one part of it) back. Cards, reviews and settings merge as with "Restore backup" (the later
   * change wins, nothing here is deleted); pictures, sounds and books this device lacks are added; on a device with no cards yet
   * the look and sound settings come back too. Stopping part-way keeps what was stored; running it again goes on.
   */
  async restoreEverything(file: Blob, inflateRaw: Inflate, onProgress?: (msg: string, frac?: number) => void) {
    await this.mediaReady;
    const man = await this.describeEverything(file, inflateRaw); const zip = new ZipFile(file, inflateRaw); const list = await zip.list(); const byName = new Map(list.map((e) => [e.name, e]));
    const dec = new TextDecoder(); const fresh = this.notes.size === 0 && this.reviews.length === 0;
    const res = { notes: 0, cards: 0, reviews: 0, settings: 0, media: 0, mediaAlready: 0, mediaFailed: 0, books: 0, booksAlready: 0, booksFailed: 0, extras: 0, look: false, part: man.part, parts: man.parts };
    const col = byName.get(man.files.collection);
    if (col) {
      onProgress?.("Reading your cards and history", 0.02);
      let data: any; try { data = JSON.parse(dec.decode(await zip.read(col))); } catch { throw new Error("The cards in this backup can't be read (collection.json is damaged)"); }
      const r = await this.restore(data, (m, f) => onProgress?.(m, 0.05 + f * 0.25)); res.notes = r.notes; res.cards = r.cards; res.reviews = r.reviews; res.settings = r.settings;
    }
    // The small things. The look and sound of the device the backup came from: only where this Yuzu was empty (a device in use keeps its own).
    const ex = byName.get(man.files.extras);
    if (ex) {
      let x: any = null; try { x = JSON.parse(dec.decode(await zip.read(ex))); } catch { /* the extras are small things: the restore goes on without them */ }
      if (x && typeof x === "object" && x.app === "yuzu") { res.extras = await this.restoreExtras(x, fresh); res.look = fresh && !!x.device; }
    }
    // Books: only ones this shelf lacks.
    const bix = byName.get(man.files.books + "index.json");
    if (bix) {
      try {
        const B = await import("../reader/books"); const have = new Set((await B.listBooks()).map((b) => b.id));
        const index = JSON.parse(dec.decode(await zip.read(bix))); let i = 0;
        for (const info of Array.isArray(index) ? index : []) {
          if (!info || typeof info.id !== "string" || !safeName(info.id) || typeof info.name !== "string" || typeof info.kind !== "string" || !Object.hasOwn(B.BOOK_MIME, info.kind)) continue;
          if (have.has(info.id)) { res.booksAlready++; continue; }
          const e = byName.get(man.files.books + info.id); if (!e) continue;
          onProgress?.(`Putting back the books (${++i})`, 0.32);
          try {
            const bytes = await zip.read(e);
            await B.putBook({ id: info.id, name: info.name.slice(0, 300), title: String(info.title ?? info.name).slice(0, 300), kind: info.kind, size: bytes.length, added: Number(info.added) || Date.now(), opened: Number(info.opened) || 0, blob: new Blob([bytes as BlobPart], { type: B.BOOK_MIME[info.kind as keyof typeof B.BOOK_MIME] }) });
            res.books++;
          } catch { res.booksFailed++; } // (storage full, a damaged entry): said in the result, the rest goes on
        }
      } catch (e: any) { if (e?.fatal) throw e; /* the shelf could not be opened here: cards and media still come back */ }
    }
    // Pictures and sounds: every file the backup holds that this device lacks, saved in batches and read back once.
    const want = list.filter((e) => e.name.startsWith(man.files.media) && e.name.length > man.files.media.length);
    const batch: { name: string; blob: Blob }[] = []; let seen = 0;
    const flush = async () => {
      if (!batch.length) return; const items = batch.splice(0);
      try { await db.putMany("media", items); }
      catch (e: any) { const why = `${e?.name ?? "Error"}${e?.message ? ": " + e.message : ""}`; throw Object.assign(new Error(`The browser refused to save more pictures and sounds (${why}). What was restored before this is kept; free some space and restore the same file again to go on.`), { fatal: true, cause: e }); }
      for (const { name } of items) {
        try { const row = await db.getOne<{ name: string; blob: Blob }>("media", name); if (row?.blob) { await row.blob.arrayBuffer(); this.media.set(name, row.blob); res.media++; continue; } } catch { /* not readable */ }
        res.mediaFailed++; try { await db.deleteMany("media", [name]); } catch { /* best effort */ }
      }
    };
    if (want.length) { try { await navigator.storage?.persist?.(); } catch { /* best effort */ } }
    try {
      for (const e of want) {
        seen++; const name = safeName(e.name.slice(man.files.media.length)); if (!name) { res.mediaFailed++; continue; }
        if (this.media.has(name)) { res.mediaAlready++; continue; }
        let bytes: Uint8Array; try { bytes = await zip.read(e); } catch { res.mediaFailed++; continue; }
        batch.push({ name, blob: new Blob([bytes as BlobPart], { type: IMG.test(name) ? sniffImage(bytes) ?? mimeFor(name) : mimeFor(name) }) });
        if (batch.length >= 40) { await flush(); onProgress?.(`Putting back pictures and sounds: ${seen.toLocaleString()} of ${want.length.toLocaleString()}`, 0.35 + 0.65 * (seen / want.length)); }
      }
      await flush();
    } finally { this.dropMediaUrls(); this.bump(); }
    onProgress?.("Done", 1);
    return res;
  }
  /** The small things of a backup. They merge: what this device has stays, what it lacks is added. */
  private async restoreExtras(x: any, fresh: boolean): Promise<number> {
    let n = 0; const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []); const str = (v: unknown, max = 400) => typeof v === "string" && v.length <= max;
    const packs = arr(x.packLog).filter((e) => e && str(e.id) && str(e.name) && Number.isFinite(e.at) && Array.isArray(e.noteIds) && e.noteIds.every((i: unknown) => str(i, 200)) && !this.packLog.some((p) => p.id === e.id));
    if (packs.length) { // this device's own entries all stay; the backup's fill what room is left (the log holds 50)
      const room = Math.max(0, 50 - this.packLog.length); const add = packs.map((e) => ({ id: e.id, name: e.name, at: e.at, noteIds: e.noteIds })).sort((a, b) => b.at - a.at).slice(0, room);
      if (add.length) { this.packLog = [...this.packLog, ...add].sort((a, b) => b.at - a.at); await db.setMeta("packLog", this.packLog); n += add.length; }
    }
    const caps = arr(x.captures).filter((c) => c && str(c.id) && Number.isFinite(c.at) && typeof c.text === "string" && typeof c.source === "string" && (c.image === undefined || typeof c.image === "string") && !this.captures.some((k) => k.id === c.id));
    if (caps.length) { this.captures = [...this.captures, ...caps.map((c) => ({ id: c.id, at: c.at, text: c.text, ...(c.image ? { image: c.image } : {}), source: c.source, sent: !!c.sent }))].sort((a, b) => b.at - a.at); await db.setMeta("captures", this.captures); n += caps.length; }
    const pairs = arr(x.dismissedPairs).filter((p) => str(p) && !this.dismissedPairs.has(p));
    if (pairs.length) { for (const p of pairs) this.dismissedPairs.add(p); await db.setMeta("dismissedPairs", [...this.dismissedPairs]); n += pairs.length; }
    // weekly reviews: each through the same reader as one that arrives from Drive (a damaged one must not reach Today), newest first, 26 kept
    const weeks: LoopReview[] = []; for (const r of arr(x.loopReviews)) { let v: LoopReview | null = null; try { v = parseReview(JSON.stringify(r)); } catch { v = null; } if (v && !this.loopReviews.some((k) => k.week.start === v!.week.start) && !weeks.some((k) => k.week.start === v!.week.start)) weeks.push(typeof r.rank === "number" ? ({ ...v, rank: r.rank } as LoopReview) : v); }
    if (weeks.length) { this.loopReviews = [...this.loopReviews, ...weeks].sort((a, b) => (a.week.start < b.week.start ? 1 : -1)).slice(0, 26); await db.setMeta("loopReviews", this.loopReviews); n += weeks.length; }
    // The reader's places, highlights and saved words: added where this device has none for that book or word.
    try {
      const { loadLocal, saveLocal } = await import("../reader/books"); const cur = loadLocal(); const r = x.reader && typeof x.reader === "object" ? x.reader : null;
      if (r) {
        const key = "yuzu-reader"; const before = localStorage.getItem(key);
        try {
          localStorage.setItem(key, JSON.stringify(r)); const theirs = loadLocal(); // through the reader's own cleaner: only shapes it can use
          if (before === null) localStorage.removeItem(key); else localStorage.setItem(key, before);
          const places = { ...cur.places }; for (const [id, p] of Object.entries(theirs.places)) if (!places[id] || places[id].at < p.at) { places[id] = p; n++; }
          const marks = { ...cur.marks }; for (const [id, list] of Object.entries(theirs.marks)) { const mine = marks[id] ?? []; const add = list.filter((m) => !mine.some((k) => k.id === m.id) && !((cur.gone[id + "|" + m.id] ?? 0) >= m.at)); if (add.length) { marks[id] = [...mine, ...add]; n += add.length; } }
          const words = [...cur.words]; for (const w of theirs.words) if (!words.some((k) => k.w === w.w) && !((cur.gone["w|" + w.w] ?? 0) >= w.at)) { words.push(w); n++; }
          saveLocal({ places, marks, words, ...(fresh ? { prefs: theirs.prefs } : {}) });
        } catch { if (before === null) localStorage.removeItem(key); else localStorage.setItem(key, before); }
      }
    } catch { /* no storage here */ }
    if (fresh) {
      if (x.reminders && typeof x.reminders === "object" && typeof x.reminders.at === "string" && /^\d\d:\d\d$/.test(x.reminders.at)) { this.reminders = { ...this.reminders, at: x.reminders.at, skipLight: !!x.reminders.skipLight }; await db.setMeta("reminders", this.reminders); } // the time comes back; switching reminders on stays a press on this device (it asks the browser)
      if (x.device && typeof x.device === "object") {
        const patch: Record<string, unknown> = {}; const FLAGS = ["nightCards", "swipe", "typeAnswers", "sfx", "autoplay"];
        for (const k of DEVICE_ONLY_SETTINGS) { if (k === "sync" || k === "deviceName" || k === "mediaDownload" || !Object.hasOwn(x.device, k)) continue; const v = x.device[k]; if (FLAGS.includes(k) ? typeof v === "boolean" : typeof v === typeof (DEFAULT_SETTINGS as any)[k] && (typeof v !== "string" || v.length <= 60)) patch[k] = v; }
        if (Object.keys(patch).length) { await this.saveSettings(patch as Partial<Settings>); n++; } // through the settings cleaner; device-only, so nothing to sync
      }
    }
    this.bump(); return n;
  }

  /** Full backup as a plain object (token excluded). */
  backup() {
    const { sync, ...settings } = this.settings;
    return { app: "yuzu", version: 1, format: DATA_FORMAT, at: Date.now(), settings: { ...settings, sync: { ...sync, token: "" } }, notetypes: [...this.notetypes.values()], notes: [...this.notes.values()], cards: [...this.cards.values()], reviews: this.reviews, tombstones: this.tombstones, hooks: this.hooks, improve: this.improve, mastery: this.mastery };
  }
  /** The backup as a file, written a few thousand records at a time with pauses (one JSON.stringify of 146k cards froze a
   *  tablet for 8 s). Same bytes as JSON.stringify(backup()). */
  async backupBlob(quick = false, onProgress?: (frac: number) => void): Promise<Blob> { return jsonBlob(quick ? this.quickBackup() : this.backup(), onProgress); }
  /** Small backup: everything irreplaceable (reviews, settings, personal notes, scheduling), without the card text that the repository or Anki can restore. */
  quickBackup() {
    const { sync, ...settings } = this.settings;
    return { app: "yuzu", version: 1, format: DATA_FORMAT, quick: true, at: Date.now(), settings: { ...settings, sync: { ...sync, token: "" } }, cards: [...this.cards.values()].filter((c) => c.reps > 0 || c.suspended || c.flag), reviews: this.reviews, tombstones: this.tombstones, hooks: this.hooks, improve: this.improve, mastery: this.mastery };
  }
  /** What a backup file holds, for the question before restoring it. Throws when it isn't a Yuzu backup. */
  describeBackupFile(data: any): { at: number; quick: boolean; notes: number; cards: number; reviews: number; settings: boolean } {
    if (!data || typeof data !== "object" || data.app !== "yuzu") throw new Error("This is not a Yuzu backup file");
    if (isNewerFormat(data)) throw new Error(NEWER_BACKUP); // 2.4: a newer Yuzu's backup is not read by an older one (it would put back defaults where it met what it does not know)
    const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    return { at: Number(data.at) || 0, quick: !!data.quick, notes: len(data.notes), cards: len(data.cards), reviews: len(data.reviews), settings: !!data.settings && typeof data.settings === "object" };
  }
  /**
   * Merge a backup file into this device. Records merge (the later change wins); the backup's synced settings replace these,
   * checked and stamped as a change made now (so the next sync carries them); this device's own settings (name, where it syncs,
   * look and sound) stay as they are; note types come in only where this device lacks them.
   */
  async restore(data: any, onProgress?: (m: string, f: number) => void) {
    this.describeBackupFile(data);
    const nts = (Array.isArray(data.notetypes) ? data.notetypes : []).filter((nt: Notetype) => nt?.id && !this.notetypes.has(nt.id)); for (const nt of nts) this.notetypes.set(nt.id, nt);
    if (data.tombstones) {
      this.tombstones = mergeTombstones(this.tombstones, data.tombstones); await db.setMeta("tombstones", this.tombstones);
      const { dn, dc, keptN, keptC } = this.takePulledDeletions(data.tombstones);
      if (keptN.length || keptC.length) await db.putAtomic({ notes: keptN, cards: keptC });
      const dr = this.reviews.filter((r) => "r:" + r.id in data.tombstones).map((r) => r.id);
      if (dr.length) { const set = new Set(dr); this.reviews = this.reviews.filter((r) => !set.has(r.id)); await db.deleteMany("reviews", dr); }
      if (dn.length) await db.deleteMany("notes", dn); if (dc.length) { await db.deleteMany("cards", dc); this.dropUndo(new Set(dc)); }
    }
    if (data.improve) { const m = mergeStamped(this.improve, data.improve as typeof this.improve); this.improve = m.merged; await db.setMeta("improve", m.merged); }
    if (data.mastery) { const ids = new Set(this.mastery.log.map((e) => e.id)); this.mastery = { ...data.mastery, ...this.mastery, log: [...this.mastery.log, ...(data.mastery.log ?? []).filter((e: any) => !ids.has(e.id))], kept: { ...(data.mastery.kept ?? {}), ...this.mastery.kept } }; await db.setMeta("mastery", this.mastery); }
    if (data.hooks) { const m = mergeStamped(this.hooks, data.hooks as typeof this.hooks); this.hooks = m.merged; await db.setMeta("hooks", m.merged); }
    if (Array.isArray(data.notes)) data.notes = data.notes.map((x: Note) => cleanNote(x).note); if (Array.isArray(data.cards)) data.cards = data.cards.map((x: Card) => cleanCardSource(x)); // wrongly typed values must not reach the screens
    const changedN: Note[] = [], changedC: Card[] = [], revived: string[] = []; const n = mergeNotes(this.notes, data.notes ?? [], this.tombstones, { changed: changedN, revived });
    // (a quick backup carries no notes: its cards are taken as they are and meet their notes when the decks are imported)
    let c = mergeCards(this.cards, data.cards ?? [], this.tombstones, { notes: Array.isArray(data.notes) ? this.notes : undefined, changed: changedC });
    for (const id of revived) { for (const x of this.pulledAway.get(id) ?? []) { if ((this.tombstones["c:" + x.id] ?? -1) >= (x.mod ?? x.lastReview)) continue; const cur = this.cards.get(x.id); const m = cur ? mergeCard(cur, x) : x; if (m !== cur && this.notes.has(x.nid)) { this.cards.set(x.id, m); changedC.push(m); c++; } } this.pulledAway.delete(id); }
    const known = new Set(this.reviews.map((r) => r.id));
    const m = mergeReviews(this.reviews, data.reviews ?? [], this.tombstones); this.reviews = m.list; // 2.1: a review that was undone stays undone
    onProgress?.("Saving", 0.3);
    if (nts.length) await db.putMany("notetypes", nts);
    await db.putMany("notes", changedN, 1000);
    await db.putMany("cards", changedC, 2000);
    await db.putMany("reviews", (data.reviews ?? []).filter((r: Review) => !known.has(r.id) && !("r:" + r.id in this.tombstones)), 5000);
    let settings = 0;
    if (data.settings && typeof data.settings === "object") {
      // 2.1: settings merge the way cards do (the later change of each setting wins). They used to be replaced by the file's, which
      // wiped newer story flags, deck options (Play in order), explanations and "No limits" when an older backup was merged in.
      const before = JSON.stringify(this.settings); const merged = mergeSettings(this.settings, data.settings as any);
      if (merged.changed.length) {
        const next = sanitizeSettings(merged.settings, DEFAULT_SETTINGS); next.scheduler = { ...next.scheduler, w: toFsrs6(next.scheduler.w) };
        this.settings = next; setActiveWeights(this.settings.scheduler.w); await this.persist("saving settings", db.setMeta("settings", this.settings));
      }
      if (JSON.stringify(this.settings) !== before) settings = 1;
    }
    this.rota = this.settings.google?.rota ?? {}; this.rebuildShiftWeights(); this.treeCache.clear(); this.dueByDay = null;
    this.bump(); this.touch();
    return { notes: n, cards: c, reviews: m.added, settings };
  }

  /** `was` (2.14.3): the fields and tags as the editor first showed them. With it only what was changed in the editor is written,
   *  so an edit another device made meanwhile to another field or tag stays; an edit of the same field that this save replaces is kept under Replaced edits. */
  async updateNote(noteId: string, fields: string[], userTags: string[], was?: { fields: string[]; tags?: string[] }) {
    const n = this.notes.get(noteId); if (!n) return;
    const lost: NoteConflict[] = [];
    if (was && was.fields.length === n.fields.length && fields.length === n.fields.length) {
      const at = Date.now();
      fields = fields.map((f, i) => { if (f === was.fields[i]) return n.fields[i]; if (n.fields[i] !== was.fields[i] && n.fields[i] !== f) lost.push({ nid: n.id, field: i, kept: f, lost: n.fields[i], lostOn: "another device", keptOn: "this device", at, seen: at }); return f; });
      if (was.tags) { const before = new Set(was.tags), now = new Set(userTags); const cur = n.tags.filter((t) => !t.startsWith("auto::")); userTags = [...cur.filter((t) => !before.has(t) || now.has(t)), ...userTags.filter((t) => !before.has(t) && !cur.includes(t))]; }
    }
    const auto = n.tags.filter((t) => t.startsWith("auto::"));
    const t = stamp(); const fieldsChanged = fields.join("\x1f") !== n.fields.join("\x1f");
    // 2.1: the first hand edit remembers what the text was before it, so importing the same pack again leaves the edit alone (pack.ts).
    const next = stampNote(n, { ...n, fields, tags: [...new Set([...userTags, ...auto])], modified: t, ...(fieldsChanged ? { edited: t, ...(n.editBase === undefined ? { editBase: fieldsBase(n.fields) } : {}) } : {}) }, t);
    this.notes.set(noteId, next); await this.persist("editing the card", db.putOne("notes", next)); this.bump(); this.touch();
    if (lost.length) await this.keepConflicts(lost);
  }
  /** After editing a cloze note: a new gap number gets its own new card (a removed one keeps its card and history). */
  async addClozeCards(noteId: string): Promise<number> {
    const n = this.notes.get(noteId); const nt = n && this.notetypeFor(n); if (!n || nt?.kind !== "cloze") return 0;
    const have = this.cardsOfNote(noteId); if (!have.length) return 0; const ords = new Set(have.map((c) => c.ord));
    const want = clozeNumbers(n.fields.join(" ")).map((x) => x - 1);
    const now = stamp(); const out: Card[] = [];
    for (const ord of want) { if (ords.has(ord)) continue; let id = `${noteId}-${ord}`; while (this.cards.has(id)) id += "x";
      out.push({ ...have[0], id, nid: noteId, ord, state: "new", suspended: false, flag: 0, due: now, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: now, mod: now }); }
    if (!out.length) return 0;
    for (const c of out) this.cards.set(c.id, c);
    await this.persist("adding the new gaps", db.putMany("cards", out)); this.bump(); this.touch();
    return out.length;
  }

  async setSuspended(cardId: string, suspended: boolean) {
    const c = this.cards.get(cardId); if (!c) return;
    const t = stamp(); const next = stampCard(c, { ...c, suspended }, t, ["u"]); this.cards.set(cardId, next); await this.persist("suspending the card", db.putOne("cards", next)); this.bump(); this.touch();
  }
  async setFlag(cardId: string, flag: number) {
    const c = this.cards.get(cardId); if (!c) return;
    const t = stamp(); const next = stampCard(c, { ...c, flag }, t, ["u"]); this.cards.set(cardId, next); await this.persist("flagging the card", db.putOne("cards", next)); this.bump(); this.touch();
  }

  stats(now = Date.now()): Stats {
    const { reviews: today } = this.reviewedToday(now);
    // Streak: consecutive local days (ending today or yesterday) with at least one review. Days start at `rollover`.
    const dayOf = (ts: number) => studyDay(ts, this.settings.rollover); // (2.4: the helper the heat map uses too, so the two agree in any time zone)
    const days = new Set<number>();
    for (const r of this.reviews) days.add(dayOf(r.ts));
    let streak = 0; let d = dayOf(now);
    if (!days.has(d)) d--; // today isn't over yet
    // Rest days: up to `restDays` missed days per 7 don't break the streak (shift weeks happen).
    const rests: number[] = [];
    while (true) {
      if (days.has(d)) { streak++; d--; continue; }
      const recent = rests.filter((r) => r - d < 7).length;
      if (days.size && recent < this.settings.restDays && streak > 0) { rests.push(d); d--; continue; }
      break;
    }
    return { today, goal: this.settings.dailyGoal, streak };
  }

  /**
   * Recap for a period (a month or a year): totals, insights and a persona, all from real reviews.
   * Shown in Progress and offered on Today in the first days of a month.
   */
  recap(from: number, to: number) {
    const rs = this.reviews.filter((r) => r.ts >= from && r.ts < to);
    const dayOf = (ts: number) => this.dayIndex(ts);
    const days = new Map<number, number>(); const hours = new Array(24).fill(0); const bySys = new Map<string, { n: number; rv: number; ok: number }>();
    let ms = 0, rv = 0, ok = 0, fresh = 0, matured = 0; const lapsesBy = new Map<string, number>();
    const sysOf = (cid: string) => { const c = this.cards.get(cid); const n = c && this.notes.get(c.nid); return n?.tags.find((t) => t.startsWith("auto::System::"))?.slice(14) ?? (c ? c.source.split("::")[0] : "Other"); };
    for (const r of rs) {
      days.set(dayOf(r.ts), (days.get(dayOf(r.ts)) ?? 0) + 1); hours[new Date(r.ts).getHours()]++; ms += Math.min(r.durationMs || 0, 120000);
      if (r.state === "new") fresh++;
      if (r.state === "review") { rv++; if (r.rating > 1) ok++; else lapsesBy.set(r.cid, (lapsesBy.get(r.cid) ?? 0) + 1); }
      if (r.state === "review" && r.rating > 1 && r.scheduledDays >= 21 && (r.elapsedDays ?? 0) < 21) matured++;
      const sy = sysOf(r.cid); const e = bySys.get(sy) ?? bySys.set(sy, { n: 0, rv: 0, ok: 0 }).get(sy)!; e.n++; if (r.state === "review") { e.rv++; if (r.rating > 1) e.ok++; } // recall: learned cards only, like the headline figure
    }
    // Study days so far in the period, today included, counted with the same rollover as daysStudied ("13 of 13", never "13 of 12").
    const spanDays = Math.max(1, dayOf(Math.min(to, Date.now()) - 1) - dayOf(from) + 1);
    const best = [...days].sort((a, b) => b[1] - a[1])[0];
    let streak = 0, run = 0; const keys = [...days.keys()].sort((a, b) => a - b); for (let i = 0; i < keys.length; i++) { run = i && keys[i] === keys[i - 1] + 1 ? run + 1 : 1; streak = Math.max(streak, run); }
    const topSys = [...bySys].filter(([k]) => k !== "Other").sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([name, e]) => ({ name, n: e.n, recall: e.rv ? e.ok / e.rv : null }));
    const nemesisId = [...lapsesBy].sort((a, b) => b[1] - a[1])[0]; const nem = nemesisId && this.cards.get(nemesisId[0]); const nemNote = nem && this.notes.get(nem.nid); const nemText = nem ? this.cardText(nem).front : "";
    const night = hours.slice(22).concat(hours.slice(0, 5)).reduce((a, b) => a + b, 0), morning = hours.slice(5, 10).reduce((a, b) => a + b, 0);
    const retired = this.mastery.log.filter((e) => e.at >= from && e.at < to).length;
    const recall = rv ? ok / rv : null; const minutes = Math.round(ms / 60000);
    // Persona: the most distinctive thing about this period.
    const personas: [boolean, string, string][] = [
      [rs.length > 0 && night / rs.length > 0.4, "The Night-Shift Scholar", "Most of your reviews happened between 22:00 and 05:00. Cards don't care what time it is — and neither do you."],
      [rs.length > 0 && morning / rs.length > 0.45, "The Dawn Reviewer", "Most of your reviews came before 10:00. Memory loves a fresh morning."],
      [days.size / spanDays >= 0.85 && spanDays >= 7, "The Metronome", `You studied on ${days.size} of ${spanDays} days. Spaced repetition rewards exactly this.`],
      [recall !== null && recall >= 0.92 && rv >= 100, "The Surgeon", `${Math.round((recall ?? 0) * 100)}% of learned cards recalled when they came back. Precise.`],
      [retired >= 20, "The Graduate", `${retired} cards retired as mastered — known for years.`],
      [fresh >= 300, "The Explorer", `${fresh.toLocaleString()} new cards started. A lot of new ground.`],
      [best && best[1] >= 400, "The Marathoner", `${best?.[1].toLocaleString()} reviews in a single day.`],
      [true, "The Steady Climber", "Review by review, the curve bends your way."],
    ];
    const [, persona, personaWhy] = personas.find((p) => p[0])!;
    let masteredNow = 0; const tNow = Date.now(); for (const c of this.cards.values()) if (!c.suspended && c.state === "review") { const m = this.masteryOf(c, tNow); if (m === "mastered" || m === "durable") masteredNow++; }
    return {
      reviews: rs.length, minutes, daysStudied: days.size, spanDays, recall, fresh, matured, retired, longestRun: streak,
      bestDay: best ? { day: (best[0] + 0.5) * DAY, n: best[1] } : null, topSys, peakHour: hours.indexOf(Math.max(...hours)),
      nemesis: nemNote ? { title: nemText.length > 120 ? nemText.slice(0, 119).trimEnd() + "…" : nemText || "(a picture card)", nid: nemNote.id, misses: nemesisId![1] } : null,
      knowledge: this.knowledgeNow().known, masteredNow, persona, personaWhy,
    };
  }

  /** Cards rated Again today (unique), oldest first: a short re-drill before bed is one of the cheapest wins in spaced repetition. */
  missedToday(now = Date.now()): Card[] {
    const start = this.dayStart(now); const seen = new Set<string>(); const out: Card[] = [];
    for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts >= start; i--) { const r = this.reviews[i]; if (r.rating !== 1 || seen.has(r.cid)) continue; seen.add(r.cid); const c = this.cards.get(r.cid); if (c && !c.suspended) out.push(c); }
    return out.reverse();
  }
  /** The system with the lowest recall over the last 7 days (at least 10 review-state reviews), for a targeted session. */
  /**
   * What to learn next, like a teacher would say it: finish the system you have started before opening another, and when
   * nothing is half-done, start the biggest one left. Returns null when every system has been started or is nearly done.
   */
  learnNext(now = Date.now()): { name: string; seen: number; total: number; started: boolean } | null {
    let best: { name: string; seen: number; total: number; started: boolean; score: number } | null = null;
    for (const [name, m] of this.masteryBySystem(now)) {
      if (m.total < 20 || m.unseen < 10) continue; const seen = m.total - m.unseen; const started = seen >= 10 && seen < m.total * 0.9;
      const score = (started ? 2 : 1) * (started ? seen / m.total : m.total / 10000); // half-done first (the more done, the sooner finished), else the biggest
      if (!best || score > best.score) best = { name, seen, total: m.total, started, score };
    }
    return best ? { name: best.name, seen: best.seen, total: best.total, started: best.started } : null;
  }
  weakestSystem(now = Date.now()): { name: string; retention: number; n: number } | null {
    const by = new Map<string, { ok: number; n: number }>();
    for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts >= now - 7 * DAY; i--) {
      const r = this.reviews[i]; if (r.state !== "review") continue;
      const n = this.notes.get(this.cards.get(r.cid)?.nid ?? ""); if (!n) continue;
      for (const t of n.tags) if (t.startsWith("auto::System::")) { const e = by.get(t.slice(14)) ?? by.set(t.slice(14), { ok: 0, n: 0 }).get(t.slice(14))!; e.n++; if (r.rating > 1) e.ok++; }
    }
    let best: { name: string; retention: number; n: number } | null = null;
    for (const [name, e] of by) if (e.n >= 10) { const ret = e.ok / e.n; if (!best || ret < best.retention) best = { name, retention: ret, n: e.n }; }
    return best && best.retention < 0.85 ? best : null;
  }

  private titles = new WeakMap<Note, string>();
  /** Lowercased title + tags of a note, cached per note object (a changed note is a new object, so no invalidation needed). */
  searchText(n: Note): string {
    let t = this.titles.get(n);
    if (t === undefined) { t = (noteTitle(n) + " " + n.tags.join(" ")).toLowerCase(); this.titles.set(n, t); }
    return t;
  }
  // ---- Library search (WP16): all fields, stripped, ranked; the index is built in slices and never blocks typing ----
  private searchDocs = new WeakMap<Note, string>();
  /** The note's searchable text (see lib/search.ts), cached per note object. */
  searchDoc(n: Note): string { let d = this.searchDocs.get(n); if (d === undefined) { d = buildSearchDoc(n); this.searchDocs.set(n, d); } return d; }
  private sIndex: { sv: number; ids: string[]; docs: string[] } | null = null;
  private sIndexJob: Promise<{ sv: number; ids: string[]; docs: string[] }> | null = null;
  /** Every note's text in parallel arrays, per structureVersion; built (or refreshed from the per-note cache) in ~8 ms slices. */
  searchIndex(): Promise<{ sv: number; ids: string[]; docs: string[] }> {
    if (this.sIndex && this.sIndex.sv === this.structureVersion) return Promise.resolve(this.sIndex);
    if (this.sIndexJob) return this.sIndexJob;
    const job = (async () => {
      for (;;) {
        const sv = this.structureVersion; const ids: string[] = [], docs: string[] = []; let t = performance.now(), n = 0;
        for (const note of this.notes.values()) {
          ids.push(note.id); docs.push(this.searchDoc(note));
          if ((++n & 255) === 0 && performance.now() - t > 8) { await slice(); t = performance.now(); if (this.structureVersion !== sv) break; }
        }
        if (this.structureVersion === sv) { this.sIndex = { sv, ids, docs }; return this.sIndex; }
      }
    })();
    this.sIndexJob = job; job.finally(() => { if (this.sIndexJob === job) this.sIndexJob = null; }).catch(() => {});
    return job;
  }
  private lastSearch: { sv: number; key: string; phrase: string; hits: Int32Array } | null = null;
  /** Notes matching a query → their rank (lib/search.ts scoreDoc), or null when cancelled. Runs in slices so a keystroke is never
   *  blocked; when the query only extends the previous one ("pneu" → "pneum"), only the previous hits are looked at again. */
  async searchNotes(query: string, cancel?: { cancelled: boolean }): Promise<Map<string, number> | null> {
    const q = parseQuery(query); const out = new Map<string, number>(); if (!q) return out;
    const ix = await this.searchIndex(); if (cancel?.cancelled) return null;
    const prev = this.lastSearch; const narrow = prev && prev.sv === ix.sv && prev.key === q.key && q.phrase.startsWith(prev.phrase) ? prev.hits : null;
    const n = narrow ? narrow.length : ix.docs.length; const hits: number[] = []; let t = performance.now();
    for (let k = 0; k < n; k++) {
      const i = narrow ? narrow[k] : k; const hn = q.housekeeping ? this.notes.get(ix.ids[i]) : undefined; const sc = scoreDoc(ix.docs[i], q, hn ? housekeepingText(hn) : undefined);
      if (sc > 0) { hits.push(i); out.set(ix.ids[i], sc); }
      if ((k & 511) === 511 && performance.now() - t > 8) { await slice(); if (cancel?.cancelled) return null; t = performance.now(); }
    }
    if (ix === this.sIndex) this.lastSearch = { sv: ix.sv, key: q.key, phrase: q.phrase, hits: Int32Array.from(hits) };
    return out;
  }
  noteFor(card: Card): Note | undefined { return this.notes.get(card.nid); }
  notetypeFor(note: Note): Notetype | undefined { return this.notetypes.get(note.ntid); }
  stateCounts(): Record<CardState | "suspended", number> {
    const out = { new: 0, learning: 0, review: 0, relearning: 0, suspended: 0 };
    for (const c of this.cards.values()) { if (c.suspended) out.suspended++; else out[c.state]++; }
    return out;
  }
}

// Imports, restores and adding media must finish: while one runs, an update or another tab taking over waits (2.0.2).
for (const k of ["applyImport", "importPackDetailed", "importCuration", "restoreBackup", "addMediaFrom", "restore"] as const) {
  const f = (Store.prototype as any)[k] as (...a: unknown[]) => Promise<unknown>;
  (Store.prototype as any)[k] = function (this: Store, ...a: unknown[]) { return holdReloads(() => f.apply(this, a)); };
}
export const store = new Store();

/** Replace `re` in the text of an HTML field, never inside a tag (<img src=…>, <span class=…>), nor in [sound:…] or a
 *  cloze's {{c1:: marker. `repl` null counts only. */
export function replaceText(html: string, re: RegExp, repl: string | null): { text: string; count: number } {
  let count = 0;
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const fill = (m: any[], decoded = false) => { const groups = m.slice(1, -2); return repl!.replace(/\$(\d)/g, (_, d) => { const g = String(groups[Number(d) - 1] ?? ""); return decoded ? esc(g) : g; }); };
  const text = html.split(/(<[^>]*>|\[sound:[^\]]*\]|\{\{c\d+(?:,c?\d+)*::|::[^}]*\}\}|\}\})/g).map((part, i) => {
    if (i % 2 === 1) return part; // a tag or marker
    if (!part.includes("&")) return part.replace(re, (...m) => { count++; return repl === null ? m[0] : fill(m); });
    // 2.1: a character written as an HTML entity (&amp; &nbsp; &auml; &#228;) is one character of the text. Looking for "amp" or
    // "nbsp" used to cut such entities in two ("&;"), and looking for "&" or "ä" missed them. The search now reads what the card
    // shows; an entity that isn't part of a match stays written exactly as it was.
    const units: { src: string; off: number; len: number }[] = []; let shown = "";
    for (const piece of part.split(/(&(?:[a-zA-Z][a-zA-Z0-9]{1,30}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g)) {
      if (!piece) continue;
      const ch = piece.length > 3 && piece[0] === "&" && piece[piece.length - 1] === ";" ? entityChar(piece) : null;
      if (ch !== null) { units.push({ src: piece, off: shown.length, len: ch.length }); shown += ch; continue; }
      for (const c of piece) { units.push({ src: c, off: shown.length, len: c.length }); shown += c; }
    }
    const hits: { at: number; end: number; put: string }[] = [];
    shown.replace(re, (...m) => { count++; const at = m[m.length - 2] as number; hits.push({ at, end: at + String(m[0]).length, put: repl === null ? "" : fill(m, true) }); return m[0]; });
    if (repl === null || !hits.length) return part;
    let out = ""; let u = 0;
    for (const h of hits) {
      while (u < units.length && units[u].off + units[u].len <= h.at) out += units[u++].src;
      out += h.put;
      while (u < units.length && units[u].off < h.end) u++;
    }
    while (u < units.length) out += units[u++].src;
    return out;
  }).join("");
  return { text, count };
}
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é", egrave: "è", agrave: "à", aacute: "á", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", ccedil: "ç", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»", deg: "°", times: "×", micro: "µ", euro: "€", shy: "\u00ad", rarr: "→", larr: "←" };
/** The character an entity stands for (an entity this list doesn't know counts as one unknown character, so it is never cut). */
function entityChar(e: string): string {
  const name = e.slice(1, -1);
  if (name[0] === "#") { const n = /^#[xX]/.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10); try { return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "\ufffd"; } catch { return "\ufffd"; } }
  return ENTITIES[name] ?? "\ufffd";
}
