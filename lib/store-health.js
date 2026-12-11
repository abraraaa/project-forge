// @ts-check
// lib/store-health.js
// ─────────────────────────────────────────────────────────────────────────────
// Continuous store-invariant checking — the proactive answer to "wait for a
// regression" (Phase 5's diag-sync item, reframed 2026-07-14). Every
// data-shape bug this project has paid for is encoded here as a READ-ONLY
// invariant, surfaced on /diag-sync: the null-scheduledType Day entries,
// the future-dated phantom completions, the duplicate history ids, the
// per-lift window overflow, the stamp orphans. A regression stops being
// something we discover in a user report and becomes a red row on a diag
// page the same day it exists.
//
// DOCTRINE, load-bearing: this module DETECTS and never repairs. Repairs
// remain one-shot, code-reviewed migrations (the wipe protocol's "no
// standing delete/repair authority"). The unknown-key check is the safe
// inversion of enumerate-garbage-never-goodness: unrecognised keys are
// REPORTED, never touched — the store may grow past this registry, and the
// registry failing loudly is exactly the point.
// ─────────────────────────────────────────────────────────────────────────────

import { ensureScheduleHistory } from "./sync-merge.js";
import { todayLocalIso } from "./dates.js";

// Every key the app writes, device-level and per-profile. A key outside
// this registry is reported as unrecognised (informational, never acted on).
export const DEVICE_KEYS = new Set([
  "forge:profiles", "forge:active", "forge:onboarded", "forge:weekConfig",
  "forge:programmeBlock", "forge:pendingPushes", "forge:lastSyncAt",
  // Device-level UI flags (written by ForgeApp) — were missing here, so
  // every user who crossed a tonnage milestone or dismissed the iOS install
  // banner got a standing false "unrecognised key" row on /diag-sync.
  "forge:tonnageMilestoneSeen", "forge:iosInstallDismissed",
  // The /profile claim's hand-off to first run (lib/profile-actions.js);
  // taken on the next home mount, so it only lingers if the app closed between.
  "forge:pendingFirstRun",
  // A trainer's coached drafts by grant ref (lib/session-source.js CD). One
  // device key, so a per-ref key never parses as a profile named "coach".
  "forge:coachDraft",
  // Legacy appearance key from the first (device-level) cut of the theme
  // toggle — superseded by the per-profile `theme` suffix below before any
  // release. Recognised so a stray write never flags; never read.
  "forge:theme",
]);
export const PROFILE_SUFFIXES = new Set([
  "weights", "weightStamps", "reps", "repStamps", "streak", "history",
  "days", "daysProjected", "daysRepaired_v1", "dayDone", "focus",
  "focusStamp", "trainingState", "breaks", "bodyweight", "bodyweightLog", "passkeyNudge",
  // Started, all skipped (SK in lib/storage.js).
  "skippedDays",
  "draft", "pendingSession", "pendingRotationSummary",
  // Delta-sync bookkeeping: wiping a profile MUST clear
  // these — a recreated profile with a stale cursor would delta-pull from a
  // bogus position instead of hydrating fully.
  "syncCursor", "syncPushState", "adminHint",
  // Appearance override (lib/theme.js) — per-profile so a shared device
  // keeps each person's mode. Wiping a profile clears it with the rest.
  "theme",
  // Travel mode (lib/travel.js) — sticky because a trip lasts days, not one
  // session. Device-local on purpose: it describes where you are right now,
  // not who you are, so it must NOT ride the sync payload to the phone you
  // left at home.
  "travel",
  // Retired re-enrolment prompt state. Never read or written; recognised so
  // a lingering value never flags, and a profile wipe still clears it.
  "passkeyUpgrade",
  // Weight-sheet photo offer pacing (lib/photo-offer.js). Device-local.
  "photoOffer",
  // Chosen main lifts (lib/programme.js applyMainLiftsToSession) and their
  // per-lift sync stamps.
  "mainLifts", "mainLiftStamps",
  // Optional added load on pure bodyweight lifts (storage.js P), synced.
  "addedLoads",
  // Absence-nudge dismissal (storage.js AN): the start date of the absence
  // last waved away. Device-local.
  "absenceNudge",
  // Programme block and week schedule (storage.js PB / W), once device-wide,
  // plus the marker that their device-wide values were copied in. The
  // device-wide keys stay registered in DEVICE_KEYS: they are never removed.
  "programmeBlock", "weekConfig", "deviceKeysAdopted_v1",
  // Trainer changes this device has seen (storage.js TL): what is waiting,
  // who set a number, and outcomes not yet reported. Device-local.
  "trainerLocal",
]);
// Week-keyed legacy stores, abandoned in place by cutovers (never migrated,
// so old keys linger): bonusDone (cardio bonus marks) and weekDone (pre-Days
// completion projection, dropped in e754177). Recognised, never touched.
// Exported: the profile wipe iterates these too, so abandoned week-keyed
// entries don't survive a wipe as ghosts.
export const LEGACY_PROFILE_KEY_PREFIXES = ["bonusDone:", "weekDone:"];
const LEGACY_PREFIXES = LEGACY_PROFILE_KEY_PREFIXES;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const parseableStamp = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));

