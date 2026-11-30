// @ts-check
// lib/trainer-notes-store.js
// ─────────────────────────────────────────────────────────────────────────────
// Neon reads, and the named writes, for a trainer's notes to a client (form
// tips and session notes, lib/trainer-notes.js). They live in trainer_changes
// beside the trainer's changes, with status 'note', so no change read, list,
// count or delivery ever sees one (each of those filters status 'sent'). Rows
// are kept for the life of the profile, as changes are; nothing here removes
// a row, and no job touches the table. Every function returns null when no
// DB is configured. Server-only.
//
// Writes here, named (all INSERT or UPDATE):
//   · dbInsertNote: INSERTs one row (id = the note's set id + ".00"), only
//     if the set id is new (a replay writes nothing), the grant is this client
//     and trainer's, live, with notes on, and they have had fewer than
//     NOTES_PER_WEEK, 30, notes and tips in 7 days (across every grant between
//     them, withdrawn ones included, so a re-share does not reset it). In the
//     same transaction, behind pg_advisory_xact_lock on 'tc:<client>:<trainer>'
//     (the changes' own lock), an UPDATE of undone_at, undone_by = 'trainer'
//     on the trainer's earlier live note of the same kind and target on that
//     grant, only when this call's row went in: one live tip per lift, one
//     live note per session. Never overwrites a row's text.
//   · dbWithdrawNote: the trainer takes a note back. UPDATE undone_at,
//     undone_by = 'trainer' on their own note rows on this grant not yet
//     undone.
//   · dbReactNote: the client's reaction. UPDATE reaction, reacted_at on
//     their own live note (not withdrawn, not hidden, on a live grant with
//     notes on), overwritten in place.
//   · dbHideNote: the client hides a note, or reports it (which also hides).
//     UPDATE hidden_at (the first stands) and, for a report, reported_at (the
//     first stands) on their own note rows.
//   · dbSeenNotes: Home's line was seen. UPDATE seen_at on their own session
//     notes not yet seen and not withdrawn.
//   · dbNotesSwitch: the client's "Notes from <trainer>" switch. UPDATE
//     oauth_grants.notes_off_at on their own live trainer grant: set to now
//     (off), or back to null (on). It never touches another column.
// Reads: dbOpenNotesFor (the client's app, on its pull), dbNotesForClient
// (the client's trainer screen), dbNotesForTrainer (the trainer's pane).
// A note shows only while its grant is live (not revoked, the client's
// passkey and account still live), the client has notes on, and its trainer
// is a live trainer: ending a share stops every note showing, and nothing is
// changed to do it.
// ─────────────────────────────────────────────────────────────────────────────

import { sql, ensureSchema } from "./db.js";
import { publicName, DETAIL_DAYS } from "./trainer-view.js";
import { trainerLive } from "./trainer-changes-store.js";
import { SET_ID_RE } from "./trainer-change.js";
import { durationMs, msAfter, msBefore } from "./server-time.js";
import { NOTE_KINDS, NOTE_KIND, NOTES_PER_WEEK, REACTIONS, cleanNoteText } from "./trainer-notes.js";

/** The notes budget's window: rolling 7 days. */
export const NOTES_WINDOW_MS = durationMs({ days: 7 });
/** Session notes show for 24 weeks, as the trainer's view of the session does; a tip until it is changed. */
export const NOTE_LIST_MS = durationMs({ days: DETAIL_DAYS });
/** At most this many notes in one read. */
export const NOTES_MAX = 200;
/** At most this many in the client's list on their trainer screen, newest first. */
export const CLIENT_NOTES_MAX = 50;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isRef = (v) => typeof v === "string" && v.length > 0 && v.length <= 64;
const msOrNull = (v) => (v == null ? null : Number(v));
/** The stored value's text, as text, or null. */
const textOf = (v) => (v && typeof v === "object" && typeof v.text === "string" ? v.text : null);
const letterOf = (v) => (v && typeof v === "object" && ["A", "B", "C"].includes(v.letter) ? v.letter : null);
const reactionOf = (v) => (REACTIONS.includes(v) ? v : null);

