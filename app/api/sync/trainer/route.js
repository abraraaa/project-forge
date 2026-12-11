import { rateLimit } from "@/lib/rate-limit";
import { applyOpenFor, readTokenData, resolveTokenIdentity, shareOpenFor, trainerOpenFor } from "@/lib/auth-server";
import { neonOAuthStore } from "@/lib/oauth-store";
import { revokeGrantFor } from "@/lib/oauth";
import { entitled } from "@/lib/entitlements";
import { dbClientShare, dbSeenApplication, dbSeenEndedNotice, dbTrainerApplication, dbWithdrawApplication } from "@/lib/trainer-store";
import { applicationView } from "@/lib/trainer-apply";
import { freshCeremony, json, noStore } from "@/lib/trainer-session";
import { serverError } from "@/lib/api-errors";
import { dbReadProfile, dbExpireToken, dbInsertBug } from "@/lib/db";
import { dbMarkSeen, dbSeenAt } from "@/lib/notices";
import { trainerDay } from "@/lib/server-time";
import { shareVersionsFor } from "@/lib/trainer-terms";
import { changeStatus, isUndoable, SESSION_KIND, sessionPreview } from "@/lib/trainer-change";
import { dbChangesForClient, dbUndoChanges, dbAckChanges, dbEditsOff, dbEditsOn, cleanAcks, isIsoInstant } from "@/lib/trainer-changes-store";
import { dbNotesForClient, dbReactNote, dbHideNote, dbSeenNotes, dbNotesSwitch } from "@/lib/trainer-notes-store";
import { REACTIONS } from "@/lib/trainer-notes";
import { dbPrimaryHandle } from "@/lib/identity-store";
import { publicName } from "@/lib/trainer-view";

// Run beside Neon and Blob (London); see tests/regions.test.js.
export const preferredRegion = "lhr1";
export const dynamic = "force-dynamic";

