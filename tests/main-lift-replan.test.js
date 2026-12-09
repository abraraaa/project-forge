// @vitest-environment jsdom
// A main-lift swap changes weekly volume with the accessories unchanged. The
// block re-plans only when the new lift breaks a band (2026-09-25; ~1.2% of
// solved config × swap combinations did, e.g. Push Press for Power Clean
// left Upper Back out of band).
import { describe, it, expect, beforeEach } from "vitest";
import { P, PB, F, LS, getLocalProfile } from "../lib/storage.js";
import { solveRotation, bandViolations, FOCUS_VOLUME_PROFILES } from "../lib/rotation-solver.js";
import { saveMainLiftCore, saveFocusCore, resetProgrammeCore, replanSeed, replanBlock, resetConfigFor } from "../lib/profile-actions.js";
import { ROTATION_REVISED, FOCUS_OPTIONS, mainLiftOptions } from "../lib/programme.js";
import { applyTrainerRows } from "../lib/trainer-sync.js";
import { validateOp } from "../lib/trainer-change.js";
import { computeWeeklyVolume, VOLUME_TARGETS } from "../lib/volume-audit.js";
import { SESSIONS, applyRotationToSession } from "../lib/programme.js";
import { todayLocalIso } from "../lib/dates.js";

const mulberry = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const setup = (seed) => {
  const { config } = solveRotation({ history: {}, focus: "Forged", mainLifts: {}, rng: mulberry(seed) });
  PB.save({ number: 3, startDate: "2026-09-22", config, history: {} });
  F.save("sam", "Forged");
  return config;
};

describe("main-lift change keeps the week in band", () => {
  beforeEach(() => { localStorage.clear(); P.add("sam"); P.setActive("sam"); });

  it("a swap that breaks a band re-plans the block's accessories", () => {
    // Seed 11: Push Press for Power Clean leaves Upper Back out of band.
    const before = setup(11);
    expect(bandViolations(before, { focus: "Forged", mainLifts: { "Power Clean": "Push Press" } })).toContain("Upper Back");
    const { summary, mainLifts } = saveMainLiftCore("sam", "Power Clean", "Push Press");
    expect(mainLifts["Power Clean"]).toBe("Push Press");
    expect(summary?.reason).toBe("main_lift");
    const after = PB.get();
    expect(after.number).toBe(3);                    // same block
    expect(after.startDate).toBe("2026-09-22");
    expect(bandViolations(after.config, { focus: "Forged", mainLifts }).length).toBe(0);
  });

  it("a swap that stays in band leaves the accessories alone", () => {
    const before = setup(4);
    expect(bandViolations(before, { focus: "Forged", mainLifts: { "Barbell Bench Press": "Dumbbell Bench Press" } })).toEqual([]);
    const { summary } = saveMainLiftCore("sam", "Barbell Bench Press", "Dumbbell Bench Press");
    expect(summary).toBeNull();
    expect(PB.get().config).toEqual(before);
  });

  it("back to the default lift is a choice like any other", () => {
    setup(4);
    saveMainLiftCore("sam", "Power Clean", "Push Press");
    const { mainLifts } = saveMainLiftCore("sam", "Power Clean", null);
    expect(mainLifts["Power Clean"]).toBe("Power Clean");
  });
});

// The template week is in band under every focus and every main-lift
// combination (since Strong's mains took a fourth set and its dropped
// supersets keep one lift each, 2026-12-09), so a choice made on template
// accessories, the first run and the accessory reset never re-plan. The
// re-plan entry points are pinned on a solved Forged week instead: seed 11,
// where Push Press for Power Clean leaves Upper Back out of band.
describe("the template is in band, so a choice on it never re-plans", () => {
  beforeEach(() => { localStorage.clear(); P.add("sam"); P.setActive("sam"); F.save("sam", "Strong"); });

  it("every focus × every main-lift combination: the template week is in band", () => {
    const mains = SESSIONS.flatMap((s) => s.blocks.filter((b) => b.type === "main").map((b) => b.ex.name));
    let combos = [{}];
    for (const m of mains) {
      const next = [];
      for (const c of combos) for (const o of mainLiftOptions(m)) next.push(o === m ? c : { ...c, [m]: o });
      combos = next;
    }
    expect(combos.length).toBeGreaterThan(100);
    for (const focus of FOCUS_OPTIONS) {
      for (const mainLifts of combos) expect(bandViolations({}, { focus, mainLifts }), `${focus} ${JSON.stringify(mainLifts)}`).toEqual([]);
    }
  });

  it("the user's own change on template accessories leaves them alone", () => {
    PB.save({ number: 2, startDate: "2026-10-19", config: {}, history: {} });
    expect(saveMainLiftCore("sam", "Hex Bar Deadlift", "Romanian Deadlift").summary).toBeNull();
    expect(PB.get().config).toEqual({});
  });

  it("a reset with a lift chosen lands on the plain template", () => {
    const { config: rotated } = solveRotation({ history: {}, focus: "Strong", mainLifts: { "Hex Bar Deadlift": "Romanian Deadlift" }, rng: mulberry(7) });
    PB.save({ number: 4, startDate: "2026-10-05", config: rotated, history: {} });
    P.setMainLift("sam", "Hex Bar Deadlift", "Romanian Deadlift");
    const { next, summary } = resetProgrammeCore("sam");
    expect(next.config).toEqual({});
    expect(next.number).toBe(4);
    expect(summary).toBeNull();
    expect(resetConfigFor({ number: 4, focus: "Strong", mainLifts: P.getMainLifts("sam") })).toEqual({});
  });

  it("resetting accessories in band lands on the plain template, with nothing to report", () => {
    const { config: rotated } = solveRotation({ history: {}, focus: "Strong", mainLifts: {}, rng: mulberry(7) });
    PB.save({ number: 4, startDate: "2026-10-05", config: rotated, history: {} });
    const { next, summary } = resetProgrammeCore("sam");
    expect(next.config).toEqual({});
    expect(summary).toBeNull();
  });

  it("a focus change with the lift already chosen solves against it", () => {
    F.save("sam", "Forged");
    P.setMainLift("sam", "Hex Bar Deadlift", "Romanian Deadlift");
    const { next, summary } = saveFocusCore("sam", "Strong");
    expect(summary.report.outOfBand).toEqual([]);
    expect(bandViolations(next.config, { focus: "Strong", mainLifts: P.getMainLifts("sam") })).toEqual([]);
  });
});

