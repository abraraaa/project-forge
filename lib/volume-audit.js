// @ts-check
// SPDX-License-Identifier: LicenseRef-PolyForm-Strict-1.0.0
// Copyright (c) 2024-2026 abraraaa. Verification-only licence; no reuse. See LICENSE, NOTICE.
// lib/volume-audit.js
// ─────────────────────────────────────────────────────────────────────────────
// Pure helper: compute the weekly weighted-set volume a programme delivers to
// each muscle, and flag it against volume landmarks (MEV/MAV/MRV): weekly-sets
// evidence, with practitioner per-muscle numbers.
//
// This is the measurement tool behind the programme-rebalance work — it turns
// "Day C feels redundant with Day B" into "the posterior chain gets N weighted
// sets/week, which is above MRV." Build candidate programmes, re-audit, compare.
//
// Set-counting model (matches lib/analytics.js): every exercise in a block earns
// that block's `sets` count. A 3-set superset gives exA 3 sets AND exB 3 sets —
// they're distinct movements performed for 3 rounds each. Sets are then spread
// across muscles by exercise anatomy (primary 1.0 + weighted secondaries) via
// distributeAcrossMuscles, so a squat credits quads fully and glutes/hams/etc.
// partially — the same honest accounting the analytics layer uses.
//
// Granular, not display-bucketed: the volume landmarks separate each deltoid
// head ("Shoulders" target applies per head) and keep Biceps/Triceps distinct,
// so this audit works at the 13-muscle MUSCLES level — NOT the 9-bucket chart
// vocabulary (which merges delts → Shoulders and biceps/triceps → Arms).
// ─────────────────────────────────────────────────────────────────────────────

import { SESSIONS, applyFocusToSessions, applyMainLiftsToSessions, DEFAULT_FOCUS } from "./programme.js";
import { addDaysIso } from "./dates.js";
import { distributeAcrossMuscles, MUSCLES } from "./exercise-anatomy.js";
import { isCountedSet } from "./counted-set.js";

// Landmarks live in ./volume-targets.js so lib/programme.js can read them
// without a cycle; re-exported here so every existing importer is unchanged.
import { VOLUME_TARGETS } from "./volume-targets.js";
export { VOLUME_TARGETS };

/**
 * What the landmarks rest on. Same shape as TEMPO_SOURCES so the citation
 * JSON-LD is built the same way on both content surfaces.
 *
 * Honest about provenance: the DOSE-RESPONSE is peer-reviewed, the specific
 * per-muscle numbers are practitioner-derived and are presented as such. A
 * fabricated DOI on a coaching heuristic would be worse than no citation.
 */
export const VOLUME_SOURCES = {
  schoenfeld2017: {
    cite: "Schoenfeld BJ, Ogborn D, Krieger JW. Dose-response relationship between weekly resistance training volume and increases in muscle mass: a systematic review and meta-analysis. J Sports Sci. 2017;35(11):1073-1082.",
    url: "https://doi.org/10.1080/02640414.2016.1210197",
    note: "Establishes the graded relationship between weekly sets and hypertrophy, with meaningful growth clustering from roughly ten sets per muscle per week.",
  },
  schoenfeld2016freq: {
    cite: "Schoenfeld BJ, Ogborn D, Krieger JW. Effects of resistance training frequency on measures of muscle hypertrophy: a systematic review and meta-analysis. Sports Med. 2016;46(11):1689-1697.",
    url: "https://doi.org/10.1007/s40279-016-0543-8",
    note: "An earlier analysis that favoured training each major muscle at least twice a week. Later evidence, summarised in the ACSM position stand below, finds frequency makes little difference to growth once weekly volume is equal, so weekly sets are the dose.",
  },
  acsm2026: {
    cite: "Currier BS, D'Souza AC, Fiatarone Singh MA, et al. American College of Sports Medicine Position Stand. Resistance training prescription for muscle function, hypertrophy, and physical performance in healthy adults: an overview of reviews. Med Sci Sports Exerc. 2026;58(4):851-872.",
    url: "https://doi.org/10.1249/MSS.0000000000003897",
    note: "An overview of 137 systematic reviews. Muscle size rises with weekly sets, from at least ten per muscle group and levelling off around eighteen to twenty, and does not depend on frequency once weekly volume is equal. Strength benefits from training at least twice a week. One set beats none, and two beat one.",
  },
  israetel: {
    cite: "Israetel M, Hoffmann J, Smith CW. Scientific Principles of Hypertrophy Training. Renaissance Periodization, 2021.",
    url: null,
    note: "The MEV/MAV/MRV vocabulary and the per-muscle starting landmarks. Practitioner-derived, not a controlled trial — treated here as a well-reasoned starting point, not a measurement.",
  },
};