/**
 * @typedef {{ noteId: string, grantId: string, profile: string, clientId: string, authorId: string,
 *   kind: string, target: string, text: string, date?: string | null, letter?: string | null }} NewNote
 * noteId: the set id the trainer's device minted (the idempotency key).
 * @typedef {{ used: number, of: number, freeAt: number | null }} NotesBudget
 */

/**
 * The notes budget: notes and tips this client and trainer have had in the
 * last 7 days on any grant between them (withdrawn ones count), keyed by one
 * of their grants.
 * @param {any} q
 * @param {string} grantId
 * @param {number} now
 * @returns {Promise<NotesBudget>}
 */
async function notesBudgetFor(q, grantId, now) {
  const [row] = await q`SELECT count(*)::int AS used, min(created_at) AS oldest FROM trainer_changes
WHERE grant_id IN (SELECT g.id FROM oauth_grants g JOIN oauth_grants r
    ON r.account_id = g.account_id AND r.trainer_account_id = g.trainer_account_id WHERE r.id = ${grantId})
  AND source = 'trainer' AND status = 'note' AND created_at > ${msBefore(now, NOTES_WINDOW_MS)}::bigint`;
  const oldest = msOrNull(row?.oldest);
  return { used: Number(row?.used) || 0, of: NOTES_PER_WEEK, freeAt: oldest == null ? null : msAfter(oldest, NOTES_WINDOW_MS) };
}

/**
 * INSERTs one note, behind the client and trainer's lock, and in the same
 * transaction takes back the trainer's earlier live note of the same kind and
 * target on that grant (only when this row went in). The caller has run the
 * gates, checked the target against the client's data, and cleaned the text;
 * the text is cleaned again here, and anything malformed throws.
 * @param {NewNote} note
 * @param {number} [now]
 * @returns {Promise<{ inserted: string, replaced: string[] } | { replay: true, id: string } | { mismatch: true }
 *   | { taken: true } | { notesOff: true } | { full: true, budget: NotesBudget } | null>}
 *   replay: this grant and trainer already sent this note id with the same
 *   kind, target and text; mismatch: the same id with something else; taken:
 *   the id is someone else's; notesOff: the client has notes off (or the
 *   grant is no longer live); full: 30 in 7 days, free again at freeAt.
 */
