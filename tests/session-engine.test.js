// @vitest-environment jsdom
// tests/session-engine.test.js
// ─────────────────────────────────────────────────────────────────────────────
// #16 locks: ONE session-finalise engine, shared by the live and retro paths.
// Behavioural: the engine applies a record to TS (lift state advances,
// volume aggregates recompute) and honours the older-backfill guard.
// Class lock: neither component may ever grow a second engine copy.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { H, TS, P } from "../lib/storage.js";
import { applySessionToEngine } from "../lib/session-engine.js";
import { coldStartFromAnchor, deriveMuscleAnchors } from "../lib/lift-translations.js";
import {
  lastSessionNote, startDeload, completeDeload, computeDeloadPrescription, computeRecoveryPrescription, detectDeloadSignals,
} from "../lib/progression.js";
import { SESSION_COPY } from "../lib/session-copy.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const record = (id, date, weight) => ({
  id, date, dow: 1, type: "strength", session: "strength-a", readiness: "normal",
  blocks: [{ id: "a1", type: "main", exercises: [{
    name: "Barbell Back Squat", muscle: "Quadriceps",
    sets: [{ weight, reps: 5, rir: 2, volume: weight * 5, effectiveLoad: weight, est1rm: weight * 1.16 }],
    totalVolume: weight * 10, topSet: { weight, reps: 5 },
  }]}],
  duration: 3000,
});

describe("applySessionToEngine", () => {
  beforeEach(() => localStorage.clear());

  it("applies a live record: lift state advances, volume recomputes, prescription lands in wwUpdates", () => {
    const rec = record(new Date().toISOString(), "2026-07-24", 100);
    H.append("p", rec);
    const out = applySessionToEngine("p", rec);
    const lift = TS.get("p").lifts?.["Barbell Back Squat"];
    expect(lift).toBeTruthy();
    expect(lift.currentWeight).toBeGreaterThan(0);
    expect(typeof out.wwUpdates["Barbell Back Squat"]).toBe("number");
    expect(out.justCompletedDeload).toBe(false);
    expect(TS.get("p").volume).toBeTruthy();
  });

  it("older-backfill guard: a retro record older than the newest evidence never regresses lift state", () => {
    const newer = record("2026-07-20T10:00:00.000Z", "2026-07-20", 110);
    H.append("p2", newer);
    applySessionToEngine("p2", newer);
    const before = TS.get("p2").lifts["Barbell Back Squat"].currentWeight;

    const older = record("2026-07-01T10:00:00.000Z", "2026-07-01", 80);
    H.append("p2", older);
    applySessionToEngine("p2", older);
    expect(TS.get("p2").lifts["Barbell Back Squat"].currentWeight).toBe(before); // untouched
  });

  it("is defensive: null inputs return the empty summary without touching stores", () => {
    expect(applySessionToEngine(null, null)).toEqual({ wwUpdates: {}, wrUpdates: {}, justCompletedDeload: false, stillInDeload: false, deloadEnded: null });
  });
});

describe("#16 class lock — the engine lives ONCE", () => {
  it("neither component contains the per-exercise engine loop any more", () => {
    // The live host reaches the engine through lib/session-commit.js.
    for (const rel of ["components/SessionHost.jsx", "lib/session-commit.js", "components/ForgeApp.jsx"]) {
      const src = readFileSync(resolve(root, rel), "utf8");
      expect(src, `${rel} re-grew an engine copy`).not.toContain("computeNextPrescription(");
      expect(src, rel).not.toContain("updateLiftStateFromSession(");
      expect(src, rel).not.toContain("reconcileLiftStateWithSession(");
      if (rel !== "components/SessionHost.jsx") expect(src, rel).toContain("applySessionToEngine(");
    }
  });
});

// A stale total (bodyweight) stored as a pull-up's added load heals on the
// next unloaded session: the engine writes 0 back (2026-09-25).
describe("bodyweight lifts heal a stale working weight", () => {
  beforeEach(() => localStorage.clear());
  it("an unloaded pull-up session writes 0 added, and lift state follows", () => {
    const BW = 79.8;
    const set = { weight: 0, reps: 8, rir: 2, loadType: "loaded_bodyweight", bodyweightUsed: BW, effectiveLoad: BW };
    const rec = {
      v: 2, id: new Date().toISOString(), date: "2026-09-25", readiness: "normal", session: "strength_b",
      blocks: [{ id: "bss1", type: "superset", exercises: [{
        name: "Pull-Up", muscle: "Lats", loadType: "loaded_bodyweight", sets: [set, set, set],
        prescribed: { sets: 3, reps: 8, weight: BW }, summary: { topSet: set },
      }] }],
    };
    TS.save("p", { lifts: { "Pull-Up": { currentWeight: BW, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0 } } });
    H.append("p", rec);
    const out = applySessionToEngine("p", rec, { currentWeights: { "Pull-Up": BW } });
    expect(out.wwUpdates["Pull-Up"]).toBe(0);
    expect(TS.get("p").lifts["Pull-Up"].currentWeight).toBe(0);
  });
});

// The bodyweight rep climb reaches the session screen through wrUpdates, up to
// base + 3, then holds (2026-09-29).
describe("bodyweight rep climb reaches the session", () => {
  beforeEach(() => localStorage.clear());
  let n = 0;
  // Live-shaped: no prescribed; every set logs the target the session showed.
  const bwRecord = (name, reps, { rir = 2, loadType = "bodyweight", weight = null } = {}) => {
    n += 1;
    const set = { weight, reps, rir, loadType };
    const at = new Date(Date.UTC(2026, 8, n, 10)).toISOString();
    return {
      v: 2, id: at, date: at.slice(0, 10),
      readiness: "normal", session: "strength-a",
      blocks: [{ id: "ass2", type: "superset", exercises: [{ name, muscle: "Glutes", loadType, sets: [set, set, set] }] }],
    };
  };
  const seed = (name) => TS.save("p", { lifts: { [name]: { currentWeight: null, sessionsCount: 3, consecutiveAdds: 0, consecutiveHolds: 0, history: [] } } });
  const apply = (rec) => { H.append("p", rec); return applySessionToEngine("p", rec); };

  it("a full, easy pure-bodyweight session writes the next target", () => {
    seed("Glute Bridge");
    const out = apply(bwRecord("Glute Bridge", 12));
    expect(out.wrUpdates["Glute Bridge"]).toBe(13);
    expect(out.wwUpdates["Glute Bridge"]).toBeUndefined();
  });

  it("climbs session by session to base + 3, then holds without a stall", () => {
    seed("Glute Bridge");
    let target = 12;
    const shown = [];
    for (let i = 0; i < 6; i++) {
      const out = apply(bwRecord("Glute Bridge", target));
      target = out.wrUpdates["Glute Bridge"] ?? target;
      shown.push(target);
    }
    expect(shown).toEqual([13, 14, 15, 15, 15, 15]);
    const lift = TS.get("p").lifts["Glute Bridge"];
    expect(lift.stallSignal).toBeNull();
    expect(lift.currentRepRange).toMatchObject({ reps: 15, baseReps: 12, bwClimb: true });
  });

  it("keeps the per-leg shape", () => {
    seed("Reverse Lunge");
    expect(apply(bwRecord("Reverse Lunge", "15/leg")).wrUpdates["Reverse Lunge"]).toBe("16/leg");
  });

  it("a retro record takes the shape from its prescribed target", () => {
    seed("Reverse Lunge");
    const rec = bwRecord("Reverse Lunge", 15);
    rec.blocks[0].exercises[0].prescribed = { sets: 3, reps: "15/leg", weight: null, rir: null };
    expect(apply(rec).wrUpdates["Reverse Lunge"]).toBe("16/leg");
  });

  it("a timed hold writes nothing", () => {
    seed("L-Sit Hold");
    const out = apply(bwRecord("L-Sit Hold", "20s", { rir: 3 }));
    expect(out.wrUpdates).toEqual({});
    expect(TS.get("p").lifts["L-Sit Hold"].currentRepRange.reps).toBe(20);
    // A met hold is not a stall.
    expect(TS.get("p").lifts["L-Sit Hold"].consecutiveHolds).toBe(0);
  });

  it("an unloaded pull-up climbs reps and keeps 0 added", () => {
    TS.save("p", { lifts: { "Pull-Up": { currentWeight: 0, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0, history: [] } } });
    const out = apply(bwRecord("Pull-Up", 8, { loadType: "loaded_bodyweight", weight: 0 }));
    expect(out.wrUpdates["Pull-Up"]).toBe(9);
    expect(out.wwUpdates["Pull-Up"]).toBe(0);
  });

  it("an unloaded pull-up at the ceiling holds and adds no load", () => {
    TS.save("p", { lifts: { "Pull-Up": { currentWeight: 0, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0, history: [],
      currentRepRange: { reps: 11, sets: 3, baseReps: 8, bwClimb: true } } } });
    const out = apply(bwRecord("Pull-Up", 11, { loadType: "loaded_bodyweight", weight: 0, rir: 3 }));
    expect(out.wrUpdates["Pull-Up"]).toBeUndefined();
    expect(out.wwUpdates["Pull-Up"]).toBe(0);
  });

  it("a belted session does not reset the unloaded climb's base", () => {
    TS.save("p", { lifts: { "Pull-Up": { currentWeight: 0, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0, history: [] } } });
    let target = 8;
    const shown = [];
    // Unloaded to the ceiling, then belt and no belt alternating.
    const belts = [0, 0, 0, 0, 5, 0, 0, 5, 0, 5, 0, 0];
    for (const weight of belts) {
      const out = apply(bwRecord("Pull-Up", target, { loadType: "loaded_bodyweight", weight, rir: 3 }));
      target = out.wrUpdates["Pull-Up"] ?? target;
      shown.push(target);
    }
    expect(shown.slice(0, 4)).toEqual([9, 10, 11, 11]);
    expect(Math.max(...shown)).toBe(11);
  });

  it("belted stalls and unloaded sessions alternating never climb past base + 3", () => {
    TS.save("p", { lifts: { "Pull-Up": { currentWeight: 0, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0, history: [] } } });
    let target = 8;
    const shown = [];
    // Hard belted sessions stall and climb the loaded target; easy unloaded
    // ones then climb from wherever that left it.
    const round = [...Array(7).fill([5, 1]), ...Array(4).fill([0, 3])];
    for (const [weight, rir] of [...round, ...round, ...round]) {
      const out = apply(bwRecord("Pull-Up", target, { loadType: "loaded_bodyweight", weight, rir }));
      target = out.wrUpdates["Pull-Up"] ?? target;
      shown.push(target);
    }
    expect(Math.max(...shown)).toBe(11);
    expect(TS.get("p").lifts["Pull-Up"].currentRepRange.baseReps).toBe(8);
  });

  it("a belted session after an unloaded climb banks the reps back to base", () => {
    TS.save("p", { lifts: { "Pull-Up": { currentWeight: 0, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0, history: [],
      currentRepRange: { reps: 11, sets: 3, baseReps: 8, bwClimb: true } } } });
    const out = apply(bwRecord("Pull-Up", 11, { loadType: "loaded_bodyweight", weight: 5, rir: 3 }));
    expect(out.wrUpdates["Pull-Up"]).toBe(8);
    expect(out.wwUpdates["Pull-Up"]).toBeGreaterThan(5);
  });

  it("a belted session after an unloaded climb banks at RPE 9 too", () => {
    TS.save("p", { lifts: { "Pull-Up": { currentWeight: 0, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0, history: [],
      currentRepRange: { reps: 11, sets: 3, baseReps: 8, bwClimb: true } } } });
    const out = apply(bwRecord("Pull-Up", 11, { loadType: "loaded_bodyweight", weight: 5, rir: 1 }));
    expect(out.wrUpdates["Pull-Up"]).toBe(8);
    expect(out.wwUpdates["Pull-Up"]).toBeGreaterThan(5);
  });

  it("a timed hold logged as integer seconds still never climbs", () => {
    seed("L-Sit Hold");
    apply(bwRecord("L-Sit Hold", "20s", { rir: 3 }));
    // A drum override logs whole seconds, not "25s".
    const out = apply(bwRecord("L-Sit Hold", 25, { rir: 3 }));
    expect(out.wrUpdates).toEqual({});
    expect(TS.get("p").lifts["L-Sit Hold"].currentRepRange).toMatchObject({ reps: 25, timed: true });
  });

  it("a timed hold drummed to whole seconds before any timed record still never climbs", () => {
    TS.save("p", { lifts: { "L-Sit Hold": { currentWeight: null, sessionsCount: 5, consecutiveAdds: 0, consecutiveHolds: 0, history: [],
      currentRepRange: { reps: 25, sets: 3, baseReps: 25 } } } });
    const out = apply(bwRecord("L-Sit Hold", 25, { rir: 3 }));
    expect(out.wrUpdates).toEqual({});
    expect(TS.get("p").lifts["L-Sit Hold"].currentRepRange).toMatchObject({ reps: 25, timed: true });
  });
});

