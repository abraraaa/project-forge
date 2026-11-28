// A trainer's notes through the routes: the trainer's POST /api/trainer/note
// (gates, the text rule, the target checked against the client's data after
// the look, the store's answers) and the client's answers on
// /api/sync/trainer (react, hide, report, the switch, seen; one verb per
// request; a report reaches the owner's bug channel once). The notes store is
// faked at its functions (its SQL is pinned in tests/trainer-notes-store.test.js).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const DAY = 86_400_000;
const NOW = Date.now();
const A = "hwa_" + "a".repeat(26); // the client, "abe"
const T = "hwa_" + "t".repeat(26); // their trainer
const NID = "hws_" + "a".repeat(26);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const TODAY = iso(NOW);
const YESTERDAY = iso(NOW - DAY);

const s = vi.hoisted(() => ({
  insert: vi.fn(), withdraw: vi.fn(), react: vi.fn(), hide: vi.fn(), seen: vi.fn(), sw: vi.fn(), clientList: vi.fn(),
  grants: vi.fn(), look: vi.fn(), profile: vi.fn(), account: vi.fn(), bug: vi.fn(), handle: vi.fn(),
  gate: vi.fn(), events: /** @type {string[]} */ ([]),
}));

vi.mock("@/lib/trainer-notes-store", () => ({
  dbInsertNote: s.insert, dbWithdrawNote: s.withdraw, dbReactNote: s.react, dbHideNote: s.hide,
  dbSeenNotes: s.seen, dbNotesSwitch: s.sw, dbNotesForClient: s.clientList,
}));
vi.mock("@/lib/trainer-store", async (io) => ({
  ...(await io()),
  dbTrainerGrants: s.grants, dbLogFullLook: s.look,
  dbClientShare: vi.fn(async () => null), dbTrainerApplication: vi.fn(async () => null),
}));
vi.mock("@/lib/trainer-changes-store", async (io) => ({
  ...(await io()),
  dbChangesForClient: vi.fn(async () => ({ edits: null, rows: [] })),
}));
vi.mock("@/lib/db", async (io) => ({ ...(await io()), dbReadProfile: s.profile, dbInsertBug: s.bug }));
vi.mock("@/lib/identity-store", async (io) => ({ ...(await io()), dbAccountByStorageKey: s.account, dbPrimaryHandle: s.handle }));
vi.mock("@/lib/trainer-session", async (io) => ({ ...(await io()), trainerGate: s.gate }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn(() => null), rateLimitShared: vi.fn(async () => null) }));
const IDENTITIES = { [A]: { accountId: A, storageKey: "sk-abe", handle: "abe", roles: ["lifter"], plan: "free" } };
vi.mock("@/lib/auth-server", async (io) => ({
  ...(await io()),
  readTokenData: async (t) => (t === "tok-abe" ? { accountId: A, scope: "sync", expires: NOW + DAY } : null),
  resolveTokenIdentity: async (d, profile) => (d && IDENTITIES[d.accountId]?.handle === profile ? { ...IDENTITIES[d.accountId] } : null),
}));

const note = await import("@/app/api/trainer/note/route");
const sync = await import("@/app/api/sync/trainer/route");
const { resolvedProgramme } = await import("@/lib/programme-resolve");
const LIFT = resolvedProgramme({})[0].name;
const SESSION_ID = `${YESTERDAY}T12:00:00.000Z`;

const postNote = (body) => note.POST(new NextRequest("https://heatwayve.app/api/trainer/note", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}));
const postSync = (body, token = "tok-abe") => sync.POST(new NextRequest("https://heatwayve.app/api/sync/trainer", {
  method: "POST", headers: { "content-type": "application/json", ...(token ? { cookie: `hw_sync=${token}` } : {}) }, body: JSON.stringify(body),
}));
const getSync = () => sync.GET(new NextRequest("https://heatwayve.app/api/sync/trainer?profile=abe", { headers: { cookie: "hw_sync=tok-abe" } }));
const tip = (over = {}) => ({ ref: "hwg_1", today: TODAY, note: { id: NID, kind: "tip", target: LIFT, text: "  Brace\nbefore you sit ", ...over } });

beforeEach(() => {
  process.env.DATABASE_URL = "postgres://fake";
  s.events.length = 0;
  for (const f of Object.values(s)) if (typeof f === "function" && "mockReset" in f) f.mockReset();
  s.gate.mockImplementation(async () => ({ identity: { accountId: T }, refresh: null, authAt: new Date(NOW - 60_000).toISOString() }));
  s.grants.mockImplementation(async (me, ref) => (me === T && ref === "hwg_1" ? [{ ref, profile: "sk-abe", name: "Abe" }] : []));
  s.look.mockImplementation(async () => { s.events.push("look"); return true; });
  s.profile.mockImplementation(async () => {
    s.events.push("read");
    return { meta: {}, history: [{ id: `${YESTERDAY}T08:00:00.000Z`, date: YESTERDAY, session: "strength-a", scheduledLetter: "A", blocks: [] }] };
  });
  s.account.mockImplementation(async () => ({ id: A, deletedAt: null }));
  s.insert.mockImplementation(async (n) => { s.events.push("insert"); return { inserted: `${n.noteId}.00`, replaced: [] }; });
  s.withdraw.mockImplementation(async (_ref, _me, x) => [`${x}.00`]);
  s.react.mockImplementation(async () => true);
  s.hide.mockImplementation(async (_me, id, { report }) => ({ id, fresh: report, kind: "tip", target: LIFT, text: "Brace", trainerId: T }));
  s.seen.mockImplementation(async () => []);
  s.sw.mockImplementation(async (_me, on) => (on ? "on" : "off"));
  s.clientList.mockImplementation(async () => ({ on: true, rows: [] }));
  s.handle.mockImplementation(async () => ({ handle: "tia", display: "Tia" }));
  s.bug.mockImplementation(async () => true);
});

