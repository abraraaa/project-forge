// A trainer's notes store (lib/trainer-notes-store.js). The Neon driver is
// faked with small in-memory tables that answer only the pinned statements,
// so every function runs for real and any drift in its SQL fails here. The
// only writes: the note INSERT and the UPDATE that takes back the trainer's
// earlier note on that target (one transaction, behind the client and
// trainer's lock), the trainer's withdraw, the client's reaction, hide or
// report, seen, and the notes switch on their grant. No DELETE.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const id26 = (c) => "hwa_" + c.repeat(26);
const A = id26("a"); // the client
const B = id26("b"); // another client
const T = id26("t"); // their trainer, "tia"
const N = id26("n"); // another trainer
const nid = (c) => "hws_" + c.repeat(26);
const SESSION = "2026-11-20T12:00:00.000Z";
const flat = (s) => s.replace(/\s+/g, " ").trim();

// ── The statements, as the store sends them (whitespace collapsed). ────────────
const FROM_LIVE = " FROM trainer_changes c JOIN oauth_grants g ON g.id = c.grant_id AND g.kind = 'trainer'"
  + " LEFT JOIN accounts t ON t.id = c.author_account_id"
  + " LEFT JOIN LATERAL (SELECT handle, display FROM handles WHERE account_id = c.author_account_id AND kind = 'primary'"
  + " ORDER BY released_at DESC NULLS FIRST LIMIT 1) h ON true";
const LIVE_WHERE = " AND c.source = 'trainer' AND c.status = 'note' AND c.cleared_at IS NULL"
  + " AND c.undone_at IS NULL AND c.hidden_at IS NULL AND (c.kind = 'tip' OR c.created_at > ?::bigint)"
  + " AND g.revoked_at IS NULL AND g.trainer_account_id = c.author_account_id AND g.notes_off_at IS NULL"
  + " AND EXISTS (SELECT 1 FROM accounts a JOIN credentials k ON k.account_id = a.id"
  + " WHERE a.id = g.account_id AND a.deleted_at IS NULL AND k.id = g.credential_id AND k.rp_id = 'heatwayve.app')"
  + " ORDER BY c.created_at DESC, c.id LIMIT ?";