// The loaded rep climb reaches the session the same way: a stall met short
// of failure raises the target, at most to base + 2, and hitting the top of
// it at RPE 9.5 banks one rung of weight. Misses and failure never climb.
describe("loaded rep climb reaches the session", () => {
  beforeEach(() => localStorage.clear());
  const SQUAT = "Barbell Back Squat";
  let n = 0;
  // Live-shaped: every set logs the target the session showed.
  const squat = (weight, reps, rir, readiness = "normal") => {
    n += 1;
    const counts = Array.isArray(reps) ? reps : [reps, reps, reps];
    const at = new Date(Date.UTC(2026, 9, n, 10)).toISOString();
    return {
      v: 2, id: at, date: at.slice(0, 10), readiness, session: "strength-a",
      blocks: [{ id: "a1", type: "main", exercises: [{
        name: SQUAT, muscle: "Quadriceps", loadType: "barbell",
        sets: counts.map((r) => ({ weight, reps: r, rir, loadType: "barbell", effectiveLoad: weight, est1rm: weight * (1 + r / 30) })),
      }] }],
    };
  };
  const seed = (extra = {}) => TS.save("p", { lifts: { [SQUAT]: {
    currentWeight: 162.5, sessionsCount: 8, consecutiveAdds: 0, consecutiveHolds: 0, consecutiveLightMisses: 0,
    stallSignal: null, history: [], currentRepRange: { reps: 5, sets: 3, baseReps: 5 }, ...extra,
  } } });
  const apply = (rec) => { H.append("p", rec); return applySessionToEngine("p", rec); };
  const lift = () => TS.get("p").lifts[SQUAT];

  it("three tight holds stall it; the next two climb 5 to 6 to 7; 7 at RPE 9.5 banks to 165 x 5", () => {
    seed();
    for (let i = 0; i < 3; i++) {
      const out = apply(squat(162.5, 5, 1));
      expect(out.wrUpdates).toEqual({});
      expect(out.wwUpdates[SQUAT]).toBe(162.5);
    }
    expect(lift().stallSignal).toBe("stall");
    expect(apply(squat(162.5, 5, 1)).wrUpdates[SQUAT]).toBe(6);
    expect(apply(squat(162.5, 6, 1)).wrUpdates[SQUAT]).toBe(7);
    expect(lift().currentRepRange).toMatchObject({ reps: 7, baseReps: 5 });
    const out = apply(squat(162.5, 7, 0.5));
    expect(out.wwUpdates[SQUAT]).toBe(165);
    expect(out.wrUpdates[SQUAT]).toBe(5);
    expect(lift().consecutiveHolds).toBe(0);
  });

  it("the next card's note: the climb with its numbers, then failure, then nothing", () => {
    seed({ consecutiveHolds: 3, stallSignal: "stall" });
    apply(squat(162.5, 5, 1));
    expect(lastSessionNote(lift())).toEqual({ kind: "rep_climb", reps: 6, base: 5, holds: 4, banks: false });
    expect(SESSION_COPY.repClimb(lastSessionNote(lift())))
      .toBe("6 reps, not 5. The weight has held for four sessions, so the reps climb to break the stall.");
    apply(squat(162.5, 6, 1));
    expect(SESSION_COPY.repClimb(lastSessionNote(lift())))
      .toBe("7 reps, not 5. The weight has held for five sessions, so the reps climb to break the stall. Hit 7 at 9.5 or lower and the weight goes up next time.");
    apply(squat(162.5, 7, 0.5));
    expect(lastSessionNote(lift())).toBe(null);
    apply(squat(165, 5, 0));
    expect(lastSessionNote(lift())).toEqual({ kind: "failure" });
    apply(squat(165, 5, 0.5));
    expect(lastSessionNote(lift())).toBe(null);
    expect(lift().nextPrescribed).toBe(165);
  });

  it("a climb after failure promises no weight for 9.5 short of its ceiling", () => {
    const state = { currentRepRange: { reps: 6, sets: 3, baseReps: 5 }, consecutiveHolds: 4,
      history: [{ date: "2026-10-30", decision: "HOLD", rationale: ["last_performance=PERFORMED_FULL", "decision_reason=performed_full_rir0_grinder"] }] };
    expect(lastSessionNote(state)).toMatchObject({ kind: "rep_climb", reps: 6, banks: false });
  });

  it("7 at RPE 10 holds 162.5 x 7", () => {
    seed({ consecutiveHolds: 5, stallSignal: "deep_stall", currentRepRange: { reps: 7, sets: 3, baseReps: 5 } });
    const out = apply(squat(162.5, 7, 0));
    expect(out.wwUpdates[SQUAT]).toBe(162.5);
    expect(out.wrUpdates).toEqual({});
    expect(lift().currentRepRange).toMatchObject({ reps: 7, baseReps: 5 });
  });

  it("a miss at a stall holds 5: 3 of 5 on the last set changes no target", () => {
    seed({ consecutiveHolds: 3, stallSignal: "stall" });
    const out = apply(squat(162.5, [5, 5, 3], 0));
    expect(out.wrUpdates).toEqual({});
    expect(lift().currentRepRange).toMatchObject({ reps: 5, baseReps: 5 });
  });

  it("a miss on a climbed target drops the weight and posts 5 again", () => {
    seed({ consecutiveHolds: 5, stallSignal: "deep_stall", currentRepRange: { reps: 7, sets: 3, baseReps: 5 } });
    const out = apply(squat(162.5, [7, 5, 5], 0));
    expect(out.wwUpdates[SQUAT]).toBeLessThan(162.5);
    expect(out.wrUpdates[SQUAT]).toBe(5);
    expect(lift().currentRepRange).toMatchObject({ reps: 5, baseReps: 5 });
    expect(lastSessionNote(lift())).toBe(null);
  });

  it("a cooked day after failure keeps the failure note; RPE 9.5 after it holds", () => {
    seed({ currentWeight: 165 });
    apply(squat(165, 5, 0));
    apply(squat(165, 5, 1, "cooked"));
    expect(lastSessionNote(lift())).toEqual({ kind: "failure" });
    apply(squat(165, 5, 0.5));
    expect(lift().nextPrescribed).toBe(165);
  });

  // Lift histories stored before cooked days became history only carry the
  // cooked day's entry; it still reads past to the failure before it.
  it("a stored cooked entry after failure keeps the failure note; RPE 9.5 after it holds", () => {
    seed({ currentWeight: 165 });
    apply(squat(165, 5, 0));
    const stored = lift();
    TS.updateLift("p", SQUAT, { ...stored, history: [...stored.history, {
      date: "2026-10-30", weight: 165, reps: 5, rir: 1, est1rm: 192.5, decision: "HOLD",
      rationale: ["last_performance=PERFORMED_FULL", "decision_reason=readiness_cooked"],
    }] });
    expect(lastSessionNote(lift())).toEqual({ kind: "failure" });
    apply(squat(165, 5, 0.5));
    expect(lift().nextPrescribed).toBe(165);
  });

  it("a cooked day mid-climb keeps the climbed target and its base", () => {
    seed({ consecutiveHolds: 3, stallSignal: "stall" });
    expect(apply(squat(162.5, 5, 1)).wrUpdates[SQUAT]).toBe(6);
    expect(apply(squat(162.5, 6, 2, "cooked")).wrUpdates).toEqual({});
    expect(lift().currentRepRange).toMatchObject({ reps: 6, baseReps: 5 });
    expect(lastSessionNote(lift())).toMatchObject({ kind: "rep_climb", reps: 6, base: 5 });
    expect(apply(squat(162.5, 6, 1)).wrUpdates[SQUAT]).toBe(7);
    expect(lift().currentRepRange).toMatchObject({ reps: 7, baseReps: 5 });
  });

  it("three grinders then a grinder holds 162.5 x 5 and builds the stall", () => {
    seed();
    for (let i = 0; i < 4; i++) {
      const out = apply(squat(162.5, 5, 0));
      expect(out.wrUpdates).toEqual({});
      expect(out.wwUpdates[SQUAT]).toBe(162.5);
    }
    expect(lift().consecutiveHolds).toBe(4);
    expect(lift().stallSignal).toBe("deep_stall");
  });
});