/**
 * Pure invariant check over a store snapshot. Returns [{check, ok, detail}].
 * `todayIso` injected for testability.
 * @param {object} snapshot
 * @param {{todayIso?: string}} [opts]
 */
export function checkStoreHealth(snapshot, { todayIso } = {}) {
  const today = todayIso || todayLocalIso();
  const results = [];
  const add = (check, ok, detail = "") => results.push({ check, ok, detail });
  const s = snapshot || {};

  // Weights/reps: numeric values, stamps parseable, no orphan stamps.
  for (const [label, map, stamps] of [
    ["weights", s.weights, s.weightStamps],
    ["reps", s.reps, s.repStamps],
  ]) {
    const badVals = Object.entries(map || {}).filter(([, v]) => typeof v !== "number" && v !== null);
    add(`${label}: values numeric`, badVals.length === 0, badVals.map(([k]) => k).join(", "));
    const badStamps = Object.entries(stamps || {}).filter(([, v]) => !parseableStamp(v));
    add(`${label}: stamps parseable`, badStamps.length === 0, badStamps.map(([k]) => k).join(", "));
    const orphans = Object.keys(stamps || {}).filter((k) => !(k in (map || {})));
    add(`${label}: no orphan stamps`, orphans.length === 0, orphans.join(", "));
  }

  // Added loads (pure bodyweight lifts): kg a finite number ≥ 0, stamp parseable.
  const badAdded = Object.entries(s.addedLoads || {}).filter(([, e]) =>
    !e || typeof e !== "object" || typeof e.kg !== "number" || !Number.isFinite(e.kg) || e.kg < 0 || !parseableStamp(e.updatedAt));
  add("addedLoads: entries well-formed", badAdded.length === 0, badAdded.map(([k]) => k).join(", "));

  // Days: the store this project has repaired twice — every paid-for bug
  // class checks here forever.
  const dayIssues = { keyMismatch: [], badStamp: [], nullNull: [], phantom: [] };
  for (const [date, e] of Object.entries(s.days || {})) {
    if (!e || typeof e !== "object" || e.date !== date || !ISO_DATE.test(date)) {
      dayIssues.keyMismatch.push(date); continue;
    }
    if (e.updatedAt && !parseableStamp(e.updatedAt)) dayIssues.badStamp.push(date);
    // The pre-d6772c1 signature: claims nothing, blocks the retro picker.
    if (!e.completedType && !e.sessionId && !e.scheduledType) dayIssues.nullNull.push(date);
    // The straddle-phantom signature (census check, now standing):
    // completion claimed before its own date happened.
    const written = String(e.updatedAt || "").slice(0, 10);
    // Time-invariant (audit 2026-07-26): the phantom persists forever, so the
    // detector must too — the old `&& date > today` clause stopped flagging it
    // the day after its date. `completedType && !sessionId && date > written`
    // is the exact, standing signature; it never matches a real completion or
    // a retro (whose written date is on/after the trained date).
    if (e.completedType && !e.sessionId && ISO_DATE.test(written) && date > written) {
      dayIssues.phantom.push(date);
    }
  }
  add("days: keys match entry dates", dayIssues.keyMismatch.length === 0, dayIssues.keyMismatch.join(", "));
  add("days: updatedAt parseable", dayIssues.badStamp.length === 0, dayIssues.badStamp.join(", "));
  add("days: no null/null/null entries (pre-d6772c1 class)", dayIssues.nullNull.length === 0, dayIssues.nullNull.join(", "));
  add("days: no future-dated phantom completions (straddle class)", dayIssues.phantom.length === 0, dayIssues.phantom.join(", "));

  // Schedule log: parses under the shared normaliser, or is absent.
  add("schedule log: valid shape or absent",
    s.userWeek == null || ensureScheduleHistory(s.userWeek) !== null,
    s.userWeek == null ? "" : "unparseable edit log");

  // Breaks: well-formed, at most one open.
  const breaks = Array.isArray(s.breaks) ? s.breaks : [];
  const malformed = breaks.filter((b) => !b || !b.id || !b.start);
  const open = breaks.filter((b) => b && b.start && !b.endedAt);
  add("breaks: entries well-formed", malformed.length === 0, `${malformed.length} malformed`);
  add("breaks: at most one open", open.length <= 1, `${open.length} open`);

  // History: unique ids, sorted, ISO dates.
  const hist = Array.isArray(s.history) ? s.history : [];
  const ids = hist.map((r) => r?.id).filter(Boolean);
  add("history: ids unique", new Set(ids).size === ids.length,
    `${ids.length - new Set(ids).size} duplicates`);
  // localeCompare — the SAME order mergeHistories uses (audit 2026-07-26).
  // Bare .sort() is UTF-16 code-unit order, so a history correctly sorted by
  // the merge could be flagged 'not sorted' here.
  const sorted = [...ids].sort((a, b) => a.localeCompare(b)).every((id, i) => id === ids[i]);
  add("history: sorted by id", sorted);
  const badDates = hist.filter((r) => r?.date && !ISO_DATE.test(r.date));
  add("history: dates ISO", badDates.length === 0, badDates.map((r) => r.id).join(", "));

  // trainingState: per-lift window respected (12 — the cap the engine
  // maintains; overflow means a writer bypassed updateLiftStateFromSession).
  const lifts = s.trainingState?.lifts || {};
  const overflowing = Object.entries(lifts)
    .filter(([, st]) => Array.isArray(st?.history) && st.history.length > 12)
    .map(([name]) => name);
  add("trainingState: per-lift window ≤ 12", overflowing.length === 0, overflowing.join(", "));

  // programmeBlock: sane number, exclusion memory within cap.
  const pb = s.programmeBlock;
  add("programmeBlock: number ≥ 1", !pb || (pb.number || 0) >= 1, String(pb?.number));
  const overMem = Object.entries(pb?.history || {})
    .filter(([, v]) => Array.isArray(v) && v.length > 3).map(([k]) => k);
  add("programmeBlock: exclusion memory ≤ 3", overMem.length === 0, overMem.join(", "));

  // Unknown keys: reported, never touched.
  add("no unrecognised forge:* keys", (s.unknownKeys || []).length === 0,
    (s.unknownKeys || []).join(", "));

  return results;
}