// The client's trainer share, for Profile. Under /api/sync so the hw_sync
// cookie (path-scoped there) authorises it, as for connected AIs.
//   GET  /api/sync/trainer?profile=N[&today=YYYY-MM-DD]
//        -> { open, trainerOpen, applyOpen, trainer, trainerRole, sharing, ended, application, edits, changes }
//        applyOpen: whether they may apply to coach (applyOpenFor); trainerOpen gates the dashboard.
//        application: null | { status, at, decidedAt, nextAt, seen }, the caller's own
//        application to coach (never what they wrote).
//        edits: null | { on, since }, whether their live trainer may change their plan.
//        changes: their trainer changes (24 weeks and anything not landed, newest first,
//        at most 100), each with the status it reads as now (lib/trainer-change.js
//        changeStatus over their synced training). Never the basis. A session a
//        trainer ran with them carries its record (their own training) and,
//        once on their device, deliveredAt and keepsAt. Read only: the
//        notice's seen mark is a POST.
//        changesSeenAt: their 'trainerChange' mark as it stood before this
//        visit (epoch ms, 0 if never), so the changes sent since settle in
//        once; null when there are no changes or the read failed.
//   POST /api/sync/trainer { profile, stop } -> { ok }. Stop is revokeGrantFor, an UPDATE of
//        revoked_at on the client's own trainer grant (revoked_by stays null: the client
//        ended it). It only reduces access, so it needs no Face ID. Nothing is deleted.
//   POST /api/sync/trainer { profile, seen } -> { ok }. "Got it" on the ended notice:
//        dbSeenEndedNotice, an UPDATE of notice_seen_at on the client's own ended
//        trainer grant. Nothing is deleted.
//   POST /api/sync/trainer { profile, seenApplication: true } -> { ok }. dbSeenApplication,
//        an UPDATE of seen_at on the caller's own decided application, once.
//   POST /api/sync/trainer { profile, withdrawApplication: true } -> { ok }.
//        dbWithdrawApplication, an UPDATE of status 'withdrawn' on the caller's own
//        waiting application. It only takes something back, so no Face ID, as for stop.
// A trainer's changes to the client's plan (lib/trainer-changes-store.js). The
// trainer never writes client data: the client's app applies a change, and puts
// one back, through its own stamped edits on its next pull.
//   POST { profile, undo, reverted? } -> { ok, undone }. undo: a change id or a set
//        id. dbUndoChanges, an UPDATE of undone_at, undone_by 'client' (and
//        reverted_at with reverted, the device's instant) on each of the caller's
//        own changes that is undoable now: not landed, or in their plan and not
//        yet trained at. One that landed stays undone-not-put-back until their
//        app writes the old value back and reports it. A week in their plan only
//        with reverted (their app put it back first). No Face ID, any grant state.
//   POST { profile, acks?, reverts?, delivered? } -> { ok, acked, reverted, delivered }.
//        Their app's report, their own rows only, through dbAckChanges in one
//        transaction: an UPDATE of delivered_at on each session row that has
//        reached their device (the device's instant, held between the send and
//        now; the first report stands), then of outcome and applied_at (the
//        first report stands; a session's kept, auto_kept, discarded and
//        superseded among them), and of reverted_at on undone rows. An
//        auto_kept on a session never marked delivered does not land: 400
//        { undelivered }, since the five hours start only once it arrived.
//   POST { profile, seenChanges: true } -> { ok }. dbMarkSeen, the account's
//        'trainerChange' mark in notice_marks, overwritten in place.
//   POST { profile, edits: false } -> { ok }. dbEditsOff, an UPDATE of
//        edits_off_at on their live trainer grant. It only reduces access, so no
//        Face ID; changes not yet landed stop being delivered.
//   POST { profile, edits: true, authToken } -> { ok } | 409 { fresh }. A fresh
//        Face ID first (freshCeremony), then dbEditsOn, an UPDATE of edits_at on
//        their live grant on the current share consent, then the ceremony token
//        expires (dbExpireToken, an UPDATE of auth_tokens.expires).
// A trainer's notes to them (lib/trainer-notes-store.js), one way: GET carries
// notes: null | { on, rows }, their switch and, while on, the live notes
// (newest first, at most 50), each with its reaction. Their answers, one verb
// per request, each on their own rows or grant only:
//   POST { profile, react: { id, reaction } } -> { ok }. dbReactNote, an UPDATE
//        of reaction, reacted_at on a live note; reaction is 'got_it' or 'thanks'.
//   POST { profile, hide: id } -> { ok }. dbHideNote, an UPDATE of hidden_at.
//   POST { profile, report: id } -> { ok }. dbHideNote with report, an UPDATE
//        of hidden_at and reported_at; the first report of a note also goes to
//        the owner as a bug report (dbInsertBug, an INSERT into bug_reports,
//        naming the note, its trainer and its words).
//   POST { profile, notes: boolean } -> { ok }. dbNotesSwitch, an UPDATE of
//        notes_off_at on their live trainer grant. No Face ID either way: it
//        gives the trainer no access to anything of theirs.
//   POST { profile, seenNotes: true } -> { ok }. dbSeenNotes, an UPDATE of
//        seen_at on their session notes not yet seen (Home's line goes).

// The caller's identity, or null. The connections gate, verbatim: a
// full-scope ceremony token or the sync-scope cookie, never another scope.
async function gate(request, profile) {
  const header = request.headers.get("x-hw-auth") || null;
  const cookie = request.cookies.get("hw_sync")?.value || null;
  const data = await readTokenData(header || cookie);
  const identity = await resolveTokenIdentity(data, profile, Date.now());
  if (!identity) return null;
  return !data.scope || data.scope === "sync" ? identity : null;
}

const denied = () => json({ error: "Sign in to see your trainer", requiresAuth: true }, 401);