// A lift's first logged session replaces the cold-start guess: the next
// prescription progresses from what was lifted, never from the anchor
// (2026-10-13). Reference records in history set the anchors that produced
// the live numbers, so each test still has an anchor to refuse.
describe("a lift's first logged session progresses from what was lifted", () => {
  beforeEach(() => localStorage.clear());
  const firstRecord = (name, loadType, weight, reps, rir) => {
    const sets = reps.map((r) => ({ weight, reps: r, rir, loadType, effectiveLoad: weight, est1rm: weight * (1 + r / 30) }));
    return {
      v: 2, id: "2026-10-11T10:00:00.000Z", date: "2026-10-11", readiness: "normal", session: "strength-c",
      blocks: [{ id: "css2", type: "superset", exercises: [{ name, loadType, sets }] }],
    };
  };
  /** One earlier reference set, its e1RM cached as logSet caches it. */
  const reference = (name, loadType, weight, reps) => [{
    v: 2, id: "2026-10-04T10:00:00.000Z", date: "2026-10-04", readiness: "normal", session: "strength-b",
    blocks: [{ id: "b1", type: "main", exercises: [{ name, loadType, sets: [
      { weight, reps, rir: 2, loadType, effectiveLoad: weight, est1rm: Math.round(weight * (1 + reps / 30) * 10) / 10 },
    ] }] }],
  }];
  const BACK = reference("Lat Pulldown", "total", 105, 7);                // 129.5 / 0.85 = 152.4
  const SHOULDERS = reference("Barbell Overhead Press", "barbell", 180, 5); // 210
  const QUADS = reference("Barbell Back Squat", "barbell", 167.5, 11);      // 228.9
  const backAnchor = deriveMuscleAnchors(BACK).Back;
  /** The references go into history first (an id already there is skipped), then the record. */
  const apply = (rec, references = []) => {
    for (const r of references) H.append("p", r);
    H.append("p", rec);
    return applySessionToEngine("p", rec);
  };

  it("the reference records set the anchors these tests refuse", () => {
    expect(backAnchor).toEqual({ bestE1RM: 152.4, bestE1RMLift: "Lat Pulldown", bestE1RMDate: "2026-10-04" });
    expect(deriveMuscleAnchors(SHOULDERS).Shoulders.bestE1RM).toBe(210);
    expect(deriveMuscleAnchors(QUADS).Quadriceps.bestE1RM).toBe(228.9);
    expect(coldStartFromAnchor("Face-Away Cable Row", backAnchor)).toBe(62.5);
    expect(coldStartFromAnchor("DB Lu Raise", deriveMuscleAnchors(SHOULDERS).Shoulders)).toBe(16);
    expect(coldStartFromAnchor("DB Split Squat", deriveMuscleAnchors(QUADS).Quadriceps)).toBe(43);
  });

  it("a 26 kg cable row: 26 or 27.5, never the anchor's 62.5", () => {
    for (const [rir, want] of [[1.5, 26], [2, 27.5]]) {
      localStorage.clear();
      const out = apply(firstRecord("Face-Away Cable Row", "cable", 26, [10, 10, 10, 10], rir), BACK);
      expect(out.wwUpdates["Face-Away Cable Row"], `rir ${rir}`).toBe(want);
      expect(out.wwUpdates["Face-Away Cable Row"]).not.toBe(62.5);
      const lift = TS.get("p").lifts["Face-Away Cable Row"];
      expect(lift.currentWeight).toBe(26);
      expect(lift.nextPrescribed).toBe(want);
      expect(lift.sessionsCount).toBe(1);
    }
  });

  it("a cooked first session seeds 26 kg, never the anchor's 62.5, and prescribes nothing else", () => {
    const rec = { ...firstRecord("Face-Away Cable Row", "cable", 26, [10, 10, 10, 10], 1), readiness: "cooked" };
    const out = apply(rec, BACK);
    expect(out.wwUpdates["Face-Away Cable Row"]).toBe(26);
    expect(out.wrUpdates).toEqual({});
    const lift = TS.get("p").lifts["Face-Away Cable Row"];
    expect(lift).toMatchObject({ currentWeight: 26, nextPrescribed: 26, sessionsCount: 1, currentRepRange: null });
    expect(lift.history).toEqual([]);
  });

  it("a second cooked session, still with no counted one, keeps the 26 kg seed", () => {
    const cooked = (id) => ({ ...firstRecord("Face-Away Cable Row", "cable", 26, [10, 10, 10, 10], 1), id, date: id.slice(0, 10), readiness: "cooked" });
    expect(apply(cooked("2026-10-11T10:00:00.000Z"), BACK).wwUpdates["Face-Away Cable Row"]).toBe(26);
    const out = apply(cooked("2026-10-13T10:00:00.000Z"), BACK);
    expect(out.wwUpdates).not.toHaveProperty("Face-Away Cable Row");
    const lift = TS.get("p").lifts["Face-Away Cable Row"];
    expect(lift).toMatchObject({ currentWeight: 26, nextPrescribed: 26, sessionsCount: 2, currentRepRange: null });
    expect(lift.history).toEqual([]);
  });

  // The seed is the lift's working weight from then on: a later cooked day
  // carries it forward, lighter or heavier.
  for (const kg of [20, 30]) {
    it(`a later cooked session, still with no counted one, keeps the seed: 26 then ${kg} keeps 26`, () => {
      const cooked = (id, weight) => ({ ...firstRecord("Face-Away Cable Row", "cable", weight, [10, 10, 10, 10], 1), id, date: id.slice(0, 10), readiness: "cooked" });
      expect(apply(cooked("2026-10-11T10:00:00.000Z", 26), BACK).wwUpdates["Face-Away Cable Row"]).toBe(26);
      expect(apply(cooked("2026-10-13T10:00:00.000Z", kg), BACK).wwUpdates).not.toHaveProperty("Face-Away Cable Row");
      expect(TS.get("p").lifts["Face-Away Cable Row"].currentWeight).toBe(26);
    });
  }

  // The only evidence there is: a failed top set seeds as it was lifted.
  it("a cooked first session seeds from its top set even when that set failed", () => {
    const rec = { ...firstRecord("Face-Away Cable Row", "cable", 26, [10, 10, 10], 1), readiness: "cooked" };
    const ex = rec.blocks[0].exercises[0];
    ex.prescribed = { sets: 3, reps: 10 };
    ex.sets[0] = { ...ex.sets[0], weight: 30, effectiveLoad: 30, reps: 4, rir: 0, est1rm: 34 };
    const out = apply(rec, BACK);
    expect(out.wwUpdates["Face-Away Cable Row"]).toBe(30);
    expect(TS.get("p").lifts["Face-Away Cable Row"].currentWeight).toBe(30);
  });

  // A working weight with no lift state yet (a trainer-set or typed W) is
  // prescribed state: a cooked first session carries it forward unchanged.
  it("a cooked first session leaves a stored working weight alone", () => {
    P.saveWeights("p", { "Face-Away Cable Row": 40 });
    const rec = { ...firstRecord("Face-Away Cable Row", "cable", 26, [10, 10, 10, 10], 1), readiness: "cooked" };
    const out = apply(rec, BACK);
    expect(out.wwUpdates).toEqual({});
    expect(P.getWeights("p")["Face-Away Cable Row"]).toBe(40);
  });

  it("a 6 kg Lu raise adds a kilo, never the anchor's 16", () => {
    const out = apply(firstRecord("DB Lu Raise", "per_db", 6, [10, 10, 10], 2), SHOULDERS);
    expect(out.wwUpdates["DB Lu Raise"]).toBe(7);
    expect(out.wwUpdates["DB Lu Raise"]).not.toBe(16);
  });

  it("a 16 kg split squat at RPE 9.5 holds 16, never the anchor's 43", () => {
    const out = apply(firstRecord("DB Split Squat", "per_db", 16, [10, 10, 10], 0.5), QUADS);
    expect(out.wwUpdates["DB Split Squat"]).toBe(16);
    expect(out.wwUpdates["DB Split Squat"]).not.toBe(43);
    expect(TS.get("p").lifts["DB Split Squat"].history.at(-1).decision).toBe("HOLD");
  });

  // Calves has no reference lift, so no anchor sizes a calf raise.
  it("an unrated first session holds the performed weight", () => {
    const out = apply(firstRecord("Seated Calf Raise", "machine", 40, [15, 15, 15, 15], null));
    expect(out.wwUpdates["Seated Calf Raise"]).toBe(40);
    expect(TS.get("p").lifts["Seated Calf Raise"].history.at(-1).decision).toBe("HOLD");
  });

  // A belted Pull-Up stores the added kg; effectiveLoad carries bodyweight.
  const pullUp = (weight, rir) => {
    const rec = firstRecord("Pull-Up", "loaded_bodyweight", weight, [8, 8, 8], rir);
    for (const set of rec.blocks[0].exercises[0].sets) set.effectiveLoad = 80 + weight;
    return rec;
  };

  it("a first belted pull-up progresses from the 10 kg added, never the anchor", () => {
    const out = apply(pullUp(10, 3), BACK);
    const w = out.wwUpdates["Pull-Up"];
    // 10 kg plus one 1.25 kg rung at RIR 3.
    expect(w).toBe(11.25);
    expect(w).not.toBe(coldStartFromAnchor("Pull-Up", backAnchor));
    const lift = TS.get("p").lifts["Pull-Up"];
    expect(lift.currentWeight).toBe(10);
    expect(lift.history.at(-1).decision).not.toBe("COLD_START");
  });

  it("a first unloaded pull-up keeps the bodyweight cold start", () => {
    const out = apply(pullUp(0, 3), BACK);
    expect(out.wwUpdates["Pull-Up"]).toBe(0);
    expect(out.wrUpdates).toEqual({});
    expect(TS.get("p").lifts["Pull-Up"].history.at(-1).decision).toBe("COLD_START");
  });

  // Assistance kg is help, not load to add to: an assisted first session is
  // not seeded, so it keeps the cold start and holds the assistance it used.
  const assisted = (name, weight, reps, rir, id = "2026-10-11T10:00:00.000Z") => {
    const rec = { ...firstRecord(name, "assisted_bodyweight", weight, reps, rir), id, date: id.slice(0, 10) };
    for (const set of rec.blocks[0].exercises[0].sets) {
      set.bodyweightUsed = 80;
      set.effectiveLoad = 80 - weight;
      set.est1rm = (80 - weight) * (1 + set.reps / 30);
    }
    return rec;
  };

  it("a first assisted pull-up keeps the cold start and holds 20 kg", () => {
    for (const name of ["Assisted Pull-Up", "Pull-Up"]) {
      localStorage.clear();
      const out = apply(assisted(name, 20, [8, 8, 8], 3), BACK);
      expect(out.wwUpdates[name], name).toBe(20);
      const lift = TS.get("p").lifts[name];
      expect(lift.history.at(-1).decision, name).toBe("COLD_START");
      expect(lift.currentWeight, name).toBe(20);
      // Band kg never sets the Back anchor: Assisted Pull-Up is no reference
      // lift, and an assisted Pull-Up set is help, not load.
      expect(deriveMuscleAnchors(H.get("p")).Back, name).toEqual(backAnchor);
    }
  });

  it("the second assisted session takes a rung of help off: 20 to 18.75", () => {
    apply(assisted("Assisted Pull-Up", 20, [8, 8, 8], 3), BACK);
    const out = apply(assisted("Assisted Pull-Up", 20, [8, 8, 8], 3, "2026-10-13T10:00:00.000Z"), BACK);
    expect(out.wwUpdates["Assisted Pull-Up"]).toBe(18.75);
    expect(TS.get("p").lifts["Assisted Pull-Up"].currentWeight).toBe(20);
    expect(deriveMuscleAnchors(H.get("p")).Back).toEqual(backAnchor);
  });

  it("a deload session on an assisted lift leaves the 20 kg: the load type reaches the deload", () => {
    TS.save("p", {
      ...TS.get("p"),
      lifts: { "Assisted Pull-Up": { currentWeight: 20, currentRepRange: { reps: 8, sets: 3, baseReps: 8 }, sessionsCount: 4, consecutiveHolds: 0, consecutiveAdds: 0, history: [] } },
      mesocycle: { ...TS.get("p").mesocycle, currentPhase: "deload", activeDeload: { startedAt: "2026-10-12T12:00:00.000Z", plannedDays: 7, preDeloadWeights: { "Assisted Pull-Up": 20 } } },
    });
    H.append("p", assisted("Assisted Pull-Up", 20, [4, 4], 4, "2026-10-13T10:00:00.000Z"));
    const out = applySessionToEngine("p", assisted("Assisted Pull-Up", 20, [4, 4], 4, "2026-10-13T10:00:00.000Z"));
    expect(out.stillInDeload).toBe(true);
    // Without the load type the upper_pull multiplier would cut help to 12.5.
    expect(out.wwUpdates["Assisted Pull-Up"]).toBe(20);
    expect(TS.get("p").lifts["Assisted Pull-Up"].history.at(-1).decision).toBe("DELOAD");
  });

  // A record with no load type at all reads the catalogue's (assisted), not
  // the name's (belted), so the help still moves the right way.
  const unlabelled = (rec) => {
    const ex = rec.blocks[0].exercises[0];
    delete ex.loadType;
    for (const set of ex.sets) delete set.loadType;
    return rec;
  };

  it("an unlabelled first assisted session holds 20 kg, not a belted 21.25", () => {
    const out = apply(unlabelled(assisted("Assisted Pull-Up", 20, [8, 8, 8], 3)), BACK);
    expect(out.wwUpdates["Assisted Pull-Up"]).toBe(20);
    expect(TS.get("p").lifts["Assisted Pull-Up"].history.at(-1).decision).toBe("COLD_START");
  });

  it("an unlabelled deload session on an assisted lift still leaves the 20 kg", () => {
    TS.save("p", {
      ...TS.get("p"),
      lifts: { "Assisted Pull-Up": { currentWeight: 20, currentRepRange: { reps: 8, sets: 3, baseReps: 8 }, sessionsCount: 4, consecutiveHolds: 0, consecutiveAdds: 0, history: [] } },
      mesocycle: { ...TS.get("p").mesocycle, currentPhase: "deload", activeDeload: { startedAt: "2026-10-12T12:00:00.000Z", plannedDays: 7, preDeloadWeights: { "Assisted Pull-Up": 20 } } },
    });
    const rec = unlabelled(assisted("Assisted Pull-Up", 20, [4, 4], 4, "2026-10-13T10:00:00.000Z"));
    H.append("p", rec);
    const out = applySessionToEngine("p", rec);
    expect(out.stillInDeload).toBe(true);
    expect(out.wwUpdates["Assisted Pull-Up"]).toBe(20);
  });

  it("an unlabelled assisted session on a known lift takes a rung of help off: 20 to 18.75", () => {
    TS.save("p", {
      ...TS.get("p"),
      lifts: { "Assisted Pull-Up": { currentWeight: 20, currentRepRange: { reps: 8, sets: 3, baseReps: 8 }, sessionsCount: 4, consecutiveHolds: 0, consecutiveAdds: 0, history: [] } },
    });
    const rec = unlabelled(assisted("Assisted Pull-Up", 20, [8, 8, 8], 3, "2026-10-13T10:00:00.000Z"));
    H.append("p", rec);
    const out = applySessionToEngine("p", rec);
    expect(out.wwUpdates["Assisted Pull-Up"]).toBe(18.75);
  });

  it("assisted sessions leave the stored anchor field as it was, and the derived Back where the reference set it", () => {
    const stored = { Back: { bestE1RM: 152.4, bestE1RMLift: "Chest-Supported DB Row" } };
    TS.save("p", { ...TS.get("p"), muscleAnchors: stored });
    apply(assisted("Assisted Pull-Up", 20, [8, 8, 8], 3), BACK);
    apply(assisted("Assisted Pull-Up", 20, [8, 8, 8], 3, "2026-10-13T10:00:00.000Z"), BACK);
    expect(TS.get("p").muscleAnchors).toEqual(stored);
    expect(deriveMuscleAnchors(H.get("p")).Back).toEqual(backAnchor);
  });

  it("a cooked first belted pull-up seeds 10 kg", () => {
    const out = apply({ ...pullUp(10, 1), readiness: "cooked" }, BACK);
    expect(out.wwUpdates["Pull-Up"]).toBe(10);
    expect(TS.get("p").lifts["Pull-Up"]).toMatchObject({ currentWeight: 10, sessionsCount: 1, history: [] });
  });

  // As their first sessions do, a lift moving by reps or by assistance keeps
  // the cold start while its sessions are all cooked: no lifted load to hold.
  it("a pure bodyweight lift whose sessions are all cooked never gets a W, vest or not", () => {
    const cooked = (weight, id) => ({ ...firstRecord("Push-Up", "bodyweight", weight, [12, 12, 12], 1), id, date: id.slice(0, 10), readiness: "cooked" });
    expect(apply(cooked(null, "2026-10-11T10:00:00.000Z"), BACK).wwUpdates).not.toHaveProperty("Push-Up");
    expect(apply(cooked(10, "2026-10-13T10:00:00.000Z"), BACK).wwUpdates).not.toHaveProperty("Push-Up");
  });

  it("an assisted lift whose sessions are all cooked keeps the cold start", () => {
    expect(apply({ ...assisted("Assisted Pull-Up", 20, [8, 8, 8], 1), readiness: "cooked" }, BACK).wwUpdates).toEqual({});
    const out = apply({ ...assisted("Assisted Pull-Up", 15, [8, 8, 8], 1, "2026-10-13T10:00:00.000Z"), readiness: "cooked" }, BACK);
    expect(out.wwUpdates).toEqual({});
    expect(TS.get("p").lifts["Assisted Pull-Up"]).toMatchObject({ currentWeight: null, sessionsCount: 2, history: [] });
  });
});

