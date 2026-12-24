import { keepsSignedIn, lastSignInEvent, setSignInMode, signInMode, type SignInMode } from "../lib/google";
import { Waiting } from "./Waiting";
import { fixRow } from "../lib/fix";
import { htmlText } from "../lib/htmltext";
import { LoopSettings } from "./LoopReview";
import { readErrors, clearErrors } from "../lib/errlog";
import { copyReport } from "../lib/report";
import { LangSettings } from "./LangSettings";
import { SettingSearch } from "./SettingSearch";
import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { busyStart, isBusy, onBusyChange } from "../lib/busywork";
import { IconBrush, IconCap, IconCards, IconCloud, IconHelp } from "./icons";
import { fmtDate, fmtDateTime, fmtTime } from "../lib/dates";
import { store, type ImportPreview } from "../lib/store";
import { ImproveSection, improveRoute } from "./Improve";
import { Slider, snackbar, DateField, confirmSheet, ActionSheet , pref, setPref, Help } from "./kit";
import { TimingTune } from "./TimingTune";
import { NewerYuzuLine } from "./NewerYuzu";
import { retentionTradeoff } from "../scheduler/optimize";
import { importAnki } from "../import/anki";
import { inflateRaw, zstd } from "../lib/decompress";
import { getMeta } from "../lib/db";
import { useEffect } from "react";
import { GitHubSync } from "../lib/sync";
import { repairApp } from "./App";
import { noteTitle } from "../lib/render";
import { speedLine } from "../lib/perfmon";
import { THEMES, sfx, setUi, setTextSize, uiMode, textSize, sizeKey } from "./sfx";
import { holdAwake } from "../lib/wake";
import { RESTORE_STEPS } from "../lib/everything";
import { SoloTop, isIos, saveBackup, saveFile, solo } from "./solo";
import { ZipFile } from "../lib/zipfile";

declare const __VERSION__: string;

// 2.1: an import or a media job outlives the Settings screen. Its progress and result live here, so switching tab and
// coming back shows the job still running (and its buttons still held) instead of an idle page that lets a second one start.
// 2.2: a card pack or deck file (.json) is read and looked at first. What it would do is shown (`preview`), and nothing is
// written until "Import" is pressed.
type PendingImport = { files: { name: string; json: unknown; error?: string }[]; other: File[]; views: ImportPreview[]; exact: boolean; counting: boolean };
type JobLive = { busy: boolean; msg: string; frac: number; result: string; mediaMsg: string; mediaBusy: boolean; mediaFrac: number; preview: PendingImport | null };
let jobLive: JobLive = { busy: false, msg: "", frac: 0, result: "", mediaMsg: "", mediaBusy: false, mediaFrac: 0, preview: null };
/** Up to this much JSON the look is exact (the import is tried on a copy in memory). Above it the files are counted first, and
 *  the exact look is one more button: on a phone, trying a 50 MB deck file takes as long as importing it. */
const PREVIEW_EXACT_MAX = 12 * 1048576;
/** The test browser imports at once, as before, unless a test asks for the look (sessionStorage "yuzu-preview" = "1"). */
const skipPreview = () => { try { return !!navigator.webdriver && sessionStorage.getItem("yuzu-preview") !== "1"; } catch { return false; } };
const jobSubs = new Set<() => void>(); let jobGuard: (() => void) | null = null;
const subJob = (f: () => void) => { jobSubs.add(f); return () => { jobSubs.delete(f); }; };
const getJob = () => jobLive;
function setJob(p: Partial<JobLive>) {
  let same = true; for (const k in p) if ((jobLive as any)[k] !== (p as any)[k]) { same = false; break; }
  if (same) return;
  jobLive = { ...jobLive, ...p };
  // reading the file counts too: no reload mid-import (the guard follows the job, not the screen)
  if (jobLive.busy && !jobGuard) jobGuard = busyStart(); else if (!jobLive.busy && jobGuard) { const end = jobGuard; jobGuard = null; end(); }
  for (const f of [...jobSubs]) { try { f(); } catch { /* next */ } }
}
const jobStop: { current: AbortController | null } = { current: null };