export async function GET(request) {
  const limited = rateLimit(request, "sync-trainer-read", 30);
  if (limited) return noStore(limited);
  try {
    const profile = new URL(request.url).searchParams.get("profile") || "";
    const identity = profile ? await gate(request, profile) : null;
    if (!identity) return denied();
    const now = Date.now();
    const [share, app, list] = await Promise.all([
      dbClientShare(identity.accountId), dbTrainerApplication(identity.accountId), dbChangesForClient(identity.accountId, now),
    ]);
    // Their notes never fail the page: on error the list is left out.
    let notes = null;
    try {
      notes = await dbNotesForClient(identity.accountId, now);
    } catch (e) {
      serverError(e, { label: "sync-trainer-notes" });
    }
    const trainer = entitled(identity, "trainer.dashboard");
    const today = trainerDay(new URL(request.url).searchParams.get("today"), now);
    const changes = list?.rows.length ? await clientChanges(list.rows, identity.storageKey, today) : [];
    // The mark never fails the page: on error nothing settles in.
    let changesSeenAt = null;
    if (changes.length) {
      try {
        changesSeenAt = await dbSeenAt(identity.accountId, "trainerChange");
      } catch (e) {
        serverError(e, { label: "sync-trainer-seen" });
      }
    }
    return json({
      open: shareOpenFor(identity),
      trainerOpen: trainerOpenFor(identity),
      applyOpen: applyOpenFor(identity),
      trainer,
      // The role itself, whatever the launch switch says.
      trainerRole: trainer,
      sharing: share?.sharing ?? null,
      ended: share?.ended ?? null,
      application: applicationView(app, now),
      edits: list?.edits ?? null,
      changes,
      changesSeenAt,
      notes,
    });
  } catch (e) {
    return noStore(serverError(e, { label: "sync-trainer-read" }));
  }
}

export async function POST(request) {
  const limited = rateLimit(request, "sync-trainer-write", 20);
  if (limited) return noStore(limited);
  try {
    const raw = await request.json().catch(() => ({}));
    const body = raw && typeof raw === "object" ? raw : {};
    const { profile, stop, seen, seenApplication, withdrawApplication } = body;
    const identity = typeof profile === "string" && profile ? await gate(request, profile) : null;
    if (!identity) return denied();
    const noteVerbs = NOTE_VERBS.filter((k) => body[k] !== undefined);
    if (noteVerbs.length) {
      // One verb per request, and never beside another branch's key.
      const others = ["undo", "acks", "reverts", "delivered", "seenChanges", "edits", "stop", "seen", "seenApplication", "withdrawApplication"];
      if (noteVerbs.length > 1 || others.some((k) => body[k] !== undefined)) return json({ error: "Not found" }, 404);
      return await notesWrite(noteVerbs[0], body, identity);
    }
    const verbs = /** @type {("undo" | "acks" | "seenChanges" | "edits")[]} */ (["undo", "acks", "seenChanges", "edits"])
      .filter((k) => body[k] !== undefined || (k === "acks" && (body.reverts !== undefined || body.delivered !== undefined)));
    if (verbs.length) {
      // One verb per request, and never beside another branch's key.
      if (verbs.length > 1 || [stop, seen, seenApplication, withdrawApplication].some((v) => v !== undefined)) {
        return json({ error: "Not found" }, 404);
      }
      return await changesWrite(verbs[0], body, identity, request);
    }
    if (stop === undefined && seen === undefined && (seenApplication === true || withdrawApplication === true)) {
      if (seenApplication === true && withdrawApplication === true) return json({ error: "Not found" }, 404);
      // Only the caller's own row: a decided one for seen, a waiting one for withdraw.
      const done = seenApplication === true
        ? await dbSeenApplication(identity.accountId, Date.now())
        : await dbWithdrawApplication(identity.accountId, Date.now());
      if (done === null) return json({ error: "Unavailable" }, 503);
      return done ? json({ ok: true }) : json({ error: "Not found" }, 404);
    }
    if (stop === undefined && seen !== undefined) {
      if (typeof seen !== "string" || !seen || seen.length > 128) return json({ error: "Not found" }, 404);
      // Only the owner's own ended trainer grant, once.
      const done = await dbSeenEndedNotice(identity.accountId, seen, Date.now());
      if (done === null) return json({ error: "Unavailable" }, 503);
      return done ? json({ ok: true }) : json({ error: "Not found" }, 404);
    }
    if (typeof stop !== "string" || !stop || stop.length > 128) return json({ error: "Not found" }, 404);
    const store = await neonOAuthStore();
    if (!store) return json({ error: "Unavailable" }, 503);
    // Only the owner's own trainer grant: an AI grant id, or anyone else's, is not found.
    const ok = await revokeGrantFor(store, identity, stop, Date.now(), { kind: "trainer" });
    return ok ? json({ ok: true }) : json({ error: "Not found" }, 404);
  } catch (e) {
    return noStore(serverError(e, { label: "sync-trainer-write" }));
  }
}