export async function dbInsertNote({ noteId, grantId, profile, clientId, authorId, kind, target, text, date = null, letter = null }, now = Date.now()) {
  if (typeof noteId !== "string" || !SET_ID_RE.test(noteId)) throw new Error("bad note");
  for (const v of [grantId, profile, clientId, authorId]) if (typeof v !== "string" || !v) throw new Error("bad note");
  if (!NOTE_KINDS.includes(kind) || typeof target !== "string" || !target || target.length > 128) throw new Error("bad note");
  const clean = cleanNoteText(text);
  if (!clean.ok || clean.text !== text) throw new Error("bad note");
  // A session note carries its session's date; a tip carries none.
  if (kind === NOTE_KIND ? !(typeof date === "string" && ISO_DATE_RE.test(date)) : date !== null) throw new Error("bad note");
  if (letter !== null && !["A", "B", "C"].includes(letter)) throw new Error("bad note");
  if (!Number.isFinite(now)) throw new Error("bad note");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const id = `${noteId}.00`;
  const value = JSON.stringify(letter ? { text, letter } : { text });
  const since = msBefore(now, NOTES_WINDOW_MS);
  // One statement: the replacement runs only when this call's INSERT actually
  // wrote a row (EXISTS ins), so a replay never undoes a newer note.
  const [, [row]] = await q.transaction([
    q`SELECT pg_advisory_xact_lock(hashtext('tc:' || ${clientId}::text || ':' || ${authorId}::text))`,
    q`WITH ins AS (
INSERT INTO trainer_changes (id, set_id, grant_id, profile, client_account_id, author_account_id,
  source, status, kind, target, new_value, effective_from, created_at)
SELECT ${id}::text, ${noteId}::text, ${grantId}::text, ${profile}::text, ${clientId}::text, ${authorId}::text,
  'trainer', 'note', ${kind}::text, ${target}::text, ${value}::jsonb, ${date}::text, ${now}::bigint
WHERE NOT EXISTS (SELECT 1 FROM trainer_changes x WHERE x.set_id = ${noteId}::text)
  AND EXISTS (SELECT 1 FROM oauth_grants r WHERE r.id = ${grantId}::text AND r.account_id = ${clientId}::text
    AND r.trainer_account_id = ${authorId}::text AND r.kind = 'trainer' AND r.revoked_at IS NULL AND r.notes_off_at IS NULL)
  AND (SELECT count(*) FROM trainer_changes b
       WHERE b.grant_id IN (SELECT g.id FROM oauth_grants g WHERE g.account_id = ${clientId}::text AND g.trainer_account_id = ${authorId}::text)
         AND b.source = 'trainer' AND b.status = 'note' AND b.created_at > ${since}::bigint) < ${NOTES_PER_WEEK}::int
ON CONFLICT (id) DO NOTHING
RETURNING id
), replaced AS (
UPDATE trainer_changes SET undone_at = ${now}::bigint, undone_by = 'trainer'
WHERE EXISTS (SELECT 1 FROM ins)
  AND grant_id = ${grantId}::text AND author_account_id = ${authorId}::text AND status = 'note'
  AND kind = ${kind}::text AND target = ${target}::text AND undone_at IS NULL AND id <> ${id}::text
RETURNING id
)
SELECT (SELECT count(*) FROM ins)::int AS inserted, COALESCE((SELECT array_agg(id) FROM replaced), '{}') AS replaced`,
  ]);
  if (row?.inserted > 0) return { inserted: id, replaced: [...(row.replaced ?? [])].sort() };
  const [seen] = await q`SELECT
  EXISTS (SELECT 1 FROM trainer_changes WHERE set_id = ${noteId} AND grant_id = ${grantId} AND author_account_id = ${authorId} AND status = 'note') AS mine,
  EXISTS (SELECT 1 FROM trainer_changes WHERE set_id = ${noteId} AND grant_id = ${grantId} AND author_account_id = ${authorId} AND status = 'note'
    AND kind = ${kind} AND target = ${target} AND new_value->>'text' = ${text}) AS same,
  EXISTS (SELECT 1 FROM trainer_changes WHERE set_id = ${noteId}) AS taken,
  EXISTS (SELECT 1 FROM oauth_grants WHERE id = ${grantId} AND account_id = ${clientId} AND trainer_account_id = ${authorId}
    AND kind = 'trainer' AND revoked_at IS NULL AND notes_off_at IS NULL) AS open`;
  if (seen?.mine === true) return seen.same === true ? { replay: true, id } : { mismatch: true };
  if (seen?.taken === true) return { taken: true };
  if (seen?.open !== true) return { notesOff: true };
  return { full: true, budget: await notesBudgetFor(q, grantId, now) };
}

/**
 * The trainer takes back a note (by id or set id): UPDATE undone_at,
 * undone_by = 'trainer' on their own note rows on this grant not yet undone.
 * Taking back one already gone changes nothing.
 * @param {string} ref  the grant id
 * @param {string} trainerId
 * @param {string} x  a note id or its set id
 * @param {number} [now]
 * @returns {Promise<string[] | null>} the ids taken back
 */
export async function dbWithdrawNote(ref, trainerId, x, now = Date.now()) {
  if (!isRef(x) || typeof ref !== "string" || !ref || typeof trainerId !== "string" || !trainerId) throw new Error("bad withdraw");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const rows = await q`UPDATE trainer_changes SET undone_at = ${now}, undone_by = 'trainer'
WHERE (id = ${x} OR set_id = ${x}) AND grant_id = ${ref} AND author_account_id = ${trainerId} AND status = 'note' AND undone_at IS NULL
RETURNING id`;
  return rows.map((r) => r.id).sort();
}

/**
 * The client reacts to a note: UPDATE reaction, reacted_at on their own note,
 * live (not withdrawn or hidden, on a live grant with notes on). A second
 * reaction overwrites the first in place.
 * @param {string} clientId
 * @param {string} id
 * @param {string} reaction  one of REACTIONS
 * @param {number} [now]
 * @returns {Promise<boolean | null>} whether a note took it
 */