/** 2.2: what the chosen files would do, before anything is written. */
function ImportLook({ p, onGo, onCancel, onExact }: { p: PendingImport; onGo: () => void; onCancel: () => void; onExact: () => void }) {
  const ok = p.files.some((f) => !f.error); const many = p.files.length > 1;
  return (
    <div className="imp-look" data-testid="import-preview" role="group" aria-label="What this import will do">
      <div className="imp-look-title">{p.exact ? "What this import will do" : many ? "What these files carry" : "What this file carries"}{many ? ` (${p.files.length} files, in this order)` : ""}</div>
      {p.views.map((v, i) => (
        <div className="imp-file" key={i}>
          <div className="imp-name">{many ? `${i + 1}. ` : ""}{v.name}</div>
          {v.lines.length > 0 && <ul className="imp-lines">{v.lines.map((l, j) => <li key={j}>{l}</li>)}</ul>}
          {v.warn.map((w, j) => <p className="imp-warn" key={j}>{w}</p>)}
        </div>
      ))}
      {!p.exact && <p className="small muted imp-note">{many ? "These files are" : "This file is"} large, so this is a quick count of what is inside. Cards you already have are skipped or updated, not added twice. <button className="btn imp-exact" data-testid="import-exact" disabled={p.counting} onClick={onExact}>{p.counting ? "Counting…" : "Count exactly"}</button></p>}
      {p.other.length > 0 && <p className="small muted imp-note">Then, as before: {p.other.map((f) => f.name).join(", ")}.</p>}
      <p className="small muted imp-note">Nothing has changed yet. Yuzu keeps a safety copy of what the import changes, so you can take it back with “Undo import”.</p>
      <div className="row imp-actions"><button className="btn primary grow" data-testid="import-go" disabled={!ok || p.counting} onClick={onGo}>Import</button><button className="btn grow" data-testid="import-cancel" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
/** 2.2: the last import can be taken back while its safety copy is kept (the last import only). */
function ImportUndo({ onDone }: { onDone: (msg: string) => void }) {
  const [working, setWorking] = useState(false);
  const u = store.importUndo; if (!u) return null;
  const undo = async () => {
    if (!(await confirmSheet({ title: "Undo the last import?", sub: `${u.name}, ${fmtDateTime(u.doneAt)}. What it added is removed and what it changed goes back to how it was. Cards you have studied or changed in any way since are kept.${store.syncConfigured() ? " Yuzu syncs first, so that what you did on another device since is kept too." : ""}`, yes: "Undo import" }))) return;
    setWorking(true);
    try { onDone(await store.undoImport()); } catch (e: any) { onDone("The import was not undone. " + (e?.message ?? String(e))); } finally { setWorking(false); }
  };
  return (
    <div className="imp-undo" data-testid="import-undo-box">
      <span className="small grow">Last import: {u.name}, {fmtDateTime(u.doneAt)}.{u.kept === "memory" ? " Its safety copy could not be saved on this device, so Undo is here only until Yuzu is closed." : ""}</span>
      <button className="btn" data-testid="import-undo" disabled={working} onClick={undo}>{working ? "Undoing…" : "Undo import"}</button>
    </div>
  );
}

export function Settings({ onInbox }: { onInbox?: () => void } = {}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const restoreRef = useRef<HTMLInputElement>(null);
  const mediaRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const stopRef = jobStop;
  const live = useSyncExternalStore(subJob, getJob, getJob);
  const { busy, msg, frac, result, mediaMsg, mediaBusy, mediaFrac, preview } = live;
  const setBusy = (x: boolean) => setJob({ busy: x }); const setMsg = (x: string) => setJob({ msg: x }); const setFrac = (x: number) => setJob({ frac: x });
  const setResult = (x: string | ((prev: string) => string)) => setJob({ result: typeof x === "function" ? x(jobLive.result) : x });
  const setMediaMsg = (x: string) => setJob({ mediaMsg: x }); const setMediaBusy = (x: boolean) => setJob({ mediaBusy: x }); const setMediaFrac = (x: number) => setJob({ mediaFrac: x });
  const [quota, setQuota] = useState<{ used: number; free: number; persisted: boolean } | null>(null);
  useEffect(() => { (async () => { try { const e = await navigator.storage?.estimate?.(); const p = (await navigator.storage?.persisted?.()) ?? false; if (e) setQuota({ used: e.usage ?? 0, free: Math.max(0, (e.quota ?? 0) - (e.usage ?? 0)), persisted: p }); } catch { /* not available */ } })(); }, [mediaBusy]);
  async function onMedia(input: File | File[] | { handles: Map<string, { getFile(): Promise<File> }> }) {
    setBusy(true); setMediaBusy(true); setMediaMsg(""); setMediaFrac(0); stopRef.current = new AbortController();
    try {
      const r = await holdAwake(() => store.addMediaFrom(input, { inflateRaw, zstd, signal: stopRef.current!.signal, onProgress: (m, f) => { setMediaMsg(m); if (f !== undefined) setMediaFrac(f); } }));
      const parts = [r.images && `${r.images.toLocaleString()} images`, r.sounds && `${r.sounds.toLocaleString()} sounds`, r.other && `${r.other.toLocaleString()} template file${r.other === 1 ? "" : "s"}`].filter(Boolean).join(", ");
      setMediaMsg((r.stopped ? "Stopped — run it again with the same file to continue. " : "") + (r.stored ? `Added ${parts} (${(r.bytes / 1048576).toFixed(0)} MB).` : "Nothing new to add.") + (r.already ? ` ${r.already.toLocaleString()} were already here.` : "") + (r.missing ? ` ${r.missing.toLocaleString()} your cards use are not in ${input instanceof Blob ? "this file" : "this folder"}.` : "") + (r.failed ? ` ${r.failed} could not be read.` : ""));
    } catch (e: any) { setMediaMsg("Failed: " + (e?.message ?? e)); }
    finally { setBusy(false); setMediaBusy(false); stopRef.current = null; if (mediaRef.current) mediaRef.current.value = ""; if (folderRef.current) folderRef.current.value = ""; }
  }
  async function hasMedia(file: Blob) { try { const z = new ZipFile(file, inflateRaw); const l = await z.list(); return l.length > 3 && l.some((e) => e.name === "media"); } catch { return false; } }
  // Folder access is for the PC: phones (touch screens) can't reach Anki's media folder even if the browser offers a picker.
  const canPickDir = typeof (window as any).showDirectoryPicker === "function" && !window.matchMedia?.("(pointer: coarse)").matches;
  const [ankiDir, setAnkiDir] = useState<{ name: string; handles: Map<string, { getFile(): Promise<File> }> } | null>(null);
  /** Open a folder with the File System Access API (PC Chrome/Edge): files are opened fresh when read. */
  async function pickAnkiFolder(): Promise<typeof ankiDir> {
    let dir: any; try { dir = await (window as any).showDirectoryPicker({ id: "anki-media", mode: "read" }); } catch (e: any) { if (e?.name !== "AbortError") setMediaMsg("Failed: " + (e?.message ?? e)); return null; }
    setBusy(true); setMediaBusy(true); setMediaMsg(`Reading “${dir.name}”`); setMediaFrac(0);
    try {
      const handles = new Map<string, { getFile(): Promise<File> }>(); let n = 0;
      for await (const [name, h] of dir.entries()) { if (h.kind === "file") handles.set(name, h); if (++n % 2000 === 0) setMediaMsg(`Reading “${dir.name}” · ${n.toLocaleString()} files`); }
      const got = { name: dir.name as string, handles }; setAnkiDir(got); await store.linkAnkiFolder(dir); return got;
    } finally { setBusy(false); setMediaBusy(false); }
  }
  async function onChooseFolder() {
    if (!canPickDir) { folderRef.current?.click(); return; }
    const d = await pickAnkiFolder(); if (d) await onMedia(d);
  }
  async function onPhoneFileFromFolder() {
    const src = ankiDir; if (!src) return;
    let dest: any; try { dest = await (window as any).showDirectoryPicker({ id: "yuzu-media", mode: "readwrite", startIn: "downloads" }); } catch (e: any) { if (e?.name !== "AbortError") setMediaMsg("Failed: " + (e?.message ?? e)); return; }
    setBusy(true); setMediaBusy(true); setMediaMsg("Starting"); setMediaFrac(0); stopRef.current = new AbortController();
    try {
      const r = await holdAwake(() => store.mediaFileFromFolder(src, dest, { inflateRaw, zstd, signal: stopRef.current!.signal, onProgress: (m, f) => { setMediaMsg(m); if (f !== undefined) setMediaFrac(f); } }));
      const list = r.parts.map((p) => `${p.name} (${(p.size / 1048576).toFixed(0)} MB, ${p.files.toLocaleString()} files)`).join(", ");
      setMediaMsg((r.stopped ? "Stopped early — the file holds what was done so far. " : "") + (r.parts.length ? `Saved ${list} in “${dest.name}”. On the phone press “Choose file” and pick ${r.parts.length > 1 ? "each one" : "it"}.` : "Nothing to save.") + (r.missing ? ` ${r.missing.toLocaleString()} files your cards use aren't in “${src.name}”.` : "") + (r.failed ? ` ${r.failed.toLocaleString()} couldn't be read.` : ""));
    } catch (e: any) { setMediaMsg("Failed: " + (e?.message ?? e)); }
    finally { setBusy(false); setMediaBusy(false); stopRef.current = null; }
  }
  async function onCheckMedia() {
    setBusy(true); setMediaBusy(true); setMediaMsg("Checking stored files");
    try {
      const r = await holdAwake(() => store.checkMedia((m) => setMediaMsg(m)));
      if (!r.unreadable.length) { setMediaMsg(`All ${r.checked.toLocaleString()} stored files read fine.`); return; }
      const why = Object.entries(r.errors).map(([k, v]) => `${k} ×${v.toLocaleString()}`).join(", ");
      const msg = `${r.unreadable.length.toLocaleString()} of ${r.checked.toLocaleString()} stored files can no longer be read by the browser (${why}). They show as broken on cards. Forget them so “Choose media folder” (or “Choose file”) adds them again?`;
      if (await confirmSheet({ title: "Forget unreadable files?", sub: msg, yes: "Forget them" })) { await store.dropMedia(r.unreadable); setMediaMsg(`Forgot ${r.unreadable.length.toLocaleString()} unreadable file${r.unreadable.length === 1 ? "" : "s"}. Now press “Choose media folder” and pick Anki's collection.media to add them again.`); }
      else setMediaMsg(`${r.unreadable.length.toLocaleString()} stored files can't be read (${why}). Nothing was changed.`);
    } catch (e: any) { setMediaMsg("Failed: " + (e?.message ?? e)); }
    finally { setBusy(false); setMediaBusy(false); }
  }
  async function onExportMedia() {
    // On a PC (Chrome/Edge) pick a folder once and every part is written straight into it — no giant downloads.
    let dir: any = null; const pick = (window as any).showDirectoryPicker;
    if (pick) { try { dir = await pick({ id: "yuzu-media", mode: "readwrite", startIn: "downloads" }); } catch (e: any) { if (e?.name === "AbortError") return; dir = null; } }
    setBusy(true); setMediaBusy(true); setMediaMsg(dir ? `Saving into “${dir.name}”` : "Packing"); setMediaFrac(0);
    try {
      const { files, skipped } = await holdAwake(() => store.exportMedia((m) => setMediaMsg(m), dir));
      // Phones: one download per tap (Chrome blocks a burst of downloads from one tap).
      if (!dir && files.length && isIos()) setDlParts(files.map((f) => ({ name: f.name, blob: f.blob! }))); /* an iPhone saves each part from a tap of its own */
      else if (!dir && files.length) { downloadBlob(files[0].blob!, files[0].name); setDlParts(files.length > 1 ? files.slice(1).map((f) => ({ name: f.name, blob: f.blob! })) : []); }
      const list = files.map((f) => `${f.name} (${(f.size / 1048576).toFixed(0)} MB)`).join(", ");
      setMediaMsg(files.length ? `${!dir && isIos() ? "Ready below, tap each to save:" : "Saved"} ${list}${dir ? ` in “${dir.name}”` : ""}. On the other device choose ${files.length > 1 ? "each file" : "it"} with “Choose file”.` + (skipped.length ? ` ${skipped.length.toLocaleString()} file${skipped.length === 1 ? "" : "s"} couldn't be read by the browser and ${skipped.length === 1 ? "was" : "were"} left out of the media file (nothing was deleted). “Check stored files” below can repair them.` : "") : "No media on this device yet.");
    } catch (e: any) { setMediaMsg("Failed: " + (e?.message ?? e)); }
    finally { setBusy(false); setMediaBusy(false); }
  }
  const [dlParts, setDlParts] = useState<{ name: string; blob: Blob }[]>([]);
  const [dataMsg, setDataMsg] = useState<string>("");
  const [dataBusy, setDataBusy] = useState(false); const dataLock = useRef(false);
  const [last, setLast] = useState<{ at: number; summary: any } | null>(null);
  const [skipLanguages, setSkipLanguages] = useState(false);
  const s = store.settings;
  const [syncMsg, setSyncMsg] = useState("");
  const [fitMsg, setFitMsg] = useState("");
  const [revMsg, setRevMsg] = useState("");
  const [scan, setScan] = useState(0); // bump to rescan the collection-wide numbers below
  const reversible = useMemo(() => store.reversibleNotetypes(), [scan, revMsg]);
  const revOn = useMemo(() => new Map(reversible.map(({ nt, on }) => [nt.id, on && !store.cardsOfNoteType(nt.id, 1).every((c) => c.suspended)])), [reversible]);
  const v = store.getVersion();
  const mediaStat = useMemo(() => store.mediaStatus(), [scan, v, mediaBusy, result]); // not on every progress message: that rescans 78k files
  const [showToken, setShowToken] = useState(false);
  const sy = s.sync;
  const setSync = (patch: Partial<typeof sy>) => store.saveSettings({ sync: { ...sy, ...patch } });

  useEffect(() => { getMeta<{ at: number; summary: any } | null>("lastImport", null).then(setLast); }, [result]);
  // Closing the tab halfway through an import would leave it half applied: warn first.
  useEffect(() => {
    if (!busy) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h);
  }, [busy]);

  /** One file or several (deck files from Claude). Card packs and deck files (.json) are read and looked at first (2.2): what
   *  they would do is shown, and nothing is written until "Import" is pressed. Anki files go straight in, as before. Several
   *  files are applied in a sensible order and their results are listed together. */
  async function onFiles(list: File[]) {
    const rank = (n: string) => (/merge-stage/i.test(n) ? 0 : /stage\d/i.test(n) ? 1 : /cleanup|beispiele/i.test(n) ? 3 : 2);   // merge stages first, clean-ups after what they clean
    const files = list.length > 1 ? [...list].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, undefined, { numeric: true })) : list;
    const json = files.filter((f) => /\.json$/i.test(f.name)); const other = files.filter((f) => !/\.json$/i.test(f.name));
    if (!json.length) {
      if (files.length === 1) return onFile(files[0]);
      const endHold = busyStart(); /* 2.1: one hold for the whole batch, so a waiting update can't reload between two files */
      try { for (const f of other) await onFile(f); } finally { endHold(); }
      return;
    }
    setJob({ preview: null }); setBusy(true); setResult(""); setFrac(0); setMsg(json.length > 1 ? "Reading the files" : "Reading file");
    try {
      // 2.1: the file's text (tens of MB for a big deck) is let go as soon as it is parsed
      const read: PendingImport["files"] = [];
      for (const f of json) { try { read.push({ name: f.name, json: JSON.parse(await f.text()) }); } catch (e: any) { read.push({ name: f.name, json: null, error: e?.message ?? String(e) }); } }
      if (fileRef.current) fileRef.current.value = "";
      const pend: PendingImport = { files: read, other, views: [], exact: false, counting: false };
      if (skipPreview()) { await runImport(pend); return; }
      const exact = json.reduce((n, f) => n + f.size, 0) <= PREVIEW_EXACT_MAX;
      if (exact) setMsg("Looking at what it would change");
      pend.views = await lookAt(read, exact); pend.exact = exact;
      setJob({ preview: pend });
    } catch (e: any) { setResult("Import failed: " + (e?.message ?? String(e))); }
    finally { setBusy(false); setMsg(""); if (fileRef.current) fileRef.current.value = ""; }
  }
  /** What the read files would do: tried on a copy (exact), or counted from the files alone. A file that can't be read says so. */
  async function lookAt(read: PendingImport["files"], exact: boolean): Promise<ImportPreview[]> {
    const ok = read.filter((f) => !f.error);
    const got = exact ? await store.previewImports(ok.map((f) => ({ name: f.name, json: f.json }))) : ok.map((f) => store.describeImportFile(f.json, f.name));
    let i = 0;
    return read.map((f) => (f.error ? { name: f.name, exact: true, lines: [], warn: [`Yuzu can't read this file, so it is skipped: ${f.error}`], counts: {} } : got[i++]));
  }
  async function countExactly() {
    const p = jobLive.preview; if (!p || p.counting) return;
    setJob({ preview: { ...p, counting: true } }); await new Promise((r) => setTimeout(r, 30)); /* (the button shows "Counting…" first) */
    let views: ImportPreview[] | null = null; try { views = await lookAt(p.files, true); } catch { /* the quick count stays */ }
    if (jobLive.preview?.files === p.files) setJob({ preview: views ? { ...p, views, exact: true, counting: false } : { ...p, counting: false } });
  }
  /** The import itself, after "Import" (or at once in the test browser). What it changes is kept for one "Undo import". */
  async function runImport(p: PendingImport) {
    const endHold = busyStart(); /* 2.1: one hold for the whole batch, so a waiting update can't reload between two files */
    setJob({ preview: null }); setBusy(true); setResult(""); setFrac(0);
    const files = p.files; const many = files.length > 1; const lines: string[] = []; let single = "";
    try {
      await store.recordImport(many ? `${files.length} files` : files[0].name, async () => {
        for (let i = 0; i < files.length; i++) {
          const f = files[i]; const data = f.json as any; setFrac(0); setMsg(many ? `File ${i + 1} of ${files.length}: ${f.name}` : data?.yuzu_curation === 1 ? "Applying curation" : "Reading file");
          try {
            if (f.error) throw new Error(f.error);
            const r = data?.yuzu_curation === 1 ? await store.importCuration(data, (m, fr) => { setMsg(many ? `File ${i + 1} of ${files.length}: ${m}` : m); setFrac(fr); }) : await store.importPack(data);
            if (many) lines.push(`✓ ${f.name}: ${String(r).split(" — ")[0]}`); else single = r;
          } catch (e: any) { if (many) lines.push(`✗ ${f.name}: ${e?.message ?? String(e)}`); else single = "Import failed: " + (e?.message ?? String(e)); }
          f.json = null; /* the parsed file is let go as soon as it is in */
        }
      });
      setBusy(false); setMsg("");
      for (const f of p.other) await onFile(f);
      if (many) setResult((r) => `${files.length} files, in this order:\n${lines.join("\n")}${p.other.length && r ? "\n" + r : ""}`);
      else setResult((r) => (p.other.length && r ? `${single}\n${r}` : single));
    } catch (e: any) { setResult("Import failed: " + (e?.message ?? String(e))); }
    finally { setBusy(false); setMsg(""); endHold(); }
  }
  async function onFile(file: File) {
    setBusy(true); setResult(""); setFrac(0);
    try {
      setMsg("Reading file");
      if (/\.json$/i.test(file.name)) {
        // 2.1: the file's text (tens of MB for a big deck) is let go as soon as it is parsed, not held for the whole import
        const json = JSON.parse(await file.text());
        if (json?.yuzu_curation === 1) { setMsg("Applying curation"); setResult(await store.importCuration(json, (m, f) => { setMsg(m); setFrac(f); })); return; }
        setResult(await store.importPack(json));
        return;
      }
      const res = await importAnki(file, {
        inflateRaw, zstd,
        onProgress: (m, f) => { setMsg(m); if (f !== undefined) setFrac(f); },
      }, { skipDeckPrefixes: skipLanguages ? ["Languages"] : [] });
      const merged = await store.applyImport(res, (m, f) => { setMsg(m); setFrac(f); });
      { const n = (x: number, one: string, many = one + "s") => `${x.toLocaleString()} ${x === 1 ? one : many}`; const changes = [merged.newCards ? `added ${n(merged.newCards, "new card")}${merged.organized ? ` (${merged.organized.toLocaleString()} placed in your categories)` : ""}` : "", merged.updated ? `updated ${n(merged.updated, "note")} from Anki` : "", merged.reviews ? `added ${n(merged.reviews, "review")}` : ""].filter(Boolean); // lead with what changed (05-14)
        setResult(`Imported — ${changes.length ? changes.join(", ") + ` (the file had ${n(res.summary.notes, "note")}, ${n(res.summary.cards, "card")}).` : `nothing new: all ${n(res.summary.cards, "card")} in the file ${res.summary.cards === 1 ? "was" : "were"} already here.`} ${res.summary.media ? (() => { const m = store.mediaStatus(); return `Your cards use ${m.total.toLocaleString()} media files (${mediaParts(m)}).`; })() : ""}`); }
      // The same file may carry the media: continue straight into adding it.
      if (res.summary.media && await hasMedia(file)) { const endHold = busyStart(); try { setBusy(false); await onMedia(file); } finally { endHold(); } } /* 2.1: held across the hand-over to the media step */
    } catch (e: any) {
      setResult("Import failed: " + (e?.message ?? String(e)));
    } finally { setBusy(false); setMsg(""); if (fileRef.current) fileRef.current.value = ""; }
  }

  const [ui, setUiState] = useState(uiMode()); const [size, setSizeState] = useState(textSize());
  // Groups start closed (an overview first), but the ones you opened stay open for this session, across tabs and reloads.
  const root = useRef<HTMLDivElement>(null);
  // 2.3: while something is typed in the search box the page below is put aside (it stays in the page: the search reads it)
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const el = root.current; if (!el) return;
    let open: string[] = []; try { open = JSON.parse(sessionStorage.getItem("yuzu-settings-open") || "[]"); } catch { /* fine */ }
    for (const id of open) { const d = document.getElementById(id); if (d instanceof HTMLDetailsElement && d.classList.contains("section")) d.open = true; }
    const save = (e: Event) => {
      const d = e.target as HTMLElement; if (!(d instanceof HTMLDetailsElement) || !d.classList.contains("section") || !d.id) return;
      const ids = [...el.querySelectorAll<HTMLDetailsElement>("details.section[open]")].map((x) => x.id).filter(Boolean);
      try { sessionStorage.setItem("yuzu-settings-open", JSON.stringify(ids)); } catch { /* fine */ }
    };
    el.addEventListener("toggle", save, true); return () => el.removeEventListener("toggle", save, true);
  }, []);
  // The GitHub sync fields: on their own, or folded under Google Drive as the fallback
  const githubForm = (<>
        {store.syncOwnerMoved && <p className="small" style={{ marginTop: 0, color: "var(--orange)" }}>The repositories moved to your <b>Amaerys</b> account: the owner here was updated. A token made for Yuzu-cards no longer works, so make a new fine-grained token with resource owner Amaerys, limited to yuzu-data, and paste it below.</p>}
        <p className="small muted" style={{ marginTop: 0 }}>Uses a <b>private</b> GitHub repository{solo() ? "" : ", like Orange"}. Create one named <b>yuzu-data</b>, then a fine-grained token limited to it with <b>Contents: read and write</b>. The token stays on this device.</p>
        <div className="field"><label>GitHub username</label><input defaultValue={sy.owner} autoCapitalize="none" onBlur={(e) => setSync({ owner: e.target.value.trim() })} placeholder="your-name" /></div>
        <div className="field"><label>Repository</label><input defaultValue={sy.repo} autoCapitalize="none" onBlur={(e) => setSync({ repo: e.target.value.trim() })} /></div>
        <div className="field"><label>Token</label><div className="row"><input className="grow" type={showToken ? "text" : "password"} defaultValue={sy.token} autoCapitalize="none" onBlur={(e) => setSync({ token: e.target.value.trim() })} placeholder="github_pat_…" /><button className="btn" onClick={() => setShowToken(!showToken)}>{showToken ? "Hide" : "Show"}</button></div></div>
  </>);
  return (
    <div className={"screen" + (searching && !isBusy() ? " set-searching" : "")} ref={root}>
      <div className="set-top"><h1>Settings</h1>{solo() ? <SoloTop /> : <SyncTop />}</div>
      <NewerYuzuLine where="settings" />
      <SettingSearch root={root} onActive={setSearching} />
      <JumpRow />
      <div className="settings-cols">
      <div className="settings-col">
      <AdvancedToggle />
      <Chapter id="look" title="Look & feel" sub="this device only" icon={<IconBrush size={18} />}>
      <details className="section" id="s-look"><summary>Look and sound <span className="small muted">{({ arcade: "Arcade", clean: "Clean", paper: "Paper" } as Record<string, string>)[ui] ?? ui} · {size} text · {THEMES.find((t) => t.id === s.theme)?.name ?? s.theme} colours{s.sfx ? " · sounds on" : ""}</span></summary>
        <div className="card-box">
        <fieldset className="set-group"><legend>Screen</legend>
          <div className="row" style={{ gap: 8, margin: "0 0 4px" }}><span className="small grow">Interface</span></div>
          <div className="seg" role="radiogroup" aria-label="Interface">{([["arcade", "Arcade"], ["clean", "Clean"], ["paper", "Paper"]] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={ui === k} className={ui === k ? "on" : ""} onClick={() => { setUi(k); setUiState(k); sfx.tap(); }}>{l}</button>)}</div>
          <p className="small muted" style={{ margin: "-6px 0 10px" }}>{ui === "arcade" ? "8-bit: pixel type, square notched panels." : ui === "clean" ? "Dark, soft corners, plain type." : "Light, for daylight and long reading."}</p>
          <div className="row" style={{ gap: 8, margin: "0 0 4px" }}><span className="small grow">Text size{sizeKey() === "yuzu-size-deck" ? " (this small screen keeps its own)" : ""}</span></div>
          <div className="seg" role="radiogroup" aria-label="Text size">{([["small", "Small"], ["normal", "Normal"], ["large", "Large"], ["xl", "Largest"]] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={size === k} className={size === k ? "on" : ""} onClick={() => { setTextSize(k); setSizeState(k); }}>{l}</button>)}</div>
          <div className="row" style={{ gap: 8, margin: "4px 0 4px" }}><span className="small grow">Colours</span></div>
          <div className="themes">{THEMES.map((t) => <button key={t.id} className={s.theme === t.id ? "on" : ""} aria-pressed={s.theme === t.id} onClick={() => { store.saveSettings({ theme: t.id }); sfx.tap(); }}><span className="sw">{t.sw.map((c) => <i key={c} style={{ background: c }} />)}</span>{t.name}</button>)}</div>
          <div className="row" style={{ gap: 8, margin: "12px 0 4px" }}><span className="small grow">Card look</span></div>
          <div className="seg card-seg" role="radiogroup" aria-label="Card look">{(["yuzu", "deck"] as const).map((v) => <button key={v} role="radio" aria-checked={s.cardStyle === v} className={s.cardStyle === v ? "on" : ""} onClick={() => store.saveSettings({ cardStyle: v })}>{v === "yuzu" ? "Yuzu" : "Deck's own"}</button>)}</div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>Yuzu gives every deck the same calm type, orange cloze answers and tidy extras; the deck's own look shows each Anki deck as it was designed. One deck can differ: Library → the gear on a deck → Look.</p>
          <div className="row" style={{ gap: 8, margin: "12px 0 4px" }}><span className="small grow">Subject designs</span></div>
          <div className="seg card-seg" role="radiogroup" aria-label="Subject designs">{(["off", "subtle", "rich"] as const).map((v) => <button key={v} role="radio" aria-checked={(s.cardArt ?? "rich") === v} className={(s.cardArt ?? "rich") === v ? "on" : ""} onClick={() => store.saveSettings({ cardArt: v })} data-testid={"art-" + v}>{v === "off" ? "Off" : v === "subtle" ? "Subtle" : "Rich"}</button>)}</div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>Each body system gets its own fine line drawing in the card's margin — arteries and an ECG for the heart, the bronchial tree for the lungs, neurons, nephrons… — and language decks a notebook page. Drawn by the app; your cards aren't changed. Off for one deck in its Deck options.</p>
          <div className="row" style={{ gap: 8, margin: "12px 0 4px" }}><span className="small grow">Today screen</span></div>
          <div className="seg card-seg" role="radiogroup" aria-label="Today screen">{(["calm", "full"] as const).map((v) => <button key={v} role="radio" aria-checked={(s.todayLayout ?? "calm") === v} className={(s.todayLayout ?? "calm") === v ? "on" : ""} onClick={() => store.saveSettings({ todayLayout: v })} data-testid={"today-" + v}>{v === "calm" ? "Calm" : "Everything"}</button>)}</div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>Calm shows what's next with one button, at most three suggestions, and folds the rest (search, the week ahead, categories, more ways to study) under More. Everything shows it all at once. This device only.</p>
        </fieldset>
        <fieldset className="set-group"><legend>Study screen</legend>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.nightCards} onChange={(e) => store.saveSettings({ nightCards: e.target.checked })} /> <span className="grow">Slate cards<Help about="Slate cards">Dark card paper, easier at night.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" defaultChecked={pref("yuzu-storyscreens", true) && pref("yuzu-realmlook", true)} onChange={(e) => { setPref("yuzu-storyscreens", e.target.checked); setPref("yuzu-realmlook", e.target.checked); }} data-testid="opt-storyscreens" /> <span className="grow">Story look<Help about="Story look">A title screen when a chapter opens, a reward when it ends, and each story part's own colours.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" defaultChecked={pref("yuzu-board", true)} onChange={(e) => setPref("yuzu-board", e.target.checked)} data-testid="opt-board" /> <span className="grow">Side board on Today on a very wide screen<Help about="Side board on Today on a very wide screen">The week ahead, stories, reading.</Help></span></label>
        </fieldset>
        <fieldset className="set-group"><legend>Sound, touch and gestures</legend>
          <label className="row small" style={{ margin: "12px 0 0" }}><input type="checkbox" checked={s.sfx} onChange={(e) => { store.saveSettings({ sfx: e.target.checked }); if (e.target.checked) setTimeout(() => sfx.answer(3), 50); }} /> <span className="grow">Sound effects<Help about="Sound effects">Short 8-bit blips on answers, goal and boss fights.</Help></span></label>
          <DeviceToggles />
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.swipe} onChange={(e) => store.saveSettings({ swipe: e.target.checked })} /> <span className="grow">Swipe to rate<Help about="Swipe to rate">← Again · ↓ Hard · → Good · ↑ Easy.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" defaultChecked={pref("yuzu-tabswipe", true) && pref("yuzu-rowswipe", true)} onChange={(e) => { const on = e.target.checked; try { localStorage.setItem("yuzu-tabswipe", on ? "1" : "0"); } catch { /* fine */ } setPref("yuzu-rowswipe", on); window.dispatchEvent(new Event("yuzu-tabswipe")); }} data-testid="opt-tabswipe" /> <span className="grow">Swipe sideways<Help about="Swipe sideways">Between tabs, and on Library rows (a card: flag or pause; a deck: study or pin).</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" defaultChecked={(() => { try { return localStorage.getItem("yuzu-wheel") === "1"; } catch { return false; } })()} onChange={(e) => { try { localStorage.setItem("yuzu-wheel", e.target.checked ? "1" : "0"); } catch { /* fine */ } }} data-testid="opt-wheel" /> <span className="grow">Quick action wheel<Help about="Quick action wheel">Holding a card with a finger opens six actions around it (off: the card menu).</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" defaultChecked={pref("yuzu-help-open", false)} onChange={(e) => setPref("yuzu-help-open", e.target.checked)} data-testid="opt-help-open" /> <span className="grow">Show every explanation<Help about="Show every explanation">Off: an explanation opens when you tap the ? beside a setting. On: all of them are always open, here and in the deck options.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" defaultChecked={pref("yuzu-answer-big", false)} onChange={(e) => setPref("yuzu-answer-big", e.target.checked)} data-testid="opt-answer-big" /> <span className="grow">Bigger answer buttons<Help about="Bigger answer buttons">Again, Hard, Good and Easy are taller, for a thumb. On this device only.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" defaultChecked={pref("yuzu-answer-mirror", false)} onChange={(e) => setPref("yuzu-answer-mirror", e.target.checked)} data-testid="opt-answer-mirror" /> <span className="grow">Answer buttons the other way round<Help about="Answer buttons the other way round">Easy on the left and Again on the right, if Good sits better under your other thumb. The number keys and swipes stay as they are.</Help></span></label>
        </fieldset>
        </div>
      </details>
      </Chapter>
      <Chapter id="study" title="Studying" sub="what you learn, and when" icon={<IconCap size={18} />}>
      <details className="section" id="s-study"><summary>Daily study <span className="small muted">{s.newPerDay >= 9999 ? "no limits" : `${s.newPerDay} new a day`} · goal {s.dailyGoal} · {Math.round(s.scheduler.desiredRetention * 100)}% recall · day starts {String(s.rollover).padStart(2, "0")}:00</span><SyncTag title="Kept the same on all your devices" /></summary>
      <div className="card-box">
        <fieldset className="set-group"><legend>How much each day</legend>
        <label className="row no-limits" data-testid="no-limits"><input type="checkbox" checked={s.newPerDay >= 9999} onChange={async (e) => { const on = e.target.checked; const undo = await store.setNoLimits(on); snackbar(on ? "No limits: study as many cards as you like" : `Back to ${store.settings.newPerDay} new cards a day`, undo); }} /> <b>No limits</b> <span className="small muted">as many new cards as you like, every deck</span></label>
        {s.newPerDay < 9999 && <Slider label="New cards per day" value={Math.min(s.newPerDay, 100)} min={0} max={100} step={1} onCommit={(v) => store.saveSettings({ newPerDay: v })} sub="Each new card brings about 10 reviews over its first year." />}
        <Slider label="Daily review goal" value={Math.min(s.dailyGoal, 500)} min={10} max={500} step={10} onCommit={(v) => store.saveSettings({ dailyGoal: v })} />
        {s.newPerDay < 9999 && <Slider label="Max due cards per day" value={Math.min(s.maxReviewsPerDay, 1000)} min={0} max={1000} step={25} format={(v) => (v ? String(v) : "no limit")} onCommit={(v) => store.saveSettings({ maxReviewsPerDay: v })} sub="With a backlog, keeps each day to a size you'll actually finish. The rest waits; nothing is lost." />}
        <div className="field"><label>New day starts at</label>
          <select value={s.rollover} onChange={(e) => store.saveSettings({ rollover: Number(e.target.value) })}>
            {Array.from({ length: 13 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
          </select><span className="small muted">After a night shift (to 08:00), 09:00 or 10:00 keeps the whole post-shift session in one day.</span></div>
        </fieldset>
        <fieldset className="set-group"><legend>Memory and order</legend>
        <div className="field"><label>Order of due cards</label>
          <select value={s.dueOrder} onChange={(e) => store.saveSettings({ dueOrder: e.target.value as any })}>
            <option value="forgotten">Most forgotten first</option>
            <option value="rescue">Most remembered first</option>
            <option value="due">By due date</option>
            <option value="shuffle">Shuffled</option>
          </select><span className="small muted">{({ forgotten: "Lowest recall probability first. ", rescue: "Highest recall probability first — best for clearing a backlog. ", due: "Oldest due date first. ", shuffle: "In random order. " } as Record<string, string>)[s.dueOrder] ?? ""}Cards are also spread across systems so neighbours differ.</span></div>
        <RetentionSlider />
        {/* 2.4: whose timing is in use, Tune to my history and Back to default timing (TimingTune.tsx); nothing there moves a card without saying so first */}
        <TimingTune />
        </fieldset>
        <fieldset className="set-group"><legend>Light days and breaks</legend>
        <EasyDays />
        <div className="field"><label>Streak rest days per week</label>
          <select value={s.restDays} onChange={(e) => store.saveSettings({ restDays: Number(e.target.value) })}>
            {[0, 1, 2].map((h) => <option key={h} value={h}>{h}</option>)}
          </select></div>
        </fieldset>
        <fieldset className="set-group"><legend>Session</legend>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={store.settings.storyFirst !== false} onChange={(e) => store.saveSettings({ storyFirst: e.target.checked })} data-testid="opt-storyfirst" /> <span className="grow">Stories open the session<Help about="Stories open the session">Today's new story lines come first, before the cards that are due.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.autoGrade ?? true} onChange={(e) => store.saveSettings({ autoGrade: e.target.checked })} /> <span className="grow">Played cards grade themselves<Help about="Played cards grade themselves">The Next button shows the grade earned.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }} data-hint="A perfect drill counts as Good|A drill or scene played without a mistake used to count as Easy, which sent it 8, then 39, then 153 days away. As Good it comes back after 2 and 11 days. Easy stays yours to press (Other, or key 4). It applies to answers from now on: nothing you already answered moves."><input type="checkbox" checked={s.perfectGood ?? true} onChange={(e) => store.saveSettings({ perfectGood: e.target.checked })} data-testid="opt-perfect-good" /> <span className="grow">A perfect drill counts as Good<Help about="A perfect drill counts as Good">Easy only when you press it.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }} data-hint="Harder as you learn|After two right answers in a row a multiple-choice card keeps its options hidden: say the answer, then show them and pick. It changes what you see, never a date. A deck can have its own choice (Deck options), and one card can always show its options (the card menu)."><input type="checkbox" checked={s.ladder ?? true} onChange={(e) => store.saveSettings({ ladder: e.target.checked })} data-testid="opt-ladder-all" /> <span className="grow">Harder as you learn<Help about="Harder as you learn">After two right answers a multiple-choice card hides its options until you've said the answer.</Help></span></label>
        <div className="row small" style={{ margin: "8px 0", gap: 8, flexWrap: "wrap" }}><span className="grow">A break reminder during a session</span>
          <div className="seg" role="radiogroup" aria-label="Break reminder">{[0, 20, 30, 45].map((m) => <button key={m} role="radio" aria-checked={(s.timebox ?? 0) === m} className={(s.timebox ?? 0) === m ? "on" : ""} onClick={() => store.saveSettings({ timebox: m })} data-testid={"timebox-" + m}>{m ? `${m} min` : "Off"}</button>)}</div></div>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.planScreen} onChange={(e) => store.saveSettings({ planScreen: e.target.checked })} /> <span className="grow">Ask how long before a session<Help about="Ask how long before a session">Off: start straight away.</Help></span></label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.showStreak} onChange={(e) => store.saveSettings({ showStreak: e.target.checked })} /> Show the day streak</label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.burySiblings} onChange={(e) => store.saveSettings({ burySiblings: e.target.checked })} /> <span className="grow">Bury siblings<Help about="Bury siblings">When one card of a note is in today's session, the note's other due cards wait for another day.</Help></span></label>
        </fieldset>
        <fieldset className="set-group"><legend>Hard and mastered cards</legend>
        <div className="row small" style={{ margin: "10px 0 4px" }}><span className="grow">A card forgotten {s.leechThreshold} times</span></div>
        <div className="seg" role="radiogroup" aria-label="Leech action">{([["claude", "Mark it to improve"], ["pause", "Pause it"], ["ask", "Ask me"]] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={s.leechAction === k} className={s.leechAction === k ? "on" : ""} onClick={() => store.saveSettings({ leechAction: k })}>{l}</button>)}</div>
        <p className="small muted" style={{ margin: "-6px 0 8px" }}>{s.leechAction === "claude" ? `It's marked “Needs improving”. ${improveRoute()}` : s.leechAction === "pause" ? "It's suspended until you look at it (Library → Leeches)." : "A sheet asks what went wrong each time."}</p>
        <Slider label="Offer to retire as mastered when reviews are more than this apart" value={s.retireAskYears ?? 5} min={1} max={10} format={(v) => `${v} y`} onCommit={(v) => store.saveSettings({ retireAskYears: v, ...((s.retireAutoYears ?? 20) && (s.retireAutoYears ?? 20) <= v ? { retireAutoYears: 0 } : {}) })} sub="Those cards are listed in Progress → Mastered for you to decide." />
        <Slider label="Retire automatically when reviews are more than this apart" value={s.retireAutoYears ?? 20} min={0} max={30} step={5} format={(v) => (v ? `${v} y` : "never")} sub={`Must be above the offer line (${s.retireAskYears ?? 5} y). Retired cards are deleted and kept in the Mastered log.`}
          onCommit={async (v) => {
            if (v && v <= (s.retireAskYears ?? 5)) { snackbar(`Has to be above ${s.retireAskYears ?? 5} years`); return false; }
            if (v) { const n = store.countBeyond(v); if (n && !(await confirmSheet({ title: `Retire ${n.toLocaleString()} card${n === 1 ? "" : "s"} now?`, sub: `${n === 1 ? "It is" : "They are"} already past ${v} years: deleted, kept in the Mastered log.`, yes: "Retire them" }))) return false; }
            await store.saveSettings({ retireAutoYears: v }); if (v) store.autoMaster();
          }} />
        </fieldset>
      </div>

      </details>
      <details className="section" id="s-lang"><summary>Language and voice <span className="small muted">voice, typing and dictation, der/die/das colours{reversible.length ? ", reverse cards" : ""}</span><SyncTag title="Reverse cards and typed answers sync; the voice, dictation and colours stay on this device" /></summary>
        <LangSettings reverse={reversible.length > 0 && <fieldset className="set-group"><legend>Reverse cards</legend>
          <p className="small muted" style={{ marginTop: 0 }}>Reverse cards ask the other direction (German → English as well as English → German), only for cards in your Languages decks — medical cards of the same note type are left alone. Turning one off pauses its reverse cards; history is kept.</p>
          {reversible.map(({ nt, notes, on }) => (
            <label key={nt.id} className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={revOn.get(nt.id) ?? false} onChange={async (e) => { const on = e.target.checked; setRevMsg("Working…"); const n = (await store.setReverse(nt.id, on)) ?? 0; const said = (k: boolean, x: number) => `${x.toLocaleString()} reverse card${x === 1 ? "" : "s"} ${k ? "added" : "paused"} (Languages decks only).`; setRevMsg(said(on, n)); if (n) snackbar(said(on, n), async () => { const m = (await store.setReverse(nt.id, !on)) ?? 0; setRevMsg(said(!on, m)); }); }} /> {nt.name} <span className="muted">· {notes.toLocaleString()} notes</span></label>
          ))}
          {revMsg && <p className="small muted" style={{ marginBottom: 0 }}>{revMsg}</p>}
        </fieldset>} />
      </details>
      <ExamSettings />
      <ReminderSettings />
      </Chapter>
      </div><div className="settings-col">
      <Chapter id="cards" title="Cards & files" sub="bringing cards and pictures in" icon={<IconCards size={18} />}>
      <details className="section" id="s-import"><summary>Import <span className="small muted">{solo() ? "deck files and Anki" : "Anki, packs, Claude files"}</span></summary>
      <div className="card-box">
        {solo() ? <p className="small muted" style={{ marginTop: 0 }}>Choose a <b>Yuzu deck file</b> (.json) that someone gave you, or an Anki deck (.apkg, .colpkg). Yuzu shows what the file will add before it adds anything, and the last import can be undone. Keep the file: a backup does not hold pictures or sounds.</p> : <p className="small muted" style={{ marginTop: 0 }}>Export from Anki as a <b>collection package (.colpkg)</b> or a deck (.apkg) with scheduling included; if it includes media, the images and sounds are added right after the cards. Importing again later only adds what's new. Also accepts <b>Yuzu card packs</b> and <b>curation files</b> (.json) made by Claude: duplicates are skipped or merged, cards move to their categories, similar cards get the tag <i>needs-review::similar</i>. Yuzu shows what such a file will change before it imports it, and the last one can be undone. Large collections: import on a PC first, then sync to the phone.</p>}
        <label className="row small own-only" style={{ marginBottom: 10 }}><input type="checkbox" checked={skipLanguages} onChange={(e) => setSkipLanguages(e.target.checked)} /> Skip the Languages decks</label>
        <input ref={fileRef} type="file" multiple accept=".colpkg,.apkg,.zip,.json" style={{ display: "none" }} onChange={(e) => e.target.files?.length && onFiles([...e.target.files])} />
        <button className="btn primary block" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? "Importing…" : "Choose files"}</button>
        {busy && (<><div style={{ display: "flex", justifyContent: "center", margin: "6px 0" }}><Waiting progress={frac} /></div><div className="bar"><i style={{ width: `${frac * 100}%` }} /></div><div className="small muted">{msg} — keep this tab open</div></>)}
        {preview && !busy && <ImportLook p={preview} onGo={() => runImport(preview)} onCancel={() => setJob({ preview: null })} onExact={countExactly} />}
        {result && <p className="small" style={{ marginBottom: 0, whiteSpace: "pre-line" }} data-testid="import-result">{result}</p>}
        {store.importUndo && !busy && !preview && <ImportUndo onDone={(m) => setResult(m)} />}
        {last && !busy && <p className="small muted" style={{ marginBottom: 0 }}>Last import {fmtDateTime(last.at)}: {last.summary?.cards?.toLocaleString()} cards.</p>}
      </div>

      </details>
      {(!solo() || store.improveList().length > 0) && <details className="section" id="s-claude"><summary>{solo() ? "Cards to improve" : "Claude"} <span className="small muted">{[store.inbox.length ? `${store.inbox.length} pack${store.inbox.length === 1 ? "" : "s"} waiting` : "inbox empty", (() => { const n = store.improveList().length; return n ? `${n.toLocaleString()} to improve` : ""; })(), s.claudeLoop ? "weekly review on" : ""].filter(Boolean).join(" · ")}</span><SyncTag title="Kept the same on all your devices" /></summary>
      <div className="card-box">
        <fieldset className="set-group" id="s-inbox"><legend>Inbox</legend>
        <p className="small muted" style={{ marginTop: 0 }}>Packs placed in the <b>inbox</b> folder {store.syncBackend() === "drive" ? <>on Drive (My Apps › Yuzu › collection › inbox)</> : <>of your sync repository</>} arrive here on the next sync and wait for your review. {store.inbox.length ? `${store.inbox.length} waiting.` : "Nothing waiting."}{store.packLog.length ? ` ${store.packLog.length} packs added so far (removable).` : ""}</p>
        <button className="btn block" onClick={onInbox}>Open inbox</button>
        </fieldset>
        <fieldset className="set-group" id="s-improve"><legend>Cards to improve</legend>
        <ImproveSection />
        </fieldset>
        <fieldset className="set-group" id="s-loop"><legend>Weekly review</legend>
        <LoopSettings />
        </fieldset>
      </div>
      </details>}
      <details className="section" id="s-media"><summary>Images and sounds <span className="small muted">files for your cards</span></summary>
      <div className="card-box">
        {(() => { const m = mediaStat; const pct = m.total ? Math.round((m.stored / m.total) * 100) : 100; return (<>
          <div className="stat-grid" style={{ marginTop: 0 }}>
            <div className="stat"><b>{m.images.stored.toLocaleString()}</b><span>of {m.images.total.toLocaleString()} images</span></div>
            <div className="stat"><b>{m.sounds.stored.toLocaleString()}</b><span>of {m.sounds.total.toLocaleString()} sounds</span></div>
            <div className="stat"><b>{(m.bytes / 1048576).toFixed(0)}<small> MB</small></b><span>{quota ? `${(quota.free / 1073741824).toFixed(1)} GB free` : "used"}</span></div>
          </div>
          {!mediaBusy && <div className="bar" aria-label={`${pct}% of your cards' media is here`}><i style={{ width: `${pct}%` }} /></div>}
          <p className="small muted">{m.total === 0 ? "None of your cards use images or sounds." : m.stored === m.total ? "Everything your cards use is here." : `${(m.total - m.stored).toLocaleString()} of the ${m.total.toLocaleString()} files your cards use (${mediaParts(m)}) are not on this device yet.`}{quota && !quota.persisted && m.bytes > 0 ? " The browser may clear big libraries when space runs low; installing Yuzu to the home screen protects it." : ""}</p>
        </>); })()}
        <input ref={mediaRef} type="file" accept=".apkg,.colpkg,.zip" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && onMedia(e.target.files[0])} />
        <input ref={folderRef} type="file" multiple {...({ webkitdirectory: "", directory: "" } as any)} style={{ display: "none" }} onChange={(e) => e.target.files?.length && onMedia([...e.target.files])} />
        {mediaBusy ? (<>
          <div className="bar"><i style={{ width: `${mediaFrac * 100}%` }} /></div>
          <div className="row" style={{ marginTop: 8 }}><span className="small grow">{mediaMsg || "Working"} — keep Yuzu open; the screen stays on</span>{stopRef.current && <button className="btn" onClick={() => stopRef.current?.abort()}>Stop</button>}</div>
        </>) : (<>
          <div className="row">
            <button className="btn primary grow" disabled={busy} onClick={() => mediaRef.current?.click()}>Choose file</button>
            <button className="btn grow" disabled={busy} onClick={onChooseFolder}>Choose media folder</button>
          </div>
          {canPickDir && (
            <div className="field" style={{ marginTop: 10 }}>
              <label>Phone media file straight from Anki <span className="muted">(PC — nothing is stored in this browser)</span></label>
              <div className="row">
                <button className="btn grow" disabled={busy} onClick={pickAnkiFolder}>{ankiDir ? `1. “${ankiDir.name}” · ${ankiDir.handles.size.toLocaleString()} files` : "1. Pick Anki's media folder"}</button>
                <button className="btn primary grow" disabled={busy || !ankiDir} onClick={onPhoneFileFromFolder}>2. Save phone media file…</button>
              </div>
            </div>
          )}
          {canPickDir && <AutoSend busy={busy} />}
          {mediaMsg && <p className="small" style={{ marginBottom: 0 }}>{mediaMsg}</p>}
          {dlParts.length > 0 && <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 6 }}>{dlParts.map((p) => <button key={p.name} className="btn" onClick={() => { downloadBlob(p.blob, p.name); setDlParts((x) => x.filter((y) => y.name !== p.name)); }}>Download {p.name}</button>)}</div>}
          <details className="how"><summary className="small">How to bring your Anki media in</summary>
            <ol className="small muted">
              <li><b>Phone only:</b> in AnkiDroid or Anki, export your collection as <b>.colpkg</b> with <b>“Include media”</b> ticked, then choose that file here. Big libraries take a while; you can stop and run it again — it continues where it left off.</li>
              <li><b>PC first (fastest for big libraries):</b> on the PC, under <b>Phone media file straight from Anki</b>, press <b>1</b> and pick Anki's <code>collection.media</code> folder (Anki → Tools → Check Media → View Files shows it), then <b>2</b> and pick where to save (e.g. Downloads). Copy the file(s) to the phone and choose them here — already shrunk, so they load in minutes.</li>
              <li><b>After that, nothing to do:</b> the PC remembers Anki's folder. Whenever it syncs, your phone gets the media it is missing (new cards included) with its next sync. If the browser asks again after a restart, press <b>Allow</b>.</li>
              <li><b>Study with pictures on the PC too:</b> press <b>Choose media folder</b> and pick the same folder.</li>
              <li>Only files your cards use are kept. Images are resized to phone size (usually 5–10× smaller); sounds stay as they are.</li>
            </ol>
          </details>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn grow" disabled={busy || !mediaStat.stored} onClick={onExportMedia}>Save media file</button>
            <button className="btn" disabled={busy || !mediaStat.bytes} onClick={async () => { if (await confirmSheet({ title: "Remove all media from this device?", sub: "Cards keep working; images and sounds show as placeholders until added again.", yes: "Remove media" })) { setMediaMsg(`Removed ${(await store.clearMedia()).toLocaleString()} files.`); } }}>Remove</button>
          </div>
          {mediaStat.missing.length > 0 && <MissingMedia key={mediaStat.stored} />}
          <button className="btn" style={{ marginTop: 8, width: "100%" }} disabled={busy || !mediaStat.stored} onClick={onCheckMedia}>Check stored files</button>

        </>)}
        <div className="field own-only" style={{ marginTop: 12 }}><label>Hidden fields <span className="muted">(never shown, their pictures never kept)</span></label>
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {s.hiddenFields.map((f) => <button key={f} className="chip hidden-field" onClick={async () => { await store.saveSettings({ hiddenFields: s.hiddenFields.filter((x) => x !== f) }); snackbar(`${f} shows again on every device`, async () => { if (!store.settings.hiddenFields.includes(f)) await store.saveSettings({ hiddenFields: [...store.settings.hiddenFields, f] }); }); }} aria-label={`Show ${f} again`}>{f} ✕</button>)}
            <input placeholder="Add a field name" aria-label="A field name to hide" data-testid="hide-field-name" style={{ flex: "1 1 140px", minWidth: 0 }} onKeyDown={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (e.key === "Enter" && v && !s.hiddenFields.includes(v)) { store.saveSettings({ hiddenFields: [...s.hiddenFields, v] }); (e.target as HTMLInputElement).value = ""; } }} />
            <button className="btn" data-testid="hide-field-add" onClick={(e) => { const box = (e.currentTarget.previousElementSibling as HTMLInputElement | null); const v = box?.value.trim(); if (box && v && !s.hiddenFields.includes(v)) { store.saveSettings({ hiddenFields: [...s.hiddenFields, v] }); box.value = ""; } box?.focus(); } /* 2.8: it was added by the Enter key only, which a phone's keyboard may not show */}>Add</button>
          </div>
          <button className="btn" style={{ marginTop: 8 }} disabled={busy || !mediaStat.bytes} onClick={async () => { const r = await store.pruneMedia(); setMediaMsg(r.files ? `Removed ${r.files.toLocaleString()} pictures no card shows (${(r.bytes / 1048576).toFixed(0)} MB freed).` : "Every stored picture is used by a card."); }}>Remove pictures no card shows</button>
        </div>
        <label className="row small" style={{ margin: "12px 0 6px" }}><input type="checkbox" checked={s.autoplay} onChange={(e) => store.saveSettings({ autoplay: e.target.checked })} /> <span className="grow">Play card sounds automatically<Help about="Play card sounds automatically">Tap the sound button or press R to replay.</Help></span></label>
        <div className="own-only">{store.syncBackend() !== "drive" ? <>
        <label className="row small" style={{ margin: "6px 0" }}><input type="checkbox" checked={s.mediaSync} onChange={(e) => store.saveSettings({ mediaSync: e.target.checked })} /> Share images between devices through the sync repository</label>
        <label className="row small" style={{ margin: "6px 0 0" }}><input type="checkbox" checked={s.mediaDownload} onChange={(e) => store.saveSettings({ mediaDownload: e.target.checked })} /> Download shared images on this device</label>
        <p className="small muted" style={{ marginBottom: 0 }}>Sharing moves 15 MB of images per sync, up to about 900 MB in total — fine for a few thousand images. For a whole library, the media file above is faster and keeps your sync repository small.</p>
        </> : <p className="small muted" style={{ marginBottom: 0 }}>With Google connected, Drive is the master copy of your images and sounds (Settings → Google): every device sends what it has and fetches what its cards need.</p>}</div>
      </div>

      </details>
      </Chapter>
      <Chapter id="sync" title="Sync & backups" sub="where your cards are kept" icon={<IconCloud size={18} />}>
      <GoogleSection githubForm={githubForm} />
      <details className="section" id="s-data"><summary>Backups and data <span className="small muted">{(() => { let at = 0; try { at = Number(localStorage.getItem("yuzu-last-backup") ?? 0); } catch { /* fine */ } return at ? `last backup ${fmtDate(at)}` : "no backup file yet"; })()} · restore · wipe</span></summary>
      <div className="card-box">
        {store.updateCopy && <div className="small" data-testid="update-copy" style={{ margin: "0 0 10px", padding: "8px 10px", border: "2px solid var(--line-soft)" }}>
          A full copy of your {store.updateCopy.cards.toLocaleString()} cards and their history was kept on this device before the update to {store.updateCopy.to} ({fmtDate(store.updateCopy.at)}).{" "}
          <button className="btn" style={{ marginLeft: 6 }} onClick={async () => { const b = await store.updateCopyBlob(); if (b) downloadBlob(b, `yuzu-before-${store.updateCopy!.to}.json`); else snackbar("That copy is no longer on this device"); }}>Save it as a file</button>
          <div className="muted" style={{ marginTop: 4 }}>To go back to it: Restore from a file, below.</div>
        </div>}
        <SafetyRow />
        {!solo() && <SketchyRow />}
        <EverythingBackup busy={dataBusy || busy} lock={dataLock} setBusy={setDataBusy} />
        <div className="small muted" style={{ marginTop: 12 }}>{store.notes.size.toLocaleString()} notes · {store.cards.size.toLocaleString()} cards · {store.reviews.length.toLocaleString()} reviews on this device. The two smaller files below hold no pictures, sounds or books (“Back up everything” does): a quick backup holds only what cannot be rebuilt (reviews, scheduling, settings, your hooks; about 1 MB); the full one adds every card's text and the note types.</div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn grow" disabled={dataBusy} onClick={async () => { if (dataLock.current) return; dataLock.current = true; setDataBusy(true); try { const blob = await store.backupBlob(true); if (await saveFile(blob, `yuzu-quick-${dmy()}.json`)) { try { localStorage.setItem("yuzu-last-backup", String(Date.now())); } catch { /* fine */ } } } catch (err: any) { setDataMsg("Backup failed: " + (err?.message ?? String(err))); } finally { dataLock.current = false; setDataBusy(false); } }}>Quick backup</button>
          <FullBackupButton />
          <button className="btn grow" disabled={dataBusy || busy} onClick={() => restoreRef.current?.click()}>Restore backup</button>
          <input ref={restoreRef} data-testid="restore-input" type="file" multiple accept=".json,.zip,application/json,application/zip" style={{ display: "none" }} onChange={async (e) => {
            const picked = [...(e.target.files ?? [])]; const f = picked[0]; e.target.value = ""; if (!f || dataLock.current) return; setDataMsg("");
            /* 2.1: one backup or restore at a time (a second press used to start a second merge alongside the first) */
            dataLock.current = true; setDataBusy(true);
            try {
            const fail = (m: string) => { setDataMsg("Restore failed: " + m); snackbar("Restore failed"); };
            /* 2.5: a "yuzu-everything" file (or several parts of one): cards, history, settings, pictures, sounds and books in one go */
            const zips = picked.filter((x) => /\.zip$/i.test(x.name) || x.type === "application/zip");
            if (zips.length) {
              if (zips.length < picked.length) { fail("Pick either the yuzu-everything file (with all its parts) or one .json backup, not both at once."); return; }
              const infos: { z: File; info: Awaited<ReturnType<typeof store.describeEverything>> }[] = []; for (const z of zips) { try { infos.push({ z, info: await store.describeEverything(z, inflateRaw) }); } catch (err: any) { fail(`${z.name}: ${err?.message ?? String(err)}`); return; } }
              infos.sort((a, b) => a.info.part - b.info.part); const first = infos[0].info; const c = first.counts;
              const missing = first.parts > 1 ? Array.from({ length: first.parts }, (_, i) => i + 1).filter((n) => !infos.some((x) => x.info.part === n)) : [];
              const sub = `${c.cards.toLocaleString()} cards, ${c.reviews.toLocaleString()} reviews, ${c.media.toLocaleString()} pictures and sounds and ${c.books.toLocaleString()} book${c.books === 1 ? "" : "s"}${first.device ? `, from ${first.device}` : ""}. It merges with what is here: nothing on this device is deleted, and the later change of each card wins.${missing.length ? ` You picked ${infos.length} of its ${first.parts} parts: part ${missing.join(", ")} can be restored afterwards the same way.` : ""}`;
              if (!(await confirmSheet({ title: `Restore everything${first.at ? ` from ${fmtDate(first.at)}` : ""}?`, sub, yes: "Restore", danger: false }))) return;
              try {
                const sum = { notes: 0, cards: 0, reviews: 0, media: 0, mediaAlready: 0, mediaFailed: 0, books: 0, booksFailed: 0, settings: 0, look: false };
                await holdAwake(async () => { for (const { z, info } of infos) { const r = await store.restoreEverything(z, inflateRaw, (m) => setDataMsg(`${infos.length > 1 ? `Part ${info.part} of ${info.parts}: ` : ""}${m}`)); sum.notes += r.notes; sum.cards += r.cards; sum.reviews += r.reviews; sum.media += r.media; sum.mediaAlready += r.mediaAlready; sum.mediaFailed += r.mediaFailed; sum.books += r.books; sum.booksFailed += r.booksFailed; sum.settings += r.settings; sum.look ||= r.look; } });
                setDataMsg(`Restored: ${sum.cards.toLocaleString()} cards, ${sum.notes.toLocaleString()} notes and ${sum.reviews.toLocaleString()} reviews merged, ${sum.media.toLocaleString()} pictures and sounds added${sum.mediaAlready ? ` (${sum.mediaAlready.toLocaleString()} were here already)` : ""}${sum.books ? `, ${sum.books} book${sum.books === 1 ? "" : "s"} back on the shelf` : ""}${sum.settings ? "; study settings taken from the backup" : ""}${sum.look ? "; look and sound too" : ""}.${sum.mediaFailed ? ` ${sum.mediaFailed.toLocaleString()} files in the backup could not be read.` : ""}${sum.booksFailed ? ` ${sum.booksFailed} book${sum.booksFailed === 1 ? "" : "s"} could not be saved on this device (is its storage full?).` : ""}${missing.length ? ` Still to restore: part ${missing.join(", ")}.` : ""} If you sync, sign in to Google again in Settings.`);
                snackbar("Everything restored");
              } catch (err: any) { fail(err?.message ?? String(err)); }
              return;
            }
            let data: any; try { data = JSON.parse(await f.text()); } catch { fail(`${f.name} is not a backup file Yuzu can read.`); return; }
            let info; try { info = store.describeBackupFile(data); } catch (err: any) { fail(err?.message ?? String(err)); return; }
            const what = `${info.cards.toLocaleString()} cards${info.notes ? `, ${info.notes.toLocaleString()} notes` : ""} and ${info.reviews.toLocaleString()} reviews`;
            if (!(await confirmSheet({ title: `Merge the backup${info.at ? ` from ${fmtDate(info.at)}` : ""} into this device?`, sub: `${info.quick ? "A quick backup: " : ""}${what}. Cards and reviews merge with what is here (the later change of each wins).${info.settings ? " Your study settings are replaced by the backup's; this device's name, sync and look stay as they are." : ""}`, yes: "Merge backup", danger: false }))) return;
            try { const r = await store.restore(data); const m = `Restored: ${r.cards.toLocaleString()} cards, ${r.notes.toLocaleString()} notes and ${r.reviews.toLocaleString()} reviews merged${r.settings ? "; study settings taken from the backup" : ""}.`; setDataMsg(m); snackbar("Backup merged"); }
            catch (err: any) { fail(err?.message ?? String(err)); }
            } finally { dataLock.current = false; setDataBusy(false); }
          }} />
        </div>
        {dataMsg && <p className="small" role="status" style={{ margin: "8px 0 0" }}>{dataMsg}</p>}
        <WipeButton media={mediaStat.stored} />
      </div>
      </details>
      </Chapter>
      <Chapter id="help" title="Help" sub="when something looks wrong" icon={<IconHelp size={18} />}>
      <details className="section" id="s-diag"><summary>Diagnostics <span className="small muted">storage, errors, repair the app</span></summary>
      <Diagnostics />
      </details>
      </Chapter>
      </div>
      <FixEntry />
      <p className="small muted" style={{ textAlign: "center", marginTop: 24 }}>Yuzu {__VERSION__}</p>
      </div>
    </div>
  );
}

