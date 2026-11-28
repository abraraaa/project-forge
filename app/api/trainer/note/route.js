import { rateLimit, rateLimitShared } from "@/lib/rate-limit";
import { dbReadProfile } from "@/lib/db";
import { dbAccountByStorageKey } from "@/lib/identity-store";
import { dbTrainerGrants, dbLogFullLook } from "@/lib/trainer-store";
import { dbInsertNote, dbWithdrawNote } from "@/lib/trainer-notes-store";
import { SET_ID_RE } from "@/lib/trainer-change";
import { NOTE_KINDS, NOTE_KIND, TIP_KIND, cleanNoteText } from "@/lib/trainer-notes";
import { resolvedProgramme } from "@/lib/programme-resolve";
import { projectForTrainer, SELF_REF } from "@/lib/trainer-view";
import { durationMs, trainerDay } from "@/lib/server-time";
import { trainerGate, faceIdFresh, json, noStore, setTrainerCookie } from "@/lib/trainer-session";
import { serverError } from "@/lib/api-errors";

// Run beside Neon and Blob (London); see tests/regions.test.js.
export const preferredRegion = "lhr1";
export const dynamic = "force-dynamic";

const DAY_MS = durationMs({ days: 1 });
const LABEL = "trainer-note";
/** A note id or its set id to take back. */
const WITHDRAW_MAX = 64;

/** Carry the gate's daily slide, if any, on whatever the route answers. */
const slid = (gate, res) => (gate.refresh ? setTrainerCookie(res, gate.refresh) : res);
// One answer for revoked, closed, a dead passkey, another trainer's client, unknown and "me".
const notShared = () => json({ error: "Not shared with you now." }, 404);
const unavailable = (e) => noStore(serverError(e, { status: 503, label: LABEL }));
const stale = () => json({ stale: true, error: "That's changed since you looked. Refresh." }, 409);

/**
 * POST /api/trainer/note. A trainer's short note to a client, one way
 * (lib/trainer-notes.js). The trainer never writes the client's data: a note
 * waits in trainer_changes (status 'note') and the client's app shows it.
 *   { ref, today, note: { id, kind, target, text } } -> { sent: { id } }
 *     kind 'tip': target is a lift in the client's programme; the client sees
 *     it on that lift's card each session until it is edited or taken back.
 *     kind 'note': target is a session's id in the trainer's view (the last
 *     24 weeks on the trainer's date); the client sees it under that session.
 *     A new tip or note on the same target takes the trainer's earlier one
 *     back. id: a set id the pane minted (hws_…), the idempotency key: a
 *     resend of the same note answers as a replay; the same id with other
 *     words is 409 replay_mismatch.
 *   { ref, withdraw: noteId } -> { withdrawn: ids }
 * Text: 1 to 280 characters once cleaned, plain, no links (422 { refusal }).
 * Gates, in order: per-IP limit, the trainer cookie, a Face ID within 24
 * hours, a real grant ref, the per-grant burst guard, a live grant. A note
 * on a lift or a session is checked against the client's data, so the look
 * is logged first; if it can't be logged, nothing is read. Taking one back
 * reads nothing of theirs and logs no look.
 * Writes, named: dbLogFullLook (the look ring, before any read); dbInsertNote
 * (one INSERT, refused when the client has notes off or past 30 notes and
 * tips in 7 days between them, and the UPDATE of undone_at on the trainer's
 * earlier note on that target); dbWithdrawNote (UPDATE undone_at on the
 * trainer's own note rows).
 */