// A never-logged lift's cold start reads the anchor derived from history,
// from reference lifts only, and never from the record being applied.
describe("an unloaded first session cold-starts from the derived anchor", () => {
  beforeEach(() => localStorage.clear());
  const LSP = "Landmine Squeeze Press";
  const set = (weight, reps, loadType) => ({
    weight, reps, rir: 2, loadType, effectiveLoad: weight,
    est1rm: weight === null ? null : Math.round(weight * (1 + reps / 30) * 10) / 10,
  });
  const rec = (id, exercises) => ({
    v: 2, id, date: id.slice(0, 10), readiness: "normal", session: "strength-a",
    blocks: [{ id: "ass1", type: "superset", exercises }],
  });
  const ohp = (weight) => ({ name: "Barbell Overhead Press", loadType: "barbell", sets: [set(weight, 5, "barbell")] });
  const rearDelt = { name: "Rear Delt Fly", loadType: "per_db", sets: [set(16, 15, "per_db")] };
  // The press logged with no weight: nothing to seed a lift state from.
  const unloaded = { name: LSP, loadType: "barbell", sets: [set(null, 12, "barbell"), set(null, 12, "barbell")] };
  /** Each earlier record through the engine as its finish ran it, then the record. */
  const run = (earlier, applied, opts) => {
    for (const r of earlier) {
      H.append("p", r);
      applySessionToEngine("p", r);
    }
    H.append("p", applied);
    return applySessionToEngine("p", applied, opts);
  };
  const OHP_DAY = rec("2026-10-02T10:00:00.000Z", [ohp(61.25)]);

  it("an overhead press of 61.25 x 5 starts Landmine Squeeze Press at 23.75", () => {
    expect(OHP_DAY.blocks[0].exercises[0].sets[0].est1rm).toBe(71.5);
    const out = run([OHP_DAY], rec("2026-10-09T10:00:00.000Z", [unloaded]));
    // 71.5 x 0.75 x 0.45 = 24.1 -> 24, on the barbell's grid 23.75.
    expect(out.wwUpdates[LSP]).toBe(23.75);
    const last = TS.get("p").lifts[LSP].history.at(-1);
    expect(last.decision).toBe("COLD_START");
    expect(last.rationale).toContain("anchor_lift=Barbell Overhead Press");
  });

  it("a record never sizes its own cold start: a heavier press in it leaves 23.75", () => {
    const out = run([OHP_DAY], rec("2026-10-09T10:00:00.000Z", [ohp(70), unloaded]));
    expect(out.wwUpdates[LSP]).toBe(23.75);
    // The next read takes the press the record carried: 81.7.
    expect(deriveMuscleAnchors(H.get("p")).Shoulders.bestE1RM).toBe(81.7);
  });

  it("a rear delt fly alone sets no anchor: the start is the caller's weight, never 80", () => {
    const fly = rec("2026-10-02T10:00:00.000Z", [rearDelt]);
    expect(fly.blocks[0].exercises[0].sets[0].est1rm).toBe(24);
    expect(coldStartFromAnchor(LSP, { bestE1RM: 24 / 0.1 })).toBe(80);
    const out = run([fly], rec("2026-10-09T10:00:00.000Z", [unloaded]), { currentWeights: { [LSP]: 22 } });
    expect(out.wwUpdates[LSP]).toBe(22);
    expect(TS.get("p").lifts[LSP].history.at(-1).rationale).toContain("cold_start_no_anchor");
    localStorage.clear();
    const bare = run([fly], rec("2026-10-09T10:00:00.000Z", [unloaded]));
    expect(bare.wwUpdates).not.toHaveProperty(LSP);
  });
});