function Diagnostics() {
  const [info, setInfo] = useState<{ quota?: string; persisted?: string; lastError?: any; sw?: string }>({});
  useEffect(() => { (async () => {
    const out: typeof info = {};
    try { const e = await navigator.storage?.estimate?.(); if (e?.usage !== undefined) out.quota = `${(e.usage / 1048576).toFixed(0)} MB used${e.quota ? ` of ${(e.quota / 1048576 / 1024).toFixed(1)} GB available` : ""}`; } catch { /* unsupported */ }
    try { out.persisted = (await navigator.storage?.persisted?.()) ? "yes (browser will not evict it)" : "not guaranteed"; } catch { /* unsupported */ }
    try { out.lastError = await getMeta<any>("lastError", null); } catch { /* ignore */ }
    try { out.sw = (await navigator.serviceWorker?.getRegistration())?.active ? "active" : "none"; } catch { /* ignore */ }
    setInfo(out);
  })(); }, []);
  return (
    <div className="card-box small">
      <div>Storage: {info.quota ?? "…"} · persistent: {info.persisted ?? "…"} · offline cache: {info.sw ?? "…"}</div>
      {store.loadNotes.length > 0 && <div className="muted" style={{ marginTop: 6 }}>On load: {store.loadNotes.join("; ")}</div>}
      {info.lastError && <div className="muted" style={{ marginTop: 6 }}>Last error ({fmtDateTime(info.lastError.at)}, {info.lastError.where}): {info.lastError.message}</div>}
      <ProblemLog />
      <button className="btn block" style={{ marginTop: 10 }} onClick={repairApp}>Repair app (reload the latest version, keep data)</button>
    </div>
  );
}

