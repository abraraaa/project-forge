// @vitest-environment jsdom
// Home's main-lift card: last time reads the lift's last loaded session, in kg,
// with effort normalised from either a number or an older effort label.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import HomeScreen from "../../components/HomeScreen.jsx";
import { WEEK, SESSIONS } from "../../lib/programme.js";
import { makeDayContext, resolveRange, sessionsFrom } from "../../lib/day-state.js";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const wk = (...types) => types.map((type) => ({ ...WEEK.find((d) => d.type === type), type }));
const MWF = wk("strength", "rest", "strength", "rest", "strength", "cardio", "rest");

function setup(history) {
  const ctx = makeDayContext({ todayIso: "2026-09-25", weekFor: () => MWF });
  const week = resolveRange(ctx, "2026-09-21", "2026-09-27");
  const strengthDaySessions = sessionsFrom(week);
  const main = SESSIONS[strengthDaySessions[4]].blocks.find((b) => b.type === "main").ex.name;
  render(<HomeScreen rhythm={{ completed: 0, expected: 0, ratio: 0 }} profileName="t"
    userWeek={week.map((d) => d.shown)} strengthDaySessions={strengthDaySessions}
    dayStates={week.map((d) => ({ status: d.status, coveredBy: d.coveredBy }))}
    workingWeights={{ [main]: 100 }} history={history(main)} />);
  return screen.getByText(/^Main lifts?$/).parentElement.textContent.replace(/\s+/g, " ");
}

const rec = (date, name, set, extra = {}) => ({
  id: `${date}T10:00:00.000Z`, date, readiness: "normal", ...extra,
  blocks: [{ id: "a1", type: "main", exercises: [{ name, loadType: "barbell", sets: [{ loadType: "barbell", ...set }] }] }],
});

describe("Home's main-lift card", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 8, 25, 9, 0)); });

  it("reads an older effort label instead of crashing", () => {
    const card = setup((main) => [rec("2026-09-21", main, { weight: 95, reps: 5, rpe: "Hard" })]);
    expect(card).toMatch(/Last (time )?95 kg × 5 @ \d/);
  });

  it("skips a travel session for last time", () => {
    const card = setup((main) => [
      rec("2026-09-18", main, { weight: 92.5, reps: 5, rpe: 8 }),
      rec("2026-09-23", main, { weight: 0, reps: 12, rpe: 7, loadType: "bodyweight" }, { travel: true }),
    ]);
    expect(card).toMatch(/Last (time )?92\.5 kg × 5 @ 8/);
  });
});