// Two devices making one change solve one week: a re-plan is seeded (the
// block, the main lifts, the focus and the library revision), so the merge
// never has two in-band weeks to choose from.
describe("a re-plan is seeded: one change, one week", () => {
  const PC = "Power Clean";
  const PP = "Push Press";
  /** A device holding the synced state: Forged, the seed-11 week, block 2. */
  const device = () => {
    localStorage.clear(); P.add("sam"); P.setActive("sam"); F.save("sam", "Forged");
    const { config } = solveRotation({ history: {}, focus: "Forged", mainLifts: {}, rng: mulberry(11) });
    PB.save({ number: 2, startDate: "2026-10-19", config, history: {} });
    return config;
  };
  const trainerRow = (letter) => {
    const local = getLocalProfile("sam");
    const { change: c } = validateOp({ kind: "mainLift", canonical: PC, choice: PP },
      { meta: local.meta, history: local.history, todayIso: todayLocalIso(), phase: "apply" });
    const set = "hws_" + letter.repeat(26);
    return { id: `${set}.0`, set, kind: c.kind, target: c.target, from: c.from, before: c.before, after: c.after,
      basis: c.basis, at: 1_000, appliedAt: null, undone: false, by: "Alex" };
  };
  /** The week a device lands on after applying one trainer change. */
  const applied = (letter) => {
    device();
    expect(applyTrainerRows("sam", { rows: [trainerRow(letter)] })?.wrote).toBe(true);
    return PB.get().config;
  };

  it("the key: the block number, the main lifts in any order, the focus and the rotation revision", () => {
    const lifts = { "Hex Bar Deadlift": "Romanian Deadlift", "Barbell Back Squat": "Front Squat" };
    const key = replanSeed({ number: 2, mainLifts: lifts, focus: "Strong" });
    expect(replanSeed({ number: 2, mainLifts: { "Barbell Back Squat": "Front Squat", "Hex Bar Deadlift": "Romanian Deadlift" }, focus: "Strong" })).toBe(key);
    // A lift set back to its default is stored as itself and changes nothing.
    expect(replanSeed({ number: 2, mainLifts: { ...lifts, "Barbell Bench Press": "Barbell Bench Press" }, focus: "Strong" })).toBe(key);
    expect(key).toContain(ROTATION_REVISED);
    expect(replanSeed({ number: 3, mainLifts: lifts, focus: "Strong" })).not.toBe(key);
    expect(replanSeed({ number: 2, mainLifts: { "Hex Bar Deadlift": "Romanian Deadlift" }, focus: "Strong" })).not.toBe(key);
    expect(replanSeed({ number: 2, mainLifts: lifts, focus: "Forged" })).not.toBe(key);
  });

  it("the same key gives the same picks on two calls", () => {
    const config = device();
    const block = { config, number: 2, focus: "Forged", mainLifts: { [PC]: PP } };
    const a = replanBlock(block);
    expect(Object.keys(a.config).length).toBeGreaterThan(0);
    expect(replanBlock(block).config).toEqual(a.config);
  });

  it("a reset's week is solved once per key, however often home asks", () => {
    const block = { number: 2, focus: "Strong", mainLifts: { "Hex Bar Deadlift": "Romanian Deadlift" } };
    const week = resetConfigFor(block);
    expect(resetConfigFor({ ...block, mainLifts: { "Hex Bar Deadlift": "Romanian Deadlift", "Barbell Back Squat": "Barbell Back Squat" } })).toBe(week);
    expect(resetConfigFor(block)).toBe(week);
  });

  it("two devices making the user's own change land the same week", () => {
    device();
    expect(saveMainLiftCore("sam", PC, PP).summary?.reason).toBe("main_lift");
    const first = PB.get().config;
    device();
    saveMainLiftCore("sam", PC, PP);
    expect(PB.get().config).toEqual(first);
  });

  it("a trainer's change lands the week the user's own change lands, on every device and whatever its id", () => {
    const first = applied("a");
    expect(Object.keys(first).length).toBeGreaterThan(0);
    expect(applied("a")).toEqual(first);
    expect(applied("b")).toEqual(first);
    device();
    saveMainLiftCore("sam", PC, PP);
    expect(PB.get().config).toEqual(first);
  });
});