/** 2.0: the last problems on this device and one button that copies a report Claude can read (no card text in it). */
function ProblemLog() {
  const [errs, setErrs] = useState(readErrors); const [what, setWhat] = useState("");
  return <div className="problem-log" style={{ marginTop: 10 }}>
    <div className="row" style={{ gap: 8, alignItems: "center" }}><b className="grow">{errs.length ? `${errs.length} problem${errs.length === 1 ? "" : "s"} logged` : "No problems logged"}</b>{errs.length > 0 && <button className="chip" onClick={() => { clearErrors(); setErrs([]); }}>Clear</button>}</div>
    {errs.length > 0 && <ul className="muted" style={{ maxHeight: 180, overflow: "auto", paddingLeft: 18, margin: "6px 0" }}>{errs.slice(0, 10).map((e) => <li key={e.at}>{fmtDateTime(e.at)} · {e.where}: {e.message}</li>)}</ul>}
    <div className="field" style={{ marginTop: 6 }}><label htmlFor="diag-what">What were you doing? (optional)</label><input id="diag-what" value={what} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. answered a choice card and it moved on by itself" /></div>
    <button className="btn primary block" onClick={async () => { const r = await copyReport(what.trim()); snackbar(r === "copied" ? "Report copied: paste it wherever you ask for help" : "Report saved as a file: send it wherever you ask for help"); }}>Copy a report</button>
    <p className="muted" style={{ margin: "4px 0 0" }}>It holds the version, browser, screen, storage, counts, settings, speed and these problems. No card text.</p>
    {speedLine() && <p className="muted" data-testid="speed-line" style={{ margin: "4px 0 0" }}>Speed on this device: {speedLine()}.</p>}
  </div>;
}

