// @vitest-environment jsdom
// A trainer's notes on the client's device: the home pull keeps the notes
// that show now (lib/trainer-sync.js applyTrainerNotes, into trainerLocal),
// the session view reads the tip per lift (lib/session-source.js), and Home's
// line goes once tapped (seenTrainerNotes). Nothing here is ever deleted: the
// notes are replaced wholesale by each pull that carries them.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { P, TL, H, getLocalProfile, backgroundSync, enableAutoSync, disableAutoSync, NotesPull, NOTES_PULL_MS } from "@/lib/storage";
import { applyTrainerNotes, seenTrainerNotes } from "@/lib/trainer-sync";
import { localSource, coachedSource } from "@/lib/session-source";
import { DeltaSync } from "@/lib/sync-delta";
import { homeNote } from "@/lib/trainer-notes";

const PROFILE = "sam";
const TIP = { id: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa.00", kind: "tip", target: "Back Squat", text: "Brace before you sit", date: null, at: 10, by: "Tia", seen: false };
const NOTE = { id: "hws_bbbbbbbbbbbbbbbbbbbbbbbbbb.00", kind: "note", target: "2026-11-20T12:00:00.000Z", text: "Great depth", date: "2026-11-20", at: 20, by: "Tia", seen: false };

let fetchCalls;
function stubFetch(responder) {
  vi.stubGlobal("fetch", async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), method: opts.method || "GET", body: opts.body ? JSON.parse(String(opts.body)) : null });
    const { status = 200, body = { ok: true } } = (await responder(String(url), opts)) || {};
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
}

