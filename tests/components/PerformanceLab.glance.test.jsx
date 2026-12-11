// @vitest-environment jsdom
// PerformanceLab — what the glance says: half-kilo estimates, one gain
// basis shared by the row and its chart, a mark for a best this block,
// and readiness said in words rather than drawn as a bar.

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import PerformanceLab from "../../components/PerformanceLab.jsx";
import { addDaysIso, todayLocalIso, isoDayMonth } from "../../lib/dates.js";

afterEach(() => { cleanup(); });

const today = todayLocalIso();
const daysAgo = (n) => addDaysIso(today, -n);

function session(date, exercises, readiness = "normal") {
  return { v: 2, id: `${date}T10:00:00.000Z`, date, readiness, session: "strength A",
    blocks: [{ id: "main", type: "main", exercises }] };
}
const squat = (weight, reps) => ({ name: "Barbell Back Squat", muscle: "Quads", loadType: "barbell",
  sets: [{ weight, reps }, { weight, reps }] });
const rowFor = (lift) => screen.getByRole("button", { name: new RegExp(`^${lift}: estimated 1RM`) });

describe("PerformanceLab — the glance", () => {
  it("prints the estimate to the half kilo", () => {
    // Epley 101 x 5 = 117.83 kg.
    render(<PerformanceLab history={[session(daysAgo(40), [squat(95, 5)]), session(daysAgo(2), [squat(101, 5)])]} onBack={() => {}} />);
    expect(rowFor("Barbell Back Squat").getAttribute("aria-label")).toMatch(/estimated 1RM 118 kg/);
  });

  it("the opened chart counts its gain from the same 28-day base as the row, and says since when", () => {
    const history = [
      session(daysAgo(60), [squat(80, 5)]),
      session(daysAgo(20), [squat(95, 5)]),
      session(daysAgo(2), [squat(100, 5)]),
    ];
    render(<PerformanceLab history={history} onBack={() => {}} />);
    const row = rowFor("Barbell Back Squat");
    const rowGain = row.getAttribute("aria-label").match(/1RM [\d.]+ kg, (\+[\d.]+) kg vs 28 days ago/)[1];
    fireEvent.click(row);
    const header = screen.getByText(/since /).parentElement.textContent;
    expect(header).toContain(`${rowGain}.0 kg`.replace(/\.5\.0/, ".5"));
    expect(header).toContain(`since ${isoDayMonth(daysAgo(20))}`);
  });

  it("marks a best set inside the last four weeks on the row itself", () => {
    render(<PerformanceLab history={[session(daysAgo(40), [squat(90, 5)]), session(daysAgo(3), [squat(100, 5)])]} onBack={() => {}} />);
    expect(screen.getByTestId("row-best")).toBeTruthy();
    expect(rowFor("Barbell Back Squat").getAttribute("aria-label")).toMatch(/a best this block/);
  });

  it("leaves the mark off when the best is older than the block", () => {
    render(<PerformanceLab history={[session(daysAgo(60), [squat(120, 5)]), session(daysAgo(3), [squat(100, 5)])]} onBack={() => {}} />);
    expect(screen.queryByTestId("row-best")).toBeNull();
  });

  it("draws no readiness bar", () => {
    const history = [1, 5, 9, 13].map((n) => session(daysAgo(n), [squat(100, 5)]));
    render(<PerformanceLab history={history} onBack={() => {}} />);
    expect(screen.queryByText(/How you.ve shown up/)).toBeNull();
    expect(screen.queryByText(/^Fresh ·/)).toBeNull();
  });

  it("says so in words when a third of recent sessions came in cooked", () => {
    const history = [1, 5, 9, 13].map((n, i) => session(daysAgo(n), [squat(100, 5)], i < 2 ? "cooked" : "normal"));
    render(<PerformanceLab history={history} onBack={() => {}} />);
    expect(screen.getByText(/cooked for a third of your sessions lately/)).toBeTruthy();
  });

  it("stays quiet about readiness when cooked days are rare", () => {
    const history = [1, 5, 9, 13].map((n, i) => session(daysAgo(n), [squat(100, 5)], i === 0 ? "cooked" : "normal"));
    render(<PerformanceLab history={history} onBack={() => {}} />);
    expect(screen.queryByText(/cooked for a third/)).toBeNull();
  });
});
