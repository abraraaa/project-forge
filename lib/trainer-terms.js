// @ts-check
// lib/trainer-terms.js
// ─────────────────────────────────────────────────────────────────────────────
// Trainer Terms and the client's share consent: copy and version live
// together, as in lib/consent.js. Change the words, bump the version.
// Client-safe and dependency-free; server routes import it for validation.
// The launch switches that read server env (trainerOpenFor, shareOpenFor,
// applyOpenFor) live in lib/auth-server.js.
// ─────────────────────────────────────────────────────────────────────────────

/** Live: "Add a trainer" is open to every account; the dashboard and invites to every approved trainer.
 *  Applying keeps its own switch, APPLICATIONS_OPEN; the Terms version stays as is. */
export const TRAINER_LIVE = true;

/** Applications are open to everyone signed in; approval stays the admin's. */
export const APPLICATIONS_OPEN = true;

/** The current Terms: the owner accepted this text as written, so the string
 *  stays. A bump applies to every trainer from TRAINER_TERMS_SINCE, with no
 *  notice and nothing to accept again: a trainer on an older version keeps
 *  working (hasTrainerTerms), and only new trainers accept this version.
 *  draft-2026-10-05b: adds the line on a downloaded copy.
 *  draft-2026-10-21: adds the line on logging a session with a client. */
export const TRAINER_TERMS_VERSION = "draft-2026-10-21";

/** The day the current version took effect, shown on the Terms page. */
export const TRAINER_TERMS_SINCE = "2026-10-29";

const MONTHS = Object.freeze(["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"]);