beforeEach(() => {
  localStorage.clear();
  NotesPull.reset();
  fetchCalls = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  P.add(PROFILE);
  P.setActive(PROFILE);
  H.save(PROFILE, []);
});
afterEach(() => {
  disableAutoSync();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("applyTrainerNotes", () => {
  it("no notes key: nothing is written; a profile that never had a note is never written by an empty list", () => {
    const before = localStorage.getItem(TL.key(PROFILE));
    expect(applyTrainerNotes(PROFILE, undefined)).toBe(false);
    expect(applyTrainerNotes(PROFILE, { rows: [] })).toBe(false);
    expect(applyTrainerNotes(PROFILE, { notes: [] })).toBe(false);
    expect(localStorage.getItem(TL.key(PROFILE))).toBe(before);
  });

  it("keeps the notes a pull carried, malformed ones dropped, beside the changes' own state", () => {
    TL.save(PROFILE, { ...TL.get(PROFILE), marks: { "Back Squat": { weight: { id: "x", after: 100, by: "Tia", at: "2026-11-01T00:00:00.000Z" } } } });
    expect(applyTrainerNotes(PROFILE, { notes: [TIP, NOTE, { id: "bad" }, { ...TIP, id: "hws_c.00", kind: "weight" }] })).toBe(true);
    const tl = TL.get(PROFILE);
    expect(tl.notes).toEqual([TIP, NOTE]);
    expect(tl.marks["Back Squat"].weight.id).toBe("x");
    // The same notes again: nothing is written.
    const set = vi.spyOn(Storage.prototype, "setItem");
    expect(applyTrainerNotes(PROFILE, { notes: [TIP, NOTE] })).toBe(false);
    expect(set).not.toHaveBeenCalled();
  });

  it("an empty list clears what was held: the trainer took them back, the share ended or notes went off", () => {
    applyTrainerNotes(PROFILE, { notes: [TIP, NOTE] });
    expect(applyTrainerNotes(PROFILE, { notes: [] })).toBe(true);
    expect(TL.get(PROFILE).notes).toEqual([]);
  });

  it("a note seen here stays seen until the server says so too", () => {
    applyTrainerNotes(PROFILE, { notes: [NOTE] });
    TL.save(PROFILE, { ...TL.get(PROFILE), notes: [{ ...NOTE, seen: true }] });
    applyTrainerNotes(PROFILE, { notes: [NOTE, TIP] });
    expect(TL.get(PROFILE).notes.find((n) => n.id === NOTE.id).seen).toBe(true);
  });

  it("the changes' own writes keep the notes (trainerLocal is overwritten whole)", () => {
    applyTrainerNotes(PROFILE, { notes: [TIP] });
    TL.save(PROFILE, { ...TL.get(PROFILE), pending: [] });
    expect(TL.get(PROFILE).notes).toEqual([TIP]);
  });
});

describe("the home pull", () => {
  it("keeps the notes it carries and tells the mounted home", async () => {
    DeltaSync.setCursor(PROFILE, "2026-10-01T11:00:00.000Z");
    DeltaSync.commitPushState(PROFILE, getLocalProfile(PROFILE));
    stubFetch(() => ({ body: { delta: true, meta: {}, history: [], cursor: "2026-10-05T12:00:00.000Z", trainer: { notes: [TIP, NOTE] } } }));
    const home = vi.fn();
    enableAutoSync(PROFILE, home);
    await backgroundSync(PROFILE, { onUpdate: home, applyTrainer: true });
    expect(TL.get(PROFILE).notes).toEqual([TIP, NOTE]);
    expect(home).toHaveBeenCalledWith(expect.objectContaining({ source: "trainer" }));
    // Nothing reported, nothing pushed: notes are read only on the device.
    expect(fetchCalls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("asks for notes only on Home's pull, the first after the app opens and then at most every few minutes", async () => {
    DeltaSync.setCursor(PROFILE, "2026-10-01T11:00:00.000Z");
    stubFetch(() => ({ body: { delta: true, meta: {}, history: [], cursor: "2026-10-05T12:00:00.000Z" } }));
    const asked = () => fetchCalls.filter((c) => c.url.startsWith("/api/sync?")).map((c) => c.url.includes("&notes=1"));
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    await backgroundSync(PROFILE, {});
    await backgroundSync(PROFILE, { applyTrainer: true });
    await backgroundSync(PROFILE, { applyTrainer: true });
    Date.now.mockReturnValue(1_000_000 + NOTES_PULL_MS);
    await backgroundSync(PROFILE, { applyTrainer: true });
    expect(asked()).toEqual([false, true, false, true]);
  });

  it("a notes pull that fails stays due", async () => {
    DeltaSync.setCursor(PROFILE, "2026-10-01T11:00:00.000Z");
    stubFetch(() => ({ status: 503, body: {} }));
    await backgroundSync(PROFILE, { applyTrainer: true });
    expect(NotesPull.due(PROFILE)).toBe(true);
  });

  it("a pull that isn't Home's keeps nothing", async () => {
    DeltaSync.setCursor(PROFILE, "2026-10-01T11:00:00.000Z");
    stubFetch(() => ({ body: { delta: true, meta: {}, history: [], cursor: "2026-10-05T12:00:00.000Z", trainer: { notes: [TIP] } } }));
    await backgroundSync(PROFILE, {});
    expect(TL.get(PROFILE).notes).toBeUndefined();
  });
});

describe("what reads them", () => {
  it("the session view's tip per lift; never on a trainer's device", () => {
    applyTrainerNotes(PROFILE, { notes: [TIP, NOTE] });
    expect(localSource(PROFILE).trainerTips()).toEqual({ "Back Squat": { text: "Brace before you sit", by: "Tia" } });
    expect(coachedSource({ programme: {} }, { sessions: [] }).trainerTips()).toEqual({});
  });

  it("Home's line: tapped, it goes here at once and the server is told", async () => {
    applyTrainerNotes(PROFILE, { notes: [TIP, NOTE] });
    expect(homeNote(TL.get(PROFILE).notes)).toEqual({ id: NOTE.id, by: "Tia" });
    stubFetch(() => ({ body: { ok: true } }));
    expect(await seenTrainerNotes(PROFILE)).toBe(true);
    expect(homeNote(TL.get(PROFILE).notes)).toBeNull();
    expect(TL.get(PROFILE).notes.find((n) => n.id === TIP.id)).toEqual(TIP);
    expect(fetchCalls).toEqual([{ url: "/api/sync/trainer", method: "POST", body: { profile: PROFILE, seenNotes: true } }]);
  });

  it("offline, the line still goes here", async () => {
    applyTrainerNotes(PROFILE, { notes: [NOTE] });
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    expect(await seenTrainerNotes(PROFILE)).toBe(false);
    expect(homeNote(TL.get(PROFILE).notes)).toBeNull();
  });
});