/**
 * Browser-side snapshot collector for /diag-sync. Walks localStorage,
 * classifies every forge:* key against the registry, parses the known ones.
 */
export function collectStoreSnapshot(profile) {
  if (typeof window === "undefined") return null;
  const get = (k) => {
    try { return JSON.parse(window.localStorage.getItem(k)); } catch { return undefined; }
  };
  // The profile's own copy once storage.js has adopted the device-wide value;
  // before that, the device-wide key is what the app reads. Read-only.
  const has = (k) => window.localStorage.getItem(k) !== null;
  const adopted = (own, deviceWide) =>
    profile && (has(`forge:${profile}:deviceKeysAdopted_v1`) || has(own)) ? get(own) : get(deviceWide);
  const unknownKeys = [];
  const knownSuffix = (suffix) =>
    PROFILE_SUFFIXES.has(suffix) || LEGACY_PREFIXES.some((p) => suffix.startsWith(p));
  const activePrefix = profile ? `forge:${profile}:` : null;
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (!k || !k.startsWith("forge:")) continue;
    if (DEVICE_KEYS.has(k)) continue;
    // The ACTIVE profile: strip its exact prefix and check the suffix. Robust
    // even if the profile name contains a ':' — the greedy `[^:]+` split below
    // mis-parsed those and flagged every one of that profile's keys as
    // unrecognised (audit P3, 2026-07-26).
    if (activePrefix && k.startsWith(activePrefix) && knownSuffix(k.slice(activePrefix.length))) continue;
    // Other-profile keys (multi-profile devices): best-effort greedy match.
    const m = k.match(/^forge:([^:]+):(.+)$/);
    if (m && knownSuffix(m[2])) continue;
    unknownKeys.push(k);
  }
  return {
    weights: get(`forge:${profile}:weights`) || {},
    weightStamps: get(`forge:${profile}:weightStamps`) || {},
    reps: get(`forge:${profile}:reps`) || {},
    repStamps: get(`forge:${profile}:repStamps`) || {},
    addedLoads: get(`forge:${profile}:addedLoads`) || {},
    days: get(`forge:${profile}:days`) || {},
    userWeek: adopted(`forge:${profile}:weekConfig`, "forge:weekConfig"),
    breaks: get(`forge:${profile}:breaks`) || [],
    history: get(`forge:${profile}:history`) || [],
    trainingState: get(`forge:${profile}:trainingState`) || null,
    programmeBlock: adopted(`forge:${profile}:programmeBlock`, "forge:programmeBlock"),
    unknownKeys,
  };
}
