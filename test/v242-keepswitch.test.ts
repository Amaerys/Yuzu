// 2.4.2: a device signed in the hour-long way moves to the sign-in that lasts. Two gaps closed: an app left open never
// asked the Worker again after start (a secret added later went unnoticed), and a still-valid hour token meant the
// Settings button only synced, with no Google screen, until the hour was up.
import { test } from "node:test";
import assert from "node:assert/strict";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } };
const G = await import("../src/lib/google.ts");
const ID = G.DEFAULT_CLIENT_ID;
const realFetch = globalThis.fetch;
const worker = (answer: unknown) => { (globalThis as any).fetch = async () => new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } }); };
const clear = () => { for (const k of Object.keys(mem)) delete mem[k]; };

test("when to ask the Worker again: only with nothing kept, and at most every five minutes", () => {
  const now = 1_800_000_000_000;
  assert.equal(G.recheckKeepDue(false, now - G.KEEP_RECHECK, now), true);
  assert.equal(G.recheckKeepDue(false, now - G.KEEP_RECHECK + 1000, now), false);
  assert.equal(G.recheckKeepDue(true, 0, now), false, "a device that already stays signed in does not ask");
  assert.equal(G.recheckKeepDue(false, 0, now), true, "never asked");
});

test("a running app that heard 'not ready' at start learns of the secret at the next look", async () => {
  clear();
  try {
    worker({ ready: false, client_id: "" }); await G.checkKeep();
    assert.equal(G.keepOn(ID), false); assert.equal(G.keepWanted(ID), false, "no secret: nothing to move to");
    worker({ ready: true, client_id: ID }); await G.checkKeep();
    assert.equal(G.keepOn(ID), true); assert.equal(G.keepWanted(ID), true, "signed in the hour-long way, the Worker ready: the next Sync press signs in to stay");
  } finally { (globalThis as any).fetch = realFetch; }
});

test("not wanted once this device holds a kept sign-in, for another client, or within a day of Google handing out nothing to keep", async () => {
  clear();
  try {
    worker({ ready: true, client_id: ID }); await G.checkKeep();
    assert.equal(G.keepWanted("other.apps.googleusercontent.com"), false);
    mem["yuzu-google-keep"] = "k1.blob"; assert.equal(G.keepWanted(ID), false);
    delete mem["yuzu-google-keep"];
    const now = Date.now();
    mem["yuzu-google-nokeep"] = String(now - 3600000); assert.equal(G.keepWanted(ID, now), false, "Google's screen is not shown again and again");
    mem["yuzu-google-nokeep"] = String(now - G.NOKEEP_WAIT - 1000); assert.equal(G.keepWanted(ID, now), true, "a day later it may be tried once more");
  } finally { (globalThis as any).fetch = realFetch; }
});

test("the secret taken out again: nothing is wanted any more", async () => {
  clear();
  try {
    worker({ ready: true, client_id: ID }); await G.checkKeep(); assert.equal(G.keepWanted(ID), true);
    worker({ ready: false, client_id: "" }); await G.checkKeep(); assert.equal(G.keepWanted(ID), false);
  } finally { (globalThis as any).fetch = realFetch; }
});

test("the store: due only while signed in, and not again in this session after Google's window was closed", async () => {
  clear();
  const { Store } = await import("../src/lib/store.ts");
  const s = new Store();
  try {
    worker({ ready: true, client_id: ID }); await G.checkKeep();
    assert.equal(s.lastingSignInDue(), false, "not signed in to Google at all: Connect is the button, not this");
    mem["yuzu-google"] = JSON.stringify({ access: "at", expires: Date.now() + 3000000, email: "someone@example.org", scope: G.SCOPE });
    assert.equal(s.lastingSignInDue(), true);
    s.skipLastingSignIn(); assert.equal(s.lastingSignInDue(), false);
    assert.equal(new Store().lastingSignInDue(), true, "the next start may offer it again");
  } finally { (globalThis as any).fetch = realFetch; }
});