export async function dbReactNote(clientId, id, reaction, now = Date.now()) {
  if (typeof clientId !== "string" || !clientId || !isRef(id) || !REACTIONS.includes(reaction)) throw new Error("bad reaction");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const rows = await q`UPDATE trainer_changes c SET reaction = ${reaction}, reacted_at = ${now}
WHERE c.id = ${id} AND c.client_account_id = ${clientId} AND c.status = 'note' AND c.undone_at IS NULL AND c.hidden_at IS NULL
  AND EXISTS (SELECT 1 FROM oauth_grants g WHERE g.id = c.grant_id AND g.kind = 'trainer' AND g.revoked_at IS NULL AND g.notes_off_at IS NULL)
RETURNING c.id`;
  return rows.length > 0;
}

/**
 * The client hides a note, or reports it: UPDATE hidden_at and, for a report,
 * reported_at on their own note rows, any state. The first of each stands.
 * fresh: this call is the one that reported it (the route tells the owner
 * once). text and trainer come back for that report.
 * @param {string} clientId
 * @param {string} id
 * @param {{ report?: boolean }} [opts]
 * @param {number} [now]
 * @returns {Promise<{ id: string, fresh: boolean, kind: string, target: string, text: string | null, trainerId: string } | false | null>}
 *   false: no such note of theirs
 */
export async function dbHideNote(clientId, id, { report = false } = {}, now = Date.now()) {
  if (typeof clientId !== "string" || !clientId || !isRef(id) || typeof report !== "boolean") throw new Error("bad hide");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const rows = report
    // fresh: this call is the one that set reported_at. prev locks the row
    // (FOR UPDATE), so a second report waits and then reads it already set.
    ? await q`WITH prev AS (SELECT id, reported_at FROM trainer_changes
  WHERE id = ${id} AND client_account_id = ${clientId} AND status = 'note' FOR UPDATE)
UPDATE trainer_changes t SET hidden_at = COALESCE(t.hidden_at, ${now}::bigint), reported_at = COALESCE(t.reported_at, ${now}::bigint)
FROM prev WHERE t.id = prev.id
RETURNING t.id, t.kind, t.target, t.new_value, t.author_account_id, prev.reported_at IS NULL AS fresh`
    : await q`UPDATE trainer_changes SET hidden_at = COALESCE(hidden_at, ${now}::bigint)
WHERE id = ${id} AND client_account_id = ${clientId} AND status = 'note'
RETURNING id, kind, target, new_value, author_account_id, false AS fresh`;
  const r = rows[0];
  if (!r) return false;
  return { id: r.id, fresh: r.fresh === true, kind: r.kind, target: r.target, text: textOf(r.new_value), trainerId: r.author_account_id };
}

/**
 * Home's line was seen: UPDATE seen_at on the client's own session notes not
 * yet seen and not withdrawn.
 * @param {string} clientId
 * @param {number} [now]
 * @returns {Promise<string[] | null>}
 */
export async function dbSeenNotes(clientId, now = Date.now()) {
  if (typeof clientId !== "string" || !clientId) throw new Error("bad seen");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const rows = await q`UPDATE trainer_changes SET seen_at = ${now}
WHERE client_account_id = ${clientId} AND status = 'note' AND kind = 'note' AND seen_at IS NULL AND undone_at IS NULL
RETURNING id`;
  return rows.map((r) => r.id).sort();
}

/**
 * The client's notes switch: UPDATE notes_off_at on their own live trainer
 * grant, to now (off) or back to null (on). Only a switch that moves writes.
 * @param {string} clientId
 * @param {boolean} on
 * @param {number} [now]
 * @returns {Promise<"on" | "off" | "already" | "none" | null>}
 */
export async function dbNotesSwitch(clientId, on, now = Date.now()) {
  if (typeof clientId !== "string" || !clientId || typeof on !== "boolean") throw new Error("bad switch");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const rows = on
    ? await q`UPDATE oauth_grants SET notes_off_at = NULL
WHERE account_id = ${clientId} AND kind = 'trainer' AND revoked_at IS NULL AND notes_off_at IS NOT NULL
RETURNING id`
    : await q`UPDATE oauth_grants SET notes_off_at = ${now}::bigint
WHERE account_id = ${clientId} AND kind = 'trainer' AND revoked_at IS NULL AND notes_off_at IS NULL
RETURNING id`;
  if (rows.length) return on ? "on" : "off";
  const [g] = await q`SELECT id FROM oauth_grants WHERE account_id = ${clientId} AND kind = 'trainer' AND revoked_at IS NULL`;
  return g ? "already" : "none";
}

