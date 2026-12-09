import { describe, it, expect } from "vitest";
import { deloadCompleteLine } from "../lib/progression.js";

describe("deload complete names what was held", () => {
  const deload = {
    startedAt: "2026-12-07T09:00:00.000Z", startDate: "2026-12-07", plannedDays: 7,
    preDeloadWeights: { "Barbell Back Squat": 100, "Barbell Bench Press": 80, "Hex Bar Deadlift": 140, "Pull-Up": 0 },
  };
  const rec = (date, names) => ({ date, blocks: [{ type: "main", exercises: names.map((name) => ({ name, sets: [{ weight: 60, reps: 5, rpe: "normal" }] })) }] });
  const all = ["Barbell Back Squat", "Barbell Bench Press", "Hex Bar Deadlift", "Pull-Up"];

  it("names the snapshotted main lifts trained in the window that come back by load", () => {
    const records = [rec("2026-12-07", ["Barbell Back Squat", "Barbell Bench Press"]), rec("2026-12-09", ["Hex Bar Deadlift", "Pull-Up"])];
    expect(deloadCompleteLine(all, deload, records))
      .toBe("Deload complete. Barbell Back Squat, Barbell Bench Press and Hex Bar Deadlift ran lighter for a week; each returns at 90% on its first session back.");
  });

  it("never names a lift skipped during the deload, or trained outside it", () => {
    const records = [rec("2026-12-01", ["Barbell Bench Press"]), rec("2026-12-09", ["Barbell Back Squat"])];
    expect(deloadCompleteLine(all, deload, records))
      .toBe("Deload complete. Barbell Back Squat ran lighter for a week; it returns at 90% on its first session back.");
  });

  it("falls back to the plain line with nothing to name", () => {
    expect(deloadCompleteLine(all, null, [rec("2026-12-09", all)])).toBe("Deload complete. Welcome back.");
    expect(deloadCompleteLine(all, deload, [])).toBe("Deload complete. Welcome back.");
  });
});