// ─── A trainer's changes ─────────────────────────────────────────────────────

const isRef = (v) => typeof v === "string" && v.length > 0 && v.length <= 64;
const codes = (w) => (Array.isArray(w) ? w.filter((c) => typeof c === "string" && c.length <= 32) : []);

/** What a change needs to be judged against: their synced plan and training. */
async function trainingState(storageKey, todayIso) {
  const prof = await dbReadProfile(storageKey);
  return { meta: prof?.meta ?? {}, history: Array.isArray(prof?.history) ? prof.history : [], todayIso };
}

/** Each change as the client's list shows it: what changed, and where it stands now. */
async function clientChanges(rows, storageKey, todayIso) {
  const state = await trainingState(storageKey, todayIso);
  return rows.map((r) => {
    const st = changeStatus(r, { ...state, editsLive: r.editsLive });
    // A session's list row needs its letter, day and size, never the record:
    // the record itself reaches them on Home, through the pull.
    const after = r.kind === SESSION_KIND ? sessionPreview(r.after?.record) : r.after;
    return {
      id: r.id, set: r.set, kind: r.kind, target: r.target, before: r.before, after, from: r.from,
      status: st.status, reason: st.reason, date: st.date, ...(st.cooked ? { cooked: true } : {}),
      at: r.at, undoable: isUndoable(r, st, state), warnings: codes(r.warnings), by: r.by ?? null,
      ...(r.kind === SESSION_KIND ? { deliveredAt: r.deliveredAt ?? null, keepsAt: st.keepsAt ?? null } : {}),
    };
  });
}

/**
 * The client's writes on their trainer's changes, one verb per request. Every
 * write is to the caller's own rows or grant.
 * @param {"undo" | "acks" | "seenChanges" | "edits"} verb
 * @param {any} body
 * @param {import("@/lib/identity").Identity} identity
 * @param {Request} request
 */
async function changesWrite(verb, body, identity, request) {
  const me = identity.accountId;
  const now = Date.now();
  if (verb === "seenChanges") {
    if (body.seenChanges !== true) return json({ error: "Not found" }, 404);
    const done = await dbMarkSeen(me, "trainerChange", now);
    return done ? json({ ok: true }) : json({ error: "Unavailable" }, 503);
  }
  if (verb === "acks") {
    if (!cleanAcks(body.acks, body.reverts, body.delivered)) return json({ error: "Bad report" }, 400);
    const r = await dbAckChanges(me, { acks: body.acks, reverts: body.reverts, delivered: body.delivered }, now);
    if (!r) return json({ error: "Unavailable" }, 503);
    const { undelivered = [], ...done } = r;
    // Kept after five hours, for a record the server never saw arrive: refused.
    // The rest of the report stands (first report wins, so a resend is harmless).
    if (undelivered.length) return json({ error: "Bad report", undelivered, ...done }, 400);
    return json({ ok: true, ...done });
  }
  if (verb === "edits") {
    if (body.edits === false) {
      const done = await dbEditsOff(me, now);
      if (done === null) return json({ error: "Unavailable" }, 503);
      return done ? json({ ok: true }) : json({ error: "Not found" }, 404);
    }
    if (body.edits !== true) return json({ error: "Not found" }, 404);
    const c = await freshCeremony({ authToken: body.authToken, profile: body.profile }, now);
    if ("fail" in c) return c.fail;
    // The Face ID must be the signed-in account's own.
    if (c.identity.accountId !== me) return json({ error: "Face ID didn't go through. Try again.", requiresAuth: true }, 401);
    const r = await dbEditsOn(me, shareVersionsFor("changes"), now);
    if (r === null) return json({ error: "Unavailable" }, 503);
    if (r === "fresh") return json({ fresh: true, error: "Ask your trainer for a fresh code" }, 409);
    if (r === "none") return json({ error: "Not found" }, 404);
    try { await dbExpireToken(body.authToken); } catch (e) { console.error("[sync-trainer] expire ceremony token", e?.message || e); }
    return json({ ok: true });
  }
  // Undo: a change, or every undoable change in a set.
  const { undo, reverted } = body;
  if (!isRef(undo)) return json({ error: "Not found" }, 404);
  if (reverted != null && !isIsoInstant(reverted)) return json({ error: "Bad report" }, 400);
  const list = await dbChangesForClient(me, now);
  if (!list) return json({ error: "Unavailable" }, 503);
  const targets = list.rows.filter((r) => r.id === undo || r.set === undo);
  if (!targets.length) return json({ error: "Not found" }, 404);
  const open = targets.filter((r) => r.undoneAt == null);
  // Undone already: nothing to do, and that's fine.
  if (!open.length) return json({ ok: true, undone: [] });
  const state = await trainingState(identity.storageKey, trainerDay(new URL(request.url).searchParams.get("today"), now));
  const ids = open.filter((r) => {
    const st = changeStatus(r, { ...state, editsLive: r.editsLive });
    // A week in their plan goes back through their own week editor first.
    if (r.kind === "week" && st.status === "in_force" && reverted == null) return false;
    return isUndoable(r, st, state);
  }).map((r) => r.id);
  if (!ids.length) return json({ error: "Not undoable" }, 409);
  const undone = [];
  for (const id of ids) {
    const r = await dbUndoChanges(me, id, reverted ?? null, now);
    if (r === null) return json({ error: "Unavailable" }, 503);
    undone.push(...r);
  }
  return json({ ok: true, undone: undone.sort() });
}