/** The full list of files the cards use that this device doesn't have, by deck, with a CSV to check against Anki. */
function MissingMedia() {
  const [list, setList] = useState<ReturnType<typeof store.missingMedia> | null>(null);
  const byDeck = useMemo(() => { const m = new Map<string, NonNullable<typeof list>>(); for (const x of list ?? []) { const k = x.deck.split("::").slice(0, 4).join(" › ") || "(no deck)"; (m.get(k) ?? m.set(k, []).get(k)!).push(x); } return [...m].sort((a, b) => b[1].length - a[1].length); }, [list]);
  function saveCsv() {
    const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [["file", "type", "notes using it", "deck", "example card text", "note id"].map(q).join(","), ...(list ?? []).map((x) => [x.name, x.kind, x.notes, x.deck, x.example, x.noteId].map(q).join(","))];
    void saveFile(new Blob(["\ufeff" + rows.join("\r\n")], { type: "text/csv" }), `yuzu-missing-media-${dmy()}.csv`);
  }
  return (
    <details className="how" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !list) setTimeout(() => setList(store.missingMedia()), 30); }}>
      <summary className="small">Show what's missing</summary>
      {!list ? <p className="small muted">Looking…</p> : (<>
        <p className="small muted">{list.length.toLocaleString()} files ({list.filter((x) => x.kind === "image").length.toLocaleString()} images, {list.filter((x) => x.kind === "sound").length.toLocaleString()} sounds, {list.filter((x) => x.kind === "other").length.toLocaleString()} other). If Anki's <b>Tools → Check Media</b> lists the same names under “Missing”, they are missing in Anki too and nothing on this device can fix them.</p>
        <button className="btn" onClick={saveCsv}>Save the list (CSV)</button>
        {byDeck.map(([deck, xs]) => (
          <details key={deck} className="how" style={{ marginTop: 6 }}><summary className="small"><b>{xs.length}</b> · {deck}</summary>
            <ul className="small muted health-list" style={{ maxHeight: "none" }}>{xs.slice(0, 150).map((x) => <li key={x.name}><b className="health-file">{x.name}</b>{x.example ? <> — “{x.example}”</> : null}{x.notes > 1 ? ` (${x.notes} notes)` : ""}</li>)}{xs.length > 150 ? <li>… {xs.length - 150} more in the CSV</li> : null}</ul>
          </details>))}
      </>)}
    </details>
  );
}

/** PC: Anki's media folder linked once → every sync sends the other devices the media they are missing. */
function AutoSend({ busy }: { busy: boolean }) {
  const [, setTick] = useState(0);
  useEffect(() => { store.loadAnkiFolderState().then(() => setTick((t) => t + 1)); return store.subscribe(() => setTick((t) => t + 1)); }, []);
  const others = store.otherWants();
  return (
    <div className="field" style={{ marginTop: 10 }}>
      <label>Send new media automatically <span className="muted">(PC with Anki)</span></label>
      {store.ankiDirAccess === "none" ? (
        <p className="small muted" style={{ margin: "0 0 6px" }}>Press <b>1. Pick Anki's media folder</b> once. From then on, whenever this PC syncs, your phone gets the pictures and sounds it is missing — new cards included. Nothing to copy by hand.</p>
      ) : store.ankiDirAccess === "prompt" ? (
        <div className="row"><span className="small grow">Linked to <b>{store.ankiDirName}</b> — the browser wants your OK again after a restart.</span><button className="btn primary" disabled={busy} onClick={() => store.allowAnkiFolder()}>Allow</button></div>
      ) : (
        <div className="row"><span className="small grow">✓ Linked to <b>{store.ankiDirName}</b>. Each sync sends what your other devices are missing.</span><button className="btn" disabled={busy} onClick={() => store.unlinkAnkiFolder()}>Unlink</button></div>
      )}
      {others.length > 0 && <ul className="small muted" style={{ margin: "6px 0 0" }}>{others.map((w) => <li key={w.device}><b>{w.device}</b>: {w.total ? `missing ${w.total.toLocaleString()} file${w.total === 1 ? "" : "s"}` : "has everything"} <span className="muted">(as of {fmtDateTime(w.at)})</span></li>)}</ul>}
      {store.sendNote && <p className="small" style={{ margin: "6px 0 0" }}>{store.sendNote}</p>}
    </div>
  );
}