// Display order for reports — landmark muscles first (in table order), then any
// tracked-but-untargeted muscle (e.g. Forearms) so nothing silently vanishes.
export const AUDIT_MUSCLE_ORDER = [
  ...Object.keys(VOLUME_TARGETS),
  ...Object.values(MUSCLES).filter((m) => !(m in VOLUME_TARGETS)),
];

const round1 = (n) => Math.round(n * 10) / 10;

// Pull every (exercise, sets) pair out of a block. Main blocks carry `ex`;
// supersets/finishers carry `exA` + `exB`. Each earns the block's set count.
function blockExercises(block) {
  const sets = block?.sets || 0;
  const out = [];
  for (const key of ["ex", "exA", "exB"]) {
    if (block?.[key]) out.push({ ex: block[key], sets });
  }
  return out;
}

/**
 * Weekly weighted-set volume per (granular) muscle for a programme.
 *
 * @param {Array} [sessions]  Programme sessions (defaults to the live SESSIONS).
 *                            One pass = one training week (A + B + C).
 * @param {{focus?:string, config?:object, mainLifts?:object}} [opts]
 *   focus  — Forged | Strong | Sculpt. Applies the focus's programming rules
 *            via applyFocusToSessions before counting, so the audit reflects
 *            what the user actually does (Strong runs three supersets as single lifts; Sculpt
 *            bumps aligned slots), not the static template.
 *   config — programmeBlock.config (per-slot active exercise). Needed by
 *            Sculpt to decide which slots are "aligned" and get the +set bump.
 *            Ignored by Forged and Strong.
 *   mainLifts — the user's chosen anchor movements. Applied BEFORE focus, in
 *            the same order the session pipeline uses, because the choice
 *            changes which muscles the anchor credits: Weighted Dips over
 *            Bench moves chest and triceps. Counting the template's mains for
 *            a user who picked otherwise audits a week nobody trains.
 * @returns {Record<string, number>}  muscle → weighted sets/week (1dp).
 */
export function computeWeeklyVolume(
  sessions = SESSIONS,
  { focus = DEFAULT_FOCUS, config = {}, mainLifts = {} } = {},
) {
  const chosen = applyMainLiftsToSessions(sessions, mainLifts);
  const adjusted = applyFocusToSessions(chosen, focus, config, mainLifts);
  /** @type {Record<string, number>} */
  const totals = {};
  for (const session of adjusted || []) {
    for (const block of session?.blocks || []) {
      for (const { ex, sets } of blockExercises(block)) {
        if (!sets) continue;
        const contrib = distributeAcrossMuscles(ex.name, sets, ex.muscle);
        for (const [muscle, value] of Object.entries(contrib)) {
          totals[muscle] = (totals[muscle] || 0) + value;
        }
      }
    }
  }
  for (const m of Object.keys(totals)) totals[m] = round1(totals[m]);
  return totals;
}

// Volume-band classification against a single muscle's landmarks.
//   under_mev — below the planned floor: still counts, builds more slowly (raise it)
//   productive — MEV..MAV: the target, where each set buys the most growth
//   high       — MAV..MRV: still grows, but each extra set buys less and costs
//                more recovery
//   over_mrv  — above MRV: extra sets add little and cost recovery (trim it)
//   untargeted — no landmark for this muscle
export function classifyVolume(sets, target) {
  if (!target) return "untargeted";
  if (sets < target.mev) return "under_mev";
  if (sets < target.mav) return "productive";
  if (sets <= target.mrv) return "high";
  return "over_mrv";
}

/**
 * Full audit: per-muscle volume + landmark + band, plus a flags list of the
 * actionable extremes (under MEV / over MRV).
 *
 * @param {Array} [sessions]
 * @param {Object} [opts]
 * @param {Object} [opts.targets]         Muscle landmark overrides
 * @param {string} [opts.focus]           "Forged" | "Strong" | "Sculpt"
 * @param {Object} [opts.config]          Per-slot active exercise
 * @param {Object} [opts.mainLifts]       Chosen anchor movements
 * @returns {{ perMuscle: Record<string,{sets:number,target:any,status:string}>,
 *             flags: Array<{muscle:string,status:string,sets:number,target:any}> }}
 */