describe("POST /api/trainer/note", () => {
  it("a tip on a lift in their programme: the look first, then their data, then one INSERT with the cleaned text", async () => {
    const res = await postNote(tip());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: { id: `${NID}.00` } });
    expect(s.events).toEqual(["look", "read", "insert"]);
    expect(s.insert).toHaveBeenCalledWith({ noteId: NID, grantId: "hwg_1", profile: "sk-abe", clientId: A, authorId: T,
      kind: "tip", target: LIFT, text: "Brace before you sit", date: null, letter: null }, expect.any(Number));
  });

  it("a note on a session the trainer can see: its date and letter go with it", async () => {
    const res = await postNote(tip({ kind: "note", target: SESSION_ID, text: "Great depth" }));
    expect(res.status).toBe(200);
    expect(s.insert.mock.calls[0][0]).toMatchObject({ kind: "note", target: SESSION_ID, text: "Great depth", date: YESTERDAY, letter: "A" });
  });

  it("a lift or session they don't have is stale: nothing is written", async () => {
    for (const body of [tip({ target: "Not A Lift" }), tip({ kind: "note", target: `${TODAY}T12:00:00.000Z` })]) {
      const res = await postNote(body);
      expect(res.status).toBe(409);
      expect((await res.json()).stale).toBe(true);
    }
    expect(s.insert).not.toHaveBeenCalled();
  });

  it("the text rule refuses before anything of theirs is read: empty, too long, a link", async () => {
    for (const [text, code] of [["   ", "empty"], ["a".repeat(281), "long"], ["see https://x.io", "link"], ["www.x.io", "link"]]) {
      const res = await postNote(tip({ text }));
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ refusal: code });
    }
    expect(s.look).not.toHaveBeenCalled();
    expect(s.profile).not.toHaveBeenCalled();
  });

  it("a malformed note is 400; another kind is never a note", async () => {
    for (const n of [{ id: "x" }, { kind: "weight" }, { kind: "session" }, { target: "" }, { target: 5 }]) {
      expect((await postNote(tip(n))).status).toBe(400);
    }
    expect(s.insert).not.toHaveBeenCalled();
  });

  it("gates: a stale Face ID asks for one, an unknown grant or 'me' is not shared; nothing is read", async () => {
    s.gate.mockImplementationOnce(async () => ({ identity: { accountId: T }, refresh: null, authAt: new Date(NOW - 2 * DAY).toISOString() }));
    const face = await postNote(tip());
    expect(face.status).toBe(403);
    expect(await face.json()).toEqual({ needsFaceId: true });
    expect((await postNote({ ...tip(), ref: "hwg_other" })).status).toBe(404);
    expect((await postNote({ ...tip(), ref: "me" })).status).toBe(404);
    expect(s.look).not.toHaveBeenCalled();
    expect(s.insert).not.toHaveBeenCalled();
  });

  it("the store's answers: notes off, the week's count, a replay, a mismatch", async () => {
    s.insert.mockResolvedValueOnce({ notesOff: true });
    const off = await postNote(tip());
    expect(off.status).toBe(403);
    expect(await off.json()).toEqual({ notesOff: true, error: "Abe has notes off." });
    s.insert.mockResolvedValueOnce({ full: true, budget: { used: 30, of: 30, freeAt: NOW + DAY } });
    const full = await postNote(tip());
    expect(full.status).toBe(429);
    expect((await full.json()).budget).toEqual({ used: 30, of: 30, freeAt: NOW + DAY });
    s.insert.mockResolvedValueOnce({ replay: true, id: `${NID}.00` });
    expect(await (await postNote(tip())).json()).toEqual({ sent: { id: `${NID}.00` }, replay: true });
    s.insert.mockResolvedValueOnce({ mismatch: true });
    expect((await postNote(tip())).status).toBe(409);
  });

  it("taking one back reads nothing of theirs and logs no look", async () => {
    const res = await postNote({ ref: "hwg_1", withdraw: NID });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ withdrawn: [`${NID}.00`] });
    expect(s.withdraw).toHaveBeenCalledWith("hwg_1", T, NID, expect.any(Number));
    expect(s.look).not.toHaveBeenCalled();
    expect(s.profile).not.toHaveBeenCalled();
    expect((await postNote({ ref: "hwg_1", withdraw: "" })).status).toBe(400);
  });
});