/** The last simulated curve, kept across visits to Settings (it took 0.2–0.8 s to redo on every visit). */
let tradeoffMemo: { key: string; curve: Awaited<ReturnType<typeof retentionTradeoff>>["curve"] } | null = null;
/** Target recall as a slider: under the thumb, live, what that choice costs (a simulated year with the user's own data). */
function RetentionSlider() {
  // 2.1: with "No limits" on (stored as 9999) the simulated year uses the pace of new cards actually kept over the last two weeks
  const s = store.settings; const perDay = useMemo(() => {
    if (s.newPerDay < 9999) return Math.max(1, s.newPerDay || 10);
    const from = Date.now() - 14 * 86400000; let n = 0;
    for (let i = store.reviews.length - 1; i >= 0; i--) { const r = store.reviews[i]; if (r.ts < from) break; if (r.state === "new") n++; }
    return Math.max(1, Math.min(200, Math.round(n / 14)) || 20);
  }, [s.newPerDay, store.reviews.length >> 9]);
  const [rows, setRows] = useState<{ key: string; curve: Awaited<ReturnType<typeof retentionTradeoff>>["curve"] } | null>(() => tradeoffMemo);
  const key = `${perDay}:${s.scheduler.w.join(",")}:${store.reviews.length >> 9}`; // redo when the inputs change (or every ~500 reviews)
  useEffect(() => {
    if (rows?.key === key) return; let live = true;
    const t = setTimeout(() => retentionTradeoff(s.scheduler.w, store.reviews, { perDay, from: 0.8, to: 0.95 }).then((r) => { tradeoffMemo = { key, curve: r.curve }; if (live) setRows(tradeoffMemo); }), 400);
    return () => { live = false; clearTimeout(t); };
  }, [key]);
  const at = (v: number) => rows?.key === key ? rows.curve.find((r) => Math.abs(r.r - v) < 0.001) : undefined;
  const now = at(s.scheduler.desiredRetention);
  return (
    <div className="field">
      <Slider label="Target recall (FSRS-6)" value={s.scheduler.desiredRetention} min={0.8} max={0.95} step={0.01} format={(v) => `${Math.round(v * 100)}%`}
        sub="The chance you still remember a card when it comes back. Higher = more reviews."
        onCommit={(v) => store.saveSettings({ scheduler: { ...s.scheduler, desiredRetention: Math.round(v * 100) / 100 } })}
        below={(v) => { const r = at(v); return (
          <div className="kit-cost small">{!r ? <span className="muted">Working out what each choice costs you…</span> : (<>
            <span data-hint={`Study per day|A simulated year of ${perDay} new cards a day with your tuned scheduler, answer times and rating mix.`}><b>{r.minutesPerDay.toFixed(0)} min</b> a day{now && Math.abs(v - s.scheduler.desiredRetention) > 0.001 ? <span className="muted"> ({r.minutesPerDay >= now.minutesPerDay ? "+" : "−"}{Math.abs(r.minutesPerDay - now.minutesPerDay).toFixed(0)})</span> : null}</span>
            <span data-hint="Still remembered|Of everything learned in that year, the share you'd still recall at its end."><b>{Math.round(r.rememberedShare * 100)}%</b> still remembered after a year</span>
          </>)}</div>); }} />
      <p className="small muted" style={{ margin: 0 }}>Below ~85% you save time but forget more; above ~90% each extra point costs a lot more time. For medicine, 85–90% is the usual sweet spot.</p>
    </div>
  );
}

/** "3,897 images, 35 sounds, 2 template files": the same set (store.mediaStatus) everywhere the screen counts media. */
function mediaParts(m: ReturnType<typeof store.mediaStatus>) { const other = m.total - m.images.total - m.sounds.total; return [`${m.images.total.toLocaleString()} images`, `${m.sounds.total.toLocaleString()} sounds`, other > 0 && `${other.toLocaleString()} template file${other === 1 ? "" : "s"}`].filter(Boolean).join(", "); }

/** Today as dd-mm-yyyy for file names. */
function dmy(d = new Date()) { return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`; }

function downloadBlob(blob: Blob, name: string) { void saveFile(blob, name); }

/** Per-device switches (like Orange): vibration and animations. Reduced-motion in the system is respected too. */
function DeviceToggles() {
  const get = (k: string) => { try { return localStorage.getItem(k) !== "off"; } catch { return true; } };
  const [h, setH] = useState(() => get("yuzu-haptics")); const [fx, setFx] = useState(() => get("yuzu-effects"));
  const [hold, setHold] = useState<"yuzu" | "system">(() => { try { return localStorage.getItem("yuzu-hold") === "system" ? "system" : "yuzu"; } catch { return "yuzu"; } });
  const set = (k: string, on: boolean) => { try { localStorage.setItem(k, on ? "on" : "off"); } catch { /* fine */ } };
  return (<>
    <label className="row small" style={{ margin: "12px 0 0" }}><input type="checkbox" checked={h} onChange={(e) => { setH(e.target.checked); set("yuzu-haptics", e.target.checked); if (e.target.checked) navigator.vibrate?.(12); }} /> Vibration (Android): ratings, holds, drags</label>
    <div style={{ marginTop: 12 }}><div className="row" style={{ gap: 8, margin: "0 0 4px" }}><span className="small grow">Holding a word on a card</span></div>
      <div className="seg card-seg" role="radiogroup" aria-label="Holding a word on a card">{(["yuzu", "system"] as const).map((k) => <button key={k} role="radio" aria-checked={hold === k} className={hold === k ? "on" : ""} onClick={() => { setHold(k); try { localStorage.setItem("yuzu-hold", k); } catch { /* fine */ } }}>{k === "yuzu" ? "Yuzu" : "System"}</button>)}</div>
      <span className="small muted">{hold === "yuzu" ? "Yuzu looks the word up: find it in your other cards, translate or define it, copy, share, or hand it to the phone's own menu." : "The phone's own selection and translator take over, like in any app. The ⋯ button at the top has the card menu."}</span>
    </div>
    <label className="row small" style={{ margin: "8px 0 0" }}><input type="checkbox" checked={fx} onChange={(e) => { setFx(e.target.checked); set("yuzu-effects", e.target.checked); document.documentElement.dataset.effects = e.target.checked ? "on" : "off"; }} /> <span className="grow">Animations and effects<Help about="Animations and effects">Card fly-off, sheets sliding.</Help></span></label>
  </>);
}

/** Light weekdays and a break: the load balancer steers new due dates away from them (Anki 24.11's "easy days"). */
function EasyDays() {
  const s = store.settings; const days = s.easyDays ?? [1, 1, 1, 1, 1, 1, 1];
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]; const order = [5, 6, 0, 1, 2, 3, 4]; // the user's week starts on Friday
  const next = (v: number) => (v >= 1 ? 0.5 : v > 0 ? 0 : 1);
  return (
    <div className="field">
      <label>Each weekday (tap to change)</label>
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {order.map((d) => <button key={d} className={"chip" + (days[d] < 1 ? " orange" : "")} data-hint={`${names[d]}|Tap to cycle: normal → light (about half the reviews) → off (as few as the schedule allows).`} onClick={() => { const e = [...days]; e[d] = next(e[d]); store.saveSettings({ easyDays: e }); }}>{names[d]} · {days[d] >= 1 ? "normal" : days[d] > 0 ? "light" : "off"}</button>)}
      </div>
      <div className="break-dates" style={{ marginTop: 8 }}>
        <span className="small">Break from</span><DateField label="Break from" value={s.breakFrom} onChange={(v) => { if (v && s.breakTo && s.breakTo < v) { store.saveSettings({ breakFrom: v, breakTo: "" }); snackbar("Break end cleared: it was before the new start"); } else store.saveSettings({ breakFrom: v }); }} />
        <span className="small">Break to</span><DateField label="Break to" value={s.breakTo} min={s.breakFrom || undefined} onChange={(v) => store.saveSettings({ breakTo: v })} />
        {(s.breakFrom || s.breakTo) && <button className="chip" onClick={() => store.saveSettings({ breakFrom: "", breakTo: "" })}>Clear</button>}
      </div>
      {s.breakFrom && s.breakTo && s.breakTo < s.breakFrom && <span className="small" role="alert" style={{ color: "var(--again)" }}>The break ends before it starts, so it does nothing: set the end on or after {s.breakFrom.split("-").reverse().join("/")}.</span>}
      <span className="small muted">Each answer's next date moves by a day or two within the scheduler's normal spread to the quietest day — so reviews avoid light days, off days and your break (e.g. a night-shift week). No card is pushed past what the spread allows.</span>
    </div>
  );
}


/** 2.0.2: one button at the top does it all (Google sign-in, cards, media, Citrus); this folded section keeps the options. */
function GoogleSection({ githubForm }: { githubForm: ReactNode }) {
  const s = store.settings; const g = s.google; const signed = store.googleSignedIn(); const ds = store.driveState(); const sy = s.sync; const drive = store.syncBackend() === "drive";
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const ghReady = !!(sy.owner && sy.repo && sy.token); // GitHub filled in: switching to it keeps cards syncing
  const setG = (patch: Partial<typeof g>) => store.saveSettings({ google: { ...g, ...patch } });
  const setSync = (patch: Partial<typeof sy>) => store.saveSettings({ sync: { ...store.settings.sync, ...patch } });
  const act = async (f: () => Promise<string | void>) => { setBusy(true); setMsg(""); try { const m = await f(); if (m) setMsg(m); } catch (e: any) { setMsg(e?.message ?? String(e)); } finally { setBusy(false); } };
  const coming: string[] = []; const d = new Date();
  for (let i = 0; i < 10; i++) { const iso = store.isoToday(d); const sh = store.shiftOn(iso); if (sh && sh.kind !== "off") coming.push(`${iso.slice(8, 10)}/${iso.slice(5, 7)} ${sh.kind === "night" ? "night" : sh.kind === "leave" ? "leave" : "day"} ${sh.code}`); d.setDate(d.getDate() + 1); }
  const plan = store.planToday(); const months = Object.keys(g.rota ?? {}).sort();
  return (
    <details className="section" id="s-google"><summary>{solo() ? "Use Yuzu on a second device" : "Sync settings"} <span className="small muted">{solo() ? "optional" : signed ? `Google Drive${store.googleEmail() ? " · " + store.googleEmail() : ""}` : drive || !ghReady ? "Google not connected" : "GitHub"}</span></summary>
      <div className="card-box">
        <div className="solo-only"><p className="small muted" style={{ margin: "0 0 10px" }}>One phone needs none of this: a backup file is enough. To use the same cards on a second device, connect a Google account on both. Google only lets in accounts that Yuzu's owner has added.</p><button className="btn" onClick={() => { syncEverything(); }}>Connect Google</button></div>
        <div className="own-only">
        <label className="row small" style={{ margin: 0 }}><input type="checkbox" checked={sy.auto} onChange={(e) => setSync({ auto: e.target.checked })} /> Sync by itself after changes</label>
        <label className="row small" style={{ margin: "10px 0 0" }} data-hint="Sync first?|When you start a study session and another device has synced since this one last did, Yuzu asks once whether to sync first. One small request per session; never when offline or right after a sync."><input type="checkbox" checked={sy.ask !== false} onChange={(e) => setSync({ ask: e.target.checked })} /> Before studying, ask to sync first when another device is ahead</label>
        <label className="row small" style={{ margin: "10px 0 0" }}><input type="checkbox" checked={g.driveMedia} onChange={(e) => setG({ driveMedia: e.target.checked })} /> Pictures and sounds sync through Drive</label>
        {ds && g.driveMedia && <p className="small muted" style={{ margin: "4px 0 0 24px" }}>{ds.onDrive.toLocaleString()} on Drive{ds.complete ? "" : " (still listing)"} · {ds.toUpload.toLocaleString()} to send · {ds.toDownload.toLocaleString()} to fetch{ds.downBytes ? ` (${(ds.downBytes / 1048576).toFixed(0)} MB)` : ""}</p>}
        <label className="row small" style={{ margin: "12px 0 0" }}><input type="checkbox" checked={g.shiftDays} onChange={(e) => setG({ shiftDays: e.target.checked })} /> My shifts make light days</label>
        {g.shiftDays && <div style={{ marginLeft: 24 }}>
          <p className="small muted" style={{ margin: "4px 0 0" }}>{store.shifts ? "Shifts come from Opus (your swaps and overtime included)" : store.plan?.days ? "Shifts come from Citrus Maxima's plan" : months.length ? `Rota read from Drive for ${months.map((m) => m.slice(5, 7) + "/" + m.slice(0, 4)).join(", ")}` : "No shifts yet: Opus shares them once it has your rota (or save the month's .xlsx into the Rotas folder on Drive)"}.{coming.length ? ` Coming up: ${coming.join(" · ")}` : ""}</p>
          {!store.shifts && !store.plan?.days && <div className="field"><label>My name as written in the schedule</label><input defaultValue={g.rotaName} onBlur={(e) => setG({ rotaName: e.target.value.trim() || "Amro" })} placeholder="Amro" /></div>}
        </div>}
        {plan.length > 0 && <p className="small" style={{ margin: "10px 0 0" }}>{plan[0].accepted ? "Citrus planned" : "Citrus suggests"} for today: {plan.map((b) => `${b.start || "any time"}${b.end ? `–${b.end}` : ""} · ${b.minutes || "?"} min`).join(", ")}</p>}
        <div className="row small" style={{ gap: 8, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
          <label className="row small grow" style={{ margin: 0 }}><input type="checkbox" checked={!!store.settings.citrusPlans} onChange={(e) => store.saveSettings({ citrusPlans: e.target.checked })} /> Let Citrus plan Yuzu time</label>
          <button className="btn" disabled={busy || !signed} onClick={() => act(async () => { if (!(await store.renewOnTap())) return "Google needs a tap to reconnect first"; return (await store.writeHubStatus(true)) ? "Sent to Citrus" : "Nothing new to tell Citrus"; })}>Tell Citrus now</button>
        </div>
        </div>
        <div className="field" style={{ marginTop: 12 }}><label>This device's name</label><input defaultValue={s.deviceName} onBlur={(e) => store.saveSettings({ deviceName: e.target.value })} placeholder="S25 Ultra" /></div>
        {signed && store.syncBackend() === "drive" && <details className="how" style={{ marginTop: 10 }} onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) act(async () => { await store.refreshBackups().catch(() => {}); }); }}><summary className="small">Backups on Drive{store.backups.at ? ` (${store.backups.list.length})` : ""}</summary>
          <p className="small muted" style={{ margin: "6px 0" }}>Once a day, after a sync that changed something, Drive copies the whole collection into <b>My Apps/Yuzu/backups/&lt;date&gt;</b> (nothing is uploaded again). The last 7 days and one a week for 4 weeks are kept. <b>Bring back deleted</b> restores the notes, cards and reviews deleted since that day; cards retired as mastered and merged duplicates stay as they are. <b>Roll back</b> makes the collection what it was that day: every note and card goes back to its state then (retired and merged ones included), notes added since are deleted and reviews made since are removed. Settings are not touched. Both show the numbers and ask first.</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><button className="btn" disabled={busy || store.backups.busy} onClick={() => act(async () => { if (!(await store.renewOnTap())) return "Google needs a tap to reconnect first"; return store.backupNow(true); })}>Back up now</button>{store.backups.busy && <span className="small muted">{store.backups.message}</span>}</div>
          {!store.backups.at && <p className="small muted">Looking on Drive…</p>}
          {store.backups.at && !store.backups.list.length && <p className="small muted">No backups on Drive yet.</p>}
          {store.backups.list.map((b) => <div key={b.name} className="backup-row small" data-testid="backup-row">
            <span className="when"><b>{backupDay(b.name)}</b>{b.at ? <span className="muted"> {fmtTime(b.at)}</span> : null}{b.counts ? <span className="muted" style={{ display: "block" }}>{b.counts.cards.toLocaleString()} cards · {b.counts.notes.toLocaleString()} notes · {b.counts.reviews.toLocaleString()} reviews</span> : null}</span>
            <button className="btn" disabled={busy} onClick={() => act(async () => {
              if (!(await store.renewOnTap())) return "Google needs a tap to reconnect first"; const day = b.name.split("-").reverse().join("/");
              const p = await store.previewBackup(b.name, "missing"); const kept = [p.retiredSkipped ? `${p.retiredSkipped.toLocaleString()} card${p.retiredSkipped === 1 ? "" : "s"} retired as mastered` : "", p.mergedSkipped ? `${p.mergedSkipped.toLocaleString()} merged duplicate${p.mergedSkipped === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
              if (!p.notes && !p.cards && !p.reviews) return `Nothing deleted since ${day}${kept ? ` (${kept} stay as they are)` : ""}`;
              if (!(await confirmSheet({ title: `Bring back what was deleted since ${day}?`, sub: `${p.notes.toLocaleString()} notes, ${p.cards.toLocaleString()} cards and ${p.reviews.toLocaleString()} reviews come back.${kept ? ` ${kept[0].toUpperCase() + kept.slice(1)} stay as they are.` : ""}`, yes: "Bring them back", danger: false }))) return;
              const r = await store.restoreBackup(b.name, "missing"); return `Brought back ${r.notes.toLocaleString()} notes, ${r.cards.toLocaleString()} cards, ${r.reviews.toLocaleString()} reviews`; })}>Bring back deleted</button>
            <button className="btn danger" disabled={busy} onClick={() => act(async () => {
              if (!(await store.renewOnTap())) return "Google needs a tap to reconnect first"; const day = b.name.split("-").reverse().join("/");
              const p = await store.previewBackup(b.name, "all");
              if (!p.notes && !p.cards && !p.reviews && !p.notesRemoved && !p.cardsRemoved && !p.reviewsRemoved) return `The collection is already as it was on ${day}`;
              if (!(await confirmSheet({ title: `Roll the collection back to ${day}?`, sub: `${p.notes.toLocaleString()} notes and ${p.cards.toLocaleString()} cards go back to how they were${p.unretired ? ` (${p.unretired.toLocaleString()} retired cards return)` : ""}; ${p.notesRemoved.toLocaleString()} notes (${p.cardsRemoved.toLocaleString()} cards) added since are deleted; ${p.reviewsRemoved.toLocaleString()} reviews made since are removed${p.reviews ? ` and ${p.reviews.toLocaleString()} come back` : ""}. Progress since then is lost.`, yes: "Roll back" }))) return;
              const r = await store.restoreBackup(b.name, "all"); return `Rolled back to ${day}: ${(r.notes + r.cards).toLocaleString()} notes and cards reset, ${r.notesRemoved.toLocaleString()} notes added since deleted, ${r.reviewsRemoved.toLocaleString()} later reviews removed`; })}>Roll back</button>
          </div>)}
        </details>}
        {store.syncLog.length > 0 && (
          <details style={{ marginTop: 8 }}>
            <summary className="small muted">Sync history</summary>
            <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {store.syncLog.map((l) => <li key={l.at} className={l.ok ? "" : "muted"}>{fmtDateTime(l.at)} · {l.ok ? "✓" : "✗"} {l.message} ({(l.ms / 1000).toFixed(1)} s)</li>)}
            </ul>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn" onClick={async () => { if (await confirmSheet({ title: "Re-check everything?", sub: "Nothing is deleted. The next sync compares every file with the repository and re-sends what differs.", yes: "Re-check on next sync", danger: false })) { await store.resetSyncState(); store.sync(); } }}>Re-check everything</button>
              {store.syncBackend() !== "drive" && <button className="btn" onClick={async () => { setMsg("Compacting…"); setMsg(await store.compactNow()); }}>Compact history</button>}
            </div>
            {store.syncBackend() !== "drive" && <p className="small muted" style={{ marginBottom: 0 }}>Compacting folds the repository's history into one commit so it stays the size of your collection; Yuzu does this by itself every 300 syncs.</p>}
          </details>
        )}
        <ReplacedEdits />
        <details className="how" style={{ marginTop: 10 }}><summary className="small">Other ways to sync</summary>
          <SignInWay />
          {signed && <p className="small muted" style={{ margin: "8px 0 0" }}>Cards go through <b>{drive ? "Google Drive" : "GitHub"}</b>. {store.syncBackend() === "drive" ? (ghReady && <button className="chip" onClick={async () => { if (!(await confirmSheet({ title: "Sync through GitHub instead of Drive?", sub: `Cards will sync with ${s.sync.owner}/${s.sync.repo} from now on. Drive keeps its copy but stops getting new changes from this device.`, yes: "Use GitHub", danger: false }))) return; await store.saveSettings({ sync: { ...s.sync, backend: "github" } }); snackbar("Cards now sync through GitHub", async () => { await store.saveSettings({ sync: { ...store.settings.sync, backend: "drive" } }); }); }}>Use GitHub instead</button>) : <button className="chip orange" onClick={() => { store.saveSettings({ sync: { ...s.sync, backend: "drive" } }); store.scheduleSync(500); }}>Use Drive</button>}</p>}
          <div style={{ marginTop: 10 }}>{githubForm}</div>
          <button className="btn" disabled={!ghReady} onClick={() => act(async () => { setMsg("Checking…"); return (await new GitHubSync({ owner: sy.owner, repo: sy.repo, token: sy.token }).check()).message; })}>Test GitHub</button>
          <details className="how" style={{ marginTop: 10 }}><summary className="small">Client ID (advanced)</summary>
          <div className="field"><label>Google Cloud web client</label><input defaultValue={g.clientId} autoCapitalize="none" placeholder="built in" onBlur={(e) => setG({ clientId: e.target.value.trim() })} /><span className="small muted">Empty = the client built into Yuzu{solo() ? "" : ", shared with Citrus Maxima and Orange"}. This app's address ({typeof location !== "undefined" ? location.origin : ""}) must be among that client's authorised JavaScript origins.</span></div>
        </details>
        </details>
        {signed && <div className="row" style={{ marginTop: 12 }}><button className="btn" disabled={busy} onClick={async () => { const drive = store.syncBackend() === "drive"; if (!(await confirmSheet(drive ? { title: "Stop syncing through Drive?", sub: `This device will not sync its cards until you connect Google again${ghReady ? "" : " or set up GitHub under Other ways to sync"}. Shifts, Citrus's plan and Drive media stop too. Nothing is deleted. This signs out all your Citrus apps, on every device.`, yes: "Sign out" } : { title: "Sign out of all Citrus apps?", sub: "Shifts, Citrus's plan and Drive media stop until you connect again. Nothing is deleted. This signs out all your Citrus apps, on every device.", yes: "Sign out" }))) return; act(async () => { await store.googleDisconnect(); return drive ? "Signed out: cards are not syncing until you connect Google again or set up GitHub" : "Signed out"; }); }}>Sign out of all Citrus apps</button></div>}
        {msg && <p className="small" style={{ marginBottom: 0 }}>{msg}</p>}
      </div>
    </details>
  );
}