export function auditVolume(
  sessions = SESSIONS,
  { targets = VOLUME_TARGETS, focus = DEFAULT_FOCUS, config = {}, mainLifts = {} } = {},
) {
  const volume = computeWeeklyVolume(sessions, { focus, config, mainLifts });
  const muscles = [
    ...AUDIT_MUSCLE_ORDER,
    ...Object.keys(volume).filter((m) => !AUDIT_MUSCLE_ORDER.includes(m)),
  ];

  /** @type {Record<string, { sets: number, target: any, status: string }>} */
  const perMuscle = {};
  for (const muscle of muscles) {
    const sets = round1(volume[muscle] || 0);
    const target = targets[muscle] || null;
    perMuscle[muscle] = { sets, target, status: classifyVolume(sets, target) };
  }

  const flags = Object.entries(perMuscle)
    .filter(([, r]) => r.status === "under_mev" || r.status === "over_mrv")
    .map(([muscle, r]) => ({ muscle, status: r.status, sets: r.sets, target: r.target }));

  return { perMuscle, flags };
}

// ─── Live training audit (from logged history) ──────────────────────────────
// Audit the user's ACTUAL recent training, not just the static programme. Same
// MEV/MAV/MRV vocabulary as auditVolume above — but the input is logged
// history sessions, and sets are averaged across the trailing window so a
// "weekly" volume is honest regardless of which days the user trained.
//
// Aggregation: non-empty sets are counted, and exercise anatomy distributes
// the set count across primary + secondary muscles (distributeAcrossMuscles).
// We keep the GRANULAR muscle vocabulary
// (not display-bucketed) so MEV/MAV/MRV per delt head and per-arm-muscle
// stays honest.
//
// Returns the same shape as auditVolume PLUS metadata the UI needs to decide
// whether to surface the card at all (a 3-day-old user with 1 session
// shouldn't get a wall of "under MEV" warnings).
//
// @param {Array} [history]  Session log records (newest-first or any order).
// @param {{weeks?:number, targets?:typeof VOLUME_TARGETS, now?:Date}} [opts]
// @returns {{
//   perMuscle: Record<string,{sets:number,target:object|null,status:string}>,
//   flags:     Array<{muscle:string,status:string,sets:number,target:object|null}>,
//   weeksAnalysed: number,
//   sessionsAnalysed: number,
// }}
export function auditHistoryVolume(
  history = [],
  { weeks = 2, targets = VOLUME_TARGETS, now = new Date() } = {},
) {
  // RECENCY-AWARE. Trailing `weeks`-week window, default 2 (down from 4 — a
  // 4-week average was too smoothing: one skipped week barely moved it, so a
  // real fall-off still read as "compliant"). MEV/MAV/MRV are "are you training
  // enough RIGHT NOW" landmarks, not a monthly average, so a shorter window is
  // the honest read: with weeks=2, a fully-skipped recent week halves the
  // per-week figure and registers instead of being averaged away.
  //
  // We divide by the window SPAN (not weeks-observed) so a skipped week counts
  // as zero rather than being ignored. When the window is empty we return
  // `away: true` so the UI can state Forge's philosophy — consistency over time
  // compounds; a lighter stretch is not failure — instead of a wall of
  // under-MEV alarms. Rolling (not week-aligned) by design: a session logged
  // today still counts, so "I trained this morning" is never shown as "away".
  // ISO strings compare lexicographically, so the window is a plain string
  // compare — no Date parse of rec.date (which was `new Date("YYYY-MM-DD")`,
  // a UTC-midnight parse that excluded the boundary day west of Greenwich).
  const oldest = addDaysIso(now, -weeks * 7);

  const inWindow = (history || []).filter((rec) => rec?.date >= oldest);

  const totals = {};
  for (const session of inWindow) {
    for (const block of session.blocks || []) {
      for (const ex of block.exercises || []) {
        const setsCount = (ex.sets || []).filter(isCountedSet).length;
        if (setsCount === 0) continue;
        const contrib = distributeAcrossMuscles(ex.name, setsCount, ex.muscle);
        for (const [muscle, value] of Object.entries(contrib)) {
          totals[muscle] = (totals[muscle] || 0) + value;
        }
      }
    }
  }

  const perMuscle = {};
  const muscles = [
    ...AUDIT_MUSCLE_ORDER,
    ...Object.keys(totals).filter((m) => !AUDIT_MUSCLE_ORDER.includes(m)),
  ];
  for (const muscle of muscles) {
    const sets = round1((totals[muscle] || 0) / weeks);
    const target = targets[muscle] || null;
    perMuscle[muscle] = { sets, target, status: classifyVolume(sets, target) };
  }

  const flags = Object.entries(perMuscle)
    .filter(([, r]) => r.status === "under_mev" || r.status === "over_mrv")
    .map(([muscle, r]) => ({ muscle, status: r.status, sets: r.sets, target: r.target }));

  return {
    perMuscle,
    flags,
    weeksAnalysed: weeks,
    sessionsAnalysed: inWindow.length,
    away: inWindow.length === 0,
  };
}