// ─── A trainer's notes ───────────────────────────────────────────────────────

const NOTE_VERBS = /** @type {const} */ (["react", "hide", "report", "notes", "seenNotes"]);
const REPORT_MAX = 2000;

/**
 * The client's answers to their trainer's notes, one verb per request. Every
 * write is to the caller's own rows or grant.
 * @param {(typeof NOTE_VERBS)[number]} verb
 * @param {any} body
 * @param {import("@/lib/identity").Identity} identity
 */
async function notesWrite(verb, body, identity) {
  const me = identity.accountId;
  const now = Date.now();
  if (verb === "seenNotes") {
    if (body.seenNotes !== true) return json({ error: "Not found" }, 404);
    const done = await dbSeenNotes(me, now);
    return done ? json({ ok: true }) : json({ error: "Unavailable" }, 503);
  }
  if (verb === "notes") {
    if (typeof body.notes !== "boolean") return json({ error: "Not found" }, 404);
    const r = await dbNotesSwitch(me, body.notes, now);
    if (r === null) return json({ error: "Unavailable" }, 503);
    return r === "none" ? json({ error: "Not found" }, 404) : json({ ok: true });
  }
  if (verb === "react") {
    const r = body.react && typeof body.react === "object" ? body.react : null;
    if (!r || !isRef(r.id) || !REACTIONS.includes(r.reaction)) return json({ error: "Not found" }, 404);
    const done = await dbReactNote(me, r.id, r.reaction, now);
    if (done === null) return json({ error: "Unavailable" }, 503);
    return done ? json({ ok: true }) : json({ error: "Not found" }, 404);
  }
  // Hide, or report (which also hides).
  const id = body[verb];
  if (!isRef(id)) return json({ error: "Not found" }, 404);
  const report = verb === "report";
  const r = await dbHideNote(me, id, { report }, now);
  if (r === null) return json({ error: "Unavailable" }, 503);
  if (!r) return json({ error: "Not found" }, 404);
  if (report && r.fresh) {
    // The owner's bug channel: the first report of a note, once. A failure is
    // logged; the note is hidden and reported on its row either way.
    try {
      const trainer = publicName(await dbPrimaryHandle(r.trainerId)) || r.trainerId;
      const what = r.kind === "tip" ? `form tip on ${r.target}` : "session note";
      const message = `Reported trainer note ${r.id} (${what}) from ${trainer}: ${r.text ?? ""}`.slice(0, REPORT_MAX);
      await dbInsertBug({ profile: identity.storageKey, message, context: { route: "trainer-note-report" } });
    } catch (e) {
      serverError(e, { label: "sync-trainer-note-report" });
    }
  }
  return json({ ok: true });
}
