// @vitest-environment jsdom
// Home's main-lift card for a loaded-bodyweight main without a working weight
// reads "from bodyweight +", the same order as the session list rows.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("../../lib/programme.js", async (importOriginal) => {
  const real = await importOriginal();
  const pullUp = { name: "Weighted Pull-Up", reps: 6, weight: 8, muscle: "Lats", loadType: "loaded_bodyweight", loadProfile: "moderate_mid_rep" };
  const SESSIONS = real.SESSIONS.map((s) => ({ ...s, blocks: s.blocks.map((b) => (b.type === "main" && b.ex ? { ...b, ex: { ...b.ex, ...pullUp } } : b)) }));
  return { ...real, SESSIONS };
});

const { default: HomeScreen } = await import("../../components/HomeScreen.jsx");
const { WEEK } = await import("../../lib/programme.js");
const { makeDayContext, resolveRange, sessionsFrom } = await import("../../lib/day-state.js");

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Home's main-lift card, optional load", () => {
  it("puts 'from' before the bodyweight prefix", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 25, 9, 0));
    const MWF = ["strength", "rest", "strength", "rest", "strength", "cardio", "rest"].map((type) => ({ ...WEEK.find((d) => d.type === type), type }));
    const ctx = makeDayContext({ todayIso: "2026-09-25", weekFor: () => MWF });
    const week = resolveRange(ctx, "2026-09-21", "2026-09-27");
    render(<HomeScreen rhythm={{ completed: 0, expected: 0, ratio: 0 }} profileName="t"
      userWeek={week.map((d) => d.shown)} strengthDaySessions={sessionsFrom(week)}
      dayStates={week.map((d) => ({ status: d.status, coveredBy: d.coveredBy }))} />);
    const card = screen.getByText(/^Main lifts?$/).parentElement.textContent.replace(/\s+/g, " ");
    expect(card).toContain("from bodyweight +");
    expect(card).not.toContain("+ from");
  });
});