/**
 * @typedef {{ id: string, kind: string, target: string, text: string, date: string | null, at: number, by: string | null, seen: boolean }} DeliveredNote
 */

/**
 * The notes the client's app shows, for one profile, on its pull. Read only.
 * Live notes only: not withdrawn, hidden or cleared, on a live grant with
 * notes on, from its own trainer, who is still a live trainer; a session note
 * from the last 24 weeks. Newest first, at most NOTES_MAX. Null when the
 * profile has never had a note, so a pull without one keeps its shape; an
 * empty list when it has but none shows now, so the app clears what it held.
 * @param {string} profile  the client's storage key
 * @param {number} [now]
 * @returns {Promise<DeliveredNote[] | null>}
 */
export async function dbOpenNotesFor(profile, now = Date.now()) {
  if (typeof profile !== "string" || !profile) throw new Error("bad profile");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  // The cheap check first, on the profile index: a profile that never had a
  // note (every profile without a trainer) costs this one lookup, never the join.
  const [any] = await q`SELECT EXISTS (SELECT 1 FROM trainer_changes WHERE profile = ${profile} AND status = 'note') AS any`;
  if (any?.any !== true) return null;
  const rows = await q`SELECT c.id, c.kind, c.target, c.effective_from, c.new_value, c.created_at, c.seen_at,
  t.roles AS trainer_roles, t.plan AS trainer_plan, t.trainer_terms, t.deleted_at AS trainer_deleted_at, h.handle, h.display
FROM trainer_changes c
JOIN oauth_grants g ON g.id = c.grant_id AND g.kind = 'trainer'
LEFT JOIN accounts t ON t.id = c.author_account_id
LEFT JOIN LATERAL (SELECT handle, display FROM handles
  WHERE account_id = c.author_account_id AND kind = 'primary'
  ORDER BY released_at DESC NULLS FIRST LIMIT 1) h ON true
WHERE c.profile = ${profile} AND c.source = 'trainer' AND c.status = 'note' AND c.cleared_at IS NULL
  AND c.undone_at IS NULL AND c.hidden_at IS NULL
  AND (c.kind = 'tip' OR c.created_at > ${msBefore(now, NOTE_LIST_MS)}::bigint)
  AND g.revoked_at IS NULL AND g.trainer_account_id = c.author_account_id AND g.notes_off_at IS NULL
  AND EXISTS (SELECT 1 FROM accounts a JOIN credentials k ON k.account_id = a.id
    WHERE a.id = g.account_id AND a.deleted_at IS NULL AND k.id = g.credential_id AND k.rp_id = 'heatwayve.app')
ORDER BY c.created_at DESC, c.id
LIMIT ${NOTES_MAX}`;
  /** @type {DeliveredNote[]} */
  const out = [];
  for (const r of rows) {
    const text = textOf(r.new_value);
    if (!trainerLive(r) || !text) continue;
    out.push({
      id: r.id, kind: r.kind, target: r.target, text, date: r.effective_from ?? null, at: Number(r.created_at),
      by: publicName({ handle: r.handle, display: r.display }), seen: r.seen_at != null,
    });
  }
  return out;
}

/**
 * @typedef {{ id: string, kind: string, target: string, text: string, date: string | null, letter: string | null,
 *   at: number, by: string | null, reaction: string | null, seen: boolean }} ClientNote
 */

/**
 * The client's Notes, for their trainer screen: the switch on their live
 * trainer grant (on: null with no grant), and, while it is on, the live notes
 * as dbOpenNotesFor reads them, newest first, at most CLIENT_NOTES_MAX, each
 * with its reaction. Read only.
 * @param {string} clientId
 * @param {number} [now]
 * @returns {Promise<{ on: boolean | null, rows: ClientNote[] } | null>}
 */