const TRAINER_COLS = "t.roles AS trainer_roles, t.plan AS trainer_plan, t.trainer_terms, t.deleted_at AS trainer_deleted_at, h.handle, h.display";
const SQL = {
  lock: "SELECT pg_advisory_xact_lock(hashtext('tc:' || ?::text || ':' || ?::text))",
  // One statement: the INSERT, then the replacement only when it wrote a row.
  insert: "WITH ins AS ( INSERT INTO trainer_changes (id, set_id, grant_id, profile, client_account_id, author_account_id,"
    + " source, status, kind, target, new_value, effective_from, created_at)"
    + " SELECT ?::text, ?::text, ?::text, ?::text, ?::text, ?::text, 'trainer', 'note', ?::text, ?::text, ?::jsonb, ?::text, ?::bigint"
    + " WHERE NOT EXISTS (SELECT 1 FROM trainer_changes x WHERE x.set_id = ?::text)"
    + " AND EXISTS (SELECT 1 FROM oauth_grants r WHERE r.id = ?::text AND r.account_id = ?::text"
    + " AND r.trainer_account_id = ?::text AND r.kind = 'trainer' AND r.revoked_at IS NULL AND r.notes_off_at IS NULL)"
    + " AND (SELECT count(*) FROM trainer_changes b"
    + " WHERE b.grant_id IN (SELECT g.id FROM oauth_grants g WHERE g.account_id = ?::text AND g.trainer_account_id = ?::text)"
    + " AND b.source = 'trainer' AND b.status = 'note' AND b.created_at > ?::bigint) < ?::int"
    + " ON CONFLICT (id) DO NOTHING RETURNING id"
    + " ), replaced AS ( UPDATE trainer_changes SET undone_at = ?::bigint, undone_by = 'trainer'"
    + " WHERE EXISTS (SELECT 1 FROM ins)"
    + " AND grant_id = ?::text AND author_account_id = ?::text AND status = 'note'"
    + " AND kind = ?::text AND target = ?::text AND undone_at IS NULL AND id <> ?::text RETURNING id )"
    + " SELECT (SELECT count(*) FROM ins)::int AS inserted, COALESCE((SELECT array_agg(id) FROM replaced), '{}') AS replaced",
  seen: "SELECT EXISTS (SELECT 1 FROM trainer_changes WHERE set_id = ? AND grant_id = ? AND author_account_id = ? AND status = 'note') AS mine,"
    + " EXISTS (SELECT 1 FROM trainer_changes WHERE set_id = ? AND grant_id = ? AND author_account_id = ? AND status = 'note'"
    + " AND kind = ? AND target = ? AND new_value->>'text' = ?) AS same,"
    + " EXISTS (SELECT 1 FROM trainer_changes WHERE set_id = ?) AS taken,"
    + " EXISTS (SELECT 1 FROM oauth_grants WHERE id = ? AND account_id = ? AND trainer_account_id = ?"
    + " AND kind = 'trainer' AND revoked_at IS NULL AND notes_off_at IS NULL) AS open",
  budget: "SELECT count(*)::int AS used, min(created_at) AS oldest FROM trainer_changes"
    + " WHERE grant_id IN (SELECT g.id FROM oauth_grants g JOIN oauth_grants r"
    + " ON r.account_id = g.account_id AND r.trainer_account_id = g.trainer_account_id WHERE r.id = ?)"
    + " AND source = 'trainer' AND status = 'note' AND created_at > ?::bigint",
  withdraw: "UPDATE trainer_changes SET undone_at = ?, undone_by = 'trainer'"
    + " WHERE (id = ? OR set_id = ?) AND grant_id = ? AND author_account_id = ? AND status = 'note' AND undone_at IS NULL RETURNING id",
  react: "UPDATE trainer_changes c SET reaction = ?, reacted_at = ?"
    + " WHERE c.id = ? AND c.client_account_id = ? AND c.status = 'note' AND c.undone_at IS NULL AND c.hidden_at IS NULL"
    + " AND EXISTS (SELECT 1 FROM oauth_grants g WHERE g.id = c.grant_id AND g.kind = 'trainer' AND g.revoked_at IS NULL AND g.notes_off_at IS NULL)"
    + " RETURNING c.id",
  report: "WITH prev AS (SELECT id, reported_at FROM trainer_changes"
    + " WHERE id = ? AND client_account_id = ? AND status = 'note' FOR UPDATE)"
    + " UPDATE trainer_changes t SET hidden_at = COALESCE(t.hidden_at, ?::bigint), reported_at = COALESCE(t.reported_at, ?::bigint)"
    + " FROM prev WHERE t.id = prev.id"
    + " RETURNING t.id, t.kind, t.target, t.new_value, t.author_account_id, prev.reported_at IS NULL AS fresh",
  hide: "UPDATE trainer_changes SET hidden_at = COALESCE(hidden_at, ?::bigint)"
    + " WHERE id = ? AND client_account_id = ? AND status = 'note'"
    + " RETURNING id, kind, target, new_value, author_account_id, false AS fresh",
  seenNotes: "UPDATE trainer_changes SET seen_at = ?"
    + " WHERE client_account_id = ? AND status = 'note' AND kind = 'note' AND seen_at IS NULL AND undone_at IS NULL RETURNING id",
  notesOn: "UPDATE oauth_grants SET notes_off_at = NULL"
    + " WHERE account_id = ? AND kind = 'trainer' AND revoked_at IS NULL AND notes_off_at IS NOT NULL RETURNING id",
  notesOff: "UPDATE oauth_grants SET notes_off_at = ?::bigint"
    + " WHERE account_id = ? AND kind = 'trainer' AND revoked_at IS NULL AND notes_off_at IS NULL RETURNING id",
  grantState: "SELECT id FROM oauth_grants WHERE account_id = ? AND kind = 'trainer' AND revoked_at IS NULL",
  deliver: "SELECT c.id, c.kind, c.target, c.effective_from, c.new_value, c.created_at, c.seen_at, " + TRAINER_COLS
    + FROM_LIVE + " WHERE c.profile = ?" + LIVE_WHERE,
  any: "SELECT EXISTS (SELECT 1 FROM trainer_changes WHERE profile = ? AND status = 'note') AS any",
  clientGrant: "SELECT notes_off_at FROM oauth_grants WHERE account_id = ? AND kind = 'trainer' AND revoked_at IS NULL",
  clientList: "SELECT c.id, c.kind, c.target, c.effective_from, c.new_value, c.created_at, c.seen_at, c.reaction, " + TRAINER_COLS
    + FROM_LIVE + " WHERE c.client_account_id = ?" + LIVE_WHERE,
  trainerGrant: "SELECT notes_off_at FROM oauth_grants WHERE id = ? AND kind = 'trainer' AND trainer_account_id = ? AND revoked_at IS NULL",
  trainerList: "SELECT c.id, c.kind, c.target, c.effective_from, c.new_value, c.created_at, c.reaction FROM trainer_changes c"
    + " WHERE c.grant_id = ? AND c.author_account_id = ? AND c.source = 'trainer' AND c.status = 'note'"
    + " AND c.cleared_at IS NULL AND c.undone_at IS NULL"
    + " AND (c.kind = 'tip' OR c.created_at > ?::bigint) ORDER BY c.created_at DESC, c.id LIMIT ?",
};

// ── The fake: each pinned statement, by hand, over in-memory rows. ─────────────
const db = { changes: [], grants: [], accounts: new Map(), credentials: [], handles: [] };
const calls = [];
const locks = [];
let txs = 0;
const big = (v) => (v == null ? null : String(v)); // BIGINT comes back as a string, as from Neon
const sortDesc = (a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1);
const grantOf = (c) => db.grants.find((g) => g.id === c.grant_id && g.kind === "trainer");
const trainerCols = (c) => {
  const t = db.accounts.get(c.author_account_id);
  const h = db.handles.find((x) => x.account_id === c.author_account_id && x.kind === "primary");
  return { trainer_roles: t?.roles ?? null, trainer_plan: t?.plan ?? null, trainer_terms: t?.trainer_terms ?? null,
    trainer_deleted_at: t?.deleted_at ?? null, handle: h?.handle ?? null, display: h?.display ?? null };
};
/** LIVE_WHERE, by hand. */
const live = (c, since) => {
  const g = grantOf(c);
  const a = g && db.accounts.get(g.account_id);
  return c.source === "trainer" && c.status === "note" && c.cleared_at == null && c.undone_at == null && c.hidden_at == null
    && (c.kind === "tip" || c.created_at > since) && !!g && g.revoked_at == null && g.trainer_account_id === c.author_account_id
    && g.notes_off_at == null && !!a && a.deleted_at == null
    && db.credentials.some((k) => k.account_id === a.id && k.id === g.credential_id && k.rp_id === "heatwayve.app");
};
const pairGrants = (client, trainer) => new Set(db.grants.filter((g) => g.account_id === client && g.trainer_account_id === trainer).map((g) => g.id));
const noteCount = (client, trainer, since) => {
  const ids = pairGrants(client, trainer);
  return db.changes.filter((c) => ids.has(c.grant_id) && c.source === "trainer" && c.status === "note" && c.created_at > since);
};
const openGrant = (g, client, trainer) => !!g && g.account_id === client && g.trainer_account_id === trainer && g.kind === "trainer"
  && g.revoked_at == null && g.notes_off_at == null;