export async function POST(request) {
  const limited = rateLimit(request, LABEL, 10);
  if (limited) return noStore(limited);
  try {
    const g = await trainerGate(request);
    if ("fail" in g) return g.fail;
    const now = Date.now();
    if (!faceIdFresh(g.authAt, now)) return slid(g, json({ needsFaceId: true }, 403));
    const body = await request.json().catch(() => ({}));
    const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const ref = typeof b.ref === "string" && b.ref.length <= 128 && b.ref !== SELF_REF ? b.ref : null;
    if (!ref) return slid(g, notShared());
    const shared = await rateLimitShared(request, LABEL, 200, { windowMs: DAY_MS, id: ref });
    if (shared) return slid(g, noStore(shared));

    const me = g.identity.accountId;
    const grants = await dbTrainerGrants(me, ref);
    if (!grants) return slid(g, unavailable(new Error("no store")));
    const [grant] = grants;
    if (!grant) return slid(g, notShared());

    if ("withdraw" in b) {
      const x = b.withdraw;
      if (typeof x !== "string" || !x || x.length > WITHDRAW_MAX) return slid(g, json({ error: "Nothing to take back." }, 400));
      const ids = await dbWithdrawNote(ref, me, x, now);
      if (!ids) return slid(g, unavailable(new Error("no store")));
      return slid(g, json({ withdrawn: ids }));
    }

    const n = b.note && typeof b.note === "object" && !Array.isArray(b.note) ? b.note : null;
    if (!n || typeof n.id !== "string" || !SET_ID_RE.test(n.id) || !NOTE_KINDS.includes(n.kind)
      || typeof n.target !== "string" || !n.target || n.target.length > 128) {
      return slid(g, json({ error: "That didn't send. Try again." }, 400));
    }
    const clean = cleanNoteText(n.text);
    if ("code" in clean) return slid(g, json({ refusal: clean.code }, 422));

    let logged;
    try {
      logged = await dbLogFullLook(ref, me, now);
    } catch (e) {
      return slid(g, unavailable(e));
    }
    if (logged === null) return slid(g, unavailable(new Error("look log unavailable")));
    if (!logged) return slid(g, notShared());

    let data;
    try {
      data = await dbReadProfile(grant.profile);
    } catch (e) {
      return slid(g, unavailable(e));
    }
    if (!data) return slid(g, stale());
    /** @type {string | null} */
    let date = null;
    /** @type {string | null} */
    let letter = null;
    if (n.kind === TIP_KIND) {
      // A lift in their programme, as the plan lists it.
      if (!resolvedProgramme(data.meta).some((l) => l.name === n.target)) return slid(g, stale());
    } else if (n.kind === NOTE_KIND) {
      // A session the trainer can see now, by the id their view gave it.
      const view = projectForTrainer(data, { todayIso: trainerDay(b.today, now) });
      const s = view.sessions.find((x) => x.id === n.target);
      if (!s) return slid(g, stale());
      date = s.date;
      letter = ["A", "B", "C"].includes(s.scheduledLetter) ? s.scheduledLetter : null;
    }

    const client = await dbAccountByStorageKey(grant.profile);
    if (!client) return slid(g, unavailable(new Error("client account unavailable")));
    if (client.deletedAt) return slid(g, notShared());
    const who = grant.name || "This client";
    const res = await dbInsertNote({
      noteId: n.id, grantId: ref, profile: grant.profile, clientId: client.id, authorId: me,
      kind: n.kind, target: n.target, text: clean.text, date, letter,
    }, now);
    if (!res) return slid(g, unavailable(new Error("no store")));
    if ("inserted" in res) return slid(g, json({ sent: { id: res.inserted } }));
    if ("replay" in res) return slid(g, json({ sent: { id: res.id }, replay: true }));
    if ("mismatch" in res) return slid(g, json({ error: "That didn't send. Try again.", code: "replay_mismatch" }, 409));
    if ("taken" in res) return slid(g, json({ error: "That didn't send. Try again.", taken: true }, 409));
    if ("notesOff" in res) return slid(g, json({ notesOff: true, error: `${who} has notes off.` }, 403));
    return slid(g, json({ error: "That's this week's notes for them.", budget: res.budget }, 429));
  } catch (e) {
    return noStore(serverError(e, { label: LABEL }));
  }
}
