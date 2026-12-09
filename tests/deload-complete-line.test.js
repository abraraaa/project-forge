import { describe, it, expect } from "vitest";
import { deloadCompleteLine } from "../lib/progression.js";

describe("deload complete names what was held", () => {
  const deload = { preDeloadWeights: { "Barbell Back Squat": 100, "Barbell Bench Press": 80, "Hex Bar Deadlift": 140, "Pull-Up": 0 } };

  it("names the snapshotted main lifts that come back by load", () => {
    expect(deloadCompleteLine(["Barbell Back Squat", "Barbell Bench Press", "Hex Bar Deadlift", "Pull-Up"], deload))
      .toBe("Deload complete. Barbell Back Squat, Barbell Bench Press and Hex Bar Deadlift ran lighter for a week; next time they come back at 90%.");
  });

  it("never names a lift the deload didn't snapshot", () => {
    expect(deloadCompleteLine(["Barbell Back Squat", "Power Clean"], deload))
      .toBe("Deload complete. Barbell Back Squat ran lighter for a week; next time it comes back at 90%.");
  });

  it("falls back to the plain line with nothing to name", () => {
    expect(deloadCompleteLine(["Barbell Back Squat"], null)).toBe("Deload complete. Welcome back.");
    expect(deloadCompleteLine([], deload)).toBe("Deload complete. Welcome back.");
  });
});