describe("/api/sync/trainer: the client's notes", () => {
  it("GET carries their notes as the store reads them", async () => {
    const rows = [{ id: `${NID}.00`, kind: "tip", target: LIFT, text: "Brace", date: null, letter: null, at: NOW, by: "Tia", reaction: null, seen: false }];
    s.clientList.mockResolvedValueOnce({ on: true, rows });
    const body = await (await getSync()).json();
    expect(body.notes).toEqual({ on: true, rows });
    expect(s.clientList).toHaveBeenCalledWith(A, expect.any(Number));
  });

  it("a failed notes read never fails the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    s.clientList.mockRejectedValueOnce(new Error("neon down"));
    const res = await getSync();
    expect(res.status).toBe(200);
    expect((await res.json()).notes).toBeNull();
  });

  it("react: Got it or Thanks, on their own note; anything else is not found", async () => {
    expect((await postSync({ profile: "abe", react: { id: `${NID}.00`, reaction: "got_it" } })).status).toBe(200);
    expect(s.react).toHaveBeenCalledWith(A, `${NID}.00`, "got_it", expect.any(Number));
    for (const react of [{ id: `${NID}.00`, reaction: "love" }, { id: "", reaction: "thanks" }, "thanks", { reaction: "thanks" }]) {
      expect((await postSync({ profile: "abe", react })).status).toBe(404);
    }
    s.react.mockResolvedValueOnce(false);
    expect((await postSync({ profile: "abe", react: { id: `${NID}.00`, reaction: "thanks" } })).status).toBe(404);
  });

  it("hide hides; report hides and tells the owner once, with the note, its trainer and its words", async () => {
    expect((await postSync({ profile: "abe", hide: `${NID}.00` })).status).toBe(200);
    expect(s.hide).toHaveBeenLastCalledWith(A, `${NID}.00`, { report: false }, expect.any(Number));
    expect(s.bug).not.toHaveBeenCalled();
    expect((await postSync({ profile: "abe", report: `${NID}.00` })).status).toBe(200);
    expect(s.hide).toHaveBeenLastCalledWith(A, `${NID}.00`, { report: true }, expect.any(Number));
    expect(s.bug).toHaveBeenCalledTimes(1);
    const [{ profile, message, context }] = s.bug.mock.calls[0];
    expect(profile).toBe("sk-abe");
    expect(message).toBe(`Reported trainer note ${NID}.00 (form tip on ${LIFT}) from Tia: Brace`);
    expect(context).toEqual({ route: "trainer-note-report" });
    // Reported before: hidden still, and the owner is not told again.
    s.hide.mockResolvedValueOnce({ id: `${NID}.00`, fresh: false, kind: "tip", target: LIFT, text: "Brace", trainerId: T });
    expect((await postSync({ profile: "abe", report: `${NID}.00` })).status).toBe(200);
    expect(s.bug).toHaveBeenCalledTimes(1);
    s.hide.mockResolvedValueOnce(false);
    expect((await postSync({ profile: "abe", hide: "nope" })).status).toBe(404);
  });

  it("a report the owner's channel can't take still hides the note", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    s.bug.mockRejectedValueOnce(new Error("down"));
    expect((await postSync({ profile: "abe", report: `${NID}.00` })).status).toBe(200);
    expect(s.hide).toHaveBeenCalledTimes(1);
  });

  it("the switch, either way, with no Face ID; and seen", async () => {
    expect((await postSync({ profile: "abe", notes: false })).status).toBe(200);
    expect((await postSync({ profile: "abe", notes: true })).status).toBe(200);
    expect(s.sw.mock.calls.map((c) => c.slice(0, 2))).toEqual([[A, false], [A, true]]);
    expect((await postSync({ profile: "abe", notes: "off" })).status).toBe(404);
    s.sw.mockResolvedValueOnce("none");
    expect((await postSync({ profile: "abe", notes: false })).status).toBe(404);
    expect((await postSync({ profile: "abe", seenNotes: true })).status).toBe(200);
    expect(s.seen).toHaveBeenCalledWith(A, expect.any(Number));
    expect((await postSync({ profile: "abe", seenNotes: 1 })).status).toBe(404);
  });

  it("one verb per request, never beside another branch's key; and only for the signed-in client", async () => {
    for (const body of [{ react: { id: `${NID}.00`, reaction: "got_it" }, hide: `${NID}.00` }, { hide: `${NID}.00`, undo: "x" },
      { notes: false, stop: "hwg_1" }, { seenNotes: true, seenChanges: true }]) {
      expect((await postSync({ profile: "abe", ...body })).status).toBe(404);
    }
    expect((await postSync({ profile: "abe", hide: `${NID}.00` }, null)).status).toBe(401);
    expect(s.hide).not.toHaveBeenCalled();
    expect(s.react).not.toHaveBeenCalled();
    expect(s.sw).not.toHaveBeenCalled();
  });
});
