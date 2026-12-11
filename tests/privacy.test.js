// The privacy notice makes claims that live in code. If one of these fails,
// the code changed under the notice: update app/privacy/page.jsx with it.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { EXISTING_HOLDER_CONSENT_TAP } from "../lib/consent.js";
import { matchTokenIdentity } from "../lib/identity.js";
import { DETAIL_DAYS, TREND_DAYS, VIEW_KEYS, LOOK_RING } from "../lib/trainer-view.js";
import { PLAN_KEYS } from "../lib/trainer-plan.js";
import { LIVE_SLICES } from "../lib/trainer-change.js";
import { TRAINER_COOKIE_OPTS, TRAINER_TTL_MS, TRAINER_CAP_MS } from "../lib/trainer-session.js";
import { SHARE_COPY, SHARE_CONSENT_VERSION, acceptedShareConsentVersion } from "../lib/trainer-terms.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
// Every .js/.jsx file under a top-level folder, as repo-relative paths.
const sources = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true })
  .filter((f) => /\.jsx?$/.test(f)).map((f) => `${dir}/${f}`);

describe("privacy notice stays true", () => {
  const page = read("app/privacy/page.jsx");

  it("contact address is the live one", () => {
    expect(page).toContain('CONTACT = "ab@heatwayve.app"');
    expect(page).not.toMatch(/heatwayve\.com/);
  });

  it("server functions run in London, as stated", () => {
    expect(page).toMatch(/server functions that handle your data run in London/);
    expect(read("app/api/sync/route.js")).toContain('preferredRegion = "lhr1"');
  });

  it("video embeds use privacy-enhanced mode, as stated", () => {
    expect(page).toMatch(/privacy-enhanced mode/);
    for (const f of ["components/LibraryVideo.jsx", "components/SessionScreen.jsx"]) {
      const src = read(f);
      expect(src).not.toContain("www.youtube.com/embed/");
      if (src.includes("/embed/")) expect(src).toContain("www.youtube-nocookie.com/embed/");
    }
  });

  it("cookie lifetimes match the notice (sync 30 days unused, photos an hour)", () => {
    expect(page).toContain("lapses after 30 days unused");
    expect(page).toContain("keeps your photos unlocked for an hour after Face ID, then locks them again");
    expect(read("app/api/auth/login-verify/route.js")).toContain('path: "/api/photos", maxAge: durationSeconds({ minutes: 60 })');
    expect(read("app/api/sync/route.js")).toContain("maxAge: durationSeconds({ days: 30 })");
  });

  it("the trainer cookie matches the notice (14 days unused, 30 at most)", () => {
    expect(page).toContain("a third keeps your trainer dashboard signed in; it lapses after 14 days unused, or 30 days after you signed in, whichever comes first. None of them tracks you.");
    expect(page).not.toContain("Neither tracks you");
    expect(TRAINER_COOKIE_OPTS.maxAge).toBe(14 * 86400);
    expect(TRAINER_TTL_MS).toBe(14 * 86400000);
    expect(TRAINER_CAP_MS).toBe(30 * 86400000);
    expect(TRAINER_COOKIE_OPTS.httpOnly).toBe(true);
  });

  it("analytics carry no health data, as stated", () => {
    for (const f of ["components/SessionHost.jsx", "components/ForgeApp.jsx"]) {
      const calls = read(f).match(/track\("session_complete"[^)]*\)/g) || [];
      expect(calls.length).toBeGreaterThan(0);
      for (const c of calls) expect(c).not.toMatch(/readiness|bodyweight/i);
    }
  });

  it("bodyweight stays out of the photo upload URL", () => {
    expect(read("lib/photos.js")).not.toMatch(/params\.set\("bw"/);
    expect(read("app/api/photos/route.js")).toContain('request.headers.get("x-hw-bodyweight")');
  });

  it("health consent is described as the mechanism that records it", () => {
    expect(page).toContain("You give it when you add a passkey.");
    // The notice promises the Profile confirm only while the tap is switched on.
    expect(page.includes("we'll ask you once, on your profile, to confirm")).toBe(EXISTING_HOLDER_CONSENT_TAP);
    expect(page).toContain("Withdraw consent any time by deleting your profile");
    // Trainer sharing has its own consent: recorded on each grant, ended by stopping.
    expect(page).toContain("For a trainer, you give it when you approve them, and withdraw it by stopping sharing.");
    expect(read("lib/trainer-store.js")).toMatch(/INSERT INTO oauth_grants \([^)]*consent_version/);
    expect(page).not.toContain("which you give by entering it");
    expect(page).toContain("when you gave consent");
    expect(read("lib/consent.js")).toContain('href: "/privacy"');
    expect(read("app/api/auth/register-verify/route.js")).toContain("acceptedConsentVersion(consent)");
    expect(read("app/api/auth/login-verify/route.js")).toContain("acceptedConsentVersion(consent)");
    // "Withdraw by deleting your profile" holds only while every consent
    // record goes with the profile: the Blob credentials doc under the
    // account's folder, and accounts.consent, cleared when the wipe closes it.
    const sync = read("app/api/sync/route.js");
    expect(read("lib/storage-keys.js")).toContain("export const profileDir = (sk) => `forge/profiles/${enc(sk)}/`;");
    expect(read("lib/storage-keys.js")).toContain("export const credentialsPrefix = (sk) => `${profileDir(sk)}credentials`;");
    const wipe = sync.slice(sync.indexOf("export async function DELETE"));
    expect(wipe).toContain("const sk = id.storageKey;");
    expect(wipe).toContain("const dir = profileDir(sk);");
    expect(wipe).toContain("list({ prefix: dir, cursor })");
    expect(wipe).toContain("await del(junk.map((b) => b.url))");
    expect(sync).toContain("/^credentials[^/]*\\.json$/,");
    for (const f of ["app/api/auth/register-verify/route.js", "app/api/auth/login-verify/route.js"]) {
      expect(read(f)).toContain("writeJsonReplacingPrefix(credentialsPrefix(account.storageKey), credentialsPath(account.storageKey),");
    }
    // The age line matches the notice.
    expect(page).toContain("18 and over");
    expect(read("lib/consent.js")).toContain('"Over-18s only."');
  });

  it("deleting the profile closes the account and clears its consent", () => {
    const wipe = read("app/api/sync/route.js").slice(read("app/api/sync/route.js").indexOf("export async function DELETE"));
    // The close runs after the profile's rows go, keyed by the resolved account.
    expect(wipe.indexOf("dbDeleteProfile(")).toBeGreaterThan(-1);
    expect(wipe.indexOf("dbCloseAccount(id.accountId, sk)")).toBeGreaterThan(wipe.indexOf("dbDeleteProfile("));
    // The close clears consent in the same statement that closes the account.
    const store = read("lib/identity-store.js");
    const close = store.slice(store.indexOf("export async function dbCloseAccount"));
    expect(close).toMatch(/UPDATE accounts SET deleted_at = now\(\), consent = NULL\s+WHERE id = \$\{accountId\}/);
    // A closed account resolves to nothing: no token, no handle, no AI grant.
    const t = { profile: "sam", expires: Date.now() + 60_000 };
    const closed = { id: "hwa_" + "a".repeat(26), storageKey: "sam", roles: ["lifter"], plan: "free", deletedAt: "2026-10-02T00:00:00.000Z" };
    expect(matchTokenIdentity(t, closed, undefined, Date.now())).toBeNull();
    expect(matchTokenIdentity(t, { ...closed, deletedAt: null }, undefined, Date.now())).toMatchObject({ storageKey: "sam" });
    expect(store).toMatch(/WHERE h\.handle = \$\{h\} AND h\.released_at IS NULL AND a\.deleted_at IS NULL/);
    expect(read("lib/oauth-credentials.js")).toContain("if (!account || account.deletedAt) return null;");
  });

  it("an AI connection ends in the app, not by email", () => {
    expect(page).toContain("Disconnect it any time under Coaching, on your profile.");
    expect(page).not.toContain("email us to end it sooner");
    expect(read("components/CoachView.jsx")).toContain('"Disconnect"');
    expect(read("app/api/sync/connections/route.js")).toMatch(/disconnect/);
  });

  it("the trainer section matches what a trainer is sent", () => {
    expect(page).toContain('h: "A trainer you add"');
    // The two windows, as the projection cuts them.
    expect(DETAIL_DAYS).toBe(24 * 7);
    expect(TREND_DAYS).toBe(365);
    expect(page).toContain("They see your last 24 weeks of training in full");
    expect(page).toContain("your main-lift trend and bests over 12 months");
    // What they never see: no key for any of it anywhere in the projection.
    expect(page).toContain("They never see your photos, bodyweight, sleep, why you took a breather, what time of day you trained, or your notes.");
    // A plan change's reason is its status word (superseded, stopped), never a breather's.
    const keys = Object.entries({ ...VIEW_KEYS, ...PLAN_KEYS }).flatMap(([o, ks]) => ks.filter((k) => !(o === "planChange" && k === "reason")));
    for (const k of keys) expect(k).not.toMatch(/photo|bodyweight|bw|sleep|reason|note|time|startedAt/i);
    expect(VIEW_KEYS.break).toEqual(["start", "endedAt"]);
    // The roster line: last trained, the week against the plan, the 28-day rhythm.
    expect(page).toContain("Their client list shows when you last trained, your sessions this week against your plan, and your recent rhythm.");
    expect(read("components/TrainerView.jsx")).toMatch(/this week`/);
    expect(read("components/TrainerView.jsx")).toMatch(/rhythm \$\{signal\.rhythmPct\}%/);
    // Added with their code and the client's passkey; looks and roster check-ins shown; one-tap stop.
    expect(page).toContain("You add a trainer yourself, with the code they show you and your passkey.");
    expect(page).toContain("Each look, and a once-a-day check-in from their client list, shows on your profile. Stop sharing in one tap");
    expect(read("components/TrainerShareView.jsx")).toContain('l.kind === "roster"');
    expect(page).toContain("What your trainer does with what they see is their responsibility.");
    expect(page).toContain("sharing with a trainer you add");
  });

  it("plan changes: what the trainer then sees, what they can change, the kept before and after, and the off switch", () => {
    expect(page).toContain("While their changes are on, they also see your current working weights, reps and main lifts for every lift in your programme, whether you're on a deload, your planned week up to 4 weeks ahead, and each lift's most recent top set, however long ago.");
    expect(page).toContain("They can change your working weights, reps and main lifts from your next session on, within the app's limits.");
    expect(page).toContain("Turn their changes off in one tap in Profile and keep sharing. Turning them off, or stopping sharing, cancels any change that hasn't reached your plan yet.");
    expect(page).toContain("If your trainer can change your plan, each change is kept with what it was before, so you can see and undo it.");
    // The download: what they see, counted as a look, and the Terms' line on deleting it.
    expect(page).toContain("They can download a copy of what they see, and a download counts as a look. Under the Trainer Terms, they delete that copy when you stop sharing or if you ask.");
    expect(SHARE_COPY.rows).toContain("They can download a copy of what they see.");
    expect(read("app/trainer/terms/page.jsx")).toContain("Delete it when they stop sharing with you, or if they ask.");
    expect(read("app/api/trainer/export/route.js")).toContain("logged = await dbLogFullLook(ref, me, now);");
    // What we collect names the stored changes too.
    expect(page).toContain("A trainer you add, if you do — who they are, when sharing started and ended, when they looked and, if they change your plan, each change with what it was before.");
    const rows = SHARE_COPY.rows.join("\n");
    expect(rows).toContain("planned week up to 4 weeks ahead");
    expect(rows).toContain("Each lift's most recent top set, however long ago.");
    expect(rows).toContain("Turn their changes off in one tap in Profile, and keep sharing.");
    // Only next-session lift changes ship: the page offers no week or dated changes while those are off.
    expect(LIVE_SLICES).toEqual({ week: false, dated: false });
    expect(page).not.toMatch(/change your (weekly plan|week)\b|from a date/);
    // The top set is the plan's anchor, found over all their training (no 24-week clip).
    expect(PLAN_KEYS.planAnchor).toEqual(["date", "kg", "reps"]);
    expect(read("lib/trainer-plan.js")).toContain("findMostRecentLiftSession(history, name)");
    // Stopping sharing cancels what hasn't landed: delivery needs the grant live, changes on, and the change sent since.
    const store = read("lib/trainer-changes-store.js");
    const deliver = store.slice(store.indexOf("export async function dbOpenChangesFor("), store.indexOf("export async function dbOpenChangesForGrant"));
    expect(deliver).toContain("COALESCE(g.revoked_at IS NULL AND g.trainer_account_id = c.author_account_id");
    expect(deliver).toContain("AND g.edits_at IS NOT NULL AND (g.edits_off_at IS NULL OR g.edits_off_at < g.edits_at) AND c.created_at > g.edits_at");
    // The current version grants changes at approval; nothing else stamps edits_at on a new grant.
    expect(read("lib/trainer-store.js")).toMatch(/INSERT INTO oauth_grants \([^)]*consent_version, looks, look_count, edits_at\)/);
    expect(read("lib/db.js")).toContain("ALTER TABLE oauth_grants ADD COLUMN IF NOT EXISTS edits_at BIGINT");
  });

  it("the change log stays after a profile wipe, and the page promises no clearing yet", () => {
    // True today: the wipe only reports what it would clear. When clearing ships, this page changes with it.
    expect(page).toContain("Trainer changes — each change to your plan, with what it was before and after, what it was checked against, who made it and when, stays after sharing ends and after you delete your profile.");
    expect(page).toContain("If a trainer changed your plan, the record of those changes stays.");
    expect(page).not.toMatch(/clears? the numbers|numbers (are|go) cleared/i);
    // The wipe dialog, read at the moment of deleting, says the same.
    const profile = read("components/ProfileScreen.jsx");
    expect(profile).toContain("Full wipe releases the name and deletes your training. A record of any changes a trainer made to your plan stays.");
    expect(profile).toContain("Deletes your weights, history and the name claim. A record of any trainer changes to your plan stays.");
    expect(profile).not.toMatch(/deletes everything\.|Deletes all weights/);
    const sync = read("app/api/sync/route.js");
    const wipe = sync.slice(sync.indexOf("export async function DELETE"));
    expect(wipe).toContain("trainerChanges: { dryRun: true, count: trainerChanges.count }");
    for (const f of [...sources("lib"), ...sources("app")]) {
      const src = read(f);
      expect(src, f).not.toMatch(/DELETE\s+FROM\s+trainer_changes\b/i);
      expect(src, f).not.toMatch(/UPDATE\s+trainer_changes\b[^`]*\b(old_value|new_value|cleared_at)\s*=/i);
    }
  });

  it("coached sessions: what waits on the phone, the five hours, provenance, and that the record stays", () => {
    expect(page).toContain("If your trainer logs a session with you, it waits on your phone. You see it first, and can change how each set felt. It's kept five hours after it reaches your phone unless you say otherwise, and keeping it is final. If sharing stops first, it waits for you to decide. Your trainer sees when it reaches your phone and whether you kept it. A kept session records that your trainer logged it, with their name.");
    expect(SHARE_COPY.rows).toContain("They can log a session with you. You see it first, and it's kept after five hours unless you say otherwise.");
    // Provenance is the trainer's name on the client's own record; the trainer's view carries a flag only.
    expect(VIEW_KEYS.session).toContain("coached");
    expect(Object.values(VIEW_KEYS).flat()).not.toContain("loggedBy");
    // True today: the wipe only reports the session rows it would clear, as for plan changes.
    expect(page).toContain("Sessions a trainer logs with you — each one they send stays with their changes, whether or not you keep it, after sharing ends and after you delete your profile.");
  });

  it("the share approval names what the trainer section says, at the version the server stamps", () => {
    const rows = SHARE_COPY.rows.join("\n");
    // The roster line, the breather rule and the daily check-in, on both.
    for (const fact of ["when you last trained", "your sessions this week against your plan", "paused"]) {
      expect(page).toContain(fact);
      expect(rows).toContain(fact);
    }
    expect(page).toContain("your recent rhythm");
    expect(rows).toContain("28-day rhythm");
    expect(page).toContain("a once-a-day check-in from their client list");
    expect(rows).toContain("one check-in a day from their client list");
    // Approval records the version the client saw, and only the current one.
    expect(acceptedShareConsentVersion({ version: SHARE_CONSENT_VERSION })).toBe(SHARE_CONSENT_VERSION);
    expect(read("app/api/share/approve/route.js")).toContain("if (consentVersion !== SHARE_CONSENT_VERSION) {");
  });

  it("what we keep about a trainer: Terms acceptance, the application, invite codes as a hash", () => {
    expect(page).toContain("Coaching, if you apply or become a trainer — what you wrote and your link, the decision, when you accepted the Trainer Terms and that you're 18 or over, and your invite code, kept only as a hash.");
    expect(page).toContain("Coaching records — your Terms acceptance, invite codes and the decision on your application stay after you delete your profile; what you wrote on it is cleared.");
    // No line promises the words go whatever the status.
    const db = read("lib/db.js");
    // Terms acceptance: a version, when, and the 18+ attestation, stamped by the grant (self-grant or approval).
    expect(read("lib/identity-store.js")).toContain("const rec = { version: terms.version, at: terms.at, adult: true };");
    expect(read("app/api/trainer/upgrade/route.js")).toContain("dbGrantTrainerRole(c.identity.accountId, { version, at: isoInstant(), adult: true })");
    expect(db).toContain("ALTER TABLE accounts ADD COLUMN IF NOT EXISTS trainer_terms JSONB");
    // The invite slot holds the code's hash and never the code.
    const invites = db.slice(db.indexOf("CREATE TABLE IF NOT EXISTS trainer_invites"), db.indexOf(")`;", db.indexOf("CREATE TABLE IF NOT EXISTS trainer_invites")));
    expect(invites).toContain("code_hash TEXT NOT NULL");
    expect(invites).not.toMatch(/\bcode TEXT/);
    expect(read("lib/trainer-store.js")).toContain("dbIssueInvite(trainerId, hashSecret(code), now)");
    // The application: what they wrote, the link, the Terms, and the decision.
    const apps = db.slice(db.indexOf("CREATE TABLE IF NOT EXISTS trainer_applications"), db.indexOf(")`;", db.indexOf("CREATE TABLE IF NOT EXISTS trainer_applications")));
    for (const col of ["about TEXT", "link TEXT", "terms JSONB", "status TEXT", "decided_at"]) expect(apps).toContain(col);
    // Closing withdraws a waiting application and clears its words; any other application keeps them.
    const store = read("lib/identity-store.js");
    const close = store.slice(store.indexOf("export async function dbCloseAccount"));
    expect(close).toMatch(/UPDATE trainer_applications SET status = CASE WHEN status = 'applied' THEN 'withdrawn' ELSE status END, [^`]*about = NULL, link = NULL\s+WHERE account_id = \$\{accountId\}`/);
    expect(close.slice(0, close.indexOf("return true;"))).not.toMatch(/trainer_terms|trainer_invites/);
    for (const f of [...sources("lib"), ...sources("app")]) {
      expect(read(f), f).not.toMatch(/DELETE\s+FROM\s+(trainer_applications|trainer_invites)\b/i);
    }
  });

  it("ending a trainer share deletes nothing, and the record keeps its dates", () => {
    expect(page).toContain("Nothing is deleted when sharing ends.");
    expect(page).toContain(`the last ${LOOK_RING} looks`);
    // Every ending is an UPDATE of the grant row; nothing deletes grant or invite rows.
    for (const f of ["lib/oauth-store.js", "lib/oauth.js", "lib/trainer-store.js", "lib/identity-store.js", "lib/db.js", "app/api/sync/trainer/route.js", "app/api/sync/route.js"]) {
      expect(read(f)).not.toMatch(/DELETE FROM (oauth_grants|trainer_invites)/);
    }
    expect(read("lib/oauth-store.js")).toContain("UPDATE oauth_grants SET revoked_at = ${at} WHERE id = ${id} AND revoked_at IS NULL");
  });

  it("is linked from the sitemap", () => {
    expect(read("app/sitemap.js")).toContain("/privacy");
  });
});