/** One button for everything: connects Google if needed (or renews it), then cards, media and Citrus in one go. */
export async function syncEverything(): Promise<void> {
  if (isBusy()) { snackbar("Syncing waits until the import finishes"); return; }
  try {
    const signed = store.googleSignedIn(); const github = store.syncBackend() !== "drive" && store.syncConfigured();
    // not signed in (or Google can only renew by leaving the page): Google first; afterwards Yuzu syncs everything by itself
    if ((!signed && !github) || (signed && !store.googleConnected() && store.signInLeaves())) { await store.googleConnect(); return; }
    // 2.4.2: signed in the hour-long way while Yuzu can keep this device signed in: Google's screen once, now, instead of waiting for the hour to end
    if (signed && store.lastingSignInDue()) {
      try { await store.googleConnect(); return; }
      catch (e: any) { store.skipLastingSignIn(); snackbar(`${e?.message ?? "Google sign-in didn't finish."} Syncing with the sign-in you have.`); }
    }
    await store.sync("manual"); // renews Google from this tap, syncs the cards, then media, Citrus's plan and the rota
  } catch (e: any) { snackbar(e?.message ?? String(e)); }
}
function lastSynced(): number { let t = store.syncStatus.state === "ok" ? store.syncStatus.at : 0; for (const l of store.syncLog) if (l.ok && l.at > t) t = l.at; return t; }
function SyncTop() {
  const busyNow = useSyncExternalStore(onBusyChange, isBusy, isBusy);
  const st = store.syncStatus; const gs = store.googleStatus; const signed = store.googleSignedIn(); const github = store.syncBackend() !== "drive" && store.syncConfigured();
  const working = st.state === "syncing" || gs.state === "working";
  const label = working ? "Syncing…" : !signed && !github ? "Sign in to Google and sync" : signed && !store.googleConnected() && store.signInLeaves() ? "Sign in and sync" : signed && store.lastingSignInDue() ? "Stay signed in and sync" : "Sync";
  const err = st.state === "error" ? st.message : gs.state === "error" && signed ? gs.message : "";
  const at = lastSynced();
  const line = busyNow ? "Sync waits for the import" : working ? (st.state === "syncing" ? st.message : gs.message) : err || (st.state === "idle" && st.message ? st.message : at ? `Synced ${Date.now() - at < 20 * 3600000 ? fmtTime(at) : fmtDateTime(at)}` : "");
  return <div className="sync-top" data-testid="sync-top">
    <button className="btn primary" disabled={working || busyNow} onClick={() => { syncEverything(); }}><IconCloud size={18} /> {label}</button>
    {line && <span className={"small sync-line" + (err ? " bad" : "")} role="status" aria-live="polite">{line}</span>}
  </div>;
}
/** The green "syncs" tag on a group: a button that syncs now and shows how it is going. */
function SyncTag({ title }: { title: string }) {
  const st = store.syncStatus; const working = st.state === "syncing" || store.googleStatus.state === "working";
  return <button type="button" className="where sync" title={`${title}. Tap to sync now.`} disabled={working} onClick={(e) => { e.preventDefault(); e.stopPropagation(); syncEverything(); }}>{working ? "syncing…" : st.state === "error" ? "sync again" : "syncs"}</button>;
}

/** "Delete everything": says exactly what goes, offers a full backup first, and needs DELETE typed (the one fully destructive action). */
function WipeButton({ media }: { media: number }) {
  const [open, setOpen] = useState(false); const [typed, setTyped] = useState(""); const [saved, setSaved] = useState(false);
  const s = store.settings; const pl = (x: number, one: string, many = one + "s") => `${x.toLocaleString()} ${x === 1 ? one : many}`;
  const ready = typed.trim().toUpperCase() === "DELETE";
  const close = () => { setOpen(false); setTyped(""); setSaved(false); };
  return (<>
    <button className="btn danger block" style={{ marginTop: 10 }} onClick={() => setOpen(true)}>Delete everything on this device</button>
    {open && <ActionSheet title="Delete everything on this device?" sub="This removes, on this device only:" onClose={close}
      items={[{ label: ready ? "Delete everything" : "Type DELETE above first", danger: true, disabled: !ready, onClick: async () => { await store.wipe(); location.reload(); } }]}>
      <ul className="small wipe-list" data-testid="wipe-list">
        <li>{pl(store.cards.size, "card")}, {pl(store.notes.size, "note")} and {pl(store.reviews.length, "review")}</li>
        <li>{pl(media, "image or sound", "images and sounds")}</li>
        <li>all settings: new cards per day, goal, {(s.deadlines ?? []).length ? `${s.deadlines.length} exam date${s.deadlines.length === 1 ? "" : "s"}` : "exam dates"}, light days and breaks, hidden fields</li>
        <li>{s.sync.token ? "your GitHub sync token, " : ""}cards marked to improve, the Mastered log and the kept Sketchy copy (the Google sign-in stays)</li>
      </ul>
      <p className="small muted" style={{ margin: "0 0 8px" }}>What is on Google Drive or GitHub is not touched: a sync or a backup file brings it back.</p>
      <button className="btn block" onClick={() => { const blob = new Blob([JSON.stringify(store.backup())], { type: "application/json" }); downloadBlob(blob, `yuzu-backup-${dmy()}.json`); try { localStorage.setItem("yuzu-last-backup", String(Date.now())); } catch { /* fine */ } setSaved(true); }}>{saved ? "✓ Full backup saved — save again" : "Download a full backup first"}</button>
      <div className="field" style={{ margin: "10px 0 4px" }}><label htmlFor="wipe-type">Type <b>DELETE</b> to confirm</label>
        <input id="wipe-type" className="wipe-type" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="DELETE" /></div>
    </ActionSheet>}
  </>);
}

/** A backup folder's name (yyyy-mm-dd, maybe with a suffix) as dd/mm/yyyy. */
function backupDay(name: string) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(name); return m ? `${m[3]}/${m[2]}/${m[1]}` : name; }

/** Exam countdowns: a name, a date and the part of the collection it covers; Today shows how it's going. */
function ExamSettings() {
  const [name, setName] = useState(""); const [date, setDate] = useState(""); const [path, setPath] = useState("");
  const decks = store.tree("decks").children.flatMap((c) => [c, ...c.children.map((g) => ({ ...g, name: c.name + " › " + g.name }))]);
  const list = [...(store.settings.deadlines ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1)); const today = store.isoToday();
  return (
    <details className="section" id="s-exam"><summary>Exam countdown <span className="small muted">{list.length ? `${list.length} set` : "dates and scope"}</span><SyncTag title="Kept the same on all your devices" /></summary>
      <div className="card-box">
        <p className="small muted" style={{ marginTop: 0 }}>Set an exam date and which decks it covers. Today then shows how many new cards a day you need, how much you'd remember on the day, and a drill on the cards most likely to slip.{solo() ? "" : " It also tells Citrus when you're behind."}</p>
        {list.map((d) => <div key={d.id} className={"row small" + (d.date < today ? " exam-past" : "")} style={{ gap: 8, margin: "6px 0" }}><b className="grow">{d.name}{d.date < today ? <span className="muted"> · finished</span> : null}</b><span className="muted">{d.date.split("-").reverse().join("/")} · {d.path ? d.path.split("::").slice(-1)[0] : "everything"}</span><button className="btn" onClick={async () => { await store.saveSettings({ deadlines: list.filter((x) => x.id !== d.id) }); snackbar(`${d.name} removed`, async () => { await store.saveSettings({ deadlines: [...(store.settings.deadlines ?? []).filter((x) => x.id !== d.id), d] }); }); }}>Remove</button></div>)}
        <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Step 1" /></div>
        <div className="field"><label>Date</label><DateField label="Exam date" value={date} min={today} onChange={setDate} /></div>
        <div className="field"><label>Covers</label><select value={path} onChange={(e) => setPath(e.target.value)}><option value="">Everything</option>{decks.map((d) => <option key={d.path} value={d.path}>{d.name}</option>)}</select></div>
        <button className="btn primary" disabled={!name.trim() || !date || date < today} onClick={async () => { await store.saveSettings({ deadlines: [...list, { id: "x" + Date.now().toString(36), name: name.trim(), date, view: "decks", path }] }); setName(""); setDate(""); setPath(""); }}>Add exam</button>
      </div>
    </details>
  );
}

