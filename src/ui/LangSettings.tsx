// Settings → Language and voice (1.16.0): the device voice and its speed, typed answers and dictation, der/die/das colours,
// the ending slips, and reverse cards, together in one place instead of spread over three sections.
import { useEffect, useState, type ReactNode } from "react";
import { store } from "../lib/store";
import { canSpeak, speak, stopSpeaking } from "../lib/voice";
import { onVoices, pickVoice, pickedVoice, robotic, setVoiceSpeed, voiceSpeed, voicesFor } from "../lib/voices";
import { dictationMode, genderColours, sayButtons, setDictationMode, setGenderColours, setSayButtons, type DictationMode } from "../lib/langprefs";
import { clearSlips, slipSummary } from "../lib/endings";
import { aiCheckOn, aiReady, setAiCheck } from "../lib/aicheck";

const SAMPLE: Record<string, string> = { de: "Guten Abend. Mephisto trägt die Laterne langsam durch die dunkle Gasse.", en: "Good evening. The lantern burns low in the narrow street.", fr: "Bonsoir. La lanterne brûle dans la rue étroite.", es: "Buenas noches. La linterna arde en la calle estrecha." };
const langName = (code: string) => { try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code); } catch { return undefined; } };
/** The study language: the one most decks are set to, else German. */
function mainLang(): string {
  const n = new Map<string, number>(); for (const o of Object.values(store.settings.deckOpts ?? {})) { const l = (o as any)?.lang; if (typeof l === "string" && l) n.set(l, (n.get(l) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "de-DE";
}

export function VoiceSettings() {
  const lang = mainLang(); const short = lang.slice(0, 2);
  const [list, setList] = useState(() => voicesFor(lang)); const [pick, setPick] = useState(() => pickedVoice(lang)); const [speed, setSpeed] = useState(voiceSpeed);
  useEffect(() => onVoices(() => setList(voicesFor(lang))), [lang]);
  useEffect(() => () => stopSpeaking(), []);
  if (!canSpeak()) return <p className="small muted">This browser can't read aloud. Chrome and Edge can, on the Steam Deck too (from Discover).</p>;
  const active = list.find((v) => v.name === pick) ?? list[0];
  const test = () => { stopSpeaking(); void speak(SAMPLE[short] ?? SAMPLE.de, lang); };
  return (<div data-testid="voice-settings">
    <div className="field"><label>Voice for {langName(short) ?? lang}</label>
      <div className="row"><select className="grow" value={active?.name ?? ""} onChange={(e) => { setPick(e.target.value); pickVoice(lang, e.target.value); }} data-testid="voice-pick">
        {!list.length && <option value="">The browser's default voice</option>}
        {list.map((v) => <option key={v.name} value={v.name}>{v.name}{robotic(v) ? " (robotic)" : ""}{v.localService ? "" : " · online"}</option>)}
      </select><button className="btn" onClick={test} data-testid="voice-test">Test</button></div>
      <span className="small muted">{!list.length ? "No voice for this language yet. Some browsers load their voices a few seconds after start-up." : robotic(active) && list.some((v) => !robotic(v)) ? "This voice sounds robotic. The ones at the top of the list sound natural." : robotic(active) ? "Only robotic voices here. Chrome or Edge have natural ones (Google Deutsch, Microsoft's Natural voices); on the Steam Deck install either from Discover and open Yuzu there." : "Natural and online voices are listed first. Your pick stays on this device."}</span></div>
    <div className="field"><label>Speed · {Math.round(speed * 100)}%</label>
      <input type="range" min={0.5} max={1.5} step={0.05} value={speed} onChange={(e) => { const v = Number(e.target.value); setSpeed(v); setVoiceSpeed(v); }} onPointerUp={test} onKeyUp={(e) => { if (e.key.startsWith("Arrow")) test(); }} aria-label="Voice speed" data-testid="voice-speed" /></div>
  </div>);
}

/** 2.0.1: the optional "Check with AI" button under typed answers that Yuzu marks wrong. Off by default; decks never need it. */
function AiCheck() {
  const [on, setOn] = useState(aiCheckOn); const [ready, setReady] = useState<boolean | null | undefined>(undefined);
  useEffect(() => { if (!on) return; let live = true; setReady(undefined); void aiReady().then((r) => { if (live) setReady(r); }); return () => { live = false; }; }, [on]);
  return <div data-testid="ai-settings" className="own-only">
    <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={on} onChange={(e) => { setAiCheck(e.target.checked); setOn(e.target.checked); }} data-testid="opt-aicheck" /> A "Check with AI" button when Yuzu marks a typed answer wrong</label>
    <p className="small muted" style={{ margin: "-4px 0 8px" }} data-testid="ai-ready">{!on ? "Claude Haiku gives a second opinion, only when you tap the button. Yuzu's own check always counts first, and every deck works without it."
      : ready === undefined ? "Looking for the API key…" : ready ? "Ready: the API key is in Cloudflare. Each check costs a tiny fraction of a cent, up to 300 a day."
      : ready === false ? "Not ready yet: add the API key in Cloudflare as the secret ANTHROPIC_API_KEY. The button stays harmless until then." : "Can't reach Yuzu's server right now (offline?). The button works when you're online."}</p>
  </div>;
}

function Slips() {
  const [sum, setSum] = useState(() => slipSummary(30));
  if (!sum.total) return <p className="small muted" style={{ margin: "4px 0 0" }}>Article and ending slips: none yet. When a typed answer has the wrong article or ending (dem for den), it's counted here, and Today offers a short drill of those cards.</p>;
  return <div className="small" style={{ margin: "6px 0 0" }} data-testid="slips">
    Slips in the last 30 days: <b>{sum.total}</b>{sum.top.length ? ` · most often ${sum.top.slice(0, 3).map((t) => `${t.label} ×${t.n}`).join(", ")}` : ""}.
    <button className="link-btn" style={{ marginLeft: 8 }} onClick={() => { clearSlips(); setSum(slipSummary(30)); }}>Start counting again</button>
  </div>;
}

export function LangSettings({ reverse }: { reverse: ReactNode }) {
  const s = store.settings; const [dict, setDict] = useState<DictationMode>(dictationMode); const [gender, setGender] = useState(genderColours); const [say, setSay] = useState(sayButtons);
  return (
    <div className="card-box">
      <fieldset className="set-group"><legend>Voice</legend><VoiceSettings /></fieldset>
      <fieldset className="set-group"><legend>Answers</legend>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.typeAnswers} onChange={(e) => store.saveSettings({ typeAnswers: e.target.checked })} /> Type the answer on language cards</label>
        <div className="row small" style={{ margin: "8px 0", gap: 8, flexWrap: "wrap" }}><span className="grow">Dictation: Yuzu reads a line and you type what you heard</span>
          <div className="seg" role="radiogroup" aria-label="Dictation">{(["off", "some", "all"] as const).map((m) => <button key={m} role="radio" aria-checked={dict === m} className={dict === m ? "on" : ""} onClick={() => { setDictationMode(m); setDict(m); }} data-testid={"dict-" + m}>{m === "off" ? "Off" : m === "some" ? "Some" : "Every line"}</button>)}</div></div>
        <p className="small muted" style={{ margin: "-4px 0 8px" }}>Some: about one in five short lines on cards you already know, different ones each day. New cards are never dictation.</p>
        <AiCheck />
        <Slips />
      </fieldset>
      <fieldset className="set-group"><legend>On the card</legend>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={say} onChange={(e) => { setSayButtons(e.target.checked); setSay(e.target.checked); }} data-testid="opt-saybtn" /> A small speaker beside each sentence: tap to hear it, tap again soon after to hear it slower</label>
        <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={gender} onChange={(e) => { setGenderColours(e.target.checked); setGender(e.target.checked); }} data-testid="opt-gender" /> der/die/das colours: German nouns your vocab cards teach show <span className="yz-g yz-g-m">blue</span>, <span className="yz-g yz-g-f">red</span> or <span className="yz-g yz-g-n">green</span></label>
        <p className="small muted" style={{ margin: "-4px 0 8px" }}>Tap or hold a verb for the forms your cards teach. Tap a word for its meaning is set per deck in Deck options.</p>
      </fieldset>
      {reverse}
    </div>
  );
}