// A cooked session never moves an earned working weight: the next W is the
// one in force that day, whatever the session lifted.
describe("a cooked session never moves an earned weight", () => {
  beforeEach(() => localStorage.clear());
  const SQUAT = "Barbell Back Squat";
  const set = (weight, reps, rir) => ({ weight, reps, rir, loadType: "barbell", effectiveLoad: weight, est1rm: weight * (1 + reps / 30) });
  const atKg = (weight, rir) => [0, 1, 2].map(() => set(weight, 5, rir));
  // As the session records it: prescribed is W, whatever the drum was set to.
  const squat = (id, sets, prescribedKg, readiness = "normal") => ({
    v: 2, id, date: id.slice(0, 10), readiness, session: "strength-a",
    blocks: [{ id: "a1", type: "main", exercises: [{
      name: SQUAT, muscle: "Quadriceps", loadType: "barbell",
      prescribed: { sets: 3, reps: 5, weight: prescribedKg },
      sets,
    }] }],
  });
  const apply = (rec) => { H.append("p", rec); return applySessionToEngine("p", rec); };
  const earnAdd = () => {
    TS.save("p", { lifts: { [SQUAT]: {
      currentWeight: 100, sessionsCount: 8, consecutiveAdds: 0, consecutiveHolds: 0, consecutiveLightMisses: 0,
      stallSignal: null, history: [], currentRepRange: { reps: 5, sets: 3, baseReps: 5 },
    } } });
    return apply(squat("2026-10-20T10:00:00.000Z", atKg(100, 3), 100));
  };
  const cookedAfterAdd = (sets) => apply(squat("2026-10-27T10:00:00.000Z", sets, 102.5, "cooked"));
  // W is written by the counted session only; the cooked one writes nothing.
  const leavesW = (out, lift = SQUAT) => {
    expect(out.wwUpdates).not.toHaveProperty(lift);
    expect(out.wrUpdates).not.toHaveProperty(lift);
  };

  it("an add earned before a cooked session survives it", () => {
    expect(earnAdd().wwUpdates[SQUAT]).toBe(102.5);
    leavesW(cookedAfterAdd(atKg(102.5, 2)));
    expect(TS.get("p").lifts[SQUAT]).toMatchObject({ currentWeight: 100, nextPrescribed: 102.5 });
    expect(TS.get("p").lifts[SQUAT].history.at(-1).decision).toBe("ADD");
  });

  it("a cooked session dialled down leaves W", () => {
    expect(earnAdd().wwUpdates[SQUAT]).toBe(102.5);
    leavesW(cookedAfterAdd(atKg(97.5, 2)));
    expect(TS.get("p").lifts[SQUAT]).toMatchObject({ currentWeight: 100, nextPrescribed: 102.5 });
  });

  it("a failed heavier single on a cooked day leaves W", () => {
    expect(earnAdd().wwUpdates[SQUAT]).toBe(102.5);
    leavesW(cookedAfterAdd([set(107.5, 1, 0), set(95, 5, 2), set(95, 5, 2)]));
    expect(TS.get("p").lifts[SQUAT]).toMatchObject({ currentWeight: 100, nextPrescribed: 102.5 });
  });

  it("an assisted cooked session with more help leaves the help in force", () => {
    const LIFT = "Assisted Pull-Up";
    const help = (kg, reps, rir) => ({ weight: kg, reps, rir, loadType: "assisted_bodyweight", bodyweightUsed: 80, effectiveLoad: 80 - kg, est1rm: (80 - kg) * (1 + reps / 30) });
    const pullUp = (id, sets, prescribedKg, readiness = "normal") => ({
      v: 2, id, date: id.slice(0, 10), readiness, session: "strength-b",
      blocks: [{ id: "b1", type: "main", exercises: [{ name: LIFT, loadType: "assisted_bodyweight", prescribed: { sets: 3, reps: 6, weight: prescribedKg }, sets }] }],
    });
    TS.save("p", { lifts: { [LIFT]: {
      currentWeight: 20, sessionsCount: 8, consecutiveAdds: 0, consecutiveHolds: 0, consecutiveLightMisses: 0,
      stallSignal: null, history: [], currentRepRange: { reps: 6, sets: 3, baseReps: 6 },
    } } });
    expect(apply(pullUp("2026-10-20T10:00:00.000Z", [help(20, 6, 3), help(20, 6, 3), help(20, 6, 3)], 20)).wwUpdates[LIFT]).toBe(18.75);
    const cooked = pullUp("2026-10-27T10:00:00.000Z", [help(25, 6, 2), help(25, 6, 2), help(25, 6, 2)], 18.75, "cooked");
    leavesW(apply(cooked), LIFT);
    expect(TS.get("p").lifts[LIFT]).toMatchObject({ currentWeight: 20, nextPrescribed: 18.75 });
  });

  // A Pull-Up logs the added kg on every set; effectiveLoad carries bodyweight.
  const PULL_UP = "Pull-Up";
  const belt = (kg, rir) => ({ weight: kg, reps: 8, rir, loadType: "loaded_bodyweight", bodyweightUsed: 80, effectiveLoad: 80 + kg, est1rm: (80 + kg) * (1 + 8 / 30) });
  const pullUp = (id, kg, rir, prescribedKg, readiness = "normal") => ({
    v: 2, id, date: id.slice(0, 10), readiness, session: "strength-b",
    blocks: [{ id: "bss1", type: "superset", exercises: [{ name: PULL_UP, loadType: "loaded_bodyweight", prescribed: { sets: 3, reps: 8, weight: prescribedKg }, sets: [0, 1, 2].map(() => belt(kg, rir)) }] }],
  });
  const seedPullUp = (currentWeight) => TS.save("p", { lifts: { [PULL_UP]: {
    currentWeight, sessionsCount: 8, consecutiveAdds: 0, consecutiveHolds: 0, consecutiveLightMisses: 0,
    stallSignal: null, history: [], currentRepRange: { reps: 8, sets: 3, baseReps: 8 },
  } } });

  it("a belted Pull-Up keeps its added kg through an unbelted cooked day", () => {
    seedPullUp(10);
    expect(apply(pullUp("2026-10-20T10:00:00.000Z", 10, 3, 10)).wwUpdates[PULL_UP]).toBe(11.25);
    leavesW(apply(pullUp("2026-10-27T10:00:00.000Z", 0, 2, 11.25, "cooked")), PULL_UP);
    expect(TS.get("p").lifts[PULL_UP]).toMatchObject({ currentWeight: 10, nextPrescribed: 11.25 });
  });

  // An unbelted counted session prescribes 0 kg; 5 kg was set outside the
  // engine since, so the cooked record carries 5 as its prescription.
  it("a W set after an unbelted counted session survives a cooked day, belted or not", () => {
    for (const kg of [5, 0]) {
      localStorage.clear();
      seedPullUp(0);
      expect(apply(pullUp("2026-10-20T10:00:00.000Z", 0, 2, 0)).wwUpdates[PULL_UP]).toBe(0);
      leavesW(apply(pullUp("2026-10-27T10:00:00.000Z", kg, 2, 5, "cooked")), PULL_UP);
      expect(TS.get("p").lifts[PULL_UP].currentWeight, `${kg} kg`).toBe(0);
    }
  });

  it("a backfilled counted record older than the lift's newest session still writes W", () => {
    expect(earnAdd().wwUpdates[SQUAT]).toBe(102.5);
    expect(apply(squat("2026-10-13T10:00:00.000Z", atKg(95, 2), 100)).wwUpdates[SQUAT]).toBe(102.5);
  });

  it("a backfilled cooked record older than the lift's newest session writes no W", () => {
    expect(earnAdd().wwUpdates[SQUAT]).toBe(102.5);
    const before = TS.get("p").lifts[SQUAT];
    // Backfilled after the add, so it records today's W.
    const out = apply(squat("2026-10-13T10:00:00.000Z", atKg(95, 2), 102.5, "cooked"));
    expect(out.wwUpdates).not.toHaveProperty(SQUAT);
    expect(TS.get("p").lifts[SQUAT]).toEqual(before);
  });
});