/** Days in a month, leap years included, so "2026-02-31" is refused. */
function monthDays(/** @type {number} */ y, /** @type {number} */ mo) {
  if (mo === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(mo) ? 30 : 31;
}

/**
 * "21 October 2026" from "2026-10-21"; empty for anything else. No Date, so
 * no time zone moves the day.
 * @param {unknown} iso
 */
export function termsDate(iso) {
  const m = typeof iso === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  const day = m ? Number(m[3]) : 0;
  return m && month && day >= 1 && day <= monthDays(Number(m[1]), Number(m[2])) ? `${day} ${month} ${m[1]}` : "";
}

/** Only the current version may be stamped. */
export const KNOWN_TRAINER_TERMS_VERSIONS = Object.freeze([TRAINER_TERMS_VERSION]);

export const TRAINER_TERMS_COPY = Object.freeze({
  // The summary on the upgrade sheet; the full Terms are at `href`.
  summary: Object.freeze([
    "Clients choose to share with you, and can stop at any time.",
    "Use it only to coach them, and keep it private.",
    "Change a client's plan only to coach them. They see every change and can undo it.",
    "Log a session with a client only when you trained them.",
    "You're 18 or over.",
    "Free.",
  ]),
  // Under "Set me up as a trainer", in ConsentLine grammar.
  line: "I'm 18 or over, and I accept the Trainer Terms.",
  href: "/trainer/terms",
});

/**
 * Server side: the Trainer Terms version to stamp, or null for anything unknown.
 * @param {any} claim
 * @returns {string | null}
 */
export function acceptedTrainerTermsVersion(claim) {
  const v = claim && typeof claim === "object" ? claim.version : null;
  return typeof v === "string" && KNOWN_TRAINER_TERMS_VERSIONS.includes(v) ? v : null;
}

/**
 * Whether a stored accounts.trainer_terms record is at the current version
 * and attests 18+. Liveness reads hasTrainerTerms, not this.
 * @param {{ version?: unknown, adult?: unknown } | null | undefined} rec
 */
export function isCurrentTrainerTerms(rec) {
  return rec?.version === TRAINER_TERMS_VERSION && rec?.adult === true;
}

/**
 * Whether a stored record accepted some version of the Terms and attests 18+.
 * Every liveness check reads this: a newer version never locks anyone out.
 * @param {{ version?: unknown, adult?: unknown } | null | undefined} rec
 */
export function hasTrainerTerms(rec) {
  return typeof rec?.version === "string" && rec.version.length > 0 && rec?.adult === true;
}

/** Bump whenever SHARE_COPY changes what is shared. Each grant records the
 *  version its client saw; a wider share needs a new version and a fresh approval.
 *  Each gated feature is checked against the version that first covered it
 *  (SHARE_FEATURE_SINCE), so a bump never takes a feature from a grant.
 *  2026-10-05: adds the trainer's plan changes. Grants approved at this version
 *  start with changes on (oauth_grants.edits_at); older ones stay read only.
 *  2026-10-05b: adds the trainer's download of what they see. The download
 *  is the same view, logged as a look, so it is not a wider share: older
 *  grants can download too.
 *  2026-10-10: adds sessions a trainer logs with the client. A wider share:
 *  a session needs a grant approved at this version or later, so older grants
 *  need a fresh approval before their trainer can send one. */
export const SHARE_CONSENT_VERSION = "2026-10-10";

/** Only the current version may be stamped on a grant. */
export const KNOWN_SHARE_CONSENT_VERSIONS = Object.freeze([SHARE_CONSENT_VERSION]);

/** Every share-consent version a grant may carry, oldest first, ending at
 *  the current one. A new version is appended, never inserted. */
export const SHARE_CONSENT_HISTORY = Object.freeze(["2026-10", "2026-10-04", "2026-10-05", "2026-10-05b", SHARE_CONSENT_VERSION]);

/** The earliest share consent whose text covers each gated trainer feature.
 *  A grant keeps a feature through later versions that leave its text alone.
 *  Ungated: the sessions, sets, RPE and how they felt (the readiness column)
 *  are in every version, and the download is that same view. */
export const SHARE_FEATURE_SINCE = Object.freeze({
  changes: "2026-10-05",
  session: "2026-10-10",
});

/**
 * The versions whose text covers a feature: none for an unknown feature.
 * @param {keyof typeof SHARE_FEATURE_SINCE} feature
 * @returns {readonly string[]}
 */
export function shareVersionsFor(feature) {
  const since = Object.hasOwn(SHARE_FEATURE_SINCE, feature) ? SHARE_CONSENT_HISTORY.indexOf(SHARE_FEATURE_SINCE[feature]) : -1;
  return since < 0 ? Object.freeze([]) : Object.freeze(SHARE_CONSENT_HISTORY.slice(since));
}

/**
 * Whether a grant's share consent covers a feature. Unknown or missing
 * versions cover nothing. The client's own switches are checked apart.
 * @param {unknown} version  the grant's consent_version
 * @param {keyof typeof SHARE_FEATURE_SINCE} feature
 */
export function shareCovers(version, feature) {
  return typeof version === "string" && shareVersionsFor(feature).includes(version);
}

/** The fixed scope of every trainer grant. There is no client choice. Plan
 *  changes are not a scope: they live on the grant (edits_at, edits_off_at). */
export const TRAINER_SCOPE = "trainer:read";

// What the client agrees to when approving a trainer: fixed rows (no
// switches), what the share includes, and the line under the commit.
export const SHARE_COPY = Object.freeze({
  rows: Object.freeze([
    "Your sessions, sets, RPE and how you felt, from the last 24 weeks.",
    "Your main-lift trend and bests over the last 12 months.",
    "On their client list: when you last trained, your sessions this week against your plan, and your 28-day rhythm.",
    "Breathers show as paused, never why.",
    "Each look shows in your Profile, plus one check-in a day from their client list.",
    // The CSV download (app/api/trainer/export): what the pane shows, logged as a look.
    "They can download a copy of what they see.",
    // Covers the trainer's notice dot ahead of its build: one yes/no across all clients.
    "They may see a dot when any client has trained since they last opened their list. It never says who.",
    // Plan changes, as far as they ship: what they see to make them (the whole
    // plan projection, lib/trainer-plan.js; the top set is the basis for the
    // limits, so it shows whatever its age), what they can change, and the
    // client's controls. Week and dated changes are off (lib/trainer-change.js
    // LIVE_SLICES); widening them needs a new version.
    "Your current working weights, reps and main lifts for every lift in your programme, whether you're on a deload, and your planned week up to 4 weeks ahead.",
    "Each lift's most recent top set, however long ago. It keeps their changes within safe limits.",
    "They can change your working weights, reps and main lifts from your next session on, within the app's limits.",
    "Every change is checked against your training. It shows in Profile with what it was before, and you can undo it in one tap until you've trained at it. Your logged sessions never change.",
    "Turn their changes off in one tap in Profile, and keep sharing. Turning them off, or stopping sharing, cancels any change that hasn't reached your plan yet.",
    // Coached sessions (change kind "session"): the client's device keeps or discards it.
    "They can log a session with you. You see it first, and it's kept after five hours unless you say otherwise.",
  ]),
  includes: "Includes sessions already logged, and new ones as you log them. Photos, bodyweight, sleep and notes stay yours.",
  line: "Only you decide. Stop any time in Profile, and they lose access straight away.",
});

// The share view's "What they see" with changes on: SHARE_COPY.rows[7] and
// rows[8] in one line, so the list stays four rows and still names the top
// sets. Display only: the consent rows (and their version) are unchanged.
export const SHARE_VIEW_PLAN_ROW = "Your current working weights, reps and main lifts for every lift in your programme, whether you're on a deload, your planned week up to 4 weeks ahead, and each lift's most recent top set, however long ago.";

/**
 * Server side: the share-consent version to record on a grant, or null.
 * @param {any} claim
 * @returns {string | null}
 */
export function acceptedShareConsentVersion(claim) {
  const v = claim && typeof claim === "object" ? claim.version : null;
  return typeof v === "string" && KNOWN_SHARE_CONSENT_VERSIONS.includes(v) ? v : null;
}