const HANDLERS = {
  [flat(SQL.lock)]: ([client, trainer]) => { locks.push(`tc:${client}:${trainer}`); return [{ pg_advisory_xact_lock: "" }]; },
  [flat(SQL.insert)]: ([id, set, grant, profile, client, author, kind, target, value, date, now, set2, grant2, client2, author2, client3, author3, since, cap,
    now2, grant4, author4, kind2, target2, id2]) => {
    expect([set2, grant2, client2, author2, client3, author3]).toEqual([set, grant, client, author, client, author]);
    expect([now2, grant4, author4, kind2, target2, id2]).toEqual([now, grant, author, kind, target, id]);
    const none = [{ inserted: 0, replaced: [] }];
    if (db.changes.some((c) => c.set_id === set)) return none;
    if (!openGrant(db.grants.find((g) => g.id === grant), client, author)) return none;
    if (noteCount(client, author, since).length >= cap) return none;
    const replaced = db.changes.filter((c) => c.grant_id === grant && c.author_account_id === author && c.status === "note" && c.kind === kind
      && c.target === target && c.undone_at == null && c.id !== id)
      .map((c) => { Object.assign(c, { undone_at: now, undone_by: "trainer" }); return c.id; });
    db.changes.push({ id, set_id: set, grant_id: grant, profile, client_account_id: client, author_account_id: author,
      source: "trainer", status: "note", kind, target, old_value: null, new_value: JSON.parse(value), basis: null, warnings: null,
      effective_from: date, created_at: now, applied_at: null, outcome: null, undone_at: null, undone_by: null, reverted_at: null,
      cleared_at: null, delivered_at: null, reaction: null, reacted_at: null, hidden_at: null, reported_at: null, seen_at: null });
    return [{ inserted: 1, replaced }];
  },
  [flat(SQL.seen)]: ([set, grant, author, set2, grant2, author2, kind, target, text, set3, grant3, client3, author3]) => {
    expect([set2, grant2, author2, set3]).toEqual([set, grant, author, set]);
    const mine = db.changes.filter((c) => c.set_id === set && c.grant_id === grant && c.author_account_id === author && c.status === "note");
    return [{
      mine: mine.length > 0,
      same: mine.some((c) => c.kind === kind && c.target === target && c.new_value?.text === text),
      taken: db.changes.some((c) => c.set_id === set),
      open: openGrant(db.grants.find((g) => g.id === grant3), client3, author3),
    }];
  },
  [flat(SQL.budget)]: ([grant, since]) => {
    const r = db.grants.find((g) => g.id === grant);
    const rows = r ? noteCount(r.account_id, r.trainer_account_id, since) : [];
    return [{ used: rows.length, oldest: rows.length ? big(Math.min(...rows.map((c) => c.created_at))) : null }];
  },
  [flat(SQL.withdraw)]: ([now, x, x2, ref, me]) => db.changes
    .filter((c) => (c.id === x || c.set_id === x2) && c.grant_id === ref && c.author_account_id === me && c.status === "note" && c.undone_at == null)
    .map((c) => { Object.assign(c, { undone_at: now, undone_by: "trainer" }); return { id: c.id }; }),
  [flat(SQL.react)]: ([reaction, now, id, me]) => db.changes
    .filter((c) => c.id === id && c.client_account_id === me && c.status === "note" && c.undone_at == null && c.hidden_at == null
      && db.grants.some((g) => g.id === c.grant_id && g.kind === "trainer" && g.revoked_at == null && g.notes_off_at == null))
    .map((c) => { Object.assign(c, { reaction, reacted_at: now }); return { id: c.id }; }),
  [flat(SQL.report)]: ([id, me, now, now2]) => db.changes
    .filter((c) => c.id === id && c.client_account_id === me && c.status === "note")
    .map((c) => {
      const fresh = c.reported_at == null;
      c.hidden_at = c.hidden_at ?? now;
      c.reported_at = c.reported_at ?? now2;
      return { id: c.id, kind: c.kind, target: c.target, new_value: c.new_value, author_account_id: c.author_account_id, fresh };
    }),
  [flat(SQL.hide)]: ([now, id, me]) => db.changes
    .filter((c) => c.id === id && c.client_account_id === me && c.status === "note")
    .map((c) => {
      c.hidden_at = c.hidden_at ?? now;
      return { id: c.id, kind: c.kind, target: c.target, new_value: c.new_value, author_account_id: c.author_account_id, fresh: false };
    }),
  [flat(SQL.seenNotes)]: ([now, me]) => db.changes
    .filter((c) => c.client_account_id === me && c.status === "note" && c.kind === "note" && c.seen_at == null && c.undone_at == null)
    .map((c) => { c.seen_at = now; return { id: c.id }; }),
  [flat(SQL.notesOn)]: ([me]) => db.grants
    .filter((g) => g.account_id === me && g.kind === "trainer" && g.revoked_at == null && g.notes_off_at != null)
    .map((g) => { g.notes_off_at = null; return { id: g.id }; }),
  [flat(SQL.notesOff)]: ([now, me]) => db.grants
    .filter((g) => g.account_id === me && g.kind === "trainer" && g.revoked_at == null && g.notes_off_at == null)
    .map((g) => { g.notes_off_at = now; return { id: g.id }; }),
  [flat(SQL.grantState)]: ([me]) => db.grants.filter((g) => g.account_id === me && g.kind === "trainer" && g.revoked_at == null).map((g) => ({ id: g.id })),
  [flat(SQL.deliver)]: ([profile, since, limit]) => db.changes.filter((c) => c.profile === profile && live(c, since)).sort(sortDesc).slice(0, limit)
    .map((c) => ({ id: c.id, kind: c.kind, target: c.target, effective_from: c.effective_from, new_value: c.new_value,
      created_at: big(c.created_at), seen_at: big(c.seen_at), ...trainerCols(c) })),
  [flat(SQL.any)]: ([profile]) => [{ any: db.changes.some((c) => c.profile === profile && c.status === "note") }],
  [flat(SQL.clientGrant)]: ([me]) => db.grants.filter((g) => g.account_id === me && g.kind === "trainer" && g.revoked_at == null)
    .map((g) => ({ notes_off_at: big(g.notes_off_at) })),
  [flat(SQL.clientList)]: ([me, since, limit]) => db.changes.filter((c) => c.client_account_id === me && live(c, since)).sort(sortDesc).slice(0, limit)
    .map((c) => ({ id: c.id, kind: c.kind, target: c.target, effective_from: c.effective_from, new_value: c.new_value,
      created_at: big(c.created_at), seen_at: big(c.seen_at), reaction: c.reaction, ...trainerCols(c) })),
  [flat(SQL.trainerGrant)]: ([ref, me]) => db.grants.filter((g) => g.id === ref && g.kind === "trainer" && g.trainer_account_id === me && g.revoked_at == null)
    .map((g) => ({ notes_off_at: big(g.notes_off_at) })),
  [flat(SQL.trainerList)]: ([ref, me, since, limit]) => db.changes
    .filter((c) => c.grant_id === ref && c.author_account_id === me && c.source === "trainer" && c.status === "note" && c.cleared_at == null
      && c.undone_at == null && (c.kind === "tip" || c.created_at > since))
    .sort(sortDesc).slice(0, limit)
    .map((c) => ({ id: c.id, kind: c.kind, target: c.target, effective_from: c.effective_from, new_value: c.new_value, created_at: big(c.created_at), reaction: c.reaction })),
};