// A cooked day holds the rep target on the rep paths too: nothing written to
// the target, no add counted, the climb as it stands. The next counted session
// carries on as if the cooked day had not happened.
describe("a cooked day holds the rep target on the rep paths", () => {
  beforeEach(() => localStorage.clear());
  const apply = (p, rec) => { H.append(p, rec); return applySessionToEngine(p, rec); };
  const kept = (s) => ({
    consecutiveAdds: s.consecutiveAdds, consecutiveHolds: s.consecutiveHolds, stallSignal: s.stallSignal,
    currentRepRange: s.currentRepRange, nextPrescribed: s.nextPrescribed,
  });
  const lifts = [
    ["Push-Up", { weight: null, loadType: "bodyweight" }],
    // A belted lift with no belt on: its unloaded branch.
    ["Pull-Up", { weight: 0, loadType: "loaded_bodyweight", bodyweightUsed: 80, effectiveLoad: 80 }],
  ];
  for (const [name, load] of lifts) {
    // Live-shaped: every set logs the target the session showed.
    const rec = (day, reps, readiness = "normal") => ({
      v: 2, id: `2026-10-${day}T10:00:00.000Z`, date: `2026-10-${day}`, readiness, session: "strength-b",
      blocks: [{ id: "bss1", type: "superset", exercises: [{ name, loadType: load.loadType, sets: [0, 1, 2].map(() => ({ ...load, reps, rir: 3 })) }] }],
    });
    // Inside an unloaded climb from 9.
    const seed = (p) => TS.save(p, { lifts: { [name]: {
      currentWeight: load.weight, sessionsCount: 5, consecutiveAdds: 1, consecutiveHolds: 0, consecutiveLightMisses: 0,
      stallSignal: null, history: [], currentRepRange: { reps: 10, sets: 3, baseReps: 9, bwClimb: true },
    } } });
    const lift = (p) => TS.get(p).lifts[name];

    it(`${name}: a cooked day writes no target and moves no counter`, () => {
      seed("p");
      expect(apply("p", rec(20, 10)).wrUpdates[name]).toBe(11);
      const before = kept(lift("p"));
      expect(apply("p", rec(23, 11, "cooked")).wrUpdates).not.toHaveProperty(name);
      expect(kept(lift("p"))).toEqual(before);
      expect(lift("p").history.at(-1).decision).toBe("ADD");
    });

    it(`${name}: the next counted session carries on as if the cooked day had not happened`, () => {
      for (const p of ["a", "b"]) {
        seed(p);
        apply(p, rec(20, 10));
      }
      apply("b", rec(23, 11, "cooked"));
      const a = apply("a", rec(27, 11));
      expect(a.wrUpdates[name]).toBe(12);
      expect(apply("b", rec(27, 11))).toEqual(a);
      expect(kept(lift("b"))).toEqual(kept(lift("a")));
    });
  }
});

