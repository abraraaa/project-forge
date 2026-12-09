// @ts-check
// SPDX-License-Identifier: LicenseRef-PolyForm-Strict-1.0.0
// Copyright (c) 2024-2026 abraraaa. Verification-only licence; no reuse. See LICENSE, NOTICE.
// lib/progression.js
// ─────────────────────────────────────────────────────────────────────────────
// The progression engine.
//
// Single entry point: computeNextPrescription(...)
// Pure function — no React, no I/O. Takes session history + lift state +
// optional context, returns the next prescription for that lift.
//
// ─── Type definitions (JSDoc — IDE-only, no runtime cost) ────────────────────

/**
 * Static metadata about a single lift.
 * @typedef {Object} LiftProfile
 * @property {string} primaryMuscle       Used for cold-start anchor lookup
 * @property {"power"|"lower_compound"|"upper_compound"|"accessory"|"isolation"} category
 * @property {boolean} progressesByLoad   False for BW-only lifts (rep progression instead)
 * @property {number} step                kg increment when ADDing weight
 */

/**
 * Per-profile, per-lift training state.
 * @typedef {Object} LiftState
 * @property {number|null} currentWeight  What was last loaded
 * @property {{ reps: number, sets: number, baseReps?: number, bwClimb?: boolean, bwBase?: number, timed?: boolean }} currentRepRange
 *   baseReps: the programme's target, kept across a rep climb. bwClimb marks a
 *   range written by the bodyweight rep climb (see bodyweightRepStep). bwBase:
 *   that climb's base, kept by a loaded range so a belted session does not
 *   reset the unloaded ceiling. timed: the lift's target is a hold in seconds.
 * @property {number|null} bestE1RM       Highest estimated 1RM seen
 * @property {number} consecutiveHolds    Drives stall detection
 * @property {number} consecutiveAdds     Drives the double rung
 * @property {number} consecutiveLightMisses  One-set misses in a row; the third drops the lift
 * @property {"mild"|"stall"|"deep_stall"|null} stallSignal
 * @property {number} sessionsCount       Used for confidence calibration
 * @property {number} [inRecoveryUntil]   Phase 3 — recovery sessions remaining
 * @property {Array<Object>} history      Last 12 prescription decisions
 */

/**
 * What the engine returns for next session.
 * @typedef {Object} Prescription
 * @property {number|null} weight         kg, or null for BW-progression lifts
 * @property {number|string} reps         Target reps; "X/leg" for unilateral
 * @property {number} sets
 * @property {number} rir                 Target RIR
 * @property {"COLD_START"|"ADD"|"HOLD"|"DROP_5"|"DROP_10"|"DELOAD"|"RECOVERY"} decision
 * @property {string[]} rationale         Human-readable trail of reasoning steps
 * @property {string} [decisionReason]    Why the load moved (e.g. "missed_light").
 *   On loaded progressions it mirrors the `decision_reason=` rationale entry,
 *   which stays because rationale is persisted into lift history. The
 *   bodyweight branches set it for a hold that is not a stall
 *   (BW_SUCCESS_HOLDS).
 * @property {"low"|"moderate"|"high"} confidence
 * @property {boolean} repRangeChanged    True when the rep target the session shows should change
 * @property {{ reps: number, sets: number, baseReps: number, bwClimb?: boolean, bwBase?: number, timed?: boolean }} [repRange]
 *   The range for the caller to persist.
 */

/**
 * Optional context for computeNextPrescription.
 * @typedef {Object} ComputeContext
 * @property {string} [readiness]         Current session readiness
 * @property {number} [currentWeight]     Fallback weight if no history
 * @property {string} [loadType]          Implement the load sits on, when the
 *                                        caller knows it (cold start has no
 *                                        record to read it from)
 * @property {boolean} [pureBodyweight]  The lift is loadType "bodyweight":
 *                                        progress reps only, never kg
 * @property {boolean} [timed]           The programme's target for the lift is
 *                                        a hold in seconds ("20s")
 */

// The decision rules are DEFINED by evaluatePerformance / decideMovement /
// applyMovement below and pinned by tests/progression.test.js. Read those —
// a prose restatement here would only drift from them.
//
// INVARIANTS — each of these has cost us a real defect:
//   · A HOLD must hold. Never round or otherwise adjust the load on a HOLD;
//     return the performed weight unchanged.
//   · Rounding increments come from STEP_SIZES — the same source as the step
//     itself. Never hard-code a second grid. The result is then snapped to the
//     IMPLEMENT'S grid (snapToImplement, shared with the drum): category steps
//     are barbell-shaped, and 1.25kg on a dumbbell prescribes a weight that
//     does not exist.
//   · Fatigue may only downgrade a decision, never upgrade one.
//   · Recovery state must survive a session being applied; rebuilding lift
//     state from scratch silently collapses the recovery window to one.
// ─────────────────────────────────────────────────────────────────────────────

import { getLiftProfile, getLoadType, STEP_SIZES, ADD_THRESHOLD_RIR, coldStartFromAnchor, snapToImplement, nextRung, isBodyweightMovement, parseTimedReps, weightStepForLoadType } from "./lift-translations.js";
import { parseLocalDate, localDateStr, todayLocalIso, addDaysIso, mondayIndex } from "./dates.js";
import { weeklyRhythm } from "./analytics.js";
import { isCountedSet } from "./counted-set.js";

// ─── Constants ────────────────────────────────────────────────────────────────
const DEFAULT_REPS = 5;
const DEFAULT_SETS = 3;
const DEFAULT_RIR  = 2;