vi.mock("@neondatabase/serverless", () => ({
  neon: () => {
    const q = async (strings, ...v) => {
      const text = strings.join("?");
      if (/^\s*(CREATE|ALTER)\b/.test(text)) return [];
      calls.push({ q: flat(text), v });
      const h = HANDLERS[flat(text)];
      if (!h) throw new Error(`unexpected SQL: ${flat(text)}`);
      return h(v);
    };
    q.transaction = async (list) => { txs++; return Promise.all(list); };
    return q;
  },
}));

const store = await import("../lib/trainer-notes-store.js");
const { TRAINER_TERMS_VERSION } = await import("../lib/trainer-terms.js");
const {
  dbInsertNote, dbWithdrawNote, dbReactNote, dbHideNote, dbSeenNotes, dbNotesSwitch,
  dbOpenNotesFor, dbNotesForClient, dbNotesForTrainer, NOTES_WINDOW_MS,
} = store;

const TERMS = { version: TRAINER_TERMS_VERSION, at: "2026-10-01T00:00:00.000Z", adult: true };
const GRANT = {
  id: "hwg_1", account_id: A, profile: "sk-a", credential_id: "cred-a", kind: "trainer", trainer_account_id: T,
  created_at: NOW - 30 * DAY, revoked_at: null, notes_off_at: null,
};
const writes = () => calls.filter((c) => /^(WITH ins AS \( |WITH prev AS \(.*?\) )?(INSERT|UPDATE|DELETE)\b/.test(c.q));
const tip = (c = "a", over = {}) => ({ noteId: nid(c), grantId: "hwg_1", profile: "sk-a", clientId: A, authorId: T,
  kind: "tip", target: "Back Squat", text: "Brace before you sit", ...over });
const note = (c = "s", over = {}) => tip(c, { kind: "note", target: SESSION, text: "Great depth today", date: "2026-11-20", letter: "B", ...over });
/** A stored note row, for state the test sets up directly. */
const row = (c, over = {}) => ({
  id: `${nid(c)}.00`, set_id: nid(c), grant_id: "hwg_1", profile: "sk-a", client_account_id: A, author_account_id: T,
  source: "trainer", status: "note", kind: "tip", target: "Back Squat", old_value: null, new_value: { text: "Brace" }, basis: null,
  warnings: null, effective_from: null, created_at: NOW - DAY, applied_at: null, outcome: null, undone_at: null, undone_by: null,
  reverted_at: null, cleared_at: null, delivered_at: null, reaction: null, reacted_at: null, hidden_at: null, reported_at: null, seen_at: null,
  ...over,
});

let savedUrl;
beforeEach(() => {
  savedUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgres://fake";
  calls.length = 0;
  locks.length = 0;
  txs = 0;
  db.changes = [];
  db.grants = [{ ...GRANT }];
  db.accounts = new Map([
    [A, { id: A, roles: ["lifter"], plan: "free", trainer_terms: null, deleted_at: null }],
    [B, { id: B, roles: ["lifter"], plan: "free", trainer_terms: null, deleted_at: null }],
    [T, { id: T, roles: ["lifter", "trainer"], plan: "free", trainer_terms: TERMS, deleted_at: null }],
    [N, { id: N, roles: ["lifter", "trainer"], plan: "free", trainer_terms: TERMS, deleted_at: null }],
  ]);
  db.credentials = [{ id: "cred-a", account_id: A, rp_id: "heatwayve.app" }];
  db.handles = [
    { handle: "tia", display: "Tia", account_id: T, kind: "primary", released_at: null },
    { handle: "nia", display: "Nia", account_id: N, kind: "primary", released_at: null },
  ];
});
afterEach(() => {
  if (savedUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = savedUrl;
});

describe("no database", () => {
  it("every function returns null and sends nothing", async () => {
    delete process.env.DATABASE_URL;
    expect(await dbInsertNote(tip(), NOW)).toBeNull();
    expect(await dbWithdrawNote("hwg_1", T, nid("a"), NOW)).toBeNull();
    expect(await dbReactNote(A, `${nid("a")}.00`, "got_it", NOW)).toBeNull();
    expect(await dbHideNote(A, `${nid("a")}.00`, { report: true }, NOW)).toBeNull();
    expect(await dbSeenNotes(A, NOW)).toBeNull();
    expect(await dbNotesSwitch(A, false, NOW)).toBeNull();
    expect(await dbOpenNotesFor("sk-a", NOW)).toBeNull();
    expect(await dbNotesForClient(A, NOW)).toBeNull();
    expect(await dbNotesForTrainer("hwg_1", T, NOW)).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("dbInsertNote", () => {
  it("one INSERT behind the client and trainer's lock, in one transaction: status 'note', the text as a value, a tip with no date", async () => {
    expect(await dbInsertNote(tip(), NOW)).toEqual({ inserted: `${nid("a")}.00`, replaced: [] });
    expect(txs).toBe(1);
    expect(locks).toEqual([`tc:${A}:${T}`]);
    expect(db.changes).toHaveLength(1);
    expect(db.changes[0]).toMatchObject({ id: `${nid("a")}.00`, set_id: nid("a"), source: "trainer", status: "note", kind: "tip",
      target: "Back Squat", new_value: { text: "Brace before you sit" }, effective_from: null, created_at: NOW, old_value: null, basis: null });
    expect(writes().map((w) => w.q.slice(0, 40))).toEqual(["WITH ins AS ( INSERT INTO trainer_change"]);
  });

  it("a session note carries its session's date and letter", async () => {
    await dbInsertNote(note(), NOW);
    expect(db.changes[0]).toMatchObject({ kind: "note", target: SESSION, new_value: { text: "Great depth today", letter: "B" }, effective_from: "2026-11-20" });
  });

  it("a new tip on the same lift takes the last one back, in the same transaction; another lift, kind or trainer is left alone", async () => {
    db.grants.push({ ...GRANT, id: "hwg_n", account_id: B, trainer_account_id: N, profile: "sk-b" });
    db.changes = [
      row("a"),
      row("b", { target: "Bench" }),
      row("c", { kind: "note", target: "Back Squat", effective_from: "2026-11-20" }),
      row("d", { grant_id: "hwg_n", client_account_id: B, author_account_id: N, profile: "sk-b" }),
    ];
    expect(await dbInsertNote(tip("e", { text: "Knees out" }), NOW)).toEqual({ inserted: `${nid("e")}.00`, replaced: [`${nid("a")}.00`] });
    expect(db.changes.find((c) => c.set_id === nid("a"))).toMatchObject({ undone_at: NOW, undone_by: "trainer" });
    // The old row keeps its words: taking back never rewrites them.
    expect(db.changes.find((c) => c.set_id === nid("a")).new_value).toEqual({ text: "Brace" });
    for (const c of ["b", "c", "d"]) expect(db.changes.find((x) => x.set_id === nid(c)).undone_at).toBeNull();
    expect(txs).toBe(1);
  });

  it("a replay writes nothing and reads as one; the same id with other words is a mismatch; someone else's id is taken", async () => {
    await dbInsertNote(tip(), NOW);
    expect(await dbInsertNote(tip(), NOW + 1000)).toEqual({ replay: true, id: `${nid("a")}.00` });
    expect(await dbInsertNote(tip("a", { text: "Something else" }), NOW + 2000)).toEqual({ mismatch: true });
    db.changes.push(row("z", { status: "sent", kind: "weight", author_account_id: N }));
    expect(await dbInsertNote(tip("z"), NOW)).toEqual({ taken: true });
    expect(db.changes.filter((c) => c.status === "note")).toHaveLength(1);
    // A replay never takes back the note that came after it.
    await dbInsertNote(tip("b", { text: "Knees out" }), NOW + 3000);
    expect(await dbInsertNote(tip(), NOW + 4000)).toEqual({ replay: true, id: `${nid("a")}.00` });
    expect(db.changes.find((c) => c.set_id === nid("b")).undone_at).toBeNull();
    // Nor when the replay, its original and a newer note share one millisecond.
    await dbInsertNote(tip("c", { text: "Sit back" }), NOW + 5000);
    await dbInsertNote(tip("d", { text: "Drive up" }), NOW + 5000);
    expect(await dbInsertNote(tip("c", { text: "Sit back" }), NOW + 5000)).toEqual({ replay: true, id: `${nid("c")}.00` });
    expect(db.changes.find((x) => x.set_id === nid("d")).undone_at).toBeNull();
  });

  it("notes off, a revoked grant, or a grant that isn't theirs: nothing is written", async () => {
    db.grants[0].notes_off_at = NOW - DAY;
    expect(await dbInsertNote(tip(), NOW)).toEqual({ notesOff: true });
    db.grants[0].notes_off_at = null;
    db.grants[0].revoked_at = NOW - DAY;
    expect(await dbInsertNote(tip("b"), NOW)).toEqual({ notesOff: true });
    db.grants[0].revoked_at = null;
    expect(await dbInsertNote(tip("c", { authorId: N }), NOW)).toEqual({ notesOff: true });
    expect(db.changes).toEqual([]);
  });

  it("the 31st note or tip in 7 days is refused, with when the next is free; withdrawn ones count, older ones and plan changes do not", async () => {
    const oldest = NOW - 6 * DAY;
    db.changes = [
      ...Array.from({ length: 29 }, (_, i) => row(String.fromCharCode(97 + (i % 26)).repeat(1) + i, {
        id: `hws_n${i}.00`, set_id: `hws_n${i}`, created_at: oldest + i, undone_at: i % 2 ? NOW - 1 : null })),
      row("old", { id: "hws_old.00", set_id: "hws_old", created_at: NOW - 8 * DAY }),
      row("plan", { id: "hws_plan.00", set_id: "hws_plan", status: "sent", kind: "weight", created_at: NOW - DAY }),
    ];
    expect(await dbInsertNote(tip("q"), NOW)).toMatchObject({ inserted: `${nid("q")}.00` });
    expect(await dbInsertNote(tip("r"), NOW + 1)).toEqual({ full: true, budget: { used: 30, of: 30, freeAt: oldest + NOTES_WINDOW_MS } });
    expect(db.changes.some((c) => c.set_id === nid("r"))).toBe(false);
  });

  it("a re-share does not reset the count: it runs across every grant between them", async () => {
    db.grants[0].revoked_at = NOW - 2 * DAY;
    db.grants.push({ ...GRANT, id: "hwg_2", created_at: NOW - DAY });
    db.changes = Array.from({ length: 30 }, (_, i) => row("x", { id: `hws_x${i}.00`, set_id: `hws_x${i}`, created_at: NOW - 3 * DAY + i }));
    expect(await dbInsertNote(tip("a", { grantId: "hwg_2" }), NOW)).toMatchObject({ full: true });
  });

  it("malformed input throws before any SQL: the id, the kind, the target, uncleaned or refused text, a date where none belongs", async () => {
    for (const bad of [
      tip("a", { noteId: "nope" }), tip("a", { kind: "weight" }), tip("a", { kind: "session" }), tip("a", { target: "" }),
      tip("a", { target: "x".repeat(129) }), tip("a", { text: "" }), tip("a", { text: "  padded  " }), tip("a", { text: "see www.x.io" }),
      tip("a", { text: "a".repeat(281) }), tip("a", { text: "two\nlines" }), tip("a", { date: "2026-11-20" }), note("s", { date: null }),
      note("s", { letter: "D" }), tip("a", { clientId: "" }),
    ]) {
      await expect(dbInsertNote(bad, NOW)).rejects.toThrow();
    }
    expect(calls).toEqual([]);
  });
});

describe("dbWithdrawNote (the trainer)", () => {
  it("their own notes on this grant, by id or set id, once; never a change row, another trainer's or another grant's", async () => {
    db.grants.push({ ...GRANT, id: "hwg_2", account_id: B, profile: "sk-b" });
    db.changes = [
      row("a"), row("b", { author_account_id: N }), row("c", { grant_id: "hwg_2" }),
      row("w", { status: "sent", kind: "weight" }),
    ];
    expect(await dbWithdrawNote("hwg_1", T, nid("a"), NOW)).toEqual([`${nid("a")}.00`]);
    expect(await dbWithdrawNote("hwg_1", T, `${nid("a")}.00`, NOW)).toEqual([]);
    expect(await dbWithdrawNote("hwg_1", T, nid("b"), NOW)).toEqual([]);
    expect(await dbWithdrawNote("hwg_1", T, nid("c"), NOW)).toEqual([]);
    expect(await dbWithdrawNote("hwg_1", T, nid("w"), NOW)).toEqual([]);
    expect(db.changes.filter((c) => c.undone_at != null).map((c) => c.set_id)).toEqual([nid("a")]);
    await expect(dbWithdrawNote("hwg_1", T, "", NOW)).rejects.toThrow();
  });
});

describe("the client's answers", () => {
  it("a reaction: their own live note only, overwritten in place; never hidden, withdrawn, on a revoked grant or with notes off", async () => {
    db.changes = [row("a"), row("b", { hidden_at: NOW - 1 }), row("c", { undone_at: NOW - 1 }), row("d", { client_account_id: B })];
    const id = (c) => `${nid(c)}.00`;
    expect(await dbReactNote(A, id("a"), "got_it", NOW)).toBe(true);
    expect(await dbReactNote(A, id("a"), "thanks", NOW + 1)).toBe(true);
    expect(db.changes[0]).toMatchObject({ reaction: "thanks", reacted_at: NOW + 1 });
    for (const c of ["b", "c", "d"]) expect(await dbReactNote(A, id(c), "got_it", NOW)).toBe(false);
    db.grants[0].notes_off_at = NOW;
    expect(await dbReactNote(A, id("a"), "got_it", NOW)).toBe(false);
    db.grants[0].notes_off_at = null;
    db.grants[0].revoked_at = NOW;
    expect(await dbReactNote(A, id("a"), "got_it", NOW)).toBe(false);
    expect(db.changes[0].reaction).toBe("thanks");
    for (const r of ["love", "", null, "Got it"]) await expect(dbReactNote(A, id("a"), r, NOW)).rejects.toThrow();
  });

  it("hide: hidden_at once, their own rows only; a change row is never a note", async () => {
    db.changes = [row("a"), row("d", { client_account_id: B }), row("w", { status: "sent", kind: "weight" })];
    expect(await dbHideNote(A, `${nid("a")}.00`, {}, NOW)).toEqual({ id: `${nid("a")}.00`, fresh: false, kind: "tip", target: "Back Squat", text: "Brace", trainerId: T });
    await dbHideNote(A, `${nid("a")}.00`, {}, NOW + 5);
    expect(db.changes[0]).toMatchObject({ hidden_at: NOW, reported_at: null });
    expect(await dbHideNote(A, `${nid("d")}.00`, {}, NOW)).toBe(false);
    expect(await dbHideNote(A, `${nid("w")}.00`, {}, NOW)).toBe(false);
  });

  it("report: hides and reports; fresh only on the call that reported it, so the owner hears once", async () => {
    db.changes = [row("a", { hidden_at: NOW - 10 })];
    const first = await dbHideNote(A, `${nid("a")}.00`, { report: true }, NOW);
    expect(first).toMatchObject({ fresh: true, text: "Brace", trainerId: T });
    expect(db.changes[0]).toMatchObject({ hidden_at: NOW - 10, reported_at: NOW });
    expect(await dbHideNote(A, `${nid("a")}.00`, { report: true }, NOW + 1)).toMatchObject({ fresh: false });
    // Nor a second report in the same millisecond.
    expect(await dbHideNote(A, `${nid("a")}.00`, { report: true }, NOW)).toMatchObject({ fresh: false });
    expect(db.changes[0].reported_at).toBe(NOW);
  });

  it("seen: their own session notes not yet seen and not withdrawn; never a tip", async () => {
    db.changes = [row("a"), row("n", { kind: "note", target: SESSION }), row("o", { kind: "note", undone_at: NOW - 1 }),
      row("p", { kind: "note", client_account_id: B })];
    expect(await dbSeenNotes(A, NOW)).toEqual([`${nid("n")}.00`]);
    expect(await dbSeenNotes(A, NOW + 1)).toEqual([]);
    expect(db.changes[1].seen_at).toBe(NOW);
  });

  it("the switch: off then on, on their own live grant; already, and no grant, say so", async () => {
    expect(await dbNotesSwitch(A, true, NOW)).toBe("already");
    expect(await dbNotesSwitch(A, false, NOW)).toBe("off");
    expect(db.grants[0].notes_off_at).toBe(NOW);
    expect(await dbNotesSwitch(A, false, NOW + 1)).toBe("already");
    expect(db.grants[0].notes_off_at).toBe(NOW);
    expect(await dbNotesSwitch(A, true, NOW + 2)).toBe("on");
    expect(db.grants[0].notes_off_at).toBeNull();
    expect(await dbNotesSwitch(B, false, NOW)).toBe("none");
    await expect(dbNotesSwitch(A, "off", NOW)).rejects.toThrow();
  });
});

describe("the reads", () => {
  const ids = (rows) => rows.map((r) => r.id);

  it("delivery to the client's app: live notes only, newest first, with the trainer's name and Home's seen", async () => {
    db.grants.push({ ...GRANT, id: "hwg_old", revoked_at: NOW - 40 * DAY, created_at: NOW - 90 * DAY });
    db.changes = [
      row("a", { created_at: NOW - 3 * DAY }),
      row("n", { kind: "note", target: SESSION, effective_from: "2026-11-20", new_value: { text: "Deep", letter: "B" }, created_at: NOW - DAY, seen_at: NOW - 1 }),
      row("h", { hidden_at: NOW - 1 }),
      row("u", { undone_at: NOW - 1 }),
      row("c", { cleared_at: NOW - 1 }),
      row("r", { grant_id: "hwg_old" }),
      row("w", { status: "sent", kind: "weight" }),
      row("q", { kind: "note", created_at: NOW - 200 * DAY }),
      row("t", { created_at: NOW - 400 * DAY, target: "Bench" }),
    ];
    const out = await dbOpenNotesFor("sk-a", NOW);
    expect(ids(out)).toEqual([`${nid("n")}.00`, `${nid("a")}.00`, `${nid("t")}.00`]);
    expect(out[0]).toEqual({ id: `${nid("n")}.00`, kind: "note", target: SESSION, text: "Deep", date: "2026-11-20", at: NOW - DAY, by: "Tia", seen: true });
    expect(out[1]).toMatchObject({ kind: "tip", target: "Back Squat", text: "Brace", date: null, seen: false });
  });

  it("notes off, a trainer no longer live, or a closed client: nothing shows, and the list is empty, never absent", async () => {
    db.changes = [row("a")];
    db.grants[0].notes_off_at = NOW - 1;
    expect(await dbOpenNotesFor("sk-a", NOW)).toEqual([]);
    db.grants[0].notes_off_at = null;
    db.accounts.get(T).trainer_terms = null;
    expect(await dbOpenNotesFor("sk-a", NOW)).toEqual([]);
    db.accounts.get(T).trainer_terms = TERMS;
    db.accounts.get(A).deleted_at = NOW;
    expect(await dbOpenNotesFor("sk-a", NOW)).toEqual([]);
  });

  it("a profile that never had a note reads null, so the pull keeps its shape", async () => {
    db.changes = [row("w", { status: "sent", kind: "weight" })];
    expect(await dbOpenNotesFor("sk-a", NOW)).toBeNull();
  });

  it("the client's list: the switch, and while it is on, the live notes with their reactions", async () => {
    db.changes = [row("a", { reaction: "got_it" }), row("n", { kind: "note", target: SESSION, effective_from: "2026-11-20", new_value: { text: "Deep", letter: "B" }, created_at: NOW - 1000 })];
    const on = await dbNotesForClient(A, NOW);
    expect(on.on).toBe(true);
    expect(on.rows).toEqual([
      { id: `${nid("n")}.00`, kind: "note", target: SESSION, text: "Deep", date: "2026-11-20", letter: "B", at: NOW - 1000, by: "Tia", reaction: null, seen: false },
      { id: `${nid("a")}.00`, kind: "tip", target: "Back Squat", text: "Brace", date: null, letter: null, at: NOW - DAY, by: "Tia", reaction: "got_it", seen: false },
    ]);
    db.grants[0].notes_off_at = NOW - 1;
    expect(await dbNotesForClient(A, NOW)).toEqual({ on: false, rows: [] });
    db.grants[0].revoked_at = NOW - 1;
    expect(await dbNotesForClient(A, NOW)).toEqual({ on: null, rows: [] });
  });

  it("the trainer's list: their own live notes on this grant with the client's reaction, the switch and the budget; a note the client hid still shows", async () => {
    db.changes = [row("a", { reaction: "thanks" }), row("h", { hidden_at: NOW - 1, target: "Bench" }), row("b", { author_account_id: N }),
      row("n", { kind: "note", target: SESSION, effective_from: "2026-11-20", created_at: NOW - 2 * DAY })];
    const out = await dbNotesForTrainer("hwg_1", T, NOW);
    expect(out.on).toBe(true);
    expect(out.rows).toEqual([
      { id: `${nid("a")}.00`, kind: "tip", target: "Back Squat", text: "Brace", date: null, at: NOW - DAY, reaction: "thanks" },
      { id: `${nid("h")}.00`, kind: "tip", target: "Bench", text: "Brace", date: null, at: NOW - DAY, reaction: null },
      { id: `${nid("n")}.00`, kind: "note", target: SESSION, text: "Brace", date: "2026-11-20", at: NOW - 2 * DAY, reaction: null },
    ]);
    expect(out.budget).toEqual({ used: 4, of: 30, freeAt: NOW - 2 * DAY + NOTES_WINDOW_MS });
    db.grants[0].notes_off_at = NOW;
    expect((await dbNotesForTrainer("hwg_1", T, NOW)).on).toBe(false);
  });

  it("reads write nothing", async () => {
    db.changes = [row("a")];
    await dbOpenNotesFor("sk-a", NOW);
    await dbNotesForClient(A, NOW);
    await dbNotesForTrainer("hwg_1", T, NOW);
    expect(writes()).toEqual([]);
  });
});

describe("source", () => {
  const src = readFileSync(resolve(__dirname, "../lib/trainer-notes-store.js"), "utf8");

  it("writes only the named statements and never deletes", () => {
    expect([...src.matchAll(/q`\s*(?:WITH ins AS \(\s*|WITH prev AS \([^`]*?\)\s*)?(INSERT INTO \w+|UPDATE \w+|DELETE\b)/g)].map((m) => m[1])).toEqual([
      "INSERT INTO trainer_changes", "UPDATE trainer_changes", "UPDATE trainer_changes",
      "UPDATE trainer_changes", "UPDATE trainer_changes", "UPDATE trainer_changes", "UPDATE oauth_grants", "UPDATE oauth_grants",
    ]);
    // The replacement rides inside the INSERT's statement, gated on it.
    expect(src).toMatch(/\), replaced AS \(\s*UPDATE trainer_changes SET undone_at = \$\{now\}::bigint, undone_by = 'trainer'\s*WHERE EXISTS \(SELECT 1 FROM ins\)/);
    expect(src).not.toMatch(/\bDELETE\b|\bDROP\b|\bTRUNCATE\b|\bdel\(|removeItem/);
  });

  it("the header names every exported write, the lock and the count", () => {
    const header = src.slice(0, src.indexOf("// ───", src.indexOf("Writes here")));
    for (const fn of ["dbInsertNote", "dbWithdrawNote", "dbReactNote", "dbHideNote", "dbSeenNotes", "dbNotesSwitch"]) {
      expect(header, fn).toContain(`· ${fn}:`);
    }
    for (const fn of ["dbOpenNotesFor", "dbNotesForClient", "dbNotesForTrainer"]) expect(header).toContain(fn);
    const h = flat(header.replace(/\/\/ ?/g, " "));
    for (const s of ["pg_advisory_xact_lock on 'tc:<client>:<trainer>'", "NOTES_PER_WEEK, 30", "across every grant between them", "status 'note'"]) {
      expect(h, s).toContain(s);
    }
  });

  it("the delivery and client-list liveness are one predicate", () => {
    const part = (n) => {
      const f = src.slice(src.indexOf(`export async function ${n}`));
      return flat(f.slice(f.indexOf("FROM trainer_changes c"), f.indexOf("LIMIT ${")).replace(/WHERE c\.(profile|client_account_id) = \$\{\w+\}/, "WHERE X"));
    };
    expect(part("dbOpenNotesFor")).toBe(part("dbNotesForClient"));
  });

  it("the id format comes from lib/trainer-change.js, and the kinds and limits from lib/trainer-notes.js", () => {
    expect(src).toContain('import { SET_ID_RE } from "./trainer-change.js";');
    expect(src).toContain("NOTE_KINDS, NOTE_KIND, NOTES_PER_WEEK, REACTIONS, cleanNoteText");
    expect(src).not.toMatch(/=\s*30\b|=\s*280\b|hws_\[/);
  });
});