// A cooked record is history only: it joins history, records its e1RM and
// counts as a session. Everything else in the lift state carries forward.
describe("a cooked record is history only", () => {
  beforeEach(() => localStorage.clear());
  const apply = (rec) => { H.append("p", rec); return applySessionToEngine("p", rec); };
  const COUNTED = new Set(["sessionsCount", "e1RM", "e1RMDate", "sessionsSinceLastPR"]);
  const rest = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !COUNTED.has(k)));
  const rec = (id, name, loadType, sets, readiness, prescribed) => ({
    v: 2, id, date: id.slice(0, 10), readiness, session: "strength-b",
    blocks: [{ id: "b1", type: "main", exercises: [{ name, loadType, ...(prescribed ? { prescribed } : {}), sets }] }],
  });
  const state = (over) => ({
    sessionsCount: 6, sessionsSinceLastPR: 2, e1RM: 50, e1RMDate: "2026-10-01",
    consecutiveAdds: 1, consecutiveHolds: 2, consecutiveLightMisses: 1, stallSignal: "mild",
    nextPrescribed: null, currentRepRange: null,
    history: [{ date: "2026-10-01", weight: null, reps: 8, rir: 2, est1rm: 50, decision: "HOLD", rationale: ["decision_reason=missed_light"] }],
    ...over,
  });
  const paths = [
    ["loaded", "Barbell Back Squat", "barbell",
      state({ currentWeight: 100, nextPrescribed: 100, currentRepRange: { reps: 6, sets: 3, baseReps: 5 }, overrideStreak: 1, overrideFirstSets: [4], overrideTarget: 6 }),
      [0, 1, 2].map(() => ({ weight: 120, reps: 6, rir: 3, loadType: "barbell", effectiveLoad: 120, est1rm: 144 })),
      { sets: 3, reps: 6, weight: 100 }],
    ["belted", "Pull-Up", "loaded_bodyweight",
      state({ currentWeight: 10, nextPrescribed: 11.25, currentRepRange: { reps: 8, sets: 3, baseReps: 8 } }),
      [0, 1, 2].map(() => ({ weight: 5, reps: 8, rir: 4, loadType: "loaded_bodyweight", bodyweightUsed: 80, effectiveLoad: 85, est1rm: 107.7 })),
      { sets: 3, reps: 8, weight: 11.25 }],
    ["bodyweight climb", "Pull-Up", "loaded_bodyweight",
      state({ currentWeight: 0, nextPrescribed: 0, currentRepRange: { reps: 10, sets: 3, baseReps: 9, bwClimb: true } }),
      [0, 1, 2].map(() => ({ weight: 0, reps: 11, rir: 3, loadType: "loaded_bodyweight", bodyweightUsed: 80, effectiveLoad: 80, est1rm: 109.3 })),
      null],
    ["assisted", "Assisted Pull-Up", "assisted_bodyweight",
      state({ currentWeight: 20, nextPrescribed: 18.75, currentRepRange: { reps: 6, sets: 3, baseReps: 6 }, inRecoveryUntil: 2, preDeloadWeight: 20 }),
      [0, 1, 2].map(() => ({ weight: 25, reps: 6, rir: 2, loadType: "assisted_bodyweight", bodyweightUsed: 80, effectiveLoad: 55, est1rm: 66 })),
      { sets: 3, reps: 6, weight: 18.75 }],
    ["rep-only", "Push-Up", "bodyweight",
      state({ currentWeight: null, currentRepRange: { reps: 12, sets: 3, baseReps: 10, bwClimb: true } }),
      [0, 1, 2].map(() => ({ weight: null, reps: 14, rir: 4, loadType: "bodyweight" })),
      null],
  ];
  for (const [path, name, loadType, before, sets, prescribed] of paths) {
    it(`${path}: only history, e1RM and the session count move`, () => {
      TS.save("p", { lifts: { [name]: before } });
      const out = apply(rec("2026-10-27T10:00:00.000Z", name, loadType, sets, "cooked", prescribed));
      expect(out.wwUpdates).toEqual({});
      expect(out.wrUpdates).toEqual({});
      const after = TS.get("p").lifts[name];
      expect(rest(after)).toEqual(rest(before));
      expect(after.sessionsCount).toBe(7);
      expect(H.get("p").map((r) => r.id)).toContain("2026-10-27T10:00:00.000Z");
      const e1rm = sets[0].est1rm;
      if (loadType !== "bodyweight" && e1rm > 50) {
        expect(after).toMatchObject({ e1RM: e1rm, e1RMDate: "2026-10-27", sessionsSinceLastPR: 0 });
      } else {
        expect(after).toMatchObject({ e1RM: 50, e1RMDate: "2026-10-01", sessionsSinceLastPR: 3 });
      }
    });
  }

  it("a repaired rep target is not written on a cooked day", () => {
    const [, name, loadType, before, sets, prescribed] = paths[0];
    TS.save("p", { lifts: { [name]: before } });
    H.append("p", rec("2026-10-27T10:00:00.000Z", name, loadType, sets, "cooked", prescribed));
    const out = applySessionToEngine("p", rec("2026-10-27T10:00:00.000Z", name, loadType, sets, "cooked", prescribed), { repairedReps: { [name]: 5 } });
    expect(out.wrUpdates).toEqual({});
  });

  const SQUAT = "Barbell Back Squat";
  const squat = (id, kg, readiness = "normal", rir = 2) => rec(id, SQUAT, "barbell",
    [0, 1, 2].map(() => ({ weight: kg, reps: 5, rir, loadType: "barbell", effectiveLoad: kg, est1rm: kg * (1 + 5 / 30) })),
    readiness, { sets: 3, reps: 5, weight: kg });
  const seedSquat = (currentWeight) => TS.save("p", { lifts: { [SQUAT]: {
    currentWeight, nextPrescribed: currentWeight, sessionsCount: 8, consecutiveAdds: 0, consecutiveHolds: 0, consecutiveLightMisses: 0,
    stallSignal: null, history: [], currentRepRange: { reps: 5, sets: 3, baseReps: 5 },
  } } });

  it("an earned 102.5 then a cooked day at 87.5 deloads at 65 and re-enters at 90", () => {
    seedSquat(100);
    expect(apply(squat("2026-10-20T10:00:00.000Z", 100, "normal", 3)).wwUpdates[SQUAT]).toBe(102.5);
    apply(squat("2026-10-23T10:00:00.000Z", 87.5, "cooked"));
    expect(TS.get("p").lifts[SQUAT].currentWeight).toBe(100);
    const deloading = startDeload(TS.get("p"), { type: "stall_convergence", lifts: [SQUAT] });
    expect(deloading.mesocycle.activeDeload.preDeloadWeights[SQUAT]).toBe(100);
    expect(computeDeloadPrescription(SQUAT, deloading.lifts[SQUAT], { loadType: "barbell" }).weight).toBe(65);
    const recovering = completeDeload(deloading);
    expect(computeRecoveryPrescription(SQUAT, recovering.lifts[SQUAT], H.get("p"), { loadType: "barbell" }).weight).toBe(90);
  });

  it("a counted 100 then cooked days at 92.5 and 85 report no regression", () => {
    seedSquat(100);
    apply(squat("2026-10-20T10:00:00.000Z", 100));
    apply(squat("2026-10-23T10:00:00.000Z", 92.5, "cooked"));
    apply(squat("2026-10-26T10:00:00.000Z", 85, "cooked"));
    expect(TS.get("p").lifts[SQUAT].history).toHaveLength(1);
    expect(detectDeloadSignals(TS.get("p"), H.get("p")).map((s) => s.type)).not.toContain("regression");
  });

  it("a cooked day in recovery leaves the recovery count and writes no weight", () => {
    seedSquat(100);
    apply(squat("2026-10-20T10:00:00.000Z", 100, "normal", 3));
    TS.save("p", { ...TS.get("p"), lifts: { [SQUAT]: { ...TS.get("p").lifts[SQUAT], inRecoveryUntil: 2, preDeloadWeight: 100 } } });
    const out = apply(squat("2026-10-23T10:00:00.000Z", 60, "cooked"));
    expect(out.wwUpdates).toEqual({});
    expect(out.wrUpdates).toEqual({});
    expect(TS.get("p").lifts[SQUAT]).toMatchObject({ inRecoveryUntil: 2, currentWeight: 100 });
  });

  it("a cooked day in a deload writes the deload of the pre-deload weight and leaves the lift state", () => {
    seedSquat(100);
    TS.save("p", { ...TS.get("p"), mesocycle: { currentPhase: "deload", activeDeload: { startedAt: "2026-10-22T12:00:00.000Z", plannedDays: 7, preDeloadWeights: { [SQUAT]: 100 } } } });
    const before = TS.get("p").lifts[SQUAT];
    const out = apply(squat("2026-10-23T10:00:00.000Z", 50, "cooked"));
    expect(out.stillInDeload).toBe(true);
    expect(out.wwUpdates).toEqual({ [SQUAT]: 65 });
    expect(out.wrUpdates).toEqual({});
    expect(rest(TS.get("p").lifts[SQUAT])).toEqual(rest(before));
  });

  // Pre-deload 100 (102.5 earned): deload 65, re-entry 90.
  const deloadFrom102 = () => {
    seedSquat(100);
    expect(apply(squat("2026-10-20T10:00:00.000Z", 100, "normal", 3)).wwUpdates[SQUAT]).toBe(102.5);
    const ts = startDeload(TS.get("p"), { type: "stall_convergence", lifts: [SQUAT] });
    // Accepted Wednesday 21 October: the window runs to Monday 26th.
    TS.replaceState("p", { ...ts, mesocycle: { ...ts.mesocycle, activeDeload: { ...ts.mesocycle.activeDeload, startedAt: "2026-10-21T12:00:00.000Z", startDate: "2026-10-21", plannedDays: 5 } } });
  };

  it("a cooked session inside a deload shows the deload weight next, not one from its sets", () => {
    deloadFrom102();
    const before = TS.get("p").lifts[SQUAT];
    const out = apply(squat("2026-10-22T10:00:00.000Z", 40, "cooked"));
    expect(out.stillInDeload).toBe(true);
    expect(out.wwUpdates).toEqual({ [SQUAT]: 65 });
    expect(rest(TS.get("p").lifts[SQUAT])).toEqual(rest(before));
  });

  it("a cooked session that closes the deload leaves the next prescription at the re-entry weight", () => {
    deloadFrom102();
    apply(squat("2026-10-22T10:00:00.000Z", 65));
    const before = TS.get("p").lifts[SQUAT];
    const out = apply(squat("2026-10-26T10:00:00.000Z", 40, "cooked"));
    expect(out.justCompletedDeload).toBe(true);
    expect(out.wwUpdates).toEqual({ [SQUAT]: 90 });
    expect(out.wrUpdates).toEqual({});
    const after = TS.get("p").lifts[SQUAT];
    expect(after).toMatchObject({ inRecoveryUntil: 3, preDeloadWeight: 100 });
    const unscheduled = (s) => rest({ ...s, inRecoveryUntil: undefined, preDeloadWeight: undefined });
    expect(unscheduled(after)).toEqual(unscheduled(before));
  });

  it("a cooked session after a window with no session in it closes the deload as rested: no re-entry", () => {
    deloadFrom102();
    // A stored weight other than the pre-deload one returns to it.
    P.saveWeights("p", { [SQUAT]: 65 });
    const out = apply(squat("2026-10-27T10:00:00.000Z", 40, "cooked"));
    expect(out).toMatchObject({ deloadEnded: "rested", justCompletedDeload: false, stillInDeload: false });
    expect(out.wwUpdates).toEqual({ [SQUAT]: 100 });
    expect(TS.get("p").mesocycle.activeDeload).toBeNull();
    expect(TS.get("p").lifts[SQUAT].inRecoveryUntil ?? 0).toBe(0);
  });

  it("a cooked first session after the deload closed elsewhere writes the re-entry and keeps the count", () => {
    seedSquat(65);
    TS.save("p", { ...TS.get("p"), lifts: { [SQUAT]: { ...TS.get("p").lifts[SQUAT], inRecoveryUntil: 3, preDeloadWeight: 100 } } });
    const out = apply(squat("2026-10-23T10:00:00.000Z", 40, "cooked"));
    expect(out.wwUpdates).toEqual({ [SQUAT]: 90 });
    expect(TS.get("p").lifts[SQUAT]).toMatchObject({ inRecoveryUntil: 3, preDeloadWeight: 100, currentWeight: 65 });
  });

  it("a cooked session in an ordinary week still writes nothing", () => {
    seedSquat(100);
    apply(squat("2026-10-20T10:00:00.000Z", 100, "normal", 3));
    const out = apply(squat("2026-10-23T10:00:00.000Z", 40, "cooked"));
    expect(out).toMatchObject({ wwUpdates: {}, wrUpdates: {}, justCompletedDeload: false, stillInDeload: false });
  });
});