// ─── Numeric reps parser (mirrors storage.js) ─────────────────────────────────
function parseReps(reps) {
  if (typeof reps === "number") return reps;
  if (typeof reps === "string") {
    const m = reps.match(/^(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }
  return 0;
}

// Round to plate increment based on category
function roundToCategoryIncrement(weight, category) {
  if (weight === null || weight === undefined) return weight;
  const increment = (
    category === "accessory_arm" ||
    category === "accessory_isolation"
  ) ? 0.5 : 1.25;
  return Math.round(weight / increment) * increment;
}

// ─── Find the most recent session of a given lift in history ──────────────────
// Iterates v2-shape session history (newest last by ID sort) and returns the
// most recent session containing the lift, plus the exercise object within it.
//
// Skips sessions where readiness === "cooked" by default: a cooked session is
// not evidence, so a lookback (a backfilled record, a trainer's view) reads
// past it to the last counted session.
//
// ALWAYS skips travel sessions, with no opt-in (lib/travel.js). This is the
// funnel every load prescription reads through, and a travel record is not
// evidence about load: it is the same session trained with bodyweight in a
// hotel room. The danger is specific — travel keeps the NAME of any movement
// that already travels (Bulgarian Split Squat, Pull-Up), so without this the
// engine would read a bodyweight set logged at null weight as the newest
// evidence for a loaded lift and prescribe down from it. A user who trained
// honestly on holiday would come home to a wrecked prescription.
export function findMostRecentLiftSession(history, liftName, { includeCooked = false } = {}) {
  if (!history || !history.length) return null;

  // Iterate newest-first
  for (let i = history.length - 1; i >= 0; i--) {
    const rec = history[i];
    if (rec?.travel === true) continue;
    if (!includeCooked && rec.readiness === "cooked") continue;

    for (const block of rec.blocks || []) {
      for (const ex of block.exercises || []) {
        if (ex.name === liftName) {
          return { session: rec, exercise: ex, blockType: block.type };
        }
      }
    }
  }
  return null;
}

// ─── Evaluate a session's performance against its prescribed target ──────────
// Returns one of:
//   "PERFORMED_FULL"    — hit all prescribed reps across all prescribed sets
//   "PERFORMED_PARTIAL" — hit reps on every LOGGED set, but logged fewer sets
//                         than prescribed (ran out of time ≠ failed)
//   "MISSED_LIGHT"      — missed reps on one set only
//   "MISSED_MODERATE"   — missed across multiple sets, ≤ 30% shortfall
//   "MISSED_HEAVY"      — > 30% shortfall (badly missed session)
//
// Considers `prescribed` if present on the exercise; falls back to per-set
// rep targets derived from the first set if not.
//
// WARNING: unlogged sets are ABSENT EVIDENCE, never zero-rep failures. Only
// logged sets enter the shortfall maths. Counting a skipped set as 0 reps
// made "logged 1 of 3 sets" read as a >30% shortfall → DROP_10, punishing a
// cut-short session as a badly failed one. A partial session with clean
// logged sets holds (no ADD off partial evidence, no DROP either); a partial
// whose logged sets genuinely missed still evaluates those misses.
// ─── Reach sets — the Fresh-day nudge ────────────────────────────────────────
// A "reach" is a set the user chose to take BEYOND the prescription on a day
// they declared Fresh: either an extra set, or the final prescribed set flipped
// heavier on the drum. Upside-only by contract, in all three directions:
//
//   never a miss — a reach contributes no shortfall, so reaching and falling
//                  short can NEVER deload you. This is the load-bearing half:
//                  an EXTRA set sits outside `evaluableSets` and is ignored for
//                  free, but a RAMPED final set sits inside the evaluated
//                  window, where a good-day reach would otherwise read as a
//                  failed session and cost the user 5%.
//   earned only  — a reach raises the working weight only if it met the
//                  prescribed reps at the heavier load. Heavier-for-fewer is a
//                  fine set, but it is not evidence you can hold the
//                  prescription there next week, and the engine's weight is a
//                  prescription, not a personal best.
//   still honest — a reach's RIR still counts (topSetRir), so grinding one out
//                  holds at the new weight rather than stacking another step.
const isReach = (s) => s?.reach === true;
// A set counts toward the working weight unless it is a reach that missed.
const isEarned = (s, target) => !isReach(s) || (!!target && parseReps(s?.reps) >= target);

// The per-set rep target, derived the one way: explicit prescription if the
// exercise carries one, else the first set's reps as the implied target.
function targetRepsFor(exercise, sets) {
  if (exercise?.prescribed?.reps) return parseReps(exercise.prescribed.reps);
  return parseReps(sets?.[0]?.reps);
}

function evaluatePerformance(exercise) {
  const sets = (exercise.sets || []).filter(s => s.reps !== null && s.reps !== undefined);
  if (sets.length === 0) return "PERFORMED_FULL"; // No data — neutral

  // Determine target reps per set
  let targetSets = sets.length;
  let targetReps;
  if (exercise.prescribed && exercise.prescribed.reps) {
    targetReps = parseReps(exercise.prescribed.reps);
    if (exercise.prescribed.sets) targetSets = exercise.prescribed.sets;
  } else {
    // No prescribed — use the first set's reps as the implied target
    targetReps = parseReps(sets[0].reps);
  }
  if (!targetReps || targetReps === 0) return "PERFORMED_FULL";

  // Only logged sets are evaluable — see the warning above.
  const evaluableSets = Math.min(targetSets, sets.length);
  const partial = sets.length < targetSets;

  // Count missed-rep sets and total shortfall across the logged sets
  let missedSetCount = 0;
  let totalShortfall = 0;
  const totalTargetReps = evaluableSets * targetReps;

  for (let i = 0; i < evaluableSets; i++) {
    // A reach is never a miss. It stays in `evaluableSets` so the partial
    // check still sees a complete session — the user did every set, one of
    // them just weighed more than we asked for.
    if (isReach(sets[i])) continue;
    const performed = parseReps(sets[i].reps);
    const shortfall = Math.max(0, targetReps - performed);
    if (shortfall > 0) missedSetCount += 1;
    totalShortfall += shortfall;
  }

  if (missedSetCount === 0) return partial ? "PERFORMED_PARTIAL" : "PERFORMED_FULL";
  if (missedSetCount === 1 && totalShortfall <= Math.ceil(targetReps * 0.4)) {
    return "MISSED_LIGHT"; // One set short by a small amount
  }
  const shortfallRatio = totalShortfall / totalTargetReps;
  if (shortfallRatio > 0.30) return "MISSED_HEAVY";
  return "MISSED_MODERATE";
}

// ─── What kind of shortfall a session holds ──────────────────────────────────
// A short set is not always a failed one. The lifter spins the drum to what
// they did, so a set ended early by choice logs the same way as a set that
// ran out. RIR tells them apart:
//
//   voluntary  — every short set was stopped with RIR at or above the lift's
//                ADD threshold: reps left, the lifter chose to stop. That is a
//                preference, not a capacity signal, so it never cuts the load.
//   final_set  — only the last prescribed set came up short, by a light
//                margin: the ordinary fatigue of fixed-load sets. It stays a
//                light miss (the third in a row still drops 5%) but it is not
//                a stall.
//
// Anything else is a capacity miss and takes the existing load path.
// Reach sets are never short (see the reach contract above).

// Logged sets with reps, in order: the evaluable window of a session.
function loggedRepSets(exercise) {
  return (exercise?.sets || []).filter(s => s.reps !== null && s.reps !== undefined);
}

// Sets the prescription asked for; the logged count when it says nothing.
function prescribedSetCount(exercise, sets) {
  return exercise?.prescribed?.sets || sets.length;
}

/**
 * True when the only short set is the LAST prescribed one, short by a light
 * margin (the MISSED_LIGHT bound), with every earlier set on target.
 * @param {any} exercise  a logged exercise ({ prescribed?, sets })
 * @returns {boolean}
 */
export function isFinalSetMiss(exercise) {
  const sets = loggedRepSets(exercise);
  const target = targetRepsFor(exercise, sets);
  const n = prescribedSetCount(exercise, sets);
  if (!target || n < 2 || sets.length < n) return false;
  const last = sets[n - 1];
  if (isReach(last)) return false;
  const short = target - parseReps(last.reps);
  if (!(short > 0) || short > Math.ceil(target * 0.4)) return false;
  return sets.slice(0, n - 1).every(s => isReach(s) || parseReps(s.reps) >= target);
}

/**
 * Every short set in the evaluable window was stopped with reps in reserve
 * at or above the ADD threshold. False when nothing is short, or when any
 * short set has no RIR (no evidence it was a choice).
 * @param {any} exercise
 * @param {number} addThresholdRir
 * @returns {boolean}
 */
export function isVoluntaryShortfall(exercise, addThresholdRir) {
  const sets = loggedRepSets(exercise);
  const target = targetRepsFor(exercise, sets);
  if (!target) return false;
  const window = sets.slice(0, Math.min(prescribedSetCount(exercise, sets), sets.length));
  const short = window.filter(s => !isReach(s) && parseReps(s.reps) < target);
  if (short.length === 0) return false;
  return short.every(s => typeof s.rir === "number" && s.rir >= addThresholdRir);
}

/** @returns {"voluntary"|"final_set"|null} */
function shortfallKind(exercise, addThresholdRir) {
  if (isVoluntaryShortfall(exercise, addThresholdRir)) return "voluntary";
  if (isFinalSetMiss(exercise)) return "final_set";
  return null;
}

// ─── Get the top-set RIR for a session's exercise ─────────────────────────────
// Returns the lowest RIR seen across the exercise's sets (the "hardest" set).
// Lower RIR = closer to limit. We use this rather than average because the top
// set is the most diagnostic of progression readiness.
function topSetRir(exercise) {
  const sets = (exercise.sets || []).filter(s => s.rir !== null && s.rir !== undefined);
  if (sets.length === 0) return null;
  return Math.min(...sets.map(s => s.rir));
}

// ─── Get the top-set effective load ──────────────────────────────────────────
// Returns the heaviest set's effectiveLoad if available (reflects true systemic
// load including bodyweight for non-external lifts).
//
// CRITICAL: fallbackWeight is used ONLY when the exercise has no performable
// loads (no sets, or all-zero bodyweight sets). It must NOT be max-blended
// with actual performed loads — doing so makes a stale liftState.currentWeight
// override the user's just-performed lighter top set, so the engine reasons
// from a phantom basis. That bug surfaced as "I logged 100kg max-effort
// after dropping the bar weight in-session, but next session jumped to 110kg"
// when liftState.currentWeight was still seeded from the old hardcoded
// SESSIONS default.
export function topSetWeight(exercise, fallbackWeight, loadType = null) {
  const sets = exercise.sets || [];
  if (sets.length === 0) return fallbackWeight;
  // A reach set only counts toward the working weight if it MET the target at
  // the heavier load — see the reach contract above. Heavier-for-fewer would
  // otherwise silently become next session's prescription.
  const target = targetRepsFor(exercise, sets);
  const earned = (s) => isEarned(s, target);
  // A bodyweight movement's effectiveLoad INCLUDES bodyweight, so prescribing
  // from it hands back ~83kg of "added weight" on a plain pull-up. The engine
  // reasons in effectiveLoad for est1rm and volume — right, the systemic load
  // really is BW+added — but what it PRESCRIBES has to be in the units the
  // user enters, which here is the added load alone.
  const addedOnly = isBodyweightMovement(loadType);
  // Assisted: the kg is help, so the top set is the LEAST assistance among
  // earned sets, and 0 (no help) is a value. No earned set with a kg falls
  // back to the stored assistance: a null here reads as 0 help downstream.
  if (loadType === "assisted_bodyweight") {
    const help = sets.filter(earned).map((s) => s.weight).filter((w) => typeof w === "number" && Number.isFinite(w) && w >= 0);
    return help.length === 0 ? fallbackWeight : Math.min(...help);
  }
  const loads = sets
    .filter(earned)
    .map(s => (addedOnly ? (s.weight ?? 0) : (s.effectiveLoad ?? s.weight ?? 0)))
    .filter(l => l > 0);
  if (loads.length === 0) return addedOnly ? null : fallbackWeight;
  return Math.max(...loads);
}

// ─── Decide ADD / HOLD / DROP based on performance + RIR ─────────────────────
/**
 * @returns {{ decision: "ADD"|"HOLD"|"DROP_5"|"DROP_10", reason: string }}
 */
function decideMovement(performance, rir, addThresholdRir, shortfall = null) {
  // A shortfall the lifter chose (reps left in the tank) holds the load: the
  // set ended early by choice, so it says nothing about the weight. It feeds
  // the rep-target adoption streak instead (overrideStreakStep).
  const missed = performance === "MISSED_LIGHT" || performance === "MISSED_MODERATE" || performance === "MISSED_HEAVY";
  if (missed && shortfall === "voluntary") {
    return { decision: "HOLD", reason: "voluntary_shortfall" };
  }
  // Last set short, the rest on target: a light miss by another name, so the
  // UI can say so. Still counts toward light-miss escalation; not a stall.
  if (performance === "MISSED_LIGHT" && shortfall === "final_set") {
    return { decision: "HOLD", reason: "final_set_miss" };
  }

  // Performance gate: ADD requires hitting prescribed reps
  if (performance === "PERFORMED_FULL") {
    if (rir === null) {
      // No RIR signal — be conservative, hold
      return { decision: "HOLD", reason: "no_rir_signal" };
    }
    if (rir >= addThresholdRir) {
      return { decision: "ADD", reason: "performed_full_with_rir" };
    }
    if (rir === 0) {
      // True grinder — held but at absolute limit
      return { decision: "HOLD", reason: "performed_full_rir0_grinder" };
    }
    if (rir === 1) {
      return { decision: "HOLD", reason: "performed_full_rir1_close_to_limit" };
    }
    // RIR is between 1 and the addThreshold — sub-threshold for this category
    return { decision: "HOLD", reason: "performed_full_subthreshold_rir" };
  }

  if (performance === "PERFORMED_PARTIAL") {
    // Clean sets but a cut-short session — no ADD off partial evidence,
    // and certainly no DROP for sets that were never attempted.
    return { decision: "HOLD", reason: "partial_session" };
  }

  if (performance === "MISSED_LIGHT") {
    return { decision: "HOLD", reason: "missed_light" };
  }
  if (performance === "MISSED_MODERATE") {
    return { decision: "DROP_5", reason: "missed_moderate" };
  }
  if (performance === "MISSED_HEAVY") {
    return { decision: "DROP_10", reason: "missed_heavy" };
  }

  // Unknown — be conservative
  return { decision: "HOLD", reason: "unknown_state" };
}

// ─── Apply movement to last weight, returning the next prescription ──────────
// Rounding applies ONLY to the percentage drops (deep audit 2026-07-26).
//
// Every decision used to be snapped to the plate grid, including HOLD — and
// the grid (1.25kg for everything except arms/isolation) does not divide every
// category's step. The results were silently wrong in both directions:
//
//   HOLD @ 18kg accessory_compound → 17.5   (a DROP on a hold)
//   HOLD @ 26kg upper_push         → 26.25  (an ADD on a hold)
//   ADD  @ 18kg accessory_compound → 18.75  (+0.75, not the intended +1.0)
//
// It also destroyed legitimate off-grid loads: a real 17.5kg dumbbell on a
// 1.0kg-step lift got rounded away from a weight the user physically owns.
//
// The reasoning now: HOLD needs no rounding because the user JUST LIFTED that
// weight — it is loadable by definition. ADD needs none because STEP_SIZES are
// already valid increments, so current+step lands on a loadable weight. Only
// DROP_5/DROP_10 produce arbitrary decimals (102.5 × 0.95 = 97.375), and those
// are exactly the cases that need snapping to something you can put on a bar.
// Rate of adaptation. A fixed category step is already ~5% of a light lift and
// ~1.8% of a heavy one, so the novice/veteran curve needs no detection. What is
// added here is a second rung for someone adding every session with reps still
// to spare, capped as a FRACTION of the load — two rungs is 5% of a 100kg squat
// but 12.5% of an 8kg curl.
const CLIMB_AFTER_ADDS = 3;      // consecutive ADDs before a second rung is offered
const CLIMB_RIR_MARGIN = 1;      // ...and only with this much RIR above threshold
export const MAX_JUMP_FRACTION = 0.10;  // no single jump may exceed this share of the load

// A plateau cannot be answered by a smaller step — one rung is the floor. Hold
// the load, add a rep, bank the weight when the higher target is met.
const REP_CLIMB_CEILING = 3;     // bodyweight climb: reps may rise this far above base, then stop
// Loaded climb: reps may rise this far above base. Reaching it at RPE 9.5 or
// easier banks one rung of weight and returns the reps to base.
const LOADED_REP_CLIMB_CEILING = 2;
// The loaded climb answers a stall where the target was met with a little in
// the tank: close to the limit, short of the ADD threshold, not to failure. A
// miss or a set to failure never raises the rep target.
const CLIMB_HOLDS = new Set(["performed_full_rir1_close_to_limit", "performed_full_subthreshold_rir"]);
// RIR 0.5 (RPE 9.5): the least reserve that still counts as a target met short
// of failure, for banking a climb at its ceiling. A session after one taken to
// failure gets no such pass: the weight waits for the ADD threshold.
const BANK_MIN_RIR = 0.5;
const FAILURE_REASON = "performed_full_rir0_grinder";
// Consecutive one-set misses before the lift drops 5% instead of holding.
const LIGHT_MISS_ESCALATION = 3;
// Reasons that count as a one-set miss. A final-set miss is one, named apart
// so the session can say it was a good set rather than a failed one.
const LIGHT_MISSES = new Set(["missed_light", "final_set_miss"]);
// Holds that are not a stall: they must not build consecutiveHolds (nor, for
// a chosen shortfall, the light-miss run). Left unchanged, not reset.
const NON_STALL_HOLDS = new Set(["final_set_miss", "voluntary_shortfall"]);

/** Rungs an ADD moves: 1, or 2 when the lifter is outrunning the step.
 * @returns {1|2} */
export function climbRungs({ consecutiveAdds = 0, rir = null, addThresholdRir = 2, step = 0, currentWeight = 0 }) {
  if (!(step > 0) || !(currentWeight > 0)) return 1;
  if (consecutiveAdds < CLIMB_AFTER_ADDS) return 1;
  // No RIR means no evidence the last add was comfortable.
  if (rir === null || rir < addThresholdRir + CLIMB_RIR_MARGIN) return 1;
  if (step * 2 > currentWeight * MAX_JUMP_FRACTION) return 1;
  return 2;
}

/** Rep target for a stalled loaded lift; never above base + LOADED_REP_CLIMB_CEILING.
 * The caller decides whether the session earned a climb (CLIMB_HOLDS).
 * @returns {{ reps: number, changed: boolean }} */
export function repClimb({ stallSignal = null, baseReps = 0, currentReps = 0 }) {
  const base = baseReps > 0 ? baseReps : currentReps;
  const now = currentReps > 0 ? currentReps : base;
  const stalled = stallSignal === "stall" || stallSignal === "deep_stall";
  if (!stalled || !(base > 0)) return { reps: now, changed: false };
  if (now >= base + LOADED_REP_CLIMB_CEILING) return { reps: now, changed: false };
  return { reps: now + 1, changed: true };
}

// A bodyweight hold with these reasons is a met target that cannot rise, not a
// stall: it must not build consecutiveHolds toward a deload offer. An assisted
// lift at 0 assistance is one.
const BW_SUCCESS_HOLDS = new Set(["bw_rep_ceiling", "bw_timed_hold", "assistance_at_zero"]);

/**
 * Next rep target for a lift progressing by reps (pure bodyweight, or a
 * bodyweight movement with no added load): one rep per full session at or
 * above the RIR threshold, up to REP_CLIMB_CEILING above base, then hold.
 * Timed targets ("20s") never climb, including after a drum override logs
 * them as whole seconds: the caller says so from the programme (`timedLift`),
 * and a range that saw a timed target remembers it. Load is never added —
 * that is the user's choice.
 *
 * Base comes from the last range this function wrote (`bwClimb`), the climb
 * base a loaded range kept (`bwBase`), or — for a lift that also takes a belt
 * (`loadedClimb`) — a loaded range's own base while its rep climb is under
 * way; each only while the session's target still sits inside that climb.
 * Otherwise the target itself is the base: a first climb, a cold start
 * (DEFAULT_REPS), or a target the user set outside the climb.
 * @param {{ timedLift?: boolean, loadedClimb?: boolean }} [opts]
 * @returns {{ target: number, reps: number, base: number, reason: string|null, timed: boolean }}
 */
function bodyweightRepStep(lastEx, liftState, performance, rir, addThresholdRir, opts = {}) {
  const { timedLift = false, loadedClimb = false } = opts;
  const target = targetRepsFor(lastEx, lastEx.sets) || DEFAULT_REPS;
  const prev = liftState?.currentRepRange;
  // A loaded range at reps === baseReps (no climb, or a cold start) says
  // nothing about where an unloaded climb starts; nor does one left on a
  // pure bodyweight lift from before it stopped progressing by load.
  const loadedBase = loadedClimb && prev?.reps > prev?.baseReps ? prev.baseReps : undefined;
  const kept = prev?.bwClimb === true ? prev.baseReps : (prev?.bwBase ?? loadedBase);
  const base = kept > 0 && target >= kept && target <= kept + REP_CLIMB_CEILING ? kept : target;
  const timed = timedLift ||
    parseTimedReps(lastEx.prescribed?.reps ?? lastEx.sets?.[0]?.reps) !== null ||
    prev?.timed === true;
  const easy = performance === "PERFORMED_FULL" && rir !== null && rir >= addThresholdRir;
  if (!easy) return { target, reps: target, base, reason: null, timed };
  if (timed) return { target, reps: target, base, reason: "bw_timed_hold", timed };
  if (target >= base + REP_CLIMB_CEILING) return { target, reps: target, base, reason: "bw_rep_ceiling", timed };
  return { target, reps: target + 1, base, reason: null, timed };
}

/** The prescription for a lift progressing by reps (see bodyweightRepStep).
 * @returns {Prescription} */
function bodyweightRepPrescription({ weight, lastEx, liftState, performance, rir, addThresholdRir, rationale, timedLift = false, loadedClimb = false }) {
  const step = bodyweightRepStep(lastEx, liftState, performance, rir, addThresholdRir, { timedLift, loadedClimb });
  if (step.reason) rationale.push(step.reason);
  const sets = lastEx.prescribed?.sets ?? DEFAULT_SETS;
  return {
    weight,
    reps: step.reps,
    sets,
    rir: DEFAULT_RIR,
    decision: step.reps > step.target ? "ADD" : "HOLD",
    ...(step.reason ? { decisionReason: step.reason } : {}),
    rationale,
    confidence: "moderate",
    // The session shows the logged target; a climb must reach it.
    repRangeChanged: step.reps !== step.target,
    repRange: { reps: step.reps, sets, baseReps: step.base, bwClimb: true, ...(step.timed ? { timed: true } : {}) },
  };
}

// The load lifted on the session's sets at this much assistance, or 0 when
// no set logged one.
function assistedLoadAt(exercise, assistance) {
  const set = (exercise?.sets || []).find((s) => (s.weight ?? 0) === (assistance ?? 0) && s.effectiveLoad > 0);
  return set?.effectiveLoad ?? 0;
}

function applyMovement(decision, currentWeight, category, profile, loadType = null, rungs = 1) {
  // Assisted: the kg is help, so progress takes it away. A move is whole
  // rungs of the implement grid (weightStepForLoadType, 1.25 kg): ADD takes
  // one off (two on the double rung), DROP_5 puts one back, DROP_10 two.
  // Never below 0; moving on to the unassisted lift is the lifter's swap.
  if (loadType === "assisted_bodyweight") {
    const moves = decision === "ADD" ? -(rungs === 2 ? 2 : 1)
      : decision === "DROP_5" ? 1
      : decision === "DROP_10" ? 2
      : 0;
    let kg = Math.max(0, currentWeight ?? 0);
    for (let i = 0; i < Math.abs(moves); i++) kg = nextRung(kg, loadType, Math.sign(moves));
    return kg;
  }
  const step = STEP_SIZES[category] ?? 0;
  // Category gives the SIZE of the move; the implement decides which weights
  // the move can land on. Snapped only where the engine actually moves the
  // load — a HOLD returns the performed weight untouched, always.
  const snap = (kg) => snapToImplement(kg, loadType);
  switch (decision) {
    case "ADD": {
      // An earned add moves at least one rung. A step finer than the grid
      // (0.5 kg on a 2.5 kg stack) snaps back to the same weight, or below an
      // off-grid one; the next rung up is the smallest real add.
      const added = snap(currentWeight + step * (rungs === 2 ? 2 : 1));
      return Math.max(0, step > 0 && added <= currentWeight ? nextRung(currentWeight, loadType, +1) : added);
    }
    case "DROP_5":
      return Math.max(0, snap(roundToCategoryIncrement(currentWeight * 0.95, category)));
    case "DROP_10":
      return Math.max(0, snap(roundToCategoryIncrement(currentWeight * 0.90, category)));
    case "HOLD":
    default:
      return Math.max(0, currentWeight);
  }
}

// ─── Public API: computeNextPrescription ──────────────────────────────────────
// Returns a prescription object describing what the user should do on this lift
// next session. Pure function — caller persists the result to TS.lifts[name].
//
/**
 * @param {Object} opts
 * @param {string} opts.liftName           Canonical exercise name
 * @param {Array} opts.history             Session history (v2-shaped, oldest first)
 * @param {LiftState|null} opts.liftState  TS.lifts[liftName], or null on cold start
 * @param {Object|null} opts.muscleAnchor  deriveMuscleAnchors(history)[muscle] (lib/lift-translations.js), for cold start
 * @param {ComputeContext} opts.context    { readiness?, currentWeight? }
 * @returns {Prescription}
 */
export function computeNextPrescription({
  liftName,
  history = [],
  liftState = null,
  muscleAnchor = null,
  context = {},
}) {
  const profile = getLiftProfile(liftName);
  const category = profile.category;
  const addThresholdRir = ADD_THRESHOLD_RIR[category] ?? DEFAULT_RIR;
  const rationale = [];

  // ─── Cold start ──────────────────────────────────────────────────────────
  // No prior history for this lift.
  const lastSession = findMostRecentLiftSession(history, liftName, { includeCooked: false });

  // Pure bodyweight lifts never progress by kg, whatever their profile says:
  // any added weight on them is the user's choice, not the engine's.
  const pureBodyweight = context.pureBodyweight === true;

  if (!lastSession || !liftState) {
    // BW-progression lifts get rep-based prescription, no weight
    if (!profile.progressesByLoad || pureBodyweight) {
      return {
        weight: null,
        reps: DEFAULT_REPS,
        sets: DEFAULT_SETS,
        rir: DEFAULT_RIR,
        decision: "COLD_START",
        rationale: ["bw_progression_no_weight"],
        confidence: "moderate",
        repRangeChanged: false,
      };
    }

    // Try anchor-based cold start. Not for a bodyweight-based movement (pure,
    // loaded or assisted): its weight is added kg, not an anchor-sized load.
    // Same rule as startWeightFor's anchor rung (lib/lift-translations.js),
    // which also takes only a start above zero: a light reference that rounds
    // the lift to 0 falls through to the caller's weight, as no anchor does.
    const coldEx = lastSession?.exercise;
    const coldLoadType = context.loadType
      ?? coldEx?.loadType
      ?? coldEx?.sets?.find((x) => x?.loadType)?.loadType
      ?? getLoadType({ name: liftName });
    const anchorWeight = isBodyweightMovement(coldLoadType) ? null : snapToImplement(
      coldStartFromAnchor(liftName, muscleAnchor),
      context.loadType ?? null,
    );
    if (anchorWeight !== null && anchorWeight > 0) {
      rationale.push("cold_start_from_anchor");
      rationale.push(`anchor_lift=${muscleAnchor?.bestE1RMLift || "unknown"}`);
      return {
        weight: anchorWeight,
        reps: DEFAULT_REPS,
        sets: DEFAULT_SETS,
        rir: DEFAULT_RIR,
        decision: "COLD_START",
        rationale,
        confidence: "moderate",
        repRangeChanged: false,
      };
    }

    // No anchor available — caller falls back to programme.js default
    rationale.push("cold_start_no_anchor");
    return {
      weight: context.currentWeight ?? null, // caller provides programme default
      reps: DEFAULT_REPS,
      sets: DEFAULT_SETS,
      rir: DEFAULT_RIR,
      decision: "COLD_START",
      rationale,
      confidence: "low",
      repRangeChanged: false,
    };
  }

  // ─── Standard path — we have history for this lift ───────────────────────
  const lastEx = lastSession.exercise;
  const loadType = context.loadType
    ?? lastEx?.loadType
    ?? lastEx?.sets?.find((x) => x?.loadType)?.loadType
    ?? null;
  const lastWeight = topSetWeight(lastEx, liftState.currentWeight, loadType);
  const performance = evaluatePerformance(lastEx);
  const rir = topSetRir(lastEx);

  rationale.push(`last_performance=${performance}`);
  if (rir !== null) rationale.push(`top_set_rir=${rir}`);

  // BW-progression lifts: no weight change, but we can suggest rep progression
  if (!profile.progressesByLoad || pureBodyweight || loadType === "bodyweight") {
    rationale.push("bw_rep_progression");
    return bodyweightRepPrescription({ weight: null, lastEx, liftState, performance, rir, addThresholdRir, rationale, timedLift: context.timed === true });
  }

  // A bodyweight movement carrying no added load progresses by REPS, whatever
  // its profile says. progressesByLoad is true for a pull-up because it CAN
  // take a belt, not because it always does — so the choice is made per
  // session, from whether load was actually used.
  // An assisted lift stays on the loaded path at 0: there 0 kg means no help
  // left to take away, and the lift holds (assistance_at_zero below).
  const assisted = loadType === "assisted_bodyweight";
  if (isBodyweightMovement(loadType) && !assisted && !(lastWeight > 0)) {
    rationale.push("bw_rep_progression_unloaded");
    // 0, not null: "no added load" is a value. A null left the stored
    // working weight alone, so a stale total (bodyweight) survived every
    // unloaded session and kept pre-filling as added load.
    return bodyweightRepPrescription({ weight: 0, lastEx, liftState, performance, rir, addThresholdRir, rationale, timedLift: context.timed === true, loadedClimb: true });
  }

  // Loaded progression
  let movement = decideMovement(performance, rir, addThresholdRir, shortfallKind(lastEx, addThresholdRir));
  // A single-set miss holds, and holds forever: the lift never drops, it just
  // racks up consecutiveHolds until the whole programme offers a deload for
  // one stubborn exercise. Three in a row on the same lift is a load problem
  // on that lift, and gets that lift's answer — 5% off, counters drained.
  if (
    LIGHT_MISSES.has(movement.reason) &&
    (liftState.consecutiveLightMisses ?? 0) >= LIGHT_MISS_ESCALATION - 1
  ) {
    movement = { decision: "DROP_5", reason: "missed_light_repeated" };
  }
  rationale.push(`decision_reason=${movement.reason}`);

  // The implement decides which weights exist. Category steps are barbell-
  // shaped (1.25kg is a micro-plate); a dumbbell rack cannot express .25 or
  // .75, and the drum's per_db step is whole kg so the fraction would persist
  // forever. Read it off the record we are reasoning from.
  // baseReps is remembered across a rep climb so there is something to return to.
  // A range from the bodyweight rep climb is not a loaded range: the loaded
  // path holds the session's own target. A target still inside that climb
  // keeps the climb's base, so an ADD banks back to it and the loaded rep
  // climb never starts a new climb above what the unloaded climb reached.
  const prevRange = liftState.currentRepRange?.bwClimb ? null : (liftState.currentRepRange || null);
  const programmeReps =
    parseReps(lastEx.prescribed?.reps) || parseReps(lastEx.sets?.[0]?.reps) || DEFAULT_REPS;
  const climbBase = liftState.currentRepRange?.bwClimb ? liftState.currentRepRange.baseReps : 0;
  const inClimb = climbBase > 0 && programmeReps >= climbBase && programmeReps <= climbBase + REP_CLIMB_CEILING;
  let baseReps = prevRange?.baseReps ?? (inClimb ? climbBase : programmeReps);
  let heldReps = prevRange?.reps ?? programmeReps;
  // The user set their own target: the session carries the engine's target
  // (repsForSession), so a first set logged at a different count is the
  // user's choice. It becomes this lift's base — the engine climbs from it
  // and never snaps back to the programme's number.
  const userReps = targetRepsFor(lastEx, lastEx.sets);
  if (prevRange && userReps > 0 && userReps !== heldReps) {
    baseReps = userReps;
    heldReps = userReps;
    rationale.push("user_rep_target");
  }

  // A met target with a little in the tank (RPE 9.5 or easier) moves the
  // weight short of the ADD threshold in one case: a climbed target at its
  // ceiling.
  const metShortOfFailure = movement.decision === "HOLD" && CLIMB_HOLDS.has(movement.reason) &&
    rir !== null && rir >= BANK_MIN_RIR;
  /** @param {string} reason */
  const addFor = (reason) => {
    rationale[rationale.indexOf(`decision_reason=${movement.reason}`)] = `decision_reason=${reason}`;
    movement = { decision: "ADD", reason };
  };
  if (metShortOfFailure && heldReps >= baseReps + LOADED_REP_CLIMB_CEILING) addFor("performed_full_climb_ceiling");

  // No assistance left to take away: the lift holds at 0.
  if (assisted && movement.decision === "ADD" && !(lastWeight > 0)) {
    rationale[rationale.indexOf(`decision_reason=${movement.reason}`)] = "decision_reason=assistance_at_zero";
    rationale.push("assistance_at_zero");
    movement = { decision: "HOLD", reason: "assistance_at_zero" };
  }

  let repsOut = heldReps;
  let repRangeChanged = false;
  let rungs = 1;

  if (movement.decision === "ADD") {
    if (heldReps > baseReps) {
      // Raised target met: bank it as weight, reps back to base, single rung.
      repsOut = baseReps;
      repRangeChanged = true;
      rationale.push("rep_climb_banked");
    } else {
      // Assisted: a rung is the implement grid, and the jump cap is measured
      // against the load lifted (bodyweight minus assistance), not the help.
      // No effective load logged (bodyweight unknown) means a single rung.
      rungs = climbRungs({
        consecutiveAdds: liftState.consecutiveAdds ?? 0,
        rir,
        addThresholdRir,
        step: assisted ? weightStepForLoadType(loadType) : (STEP_SIZES[category] ?? 0),
        currentWeight: assisted ? assistedLoadAt(lastEx, lastWeight) : (lastWeight ?? 0),
      });
      if (rungs === 2) rationale.push("climbing_double_rung");
    }
  } else if ((movement.decision === "DROP_5" || movement.decision === "DROP_10") && heldReps > baseReps) {
    // A drop answers the stall the climb was for: the reps go back to base.
    repsOut = baseReps;
    repRangeChanged = true;
    rationale.push("rep_climb_reset");
  } else if (movement.decision === "HOLD" && CLIMB_HOLDS.has(movement.reason) && category !== "power") {
    // A power lift stays at its low reps (Power Clean 4 x 3): it answers a
    // stall with load or a deload, never a climb into fatiguing sets.
    const climbed = repClimb({ stallSignal: liftState.stallSignal ?? null, baseReps, currentReps: heldReps });
    if (climbed.changed) {
      repsOut = climbed.reps;
      repRangeChanged = true;
      rationale.push(`rep_climb_to=${climbed.reps}`);
    }
  }

  const nextWeight = applyMovement(movement.decision, lastWeight, category, profile, loadType, rungs);

  // Confidence calibration
  /** @type {"low"|"moderate"|"high"} */
  let confidence = "moderate";
  if (liftState && (liftState.sessionsCount ?? 0) >= 4) confidence = "high";
  if (liftState && (liftState.sessionsCount ?? 0) <= 1) confidence = "low";
  if (rir === null) confidence = "low";

  const setsOut = prevRange?.sets ?? lastEx.prescribed?.sets ?? DEFAULT_SETS;
  // The unloaded climb's base survives a belted session, or the next unloaded
  // session would take its climbed target as a new base (see bodyweightRepStep).
  const priorRange = liftState.currentRepRange;
  const bwBase = priorRange?.bwClimb ? priorRange.baseReps : priorRange?.bwBase;

  return {
    weight: nextWeight,
    reps: repsOut,
    sets: setsOut,
    rir: lastEx.prescribed?.rir ?? DEFAULT_RIR,
    decision: movement.decision,
    decisionReason: movement.reason,
    rationale,
    confidence,
    repRangeChanged,
    // Persisted by updateLiftStateFromSession so the climb survives the session.
    repRange: { reps: repsOut, sets: setsOut, baseReps, ...(bwBase > 0 ? { bwBase } : {}) },
  };
}

// The movement reason is carried as `decisionReason`. It also rides in the
// rationale trail as `decision_reason=…` — that string is persisted into
// liftState.history and synced, so it stays — and the trail is the fallback
// for prescriptions built without the field (hand-built callers, fixtures).
function movementReasonOf(prescription) {
  if (typeof prescription?.decisionReason === "string") return prescription.decisionReason;
  const hit = (prescription?.rationale || []).find((r) => typeof r === "string" && r.startsWith("decision_reason="));
  return hit ? hit.slice("decision_reason=".length) : null;
}

// The movement reason of the lift's last session, from its history entry.
// Stored histories can hold a cooked day's entry (readiness_cooked); it
// decides nothing, so it is skipped.
function lastReasonOf(liftState) {
  const history = liftState?.history || [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const reason = movementReasonOf({ rationale: history[i]?.rationale });
    if (reason !== "readiness_cooked") return reason;
  }
  return null;
}

// ─── Helper: derive updated lift state from a freshly finalised session ──────
// Caller computes `prescription` via computeNextPrescription, then calls this
// to get the new TS.lifts[liftName] value to persist.
//
// Usage at session finalise:
//   const prescription = computeNextPrescription({...});
//   const newState = updateLiftStateFromSession(liftState, sessionRecord, exercise, prescription);
//   TS.updateLift(profile, liftName, newState);
// The sets that carry load evidence. A pure bodyweight lift's load is the
// body; an optional added load (a vest) is the user's choice, not evidence:
// it never sets an e1RM or feeds the regression signal.
function performedSets(exercise) {
  const sets = exercise.sets || [];
  const loadType = exercise.loadType ?? sets.find((s) => s?.loadType)?.loadType ?? null;
  return loadType === "bodyweight"
    ? []
    : sets.filter(s => s.weight !== null && s.weight !== undefined);
}

function bestByE1RM(list) {
  return list.reduce((best, s) => {
    if (!best) return s;
    return (s.est1rm || 0) > (best.est1rm || 0) ? s : best;
  }, null);
}

function emptyLiftState(category) {
  return {
    currentWeight: null,
    nextPrescribed: null,
    e1RM: null,
    e1RMDate: null,
    sessionsCount: 0,
    sessionsSinceLastPR: 0,
    progressionProfile: category,
    stallSignal: null,
    consecutiveHolds: 0,
    consecutiveLightMisses: 0,
    history: [],
    currentRepRange: null,
    repRangeHistory: [],
  };
}

// The session count and the e1RM record, advanced by one session.
function countSession(prevState, sessionRecord, topSet) {
  const sessionsCount = (prevState.sessionsCount ?? 0) + 1;
  let e1RM = prevState.e1RM;
  let e1RMDate = prevState.e1RMDate;
  let sessionsSinceLastPR = (prevState.sessionsSinceLastPR ?? 0) + 1;
  if (topSet && topSet.est1rm && (!e1RM || topSet.est1rm > e1RM)) {
    e1RM = topSet.est1rm;
    e1RMDate = sessionRecord.date;
    sessionsSinceLastPR = 0;
  }
  return { sessionsCount, e1RM, e1RMDate, sessionsSinceLastPR };
}

export function updateLiftStateFromSession(liftState, sessionRecord, exercise, prescription) {
  const profile = getLiftProfile(exercise.name);
  const sets = exercise.sets || [];
  const performed = performedSets(exercise);
  const topSet = bestByE1RM(performed);
  // The stored weight follows the earned top set: a missed reach is not it.
  const target = targetRepsFor(exercise, sets);
  const earnedTop = bestByE1RM(performed.filter((s) => isEarned(s, target)));

  const prevState = liftState || emptyLiftState(profile.category);

  const { sessionsCount, e1RM, e1RMDate, sessionsSinceLastPR } = countSession(prevState, sessionRecord, topSet);

  // Stall tracking — increment if HOLD, reset if ADD or DROP. A cooked
  // session never reaches here (recordCookedSession).
  // A bodyweight target met but capped (BW_SUCCESS_HOLDS) is not a stall.
  const reason = movementReasonOf(prescription);
  // A final-set miss or a chosen shortfall is not a stall either, but unlike
  // a met target it leaves the run where it was rather than clearing it.
  let consecutiveHolds = prevState.consecutiveHolds ?? 0;
  if (prescription.decision === "HOLD" && NON_STALL_HOLDS.has(reason)) {
    /* unchanged */
  } else if (prescription.decision === "HOLD" && !BW_SUCCESS_HOLDS.has(reason)) {
    consecutiveHolds += 1;
  } else {
    consecutiveHolds = 0;
  }

  // Anything other than an ADD ends the run; the double rung is re-earned.
  let consecutiveAdds = prevState.consecutiveAdds ?? 0;
  if (prescription.decision === "ADD") consecutiveAdds += 1;
  else consecutiveAdds = 0;

  // One-set misses in a row; any other outcome — including the drop the
  // third miss earns — ends the run.
  let consecutiveLightMisses = prevState.consecutiveLightMisses ?? 0;
  if (LIGHT_MISSES.has(reason)) consecutiveLightMisses += 1;
  else if (reason !== "voluntary_shortfall") consecutiveLightMisses = 0;

  // Compute stallSignal — input for Phase 3, dormant in v1
  let stallSignal = null;
  if (consecutiveHolds === 2)      stallSignal = "mild";
  else if (consecutiveHolds === 3) stallSignal = "stall";
  else if (consecutiveHolds >= 4)  stallSignal = "deep_stall";

  // History — capped at last 12 sessions
  const newHistoryEntry = {
    date: sessionRecord.date,
    weight: topSet?.weight ?? null,
    effectiveLoad: topSet?.effectiveLoad ?? null,
    reps: topSet?.reps ?? null,
    rir: topSet?.rir ?? null,
    est1rm: topSet?.est1rm ?? null,
    decision: prescription.decision,
    rationale: prescription.rationale,
  };
  const history = [...(prevState.history || []), newHistoryEntry].slice(-12);

  return {
    // Carry prior state forward FIRST (deep audit 2026-07-26). This function
    // rebuilds lift state from scratch, and TS.updateLift REPLACES the lift
    // object wholesale — so any field not enumerated below was destroyed on
    // every single session.
    //
    // That silently collapsed the documented 3-session post-deload recovery
    // to 1: completeDeload sets inRecoveryUntil = RECOVERY_SESSIONS_PER_LIFT
    // and preDeloadWeight, then the first recovery session came through here,
    // lost both, and decrementRecoveryCounter read undefined → 0 → recovery
    // over. computeRecoveryPrescription's session-2/3 branch and the
    // "recovery" mesocycle tagging were unreachable code in production.
    //
    // The spread is the CLASS fix rather than naming the two casualties:
    // every key below is explicitly recomputed and overrides its prior value,
    // so this only preserves state this function has no opinion about —
    // and the next field added to LiftState survives by default instead of
    // vanishing until someone notices.
    ...prevState,
    consecutiveAdds,
    consecutiveLightMisses,
    currentWeight: earnedTop?.weight ?? prevState.currentWeight,
    nextPrescribed: prescription.weight,
    e1RM,
    e1RMDate,
    sessionsCount,
    sessionsSinceLastPR,
    progressionProfile: profile.category,
    stallSignal,
    consecutiveHolds,
    history,
    // From the prescription, which is where a rep climb happens. Reading
    // `prevState.currentRepRange || …` pinned it to its first value forever.
    currentRepRange: prescription.repRange
      ?? prevState.currentRepRange
      ?? { reps: prescription.reps, sets: prescription.sets, baseReps: prescription.reps },
    repRangeHistory: prevState.repRangeHistory || [],
  };
}

// ─── A cooked session: history only ─────────────────────────────────────────
// A session rated cooked is not evidence. It counts as a session and records
// its e1RM; the working weight, rep range, counters, climb, the deload
// snapshot input and the regression window (liftState.history) carry forward
// unchanged. A lift with no working weight takes `seed`, the session's top
// set, as any first session does.
/**
 * @param {any} liftState  the lift's state before the session, or null
 * @param {any} sessionRecord
 * @param {any} exercise
 * @param {{ seed?: number|null }} [opts]
 */
export function recordCookedSession(liftState, sessionRecord, exercise, { seed = null } = {}) {
  const prevState = liftState || emptyLiftState(getLiftProfile(exercise.name).category);
  const counted = countSession(prevState, sessionRecord, bestByE1RM(performedSets(exercise)));
  const seeded = seed !== null && !Number.isFinite(prevState.currentWeight)
    ? { currentWeight: seed, nextPrescribed: seed }
    : {};
  return { ...prevState, ...counted, ...seeded };
}

/**
 * The top set a cooked session seeds a load-progressed lift from: the
 * heaviest set logged, failed or not (added kg on a belted lift), or null.
 * @param {any} exercise
 * @param {string|null} loadType
 * @returns {number|null}
 */
export function cookedSeedWeight(exercise, loadType) {
  const sets = exercise?.sets || [];
  const loads = sets
    .map((s) => (isBodyweightMovement(loadType) ? s?.weight : (s?.effectiveLoad ?? s?.weight)))
    .filter((l) => Number.isFinite(l) && l > 0);
  return loads.length ? Math.max(...loads) : null;
}

// ─── Adopting a repeated, chosen rep target ──────────────────────────────────
// The drum logs what the lifter did, and a session's deviation never changes
// the prescription by itself: one session is noise (about a rep a set, day to
// day). A lifter who keeps choosing fewer reps is telling us something else,
// so after ADOPT_AFTER_SESSIONS qualifying sessions of the same voluntary
// shortfall the engine adopts it as the lift's rep target.
//
//   counts   — the engine held for a voluntary shortfall (voluntary_shortfall)
//              and the FIRST set was short, within ±1 rep of the streak so far.
//   freezes  — cooked, deload, partial (sets left unlogged), a load other than
//              the prescribed one, a timed hold, or a record with no
//              prescription (old records): neither counts nor resets.
//   resets   — any other qualifying session: first set on target, a capacity
//              miss, any engine change to the prescription (ADD, DROP, a rep
//              climb), or a new target from elsewhere (trainer, adoption).
//
// Downward only: ADD, the double rung, the rep climb and the reach cover a
// lifter doing more. Weight deviations never adopt, with one exception: a
// cold-start seed is a guess, and the first logged session replaces it
// (lib/session-engine.js).
//
// Three is convention plus a noise model, not a measured threshold: the count
// Starting Strength and StrongLifts use before resetting a lift, and the one
// this engine already uses for stalls and repeated light misses. If a bad day
// that costs a rep hits a fraction p of sessions, three in a row by chance is
// p³ (under 3% for p ≤ 0.3). Set from the science note (README).
export const ADOPT_AFTER_SESSIONS = 3;
// Never adopt below this many reps.
export const ADOPT_MIN_REPS = 3;

/**
 * One session's step of the rep-adoption streak for a lift.
 * @param {any} liftState  the lift's state before this session
 * @param {any} exercise   the logged exercise ({ prescribed?, sets })
 * @param {Prescription} prescription  what the engine decided from it
 * @param {{ readiness?: string|null, timed?: boolean }} [opts]
 * @returns {{ frozen: boolean, overrideStreak: number, overrideFirstSets: number[], overrideTarget: number|null, adoptReps: number|null }}
 */
export function overrideStreakStep(liftState, exercise, prescription, { readiness = null, timed = false } = {}) {
  const prevCount = liftState?.overrideStreak ?? 0;
  const prevFirst = Array.isArray(liftState?.overrideFirstSets) ? liftState.overrideFirstSets : [];
  const prevTarget = liftState?.overrideTarget ?? null;
  const frozen = { frozen: true, overrideStreak: prevCount, overrideFirstSets: prevFirst, overrideTarget: prevTarget, adoptReps: null };
  const reset = { frozen: false, overrideStreak: 0, overrideFirstSets: [], overrideTarget: null, adoptReps: null };

  const prescribed = exercise?.prescribed;
  const target = parseReps(prescribed?.reps);
  if (!prescribed || !(target > 0)) return frozen;
  if (timed || parseTimedReps(prescribed.reps) !== null) return frozen;
  if (readiness === "cooked") return frozen;
  const sets = loggedRepSets(exercise).filter(s => !isReach(s));
  if (sets.length === 0 || sets.length < (prescribed.sets || 0)) return frozen;
  if (typeof prescribed.weight === "number") {
    const loads = sets.map(s => s.weight).filter(w => typeof w === "number");
    const top = loads.length ? Math.max(...loads) : null;
    if (top === null || Math.abs(top - prescribed.weight) > 0.001) return frozen;
  }

  const first = parseReps(sets[0].reps);
  const reason = movementReasonOf(prescription);
  const counts = reason === "voluntary_shortfall" && prescription.decision === "HOLD" &&
    !prescription.repRangeChanged && first < target;
  if (!counts) return reset;

  // A new target since the streak began, or a first set outside ±1 of the
  // streak, starts a new streak at this session.
  const carried = prevTarget === target ? prevFirst : [];
  const joined = [...carried, first];
  const firstSets = Math.max(...joined) - Math.min(...joined) <= 1 ? joined : [first];
  if (firstSets.length >= ADOPT_AFTER_SESSIONS) {
    // The highest first set of the streak: the smallest change all of it supports.
    const adoptReps = Math.max(ADOPT_MIN_REPS, ...firstSets);
    if (adoptReps >= target) return reset;
    return { ...reset, adoptReps };
  }
  return { frozen: false, overrideStreak: firstSets.length, overrideFirstSets: firstSets, overrideTarget: target, adoptReps: null };
}

/**
 * What the next session's card should say about this lift's last session, if
 * anything: the engine adopted a new rep target, the rep target sits above
 * base to break a stall, the last session went to failure, or the last set
 * came up short on an otherwise full session.
 *
 * rep_climb: `holds` is the run of held sessions; `banks` says whether hitting
 * today's target at RPE 9.5 or easier adds weight next time (the climb's
 * ceiling).
 * @param {any} liftState
 * @returns {{ kind: "adopted", reps: number } | { kind: "rep_climb", reps: number, base: number, holds: number, banks: boolean }
 *   | { kind: "failure" } | { kind: "final_set_miss" } | null}
 */
export function lastSessionNote(liftState) {
  const last = liftState?.history?.[liftState.history.length - 1];
  if (!last) return null;
  if (liftState.adoptedAt && liftState.adoptedAt === last.date && liftState.adoptedReps > 0) {
    return { kind: "adopted", reps: liftState.adoptedReps };
  }
  const reason = lastReasonOf(liftState);
  const range = liftState.currentRepRange;
  if (range && !range.bwClimb && range.baseReps > 0 && range.reps > range.baseReps) {
    return {
      kind: "rep_climb", reps: range.reps, base: range.baseReps, holds: liftState.consecutiveHolds ?? 0,
      banks: range.reps >= range.baseReps + LOADED_REP_CLIMB_CEILING,
    };
  }
  if (reason === FAILURE_REASON) return { kind: "failure" };
  if ((last.rationale || []).includes("decision_reason=final_set_miss")) return { kind: "final_set_miss" };
  return null;
}

// ─── Reconcile liftState with what was actually performed ─────────────────────
// Returns a new liftState with currentWeight overwritten to the top-set weight
// just performed in this session's exercise. Used by the finalise pipeline to
// ensure the progression engine reasons from what the user actually lifted,
// not from a stale seed (programme default, or an old in-session adjustment
// that was further dialled down).
//
// Pure function. Returns the input untouched when nothing was performed
// (e.g. all-bodyweight sets with no fallback). Returns null if liftState
// is null (caller should leave it alone in that case).
export function reconcileLiftStateWithSession(liftState, exercise) {
  if (!liftState) return liftState;
  const sets = exercise?.sets || [];
  // Bodyweight movements store ADDED load everywhere a weight is kept or
  // prescribed (the unit the user enters). effectiveLoad includes bodyweight:
  // right for e1RM and volume, wrong here — reconciling from it is how a
  // plain pull-up's currentWeight became the lifter's bodyweight (2026-09-25).
  const loadType = exercise?.loadType ?? sets.find((s) => s?.loadType)?.loadType ?? null;
  // Assisted: the least assistance logged on an earned set, 0 included; no
  // kg logged leaves the state as it is. The reach contract holds here as it
  // does in topSetWeight: less help on a missed reach set is not the new
  // working assistance.
  if (loadType === "assisted_bodyweight") {
    const target = targetRepsFor(exercise, sets);
    const help = sets.filter((s) => isEarned(s, target)).map((s) => s?.weight).filter((w) => typeof w === "number" && Number.isFinite(w) && w >= 0);
    if (help.length === 0) return liftState;
    const least = Math.min(...help);
    return least === liftState.currentWeight ? liftState : { ...liftState, currentWeight: least };
  }
  // Belted and loaded: the heaviest earned set, so a missed reach never sets
  // the stored weight.
  const target = targetRepsFor(exercise, sets);
  const earnedSets = sets.filter((s) => isEarned(s, target));
  if (isBodyweightMovement(loadType)) {
    if (earnedSets.length === 0) return liftState;
    const added = Math.max(0, ...earnedSets.map((s) => (Number.isFinite(s?.weight) ? s.weight : 0)));
    return added === liftState.currentWeight ? liftState : { ...liftState, currentWeight: added };
  }
  const loads = earnedSets
    .map(s => s.effectiveLoad ?? s.weight ?? 0)
    .filter(l => l > 0);
  if (loads.length === 0) return liftState; // nothing loaded to reconcile from
  const performedTopSet = Math.max(...loads);
  if (performedTopSet === liftState.currentWeight) return liftState;
  return { ...liftState, currentWeight: performedTopSet };
}

// ─── Is this session the newest evidence for a lift? ──────────────────────────
// H.append sorts by id, so a retrospective record dated before an existing
// live session inserts BEHIND it. Prescriptions stay correct (the engine
// always reasons from the most recent session in history), but the state
// writers — reconcile, updateLiftStateFromSession — assume their session is
// the newest and would regress currentWeight to the old top set and misorder
// the per-lift history window. Callers gate those writers on this check; a
// session that isn't the latest evidence for a lift contributes its record
// to history and nothing to lift state.
export function isLatestSessionForLift(history, sessionId, liftName) {
  if (!sessionId) return true;
  return !(history || []).some(r =>
    r && r.id && r.id > sessionId &&
    r.travel !== true &&                 // travel is never newer LOAD evidence
    (r.blocks || []).some(b => (b.exercises || []).some(e => e?.name === liftName))
  );
}

// ─── Rep-target repair ────────────────────────────────────────────────────────
// Before the logging contract, a short set's reps were written into the rep
// target itself, so a 3×3 day left a target of 3 that nothing now moves: the
// engine only rewrites a target through a rep climb or an adoption. On the
// next plan, a target below the lift's base reads as the base instead, and
// the session's finalise persists it (applySessionToEngine, repairedReps).
//   Base: the lift's currentRepRange.baseReps; with no range (or one without
//   a base), the programme slot's template reps.
//   Left alone: a target at or above the base (an adoption writes reps and
//   baseReps equal; a rep climb only raises reps), the adopted count itself,
//   timed holds, pure bodyweight lifts and any range the bodyweight climb owns.
/**
 * @param {{ target: unknown, liftState?: any, templateReps?: unknown, loadType?: string|null }} opts
 * @returns {{ reps: unknown, repaired: boolean, reason: string|null }}
 */
export function repairRepTarget({ target, liftState = null, templateReps = null, loadType = null }) {
  const keep = (reason) => ({ reps: target, repaired: false, reason });
  const range = liftState?.currentRepRange || null;
  if (loadType === "bodyweight") return keep("bodyweight");
  if (parseTimedReps(target) !== null || parseTimedReps(templateReps) !== null || range?.timed === true) return keep("timed");
  if (range?.bwClimb === true) return keep("bodyweight_climb");
  const now = parseReps(target);
  if (!(now > 0)) return keep("no_target");
  if (liftState?.adoptedReps === now) return keep("adopted");
  const base = range?.baseReps > 0 ? range.baseReps : parseReps(templateReps);
  if (!(base > 0)) return keep("no_base");
  if (now >= base) return keep(null);
  // Same shape the session uses: "8/leg" stays per leg.
  const perLeg = typeof target === "string" && /\/leg$/.test(target);
  return { reps: perLeg ? `${base}/leg` : base, repaired: true, reason: "below_base" };
}

/**
 * Every stored rep target the given (composed) sessions would repair, by lift
 * name. Templates come from the slot each lift sits in; `exclude` names lifts
 * placed by a session swap, whose target is the user's choice.
 * @param {{ reps?: Record<string, unknown>, lifts?: Record<string, any>, sessions?: any[], exclude?: string[] }} opts
 * @returns {Record<string, number|string>}
 */
export function repTargetRepairs({ reps = {}, lifts = {}, sessions = [], exclude = [] }) {
  /** @type {Record<string, number|string>} */
  const out = {};
  const seen = new Set(exclude);
  for (const session of sessions) {
    for (const b of session?.blocks || []) {
      for (const ex of [b.ex, b.exA, b.exB]) {
        if (!ex?.name || seen.has(ex.name)) continue;
        seen.add(ex.name);
        if (!Object.hasOwn(reps, ex.name)) continue;
        const fix = repairRepTarget({
          target: reps[ex.name],
          liftState: lifts?.[ex.name] ?? null,
          templateReps: ex.reps,
          loadType: getLoadType(ex),
        });
        if (fix.repaired) out[ex.name] = /** @type {number|string} */ (fix.reps);
      }
    }
  }
  return out;
}

// Test exports
export const __test__ = {
  evaluatePerformance,
  topSetRir,
  topSetWeight,
  decideMovement,
  applyMovement,
  findMostRecentLiftSession,
  parseReps,
};

// ═════════════════════════════════════════════════════════════════════════════
// PHASE 3 — Signal-driven deload
// ═════════════════════════════════════════════════════════════════════════════
//
// Three pure functions:
//
//   detectDeloadSignals(trainingState, history)
//     → returns array of active signal types. Empty = no offer.
//     Read at home-screen render to decide if the deload card shows.
//
//   computeDeloadPrescription(liftName, liftState, context)
//     → returns scaled-down prescription (65%/70%/skip) for active deload mode.
//     Replaces the standard accumulation prescription while activeDeload is set.
//
//   computeRecoveryPrescription(liftName, liftState, context)
//     → returns rebuild prescription (deloaded × 1.10) for first 3 sessions
//     after a deload completes. Per-lift, transparent to user.
//
// Plus three helpers for state transitions:
//
//   shouldOfferDeload(trainingState, history)         — wraps detect + cooldown checks
//   startDeload(trainingState, signals, weights)      — sets activeDeload, returns new state
//   completeDeload(trainingState)                     — clears activeDeload, flips lifts to recovery
//
// All pure functions. No I/O. ForgeApp calls these and persists results via TS.

// ─── Constants — thresholds for detection ─────────────────────────────────────
const DELOAD_COOLDOWN_MS              = 14 * 24 * 60 * 60 * 1000; // 14 days after completion
const DISMISS_COOLDOWN_MS             = 5  * 24 * 60 * 60 * 1000; // 5 days after dismissal
const COOKED_LOOKBACK_MS              = 14 * 24 * 60 * 60 * 1000; // 14-day window for cooked accumulation
const COOKED_THRESHOLD                = 3;                        // 3 cooked sessions in window
const STALL_CONVERGENCE_MIN_LIFTS     = 2;                        // 2+ lifts in stall
const REGRESSION_CONSECUTIVE_DROPS    = 2;                        // 2 consecutive e1RM drops on same lift

// A deload answers accumulated fatigue, and fatigue needs training to
// accumulate. Every signal above counts sessions, never time — four HOLDs
// spread across three sporadic months read exactly like four in a month —
// so an irregular lifter's absence manufactures the offer, and deloading the
// undertrained compounds the detraining. Flat window on purpose: a new user
// cannot pass it for ~10 weeks at full adherence, which is where the first
// deload belongs anyway.
const DELOAD_REGULARITY_WEEKS         = 12;
const DELOAD_REGULARITY_MIN_PER_WEEK  = 2.5;                      // distinct training days, mean over the window

const DELOAD_DEFAULT_DAYS             = 5;                        // a stored deload with no plannedDays
// (a MAX_DAYS=10 "idle" constant lived here, dead: any session >10 days
// idle is necessarily ≥4 days after start, so MIN already closes it — #35)

const DELOAD_INTENSITY_MAIN           = 0.65;                     // 65% of currentWeight on main lifts
const DELOAD_INTENSITY_ACCESSORY      = 0.70;                     // 70% on accessories
const DELOAD_INTENSITY_POWER          = 0.60;                     // 60% on power lifts (more conservative)
// Prescription only: emitted as the deload recommendation's `rir` target and
// never compared with a logged RIR (logged RIR tops out at 3, rpeToRir), so it
// sits above the logged band on purpose.
const DELOAD_RIR_TARGET               = 4;                        // nowhere near failure

export const RECOVERY_SESSIONS_PER_LIFT = 3;                      // 3 rebuild sessions per lift
export const RECOVERY_REENTRY_MULTIPLIER = 0.90;                     // re-enter at pre-deload × 0.90
const RECOVERY_REBUILD_MULTIPLIER     = 1.10;                     // fallback only: deloaded × 1.10 when no pre-deload snapshot exists

/**
 * The share of the working weight a deload prescribes for a lift category:
 * main lifts 65%, power 60%, everything else 70%.
 * @param {string | null | undefined} category
 * @returns {number}
 */
export function deloadIntensityFor(category) {
  if (category === "lower_compound" || category === "upper_push" || category === "upper_pull") return DELOAD_INTENSITY_MAIN;
  if (category === "power") return DELOAD_INTENSITY_POWER;
  return DELOAD_INTENSITY_ACCESSORY;
}

// ─── detectDeloadSignals ──────────────────────────────────────────────────────
// Pure: returns the list of active signal types based on training state + history.
// Empty array means no offer should surface.
//
// Note: cooldowns are NOT checked here. Use shouldOfferDeload() for the full
// "should the card appear right now" check.
export function detectDeloadSignals(trainingState, history) {
  const signals = [];

  if (!trainingState) return signals;

  // Signal 1 — Stall convergence (2+ lifts at "stall" or higher)
  const stallSeverityRank = { mild: 1, stall: 2, deep_stall: 3 };
  const stalledLifts = Object.entries(trainingState.lifts || {})
    .filter(([_, st]) => stallSeverityRank[st?.stallSignal] >= 2) // "stall" or "deep_stall"
    .map(([name]) => name);

  if (stalledLifts.length >= STALL_CONVERGENCE_MIN_LIFTS) {
    signals.push({ type: "stall_convergence", lifts: stalledLifts });
  }

  // Signal 2 — Single-lift deep stall
  const deepStalls = Object.entries(trainingState.lifts || {})
    .filter(([_, st]) => st?.stallSignal === "deep_stall")
    .map(([name]) => name);

  if (deepStalls.length > 0 && !signals.find(s => s.type === "stall_convergence")) {
    signals.push({ type: "deep_stall", lifts: deepStalls });
  }

  // Signal 3 — Cooked accumulation (3 cooked sessions in last 14 days)
  if (history && history.length) {
    const now = Date.now();
    const lookbackStart = now - COOKED_LOOKBACK_MS;
    const recentCooked = history.filter(rec => {
      if (rec.readiness !== "cooked") return false;
      const t = new Date(rec.id || rec.date).getTime();
      return t >= lookbackStart;
    });
    if (recentCooked.length >= COOKED_THRESHOLD) {
      signals.push({ type: "cooked_accumulation", count: recentCooked.length });
    }
  }

  // Signal 4 — Regression on a lift (2 consecutive e1RM drops, same lift)
  for (const [name, st] of Object.entries(trainingState.lifts || {})) {
    const lh = st?.history || [];
    if (lh.length < 3) continue;
    const last3 = lh.slice(-3);
    // We need 3 sessions to detect 2 consecutive drops between them
    const drops = [];
    for (let i = 1; i < last3.length; i++) {
      const prev = last3[i - 1].est1rm;
      const curr = last3[i].est1rm;
      if (prev != null && curr != null && curr < prev) drops.push(true);
      else drops.push(false);
    }
    if (drops.length === 2 && drops.every(Boolean)) {
      signals.push({ type: "regression", lift: name });
    }
  }

  return signals;
}

// ─── trainingRegularity ───────────────────────────────────────────────────────
// Mean distinct training days per week over the trailing window, using the
// same per-week count the adherence strip draws (weeklyRhythm), so "regular"
// here is the number the user already sees.
export function trainingRegularity(history, weeks = DELOAD_REGULARITY_WEEKS) {
  const cols = weeklyRhythm(history || [], weeks);
  const total = cols.reduce((n, c) => n + c.days, 0);
  const perWeek = cols.length ? total / cols.length : 0;
  return { perWeek, weeks: cols.length, regular: perWeek >= DELOAD_REGULARITY_MIN_PER_WEEK };
}

// ─── shouldOfferDeload ────────────────────────────────────────────────────────
// Combines signal detection with cooldown logic. Returns null if no offer
// should surface, else returns the signal object that triggered.
//
// Cooldown rules:
//   - If activeDeload is set → no new offer (already in deload)
//   - If lastDeloadCompletedAt is within 14 days → no offer (too soon)
//   - If lastOfferDismissedAt is within 5 days → no offer (don't nag)
//   - If the trailing 12 weeks average under 2.5 training days → no offer
//     (signals still detect; the Performance Lab can still say "stalled")
export function shouldOfferDeload(trainingState, history) {
  if (!trainingState?.mesocycle) return null;
  if (trainingState.mesocycle.activeDeload) return null;
  if (!trainingRegularity(history).regular) return null;

  const now = Date.now();
  const lastCompleted = trainingState.mesocycle.deloadSignals?.lastDeloadCompletedAt;
  if (lastCompleted) {
    const sinceCompleted = now - new Date(lastCompleted).getTime();
    if (sinceCompleted < DELOAD_COOLDOWN_MS) return null;
  }

  const lastDismissed = trainingState.mesocycle.deloadSignals?.lastOfferDismissedAt;
  if (lastDismissed) {
    const sinceDismissed = now - new Date(lastDismissed).getTime();
    if (sinceDismissed < DISMISS_COOLDOWN_MS) return null;
  }

  const signals = detectDeloadSignals(trainingState, history);
  if (signals.length === 0) return null;

  // Return the highest-priority signal
  const priority = ["regression", "deep_stall", "stall_convergence", "cooked_accumulation"];
  for (const p of priority) {
    const found = signals.find(s => s.type === p);
    if (found) return found;
  }
  return signals[0];
}

// ─── computeDeloadPrescription ────────────────────────────────────────────────
// Returns the deload-mode prescription for a single lift. Used during active
// deload window — replaces standard accumulation logic.
export function computeDeloadPrescription(liftName, liftState, context = {}) {
  const profile = getLiftProfile(liftName);
  const currentWeight = liftState?.currentWeight ?? context.currentWeight ?? null;

  // BW progression lifts keep their reps and take no weight scaling: the
  // deload is a rest for the nervous system, and the set count (one fewer
  // after a hard last session, scheduledPlan) carries any volume cut. An
  // assisted lift deloads the same way and holds its assistance: the
  // multiplier would take help away, and its inverse asks for a band nobody
  // has.
  const assisted = context.loadType === "assisted_bodyweight";
  if (!profile.progressesByLoad || assisted) {
    const baseReps = liftState?.currentRepRange?.reps ?? DEFAULT_REPS;
    return {
      weight: assisted ? currentWeight : null,
      reps: baseReps,
      sets: liftState?.currentRepRange?.sets ?? DEFAULT_SETS,
      rir: DELOAD_RIR_TARGET,
      decision: "DELOAD",
      rationale: ["bw_deload_holds_reps"],
      confidence: "high",
      mesocyclePhase: "deload",
      repRangeChanged: false,
    };
  }

  // Loaded lifts — apply category-specific intensity multiplier
  const multiplier = deloadIntensityFor(profile.category);

  const deloadedWeight = currentWeight !== null
    ? roundToCategoryIncrement(currentWeight * multiplier, profile.category)
    : null;

  // Sets: main lifts → 2 (down from 3), accessories → 2, power → 3 of 3 (down from 4 of 3)
  let sets = 2;
  if (profile.category === "power") sets = 3;

  // Reps: keep prescribed rep range from current state (or sensible default)
  const reps = liftState?.currentRepRange?.reps ?? DEFAULT_REPS;

  return {
    weight: deloadedWeight,
    reps,
    sets,
    rir: DELOAD_RIR_TARGET,
    decision: "DELOAD",
    rationale: [`deload_${profile.category}_${Math.round(multiplier * 100)}pct`],
    confidence: "high",
    mesocyclePhase: "deload",
    repRangeChanged: false,
  };
}

/**
 * The sets a deload day gives a lift the deload scales by load
 * (computeDeloadPrescription): 3 for a power lift, else 2.
 * @param {string} name
 * @returns {number}
 */
export function deloadSetsFor(name) {
  return computeDeloadPrescription(name, { currentWeight: 0 }, {}).sets;
}

// ─── computeRecoveryPrescription ──────────────────────────────────────────────
// Returns the rebuild prescription for a lift in active recovery (first 3
// sessions after deload completes). Session 1 re-enters at preDeloadWeight
// × 0.90; standard ADD/HOLD/DROP logic takes over from there, climbing back
// to (and past) pre-deload within a session or two of the recovery window.
//
// WARNING: the re-entry MUST anchor to preDeloadWeight, not currentWeight.
// By recovery time currentWeight holds the DELOADED load (each deload
// session reconciles it down to the performed 65–70%), so multiplying it
// re-enters at ~72% of pre-deload and step-based ADDs need ~10 weeks to
// claw back what the deload cost. And for a user who RESTED through the
// deload, currentWeight is still pre-deload, so a rebuild multiplier >1
// forces a jump ABOVE pre-deload right after a week off. The snapshot in
// completeDeload exists precisely for this anchor. currentWeight × 1.10
// survives only as the fallback for legacy states with no snapshot.
export function computeRecoveryPrescription(liftName, liftState, history, context = {}) {
  const profile = getLiftProfile(liftName);

  // First recovery session: re-enter from the pre-deload snapshot.
  // Subsequent recovery sessions: standard accumulation logic, just tagged "recovery"
  // We detect "first" as inRecoveryUntil === RECOVERY_SESSIONS_PER_LIFT (no recovery sessions completed yet)
  const firstRecoverySession = liftState?.inRecoveryUntil === RECOVERY_SESSIONS_PER_LIFT;

  if (firstRecoverySession) {
    // Assisted: the deload held the assistance, so there is nothing to
    // rebuild from. Session 1 holds it; sessions 2-3 take the standard path.
    if (context.loadType === "assisted_bodyweight" && profile.progressesByLoad) {
      return {
        weight: liftState?.preDeloadWeight ?? liftState?.currentWeight ?? context.currentWeight ?? null,
        reps: liftState?.currentRepRange?.reps ?? DEFAULT_REPS,
        sets: liftState?.currentRepRange?.sets ?? DEFAULT_SETS,
        rir: DEFAULT_RIR,
        decision: "RECOVERY",
        rationale: ["recovery_session_1_assisted_hold"],
        confidence: "moderate",
        mesocyclePhase: "recovery",
        repRangeChanged: false,
      };
    }
    if (!profile.progressesByLoad) {
      // BW lift returning from deload — just use last session's reps as-is
      const lastSession = findMostRecentLiftSession(history, liftName, { includeCooked: true });
      const baseReps = lastSession?.exercise?.sets?.[0]?.reps
        ? parseReps(lastSession.exercise.sets[0].reps)
        : DEFAULT_REPS;
      return {
        weight: null,
        reps: baseReps,
        sets: liftState?.currentRepRange?.sets ?? DEFAULT_SETS,
        rir: DEFAULT_RIR,
        decision: "RECOVERY",
        rationale: ["recovery_session_1_bw"],
        confidence: "moderate",
        mesocyclePhase: "recovery",
        repRangeChanged: false,
      };
    }

    const preDeload = liftState?.preDeloadWeight ?? null;
    const rebuildWeight = preDeload !== null
      ? roundToCategoryIncrement(preDeload * RECOVERY_REENTRY_MULTIPLIER, profile.category)
      : roundToCategoryIncrement(
          (liftState?.currentWeight ?? context.currentWeight ?? 0) * RECOVERY_REBUILD_MULTIPLIER,
          profile.category,
        );

    return {
      weight: rebuildWeight,
      reps: liftState?.currentRepRange?.reps ?? DEFAULT_REPS,
      sets: liftState?.currentRepRange?.sets ?? DEFAULT_SETS,
      rir: DEFAULT_RIR,
      decision: "RECOVERY",
      rationale: [preDeload !== null ? "recovery_session_1_reentry_90pct_predeload" : "recovery_session_1_rebuild_no_snapshot"],
      confidence: "moderate",
      mesocyclePhase: "recovery",
      repRangeChanged: false,
    };
  }

  // Recovery session 2 or 3 — standard accumulation logic, tagged as recovery
  const standard = computeNextPrescription({
    liftName,
    history,
    liftState,
    muscleAnchor: null,
    context,
  });
  return {
    ...standard,
    rationale: [...standard.rationale, "in_recovery_phase"],
    mesocyclePhase: "recovery",
  };
}

// ─── The deload calendar's weight for a lift ─────────────────────────────────
// One rule for the card and the finalise, so the two never disagree.

/**
 * The weight a lift deloads from: its pre-deload snapshot entry, else the
 * weight its first session inside this deload logged (a lift first logged
 * during the deload), so the base holds across visits. Null when neither.
 * @param {string} name
 * @param {any} liftState
 * @param {any} activeDeload
 * @returns {number|null}
 */
export function deloadBaseWeight(name, liftState, activeDeload) {
  const pre = activeDeload?.preDeloadWeights?.[name];
  if (Number.isFinite(pre)) return pre;
  const startDay = deloadStartDay(activeDeload);
  if (!startDay) return null;
  const first = (Array.isArray(liftState?.history) ? liftState.history : []).find((h) => h?.decision === "DELOAD"
    && typeof h.date === "string" && h.date >= startDay && Number.isFinite(h.weight));
  return first ? first.weight : null;
}

/**
 * A deload day's prescription. A lift the deload scales by load takes the
 * multiplier of its deload base (deloadBaseWeight) for the whole deload,
 * whatever a session lifted, so it never compounds; with no base it scales
 * the state it is given. Bodyweight and assisted lifts deload by reps from
 * the state they are given.
 * @param {string} name
 * @param {any} liftState
 * @param {any} trainingState
 * @param {any} context  computeDeloadPrescription's
 */
export function deloadDayPrescription(name, liftState, trainingState, context = {}) {
  const scaled = getLiftProfile(name).progressesByLoad && context.loadType !== "assisted_bodyweight";
  const base = scaled ? deloadBaseWeight(name, liftState, trainingState?.mesocycle?.activeDeload) : null;
  return computeDeloadPrescription(name, base !== null ? { ...(liftState || {}), currentWeight: base } : liftState, context);
}

/**
 * The weight the deload calendar sets for a lift, from stored state only:
 * inside a deload, the deload of its base; on its first visit after one
 * (inRecoveryUntil at RECOVERY_SESSIONS_PER_LIFT), the snapshot-anchored
 * re-entry. Null when neither is due.
 * @param {string} name
 * @param {any} liftState
 * @param {any} trainingState
 * @param {boolean} inDeload
 * @param {any[]} history
 * @param {any} context
 * @returns {number|null}
 */
export function scheduledWeight(name, liftState, trainingState, inDeload, history, context = {}) {
  if (!liftState) return null;
  let rx = null;
  if (inDeload) {
    rx = deloadDayPrescription(name, liftState, trainingState, context);
  } else if (liftState.inRecoveryUntil === RECOVERY_SESSIONS_PER_LIFT) {
    rx = computeRecoveryPrescription(name, liftState, history, context);
  }
  return Number.isFinite(rx?.weight) ? rx.weight : null;
}

// ─── A deload the lifter did not take ────────────────────────────────────────

/**
 * Whether `history` holds a strength record (travel excluded) newer than
 * `rec`: a later date, or the same date and a later id.
 * @param {any[]} history
 * @param {any} rec
 */
const hasNewerStrengthRecord = (history, rec) => (history || []).some((r) => r && r.id !== rec.id && r.travel !== true
  && typeof r.date === "string" && (r.date > rec.date || (r.date === rec.date && String(r.id) > String(rec.id))));

/** @param {any} rec @param {string} startDay */
const inDeloadWindow = (rec, startDay) => !!rec && rec.travel !== true && typeof rec.date === "string" && rec.date >= startDay;

/**
 * Whether a session ignored the deload: its main lift (the first "main"
 * block, the session's headline) was logged at or above that lift's
 * pre-deload snapshot weight. Only a lift the deload scales by load can.
 * @param {any} rec
 * @param {any} activeDeload
 * @returns {boolean}
 */
export function ignoresDeload(rec, activeDeload) {
  const main = (rec?.blocks || []).find((/** @type {any} */ b) => b?.type === "main");
  const ex = main?.exercises?.[0];
  if (!ex?.name) return false;
  const pre = activeDeload?.preDeloadWeights?.[ex.name];
  if (!Number.isFinite(pre)) return false;
  const loadType = ex.loadType ?? ex.sets?.find((/** @type {any} */ s) => s?.loadType)?.loadType;
  if (!getLiftProfile(ex.name).progressesByLoad || loadType === "assisted_bodyweight" || loadType === "bodyweight") return false;
  // A deload that rounds back to the pre-deload weight asks for nothing
  // lighter, so lifting it follows the card rather than ignoring it.
  const due = computeDeloadPrescription(ex.name, { currentWeight: pre }, { loadType })?.weight;
  if (!Number.isFinite(due) || due >= pre) return false;
  const top = Math.max(-Infinity, ...(ex.sets || []).map((/** @type {any} */ s) => (Number.isFinite(s?.weight) ? s.weight : -Infinity)));
  return top >= pre;
}

/**
 * Whether `rec` is the second session in a row inside the deload that
 * ignored it (ignoresDeload). The run is the strength records from the
 * deload's first day, travel excluded, in date order; a session that
 * followed the deload breaks it. Only the newest strength record can: a
 * backfill behind a later session never does.
 * @param {any} activeDeload
 * @param {any[]} history  includes `rec`
 * @param {any} rec
 * @returns {boolean}
 */
export function deloadDeclinedBy(activeDeload, history, rec) {
  const w = deloadWindow(activeDeload);
  if (!w || !ignoresDeload(rec, activeDeload) || rec.date >= w.end || hasNewerStrengthRecord(history, rec)) return false;
  const startDay = w.start;
  const run = (history || []).filter((r) => inDeloadWindow(r, startDay) && r.date < w.end)
    .sort((a, b) => (a.date === b.date ? String(a.id).localeCompare(String(b.id)) : a.date < b.date ? -1 : 1));
  const i = run.findIndex((r) => r.id === rec.id);
  return i > 0 && ignoresDeload(run[i - 1], activeDeload);
}

/**
 * The lifter's own date the deload was accepted: its startDate, else the day
 * of startedAt on this runtime's clock. Null without a readable startedAt.
 * @param {any} activeDeload
 * @returns {string|null}
 */
export function deloadStartDay(activeDeload) {
  if (!activeDeload?.startedAt) return null;
  const started = new Date(activeDeload.startedAt);
  if (Number.isNaN(started.getTime())) return null;
  const own = parseLocalDate(activeDeload.startDate);
  return own && localDateStr(own) === activeDeload.startDate ? activeDeload.startDate : localDateStr(started);
}

/**
 * The deload's window: from the day it was accepted (deloadStartDay) for
 * `days` days, its plannedDays (set at accept by deloadWindowDays: to the
 * next Monday, or the one after when fewer than three days are left; a
 * deload stored before that keeps its own count). `end` is the first day
 * after it.
 * @param {any} activeDeload
 * @returns {{ start: string, end: string, days: number }|null}
 */
export function deloadWindow(activeDeload) {
  const start = deloadStartDay(activeDeload);
  if (!start) return null;
  const days = Number.isFinite(activeDeload.plannedDays) && activeDeload.plannedDays > 0 ? activeDeload.plannedDays : DELOAD_DEFAULT_DAYS;
  return { start, end: addDaysIso(start, days), days };
}

/**
 * Whether a strength session (a history record, travel excluded;
 * conditioning ticks are never history) fell inside the deload's window.
 * `exceptId` leaves out the session being judged.
 * @param {any} activeDeload
 * @param {any[]} history
 * @param {string|null} [exceptId]
 */
export function deloadHadSession(activeDeload, history, exceptId = null) {
  const w = deloadWindow(activeDeload);
  return !!w && (history || []).some((r) => r && r.travel !== true && r.id !== exceptId
    && typeof r.date === "string" && r.date >= w.start && r.date < w.end);
}

/**
 * Whether the deload is over by `onIso` with no strength session inside its
 * window: time off did its work, and it closes as rested.
 * @param {any} activeDeload
 * @param {any[]} history
 * @param {string} [onIso]
 * @param {string|null} [exceptId]
 * @returns {boolean}
 */
export function deloadRested(activeDeload, history, onIso = todayLocalIso(), exceptId = null) {
  const w = deloadWindow(activeDeload);
  return !!w && onIso >= w.end && !deloadHadSession(activeDeload, history, exceptId);
}

/**
 * Whether `rec` closes the deload as rested: it is the newest strength
 * record (travel excluded), dated on or after the deload's first day, and
 * no strength session fell inside the window before it (deloadRested). A
 * backfilled older record never does.
 * @param {any} activeDeload
 * @param {any[]} history  includes `rec`
 * @param {any} rec
 * @returns {boolean}
 */
export function deloadRestedBy(activeDeload, history, rec) {
  if (!activeDeload?.startedAt || !rec || rec.travel === true || typeof rec.date !== "string") return false;
  const startDay = deloadStartDay(activeDeload);
  if (!startDay || rec.date < startDay) return false;
  return !hasNewerStrengthRecord(history, rec) && deloadRested(activeDeload, history, rec.date, rec.id);
}

/**
 * The deload the card reads on `onIso`: the stored one inside its window,
 * none before its first day or from the day after it.
 * @param {any} activeDeload
 * @param {any[]} _history
 * @param {string} [onIso]
 */
export function liveDeload(activeDeload, _history, onIso = todayLocalIso()) {
  const w = deloadWindow(activeDeload);
  if (!activeDeload) return null;
  return w && (onIso < w.start || onIso >= w.end) ? null : activeDeload;
}

/**
 * The training state as the card reads it on `onIso`. Inside the window, as
 * stored. Before its first day, with no deload (closed "before"). From the
 * day after it, closed as the next session will close it:
 * completeDeload when a strength session fell inside the window (every lift
 * re-enters, computeRecoveryPrescription), else with no deload and no
 * recovery (rested). Never written back.
 * @param {any} trainingState
 * @param {any[]} history
 * @param {string} [onIso]
 * @returns {{ trainingState: any, closed: null|"before"|"completed"|"rested" }}
 */
export function deloadAsOf(trainingState, history, onIso = todayLocalIso()) {
  const active = trainingState?.mesocycle?.activeDeload;
  if (!active || liveDeload(active, history, onIso)) return { trainingState, closed: null };
  const withoutDeload = { ...trainingState, mesocycle: { ...trainingState.mesocycle, activeDeload: null } };
  const w = deloadWindow(active);
  if (w && onIso < w.start) return { trainingState: withoutDeload, closed: "before" };
  if (deloadHadSession(active, history)) return { trainingState: completeDeload(trainingState), closed: "completed" };
  return { trainingState: withoutDeload, closed: "rested" };
}

// ─── State transition helpers ─────────────────────────────────────────────────
// Pure functions that return new training state. ForgeApp persists via TS.save.

// Capture pre-deload weights snapshot from current lift states.
function snapshotPreDeloadWeights(trainingState) {
  const snapshot = {};
  for (const [name, st] of Object.entries(trainingState.lifts || {})) {
    if (st?.currentWeight != null) snapshot[name] = st.currentWeight;
  }
  return snapshot;
}

/**
 * Days a deload accepted on `date` runs: to the next Monday, or to the
 * Monday after that when fewer than three days are left in the week, so a
 * weekend acceptance still gets a real deload. Between 3 and 9.
 * @param {Date} date
 */
export function deloadWindowDays(date) {
  const left = 7 - (mondayIndex(date) ?? 0);
  return left < 3 ? left + 7 : left;
}

/** How the offer names the window's end for a deload accepted on `date`. */
export function deloadUntilWords(date) {
  return 7 - (mondayIndex(date) ?? 0) < 3 ? "until a week on Monday" : "until Monday";
}

// Start a deload — sets activeDeload, snapshots pre-deload weights.
// Returns NEW trainingState (don't mutate the input).
export function startDeload(trainingState, signal) {
  const startedAt = new Date().toISOString();
  const triggeredLifts = signal?.lifts || (signal?.lift ? [signal.lift] : []);
  const preDeloadWeights = snapshotPreDeloadWeights(trainingState);

  return {
    ...trainingState,
    mesocycle: {
      ...trainingState.mesocycle,
      currentPhase: "deload",
      activeDeload: {
        startedAt,
        startDate: localDateStr(new Date(startedAt)),
        plannedDays: deloadWindowDays(new Date(startedAt)),
        triggeredBy: signal?.type || "unknown",
        triggeredLifts,
        preDeloadWeights,
      },
      deloadSignals: {
        ...(trainingState.mesocycle?.deloadSignals || {}),
        active: [signal?.type].filter(Boolean),
        history: [
          ...(trainingState.mesocycle?.deloadSignals?.history || []),
          { event: "deload_started", at: startedAt, signal: signal?.type, lifts: triggeredLifts },
        ].slice(-20),
        lastOfferDismissedAt: null, // clear any prior dismissal
      },
    },
  };
}

// The Done screen's line for a deload's last session. Names the main lifts
// the deload snapshotted and that were trained inside its window (records,
// today's included), so it never claims a lift that wasn't held; of those,
// the ones that re-enter by load come back at the re-entry share of their
// pre-deload weight (computeRecoveryPrescription). With none, the plain line.
/** @param {string[]} mainLiftNames @param {any} activeDeload @param {any[]} records */
export function deloadCompleteLine(mainLiftNames, activeDeload, records = []) {
  const snap = activeDeload?.preDeloadWeights || {};
  const w = deloadWindow(activeDeload);
  const trained = new Set();
  for (const r of records || []) {
    if (!w || !r || r.travel === true || typeof r.date !== "string" || r.date < w.start || r.date >= w.end) continue;
    for (const b of r.blocks || []) for (const ex of b?.exercises || []) {
      if (ex?.name && (ex.sets || []).some(isCountedSet)) trained.add(ex.name);
    }
  }
  const names = [...new Set(mainLiftNames || [])].filter((n) => trained.has(n) && typeof snap[n] === "number" && snap[n] > 0 && getLiftProfile(n).progressesByLoad);
  if (names.length === 0) return "Deload complete. Welcome back.";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const pct = Math.round(RECOVERY_REENTRY_MULTIPLIER * 100);
  // Today's session is already a re-entry for the lifts in it (deloadAsOf),
  // so the copy names the first session back, not "next time".
  return names.length === 1
    ? `Deload complete. ${list} ran lighter for a week; it returns at ${pct}% on its first session back.`
    : `Deload complete. ${list} ran lighter for a week; each returns at ${pct}% on its first session back.`;
}

// Complete a deload — clears activeDeload, flips all lifts to recovery for N sessions.
// Returns NEW trainingState. Per-lift `inRecoveryUntil` and `preDeloadWeight` set so
// the recovery prescription engine knows where to rebuild from.
export function completeDeload(trainingState) {
  const completedAt = new Date().toISOString();
  const active = trainingState.mesocycle?.activeDeload;

  // Each lift gets inRecoveryUntil counter set, plus preDeloadWeight stored:
  // the base its deload days scaled (deloadBaseWeight), else its weight.
  const newLifts = {};
  for (const [name, st] of Object.entries(trainingState.lifts || {})) {
    newLifts[name] = {
      ...st,
      inRecoveryUntil: RECOVERY_SESSIONS_PER_LIFT,
      preDeloadWeight: deloadBaseWeight(name, st, active) ?? st.currentWeight,
    };
  }

  return {
    ...trainingState,
    lifts: newLifts,
    mesocycle: {
      ...trainingState.mesocycle,
      currentPhase: "recovery",
      activeDeload: null,
      deloadSignals: {
        ...(trainingState.mesocycle?.deloadSignals || {}),
        active: [],
        lastDeloadCompletedAt: completedAt,
        history: [
          ...(trainingState.mesocycle?.deloadSignals?.history || []),
          { event: "deload_completed", at: completedAt },
        ].slice(-20),
      },
    },
  };
}

/**
 * End a deload before its calendar close, recorded as completeDeload records
 * one plus the reason ("declined", "rested"). No lift enters recovery: each
 * returns to its pre-deload weight and its ordinary climb. Lift states are
 * untouched. Returns NEW trainingState.
 * @param {any} trainingState
 * @param {string} reason
 */
export function endDeloadEarly(trainingState, reason) {
  const completedAt = new Date().toISOString();
  return {
    ...trainingState,
    mesocycle: {
      ...trainingState.mesocycle,
      currentPhase: "accumulation",
      activeDeload: null,
      deloadSignals: {
        ...(trainingState.mesocycle?.deloadSignals || {}),
        active: [],
        lastDeloadCompletedAt: completedAt,
        history: [
          ...(trainingState.mesocycle?.deloadSignals?.history || []),
          { event: "deload_completed", at: completedAt, reason },
        ].slice(-20),
      },
    },
  };
}

// Mark a deload offer dismissed — sets the 5-day cooldown.
export function dismissDeloadOffer(trainingState) {
  return {
    ...trainingState,
    mesocycle: {
      ...trainingState.mesocycle,
      deloadSignals: {
        ...(trainingState.mesocycle?.deloadSignals || {}),
        lastOfferDismissedAt: new Date().toISOString(),
      },
    },
  };
}

// Decrement a single lift's recovery counter (call on session finalise for each
// lift that was logged). Returns the updated lift state. When counter hits 0
// the lift is back to accumulation — preDeloadWeight is cleared as a signal
// of "no longer in recovery."
export function decrementRecoveryCounter(liftState) {
  if (!liftState) return liftState;
  const next = (liftState.inRecoveryUntil ?? 0) - 1;
  return {
    ...liftState,
    inRecoveryUntil: Math.max(0, next),
    preDeloadWeight: next > 0 ? liftState.preDeloadWeight : null,
  };
}

// Whether a session on `sessionDate` falls after the deload's window
// (deloadWindow), so it closes the deload before it is applied.
//
// Wall-clock days, NOT session count, deliberately: a deload is a recovery
// WINDOW, and it completes whether or not the user trains through it. A
// session inside the window is a deload day; the first one after it
// re-enters (completeDeload), or, with no session inside the window, finds
// the deload already rested (deloadRested). Calendar days on the local
// clock (audit #35).
export function shouldAutoCompleteDeload(trainingState, sessionDate) {
  const w = deloadWindow(trainingState?.mesocycle?.activeDeload);
  return !!w && (sessionDate || todayLocalIso()) >= w.end;
}

// ─── Generate deload card copy from a signal ──────────────────────────────────
// Returns { kicker, headline, body } for the home-screen card.
// Modern London English — direct, no jargon.
export function deloadCardCopy(signal, now = new Date()) {
  if (!signal) return null;
  const until = deloadUntilWords(now);
  const t = signal.type;

  if (t === "stall_convergence") {
    const lifts = (signal.lifts || []).slice(0, 2).join(" and ").toLowerCase();
    return {
      kicker: "Deload",
      headline: "Your body's asking for a reset.",
      body: `${lifts.charAt(0).toUpperCase() + lifts.slice(1)} have both held for several sessions. A short deload (lighter loads, less volume, ${until}) lets the fatigue clear before you push again.`,
    };
  }

  if (t === "deep_stall") {
    const lift = (signal.lifts?.[0] || "your lift").toLowerCase();
    return {
      kicker: "Deload",
      headline: `${lift.charAt(0).toUpperCase() + lift.slice(1)} has stalled.`,
      body: "Four sessions running, no movement. A short structured reset, then we rebuild — properly.",
    };
  }

  if (t === "cooked_accumulation") {
    return {
      kicker: "Deload",
      headline: "You've been training tired.",
      body: `Three cooked sessions in two weeks is a sign. A short deload lets the fatigue clear before you push again.`,
    };
  }

  if (t === "regression") {
    const lift = (signal.lift || "your lift").toLowerCase();
    return {
      kicker: "Deload",
      headline: `${lift.charAt(0).toUpperCase() + lift.slice(1)} is slipping.`,
      body: "Two sessions of regression in a row. A short reset, then we rebuild properly.",
    };
  }

  return {
    kicker: "Deload",
    headline: "Your body's asking for a reset.",
    body: `Lighter loads and reduced volume ${until}. A short deload lets the fatigue clear before you push again.`,
  };
}

// ─── The deload day for the session screen and Home ──────────────────────────
// Day N of M inside the deload's window (deloadWindow), M its length; null
// outside it or with no deload.
/**
 * @param {any} activeDeload
 * @param {string|null} [onIso]  a local date other than today
 * @returns {{ day: number, of: number }|null}
 */
export function deloadDayOf(activeDeload, onIso = null) {
  const w = deloadWindow(activeDeload);
  if (!w) return null;
  const on = onIso || todayLocalIso();
  if (on < w.start || on >= w.end) return null;
  const elapsed = Math.round(((parseLocalDate(on)?.getTime() ?? 0) - (parseLocalDate(w.start)?.getTime() ?? 0)) / 86400000);
  return { day: elapsed + 1, of: w.days };
}

/**
 * "deload · day N of M" (deloadDayOf), or null.
 * @param {any} activeDeload
 * @param {string|null} [onIso]
 * @returns {string|null}
 */
export function deloadDayLabel(activeDeload, onIso = null) {
  const d = deloadDayOf(activeDeload, onIso);
  return d ? `deload · day ${d.day} of ${d.of}` : null;
}

// Test exports for Phase 3
export const __test_p3__ = {
  detectDeloadSignals,
  shouldOfferDeload,
  computeDeloadPrescription,
  computeRecoveryPrescription,
  startDeload,
  completeDeload,
  dismissDeloadOffer,
  decrementRecoveryCounter,
  shouldAutoCompleteDeload,
  deloadCardCopy,
  deloadDayLabel,
  DELOAD_DEFAULT_DAYS,
  RECOVERY_SESSIONS_PER_LIFT,
};