export async function dbNotesForClient(clientId, now = Date.now()) {
  if (typeof clientId !== "string" || !clientId) throw new Error("bad client");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const [grants, rows] = await Promise.all([
    q`SELECT notes_off_at FROM oauth_grants WHERE account_id = ${clientId} AND kind = 'trainer' AND revoked_at IS NULL`,
    q`SELECT c.id, c.kind, c.target, c.effective_from, c.new_value, c.created_at, c.seen_at, c.reaction,
  t.roles AS trainer_roles, t.plan AS trainer_plan, t.trainer_terms, t.deleted_at AS trainer_deleted_at, h.handle, h.display
FROM trainer_changes c
JOIN oauth_grants g ON g.id = c.grant_id AND g.kind = 'trainer'
LEFT JOIN accounts t ON t.id = c.author_account_id
LEFT JOIN LATERAL (SELECT handle, display FROM handles
  WHERE account_id = c.author_account_id AND kind = 'primary'
  ORDER BY released_at DESC NULLS FIRST LIMIT 1) h ON true
WHERE c.client_account_id = ${clientId} AND c.source = 'trainer' AND c.status = 'note' AND c.cleared_at IS NULL
  AND c.undone_at IS NULL AND c.hidden_at IS NULL
  AND (c.kind = 'tip' OR c.created_at > ${msBefore(now, NOTE_LIST_MS)}::bigint)
  AND g.revoked_at IS NULL AND g.trainer_account_id = c.author_account_id AND g.notes_off_at IS NULL
  AND EXISTS (SELECT 1 FROM accounts a JOIN credentials k ON k.account_id = a.id
    WHERE a.id = g.account_id AND a.deleted_at IS NULL AND k.id = g.credential_id AND k.rp_id = 'heatwayve.app')
ORDER BY c.created_at DESC, c.id
LIMIT ${CLIENT_NOTES_MAX}`,
  ]);
  const g = grants[0];
  /** @type {ClientNote[]} */
  const out = [];
  for (const r of rows) {
    const text = textOf(r.new_value);
    if (!trainerLive(r) || !text) continue;
    out.push({
      id: r.id, kind: r.kind, target: r.target, text, date: r.effective_from ?? null, letter: letterOf(r.new_value),
      at: Number(r.created_at), by: publicName({ handle: r.handle, display: r.display }),
      reaction: reactionOf(r.reaction), seen: r.seen_at != null,
    });
  }
  return { on: g ? g.notes_off_at == null : null, rows: g && g.notes_off_at == null ? out : [] };
}

/**
 * @typedef {{ id: string, kind: string, target: string, text: string, date: string | null, at: number, reaction: string | null }} TrainerNote
 */

/**
 * The trainer's own live notes on one grant (not withdrawn; a session note
 * from the last 24 weeks; one the client hid still shows, so hiding stays
 * the client's own), newest first, at most
 * NOTES_MAX, each with the client's reaction; whether the client has notes
 * on; and the notes budget. Read only.
 * @param {string} ref  the grant id
 * @param {string} trainerId
 * @param {number} [now]
 * @returns {Promise<{ on: boolean, rows: TrainerNote[], budget: NotesBudget } | null>}
 */
export async function dbNotesForTrainer(ref, trainerId, now = Date.now()) {
  if (typeof ref !== "string" || !ref || typeof trainerId !== "string" || !trainerId) throw new Error("bad grant");
  const q = sql();
  if (!q) return null;
  await ensureSchema(q);
  const [grants, rows, budget] = await Promise.all([
    q`SELECT notes_off_at FROM oauth_grants WHERE id = ${ref} AND kind = 'trainer' AND trainer_account_id = ${trainerId} AND revoked_at IS NULL`,
    q`SELECT c.id, c.kind, c.target, c.effective_from, c.new_value, c.created_at, c.reaction
FROM trainer_changes c
WHERE c.grant_id = ${ref} AND c.author_account_id = ${trainerId} AND c.source = 'trainer' AND c.status = 'note'
  AND c.cleared_at IS NULL AND c.undone_at IS NULL
  AND (c.kind = 'tip' OR c.created_at > ${msBefore(now, NOTE_LIST_MS)}::bigint)
ORDER BY c.created_at DESC, c.id
LIMIT ${NOTES_MAX}`,
    notesBudgetFor(q, ref, now),
  ]);
  /** @type {TrainerNote[]} */
  const out = [];
  for (const r of rows) {
    const text = textOf(r.new_value);
    if (!text) continue;
    out.push({ id: r.id, kind: r.kind, target: r.target, text, date: r.effective_from ?? null, at: Number(r.created_at), reaction: reactionOf(r.reaction) });
  }
  return { on: !!grants[0] && grants[0].notes_off_at == null, rows: out, budget };
}