// A deload day's weight is the deload multiplier of the pre-deload weight for
// the whole deload, however often the lift is visited and whatever was lifted.
describe("a deload day's weight is the deload of the pre-deload weight", () => {
  beforeEach(() => localStorage.clear());
  const apply = (rec) => { H.append("p", rec); return applySessionToEngine("p", rec); };
  const rec = (id, name, loadType, sets, readiness = "normal", prescribed = null) => ({
    v: 2, id, date: id.slice(0, 10), readiness, session: "strength-a",
    blocks: [{ id: "a1", type: "main", exercises: [{ name, loadType, ...(prescribed ? { prescribed } : {}), sets }] }],
  });
  const SQUAT = "Barbell Back Squat";
  const squat = (day, kg, readiness = "normal") => rec(`2026-10-${day}T10:00:00.000Z`, SQUAT, "barbell",
    [0, 1, 2].map(() => ({ weight: kg, reps: 5, rir: 2, loadType: "barbell", effectiveLoad: kg, est1rm: kg * (1 + 5 / 30) })),
    readiness, { sets: 3, reps: 5, weight: kg });
  const state = (currentWeight, reps = 5) => ({
    currentWeight, nextPrescribed: currentWeight, sessionsCount: 8, consecutiveAdds: 0, consecutiveHolds: 0, consecutiveLightMisses: 0,
    stallSignal: null, history: [], currentRepRange: { reps, sets: 3, baseReps: reps },
  });
  // Deload started 2026-10-21: days 22-24 are inside it, the 25th closes it.
  const deload = (lifts, preDeloadWeights) => TS.save("p", { lifts, mesocycle: {
    currentPhase: "deload", activeDeload: { startedAt: new Date("2026-10-21T12:00:00").toISOString(), plannedDays: 7, preDeloadWeights },
  } });
  const written = (out) => out.wwUpdates[SQUAT];

  it("from a pre-deload 100, deload days logged at 65 write 65 each time", () => {
    deload({ [SQUAT]: state(100) }, { [SQUAT]: 100 });
    expect(written(apply(squat(22, 65)))).toBe(65);
    expect(TS.get("p").lifts[SQUAT].currentWeight).toBe(65);
    expect(written(apply(squat(23, 65)))).toBe(65);
    expect(written(apply(squat(24, 65)))).toBe(65);
  });

  it("normal, cooked, normal write 65, 65, 65", () => {
    deload({ [SQUAT]: state(100) }, { [SQUAT]: 100 });
    expect([22, 23, 24].map((d, i) => written(apply(squat(d, 65, i === 1 ? "cooked" : "normal"))))).toEqual([65, 65, 65]);
  });

  it("a cooked day after a deload day at 65 writes 65, not the deload of the stored 65", () => {
    deload({ [SQUAT]: state(100) }, { [SQUAT]: 100 });
    apply(squat(22, 65));
    expect(TS.get("p").lifts[SQUAT].currentWeight).toBe(65);
    expect(written(apply(squat(23, 65, "cooked")))).toBe(65);
  });

  it("a deload day dialled to 60 or 70 still writes 65", () => {
    for (const kg of [60, 70]) {
      localStorage.clear();
      deload({ [SQUAT]: state(100) }, { [SQUAT]: 100 });
      expect(written(apply(squat(22, kg))), `${kg}`).toBe(65);
      expect(written(apply(squat(23, kg))), `${kg}`).toBe(65);
    }
  });

  it("a stored weight already compounded to 42.5 goes back to 65 on the next deload day", () => {
    deload({ [SQUAT]: state(42.5) }, { [SQUAT]: 100 });
    expect(written(apply(squat(23, 42.5)))).toBe(65);
  });

  it("a lift with no snapshot entry deloads from what was lifted", () => {
    deload({ [SQUAT]: state(100) }, {});
    expect(written(apply(squat(22, 80)))).toBe(52.5);
  });

  it("a belted lift deloads its added load from the snapshot: +10 writes 6.25 each day", () => {
    const pullUp = (day, kg) => rec(`2026-10-${day}T10:00:00.000Z`, "Pull-Up", "loaded_bodyweight",
      [0, 1, 2].map(() => ({ weight: kg, reps: 6, rir: 2, loadType: "loaded_bodyweight", bodyweightUsed: 80, effectiveLoad: 80 + kg, est1rm: (80 + kg) * 1.2 })),
      "normal", { sets: 3, reps: 6, weight: kg });
    deload({ "Pull-Up": state(10, 6) }, { "Pull-Up": 10 });
    expect(apply(pullUp(22, 6.25)).wwUpdates["Pull-Up"]).toBe(6.25);
    expect(apply(pullUp(23, 6.25)).wwUpdates["Pull-Up"]).toBe(6.25);
  });

  it("an assisted lift holds the help it used, and a bodyweight lift writes no weight", () => {
    const assisted = (day, kg) => rec(`2026-10-${day}T10:00:00.000Z`, "Assisted Pull-Up", "assisted_bodyweight",
      [0, 1].map(() => ({ weight: kg, reps: 3, rir: 4, loadType: "assisted_bodyweight", bodyweightUsed: 80, effectiveLoad: 80 - kg, est1rm: (80 - kg) * 1.1 })));
    const pushUp = (day) => rec(`2026-10-${day}T10:00:00.000Z`, "Push-Up", "bodyweight",
      [0, 1].map(() => ({ weight: null, reps: 6, rir: 4, loadType: "bodyweight" })));
    deload({ "Assisted Pull-Up": state(20, 6), "Push-Up": state(null, 12) }, { "Assisted Pull-Up": 20 });
    expect(apply(assisted(22, 25)).wwUpdates["Assisted Pull-Up"]).toBe(25);
    const out = apply(pushUp(22));
    expect(out.wwUpdates).not.toHaveProperty("Push-Up");
    expect(out.wrUpdates).toEqual({});
  });

  it("the first session after the window re-enters at 90 and the ordinary climb follows", () => {
    deload({ [SQUAT]: state(100) }, { [SQUAT]: 100 });
    expect(written(apply(squat(22, 65)))).toBe(65);
    expect(written(apply(squat(23, 65)))).toBe(65);
    // Still inside the seven-day window (21 to 27 October).
    expect(written(apply(squat(27, 65)))).toBe(65);
    // The re-entry session itself (its card shows 90) closes the deload and climbs as an ordinary one.
    const closing = apply(squat(28, 90));
    expect(closing.justCompletedDeload).toBe(true);
    expect(written(closing)).toBe(92.5);
    expect(written(apply(squat(30, 92.5)))).toBe(95);
  });
});