/** A daily reminder from Android's background sync (see the note in the store about what a web app can and can't do). */
function ReminderSettings() {
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); store.getVersion(); const r = store.reminders;
  const act = async (f: () => Promise<string>) => { setBusy(true); try { setMsg(await f()); } catch (e: any) { setMsg(e?.message ?? String(e)); } finally { setBusy(false); } };
  return (
    <details className="section" id="s-remind"><summary>Reminders <span className="small muted">{r.on ? `around ${r.at}` : "off"}</span></summary>
      <div className="card-box">
        <p className="small muted" style={{ marginTop: 0 }}>One notification a day, after the time you choose, if cards are due and today's goal isn't met. It stays quiet on a night shift and the day after. Works in the installed app on Android Chrome; elsewhere Yuzu can't wake itself{solo() ? ": on an iPhone, set a daily alarm or reminder of your own" : ", so let Citrus Maxima put a calendar block in your day"}.</p>
        <label className="row small"><input type="checkbox" checked={r.on} disabled={busy} onChange={(e) => act(() => store.setReminders({ on: e.target.checked }))} /> Remind me</label>
        <div className="field"><label>After</label><input type="time" value={r.at} onChange={(e) => act(() => store.setReminders({ at: e.target.value || "19:00" }))} /></div>
        <label className="row small"><input type="checkbox" checked={r.skipLight} onChange={(e) => act(() => store.setReminders({ skipLight: e.target.checked }))} /> Not on light days (night shifts)</label>
        {msg && <p className="small" style={{ marginBottom: 0 }}>{msg}</p>}
      </div>
    </details>
  );
}

/** Jump row (Orange 8.11.0): one tap to a group; it opens the group and scrolls to it. */
// In page order, chapter by chapter (Look · Studying · Cards & files · Sync & backups · Help); on a desktop the first two chapters are the left column.
const GROUPS: [string, string][] = [["s-look", "Look"], ["s-study", "Studying"], ["s-lang", "Language and voice"], ["s-exam", "Exams"], ["s-remind", "Reminders"], ["s-import", "Import"], ["s-claude", "Claude"], ["s-media", "Media"], ["s-google", "Sync"], ["s-data", "Backups"], ["s-diag", "Diagnostics"]];
function JumpRow({ hide = [] }: { hide?: string[] }) {
  const go = (id: string) => { const d = document.getElementById(id) as HTMLDetailsElement | null; if (!d) return; d.open = true; d.scrollIntoView({ block: "start", behavior: "smooth" }); };
  return <nav className="jump-row" aria-label="Settings groups">{GROUPS.filter(([id]) => !hide.includes(id)).map(([id, l]) => <button key={id} className="chip" data-to={id} onClick={() => go(id)}>{l}</button>)}<button className="chip" data-set="Keyboard and gamepad controls|controller gamepad pad joystick steam deck keys keyboard shortcuts buttons mouse" data-hint="Controls|Every keyboard key, mouse action and gamepad button (also ? or View on a pad)." onClick={() => window.dispatchEvent(new CustomEvent("yuzu-keys"))}>Controls</button></nav>;
}

/** Sketchy fields and tags: removed on the user's call (12/11/2026); a copy stays on this device to put them back. */
/** Two promises, shown plainly: the browser won't clear Yuzu, and Drive keeps a dated copy every day. */
function SafetyRow() {
  const [kept, setKept] = useState<boolean | null>(null); const [last, setLast] = useState<string | null>(null); const [tried, setTried] = useState(false);
  useEffect(() => { (async () => { try { setKept((await navigator.storage?.persisted?.()) ?? null); } catch { setKept(null); } try { setLast((await getMeta<{ day: string } | null>("backupAt", null))?.day ?? null); } catch { /* fine */ } })(); }, []);
  const drive = store.syncBackend() === "drive" && store.syncConfigured();
  const protect = async () => { setTried(true); try { const ok = (await navigator.storage?.persist?.()) ?? false; setKept(ok); snackbar(ok ? "Protected: the browser won't clear your cards" : "The browser said not yet"); } catch { setKept(false); } };
  return <div className="safety small" data-testid="safety" style={{ margin: "0 0 10px", display: "grid", gap: 6 }}>
    {kept !== null && <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span><b>{kept ? "Protected." : "Not protected yet."}</b> {kept ? "The browser won't clear Yuzu's cards to free space." : "If the device runs low on space, the browser may clear Yuzu's cards."}</span>
      {!kept && <button className="btn" onClick={protect}>Protect my cards</button>}
      {!kept && tried && <span className="muted" style={{ flexBasis: "100%" }}>Browsers say yes to apps you've installed. In Edge: the ⋯ menu › Apps › Install Yuzu, open it from there, then tap Protect my cards again.</span>}
    </div>}
    <div className="own-only"><b>Daily Drive backup: {drive ? "on." : "off."}</b> {drive ? (last ? `Last copy ${backupDay(last)}. ` : "The first copy is made after the next sync. ") + "The last 7 days and one a week for 4 weeks are kept in My Apps/Yuzu/backups." : "Connect Google under Google and choose Drive for sync, and Yuzu keeps a dated copy every day (the last 7 days, then weekly)."}</div>
  </div>;
}

function SketchyRow() {
  const [kept, setKept] = useState<number | null>(null); const [busy, setBusy] = useState(false); store.getVersion();
  useEffect(() => { store.sketchyBackupSize().then(setKept).catch(() => setKept(0)); }, [store.getVersion()]);
  const left = useMemo(() => store.sketchyCount(), [store.notes.size, store.getVersion()]);
  return (<div className="small" style={{ marginBottom: 10 }}>
    <b>Sketchy</b>: {left.notes ? `${left.notes.toLocaleString()} notes still have Sketchy fields or tags.` : "none left on your cards."}{kept ? ` A copy of ${kept.toLocaleString()} notes is kept on this device.` : ""}
    <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
      {left.notes > 0 && <button className="btn" disabled={busy} onClick={async () => { setBusy(true); try { const r = await store.stripSketchy(); snackbar(`Sketchy removed from ${r.notes.toLocaleString()} notes`); } finally { setBusy(false); } }}>Remove Sketchy</button>}
      {!!kept && <button className="btn" disabled={busy} onClick={async () => { if (!(await confirmSheet({ title: "Put Sketchy back?", sub: `Sketchy fields and tags return on ${kept.toLocaleString()} notes and sync to every device. “Remove Sketchy” takes them off again.`, yes: "Put Sketchy back" }))) return; setBusy(true); try { const n = await store.restoreSketchy(); snackbar(`Sketchy put back on ${n.toLocaleString()} notes`); } finally { setBusy(false); } }}>Put Sketchy back</button>}
    </div>
  </div>);
}

/** Edits that lost to a newer edit of the same field on another device: what was kept, what was replaced, and a way to put it back. */
function ReplacedEdits() {
  const list = store.liveConflicts(); if (!list.length) return null; // 2.14.3: an entry whose card has been deleted is not listed (it could only be dismissed)
  return (
    <details className="replaced-edits" style={{ marginTop: 8 }}>
      <summary className="small">Replaced edits ({list.length})</summary>
      <p className="small muted" style={{ margin: "6px 0" }}>The same field was edited on two devices before they synced. The newer edit was kept; the other is here so nothing is lost.</p>
      <ul className="small" style={{ margin: 0, paddingLeft: 0, listStyle: "none" }}>
        {list.map(({ c, i }) => { const n = store.notes.get(c.nid); const nt = n && store.notetypes.get(n.ntid); return (
          <li key={c.nid + c.field + c.at} style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
            <div><b>{n ? noteTitle(n).slice(0, 60) : "Deleted card"}</b> · {nt?.fields[c.field] ?? `field ${c.field + 1}`} · {fmtDateTime(c.at)}</div>
            <div className="muted" style={{ overflowWrap: "anywhere" }}>Kept ({c.keptOn}): {stripTags(c.kept).slice(0, 160) || "(empty)"}</div>
            <div style={{ overflowWrap: "anywhere" }}>Replaced ({c.lostOn}): {stripTags(c.lost).slice(0, 160) || "(empty)"}</div>
            <div className="row" style={{ marginTop: 6 }}>
              {n && <button className="btn" onClick={async () => { if (await store.useConflict(i)) snackbar("Replaced edit put back"); }}>Use the replaced one</button>}
              <button className="btn" onClick={() => store.dismissConflict(i)}>Dismiss</button>
            </div>
          </li>); })}
      </ul>
    </details>
  );
}
const stripTags = (h: string) => htmlText(h);
/** Full backup, written a slice at a time with a percentage (one JSON.stringify of the whole collection froze a tablet for ~8 s). */
/** 2.5: everything in one file (cards, history, settings, pictures, sounds, books), and the steps to put it back. */
function EverythingBackup({ busy, lock, setBusy }: { busy: boolean; lock: React.MutableRefObject<boolean>; setBusy: (b: boolean) => void }) {
  const [msg, setMsg] = useState(""); const [more, setMore] = useState<{ name: string; blob: Blob }[]>([]); const [working, setWorking] = useState(false);
  const run = async () => {
    if (lock.current) return; lock.current = true; setBusy(true); setWorking(true); setMore([]); setMsg("Getting everything together");
    try {
      const { files, skipped, manifest } = await holdAwake(() => store.exportEverything((m, f) => setMsg(f !== undefined ? `${m} · ${Math.round(f * 100)}%` : m)));
      downloadBlob(files[0].blob, files[0].name); setMore(files.slice(1).map((f) => ({ name: f.name, blob: f.blob })));
      try { localStorage.setItem("yuzu-last-backup", String(Date.now())); } catch { /* fine */ }
      const c = manifest.counts; const mb = files.reduce((a, f) => a + f.size, 0) / 1048576;
      setMsg(`Saved ${files[0].name} (${mb >= 10 ? Math.round(mb).toLocaleString() : mb.toFixed(1)} MB): ${c.cards.toLocaleString()} cards, ${c.reviews.toLocaleString()} reviews, ${c.media.toLocaleString()} pictures and sounds, ${c.books} book${c.books === 1 ? "" : "s"}.${files.length > 1 ? ` It is large, so it came as ${files.length} files: press each button below to save the rest.` : ""}${skipped.length ? ` ${skipped.length.toLocaleString()} files could not be read and were left out.` : ""} Keep it somewhere safe (Drive, a USB stick).`);
    } catch (e: any) { setMsg("Backup failed: " + (e?.message ?? String(e))); }
    finally { lock.current = false; setBusy(false); setWorking(false); }
  };
  return <div data-testid="everything-box">
    <button className="btn primary block" data-testid="backup-everything" disabled={busy} onClick={run}>{working ? "Backing up…" : "Back up everything (one file)"}</button>
    <div className="small muted" style={{ marginTop: 6 }}>One file with your cards, history, settings, pictures, sounds and books. No sign-in or password is in it.</div>
    {msg && <p className="small" role="status" data-testid="everything-msg" style={{ margin: "8px 0 0" }}>{msg}</p>}
    {more.length > 0 && <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 6 }}>{more.map((p) => <button key={p.name} className="btn" onClick={() => { downloadBlob(p.blob, p.name); setMore((l) => l.filter((x) => x !== p)); }}>Save {p.name}</button>)}</div>}
    <details className="small" style={{ marginTop: 8 }} data-testid="restore-steps"><summary>How to put it back (a new phone, a wiped browser)</summary>
      <ol style={{ margin: "6px 0 0", paddingLeft: 20, display: "grid", gap: 4 }}>{RESTORE_STEPS.map((s2, i) => <li key={i}>{s2}</li>)}</ol>
      <div className="muted" style={{ marginTop: 6 }}>Restoring merges: nothing on the device is deleted. The same steps are in the README inside the file.</div>
    </details>
  </div>;
}

function FullBackupButton() {
  const [pct, setPct] = useState<number | null>(null);
  return <button className="btn grow" disabled={pct !== null} onClick={async () => {
    setPct(0);
    try { await saveBackup((f) => setPct(Math.round(f * 100))); }
    catch (e: any) { snackbar("Backup failed: " + (e?.message ?? e)); }
    finally { setPct(null); }
  }}>{pct === null ? "Full backup" : `Backing up… ${pct}%`}</button>;
}

/** How Google's sign-in opens on this device: its own small window, or this page going to Google and coming back (for the
 * Steam Deck's browser and others that block or lose the window). Plus the last step, so a failed sign-in can be explained. */
function SignInWay() {
  const [, redraw] = useState(0); const mode = signInMode(); const ev = lastSignInEvent(); // read each time: Yuzu may switch by itself
  const pick = (m: SignInMode) => { setSignInMode(m); redraw((n) => n + 1); };
  const when = ev ? new Date(ev.at) : null;
  return <div style={{ margin: "10px 0 0" }}>
    <div className="row small" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}><span>Google opens</span>
      <div className="seg" role="group" aria-label="How Google's sign-in opens on this device">
        <button aria-pressed={mode === "window"} className={mode === "window" ? "on" : ""} onClick={() => pick("window")}>In a small window</button>
        <button aria-pressed={mode === "page"} className={mode === "page" ? "on" : ""} onClick={() => pick("page")}>In this page</button>
      </div></div>
    <p className="small muted" style={{ margin: "4px 0 0" }}>{mode === "page" ? "Yuzu goes to Google and comes back signed in. Use this when the small window never opens or closes without signing in (the Steam Deck's browser, some installed apps). This device only." : "If the window never opens, or closes without signing you in, switch to \u201cIn this page\u201d. Yuzu also switches by itself after a failed window. This device only."}
      {keepsSignedIn() ? <> This device stays signed in: Yuzu renews the Google sign-in by itself.</> : null}
      {ev && when ? <> Last step: <b>{ev.what}</b> at {String(when.getDate()).padStart(2, "0")}/{String(when.getMonth() + 1).padStart(2, "0")}/{when.getFullYear()} {String(when.getHours()).padStart(2, "0")}:{String(when.getMinutes()).padStart(2, "0")}.</> : null}</p>
  </div>;
}

/** A chapter of Settings (25/11/2026: "I can't tell what's what"): a heading with its own colour and icon, the colour
 * repeated on every group inside it, so Look, Studying, Google/sync, Cards and Help read as different places. */
/** Fewer things on the Settings page: the rarely needed sections stay folded away until asked for (this device only).
 *  A hidden section that something opens (a link from a tip, a search) shows itself: only closed ones are hidden. */
/** 2.19: "Needs a fix or an idea": a line about Yuzu itself, kept on the owner's own Drive for Claude to read when asked. */
function FixEntry() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const row = fixRow(); if (row && ref.current) { row.setAttribute("data-testid", "fix-open"); ref.current.replaceChildren(row); } }, []);
  return <div ref={ref} className="own-only" data-testid="fix-row" />;
}
const ADV = ["s-media", "s-remind", "s-diag"];
function AdvancedToggle() {
  const [on, setOn] = useState(() => { try { const v = localStorage.getItem("yuzu-adv"); return v ? v === "1" : !!navigator.webdriver; /* the test browser sees everything unless told otherwise */ } catch { return false; } });
  useEffect(() => { document.documentElement.dataset.adv = on ? "1" : "0"; for (const id of ADV) document.getElementById(id)?.classList.add("adv"); });
  return <label className="row small adv-toggle" data-testid="adv-toggle"><input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); try { localStorage.setItem("yuzu-adv", e.target.checked ? "1" : "0"); } catch { /* fine */ } }} /> Show advanced settings <span className="muted">(media files, reminders, diagnostics)</span></label>;
}
function Chapter({ id, title, sub, icon, children }: { id: string; title: string; sub: string; icon: ReactNode; children: ReactNode }) {
  return <section className="set-chapter" data-ch={id} aria-labelledby={"ch-" + id}>
    <h2 className="ch-head" id={"ch-" + id}><span className="ch-icon" aria-hidden>{icon}</span><span className="ch-title">{title}</span><span className="ch-sub">{sub}</span></h2>
    {children}
  </section>;
}
