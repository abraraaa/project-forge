// @vitest-environment jsdom
// A session started with every set skipped: one mark per date, outside
// history, merged per date, and shown to a trainer as its own line.
import { describe, it, expect, beforeEach } from "vitest";
import { SK, getLocalProfile } from "../lib/storage.js";
import { mergeMeta, mergeSkippedDays } from "../lib/sync-merge.js";
import { projectForTrainer, VIEW_KEYS } from "../lib/trainer-view.js";
import { addDaysIso, todayLocalIso } from "../lib/dates.js";

beforeEach(() => localStorage.clear());

describe("SK: the started-all-skipped mark", () => {
  it("marks a date once, overwritten in place, and never touches history", () => {
    SK.mark("Sam", "2026-12-01");
    const first = SK.getRaw("Sam")["2026-12-01"].updatedAt;
    SK.mark("Sam", "2026-12-01");
    SK.mark("Sam", "2026-12-03");
    expect(Object.keys(SK.getRaw("Sam"))).toEqual(["2026-12-01", "2026-12-03"]);
    expect(typeof first).toBe("string");
    expect(localStorage.getItem("forge:Sam:history")).toBeNull();
  });

  it("ignores a missing profile or a date that isn't one", () => {
    SK.mark("", "2026-12-01");
    SK.mark("Sam", "yesterday");
    expect(SK.getRaw("Sam")).toEqual({});
  });

  it("rides the sync payload's meta", () => {
    SK.mark("Sam", "2026-12-01");
    expect(Object.keys(getLocalProfile("Sam").meta.skippedDays)).toEqual(["2026-12-01"]);
  });
});

describe("mergeSkippedDays", () => {
  it("unions dates, newer updatedAt wins per date, and drops none", () => {
    const l = { "2026-12-01": { updatedAt: "2026-12-01T10:00:00Z" }, "2026-12-02": { updatedAt: "2026-12-02T10:00:00Z" } };
    const r = { "2026-12-01": { updatedAt: "2026-12-01T11:00:00Z" }, "2026-12-03": { updatedAt: "2026-12-03T10:00:00Z" } };
    expect(mergeSkippedDays(l, r)).toEqual({
      "2026-12-01": { updatedAt: "2026-12-01T11:00:00Z" },
      "2026-12-02": { updatedAt: "2026-12-02T10:00:00Z" },
      "2026-12-03": { updatedAt: "2026-12-03T10:00:00Z" },
    });
  });

  it("mergeMeta carries it only when a side has it", () => {
    expect("skippedDays" in mergeMeta({}, {})).toBe(false);
    expect(mergeMeta({ skippedDays: { "2026-12-01": { updatedAt: "x" } } }, {}).skippedDays).toEqual({ "2026-12-01": { updatedAt: "x" } });
  });
});

describe("the trainer view's skipped dates", () => {
  const today = todayLocalIso();
  const day = (n) => /** @type {string} */ (addDaysIso(today, -n));
  const session = (date) => ({ v: 2, id: `${date}T07:00:00.000Z`, date, session: "strength A", blocks: [{ type: "main", exercises: [{ name: "Barbell Back Squat", sets: [{ weight: 100, reps: 5, rpe: 8 }] }] }] });

  it("lists bare dates in the window, oldest first, leaving out a date with a session", () => {
    const stamp = { updatedAt: "2026-12-01T10:00:00Z" };
    const out = projectForTrainer({
      meta: { skippedDays: { [day(3)]: stamp, [day(1)]: stamp, [day(5)]: stamp, [day(400)]: stamp, [addDaysIso(today, 2)]: stamp, nope: stamp } },
      history: [session(day(5))],
    }, { todayIso: today });
    expect(out.skipped).toEqual([day(3), day(1)]);
    expect(VIEW_KEYS.root).toContain("skipped");
  });

  it("adds no key when there is nothing to list", () => {
    expect("skipped" in projectForTrainer({ meta: {}, history: [] }, { todayIso: today })).toBe(false);
  });
});
