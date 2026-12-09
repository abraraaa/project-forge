// @vitest-environment jsdom
// Session screen moments: a finished block seals, a best is said where it
// happened, and rest that runs out ends on an out-breath.

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { SessionScreen } from "../../components/SessionScreen.jsx";

afterEach(cleanup);

const squat = { name: "Barbell Back Squat", muscle: "Quads", reps: 5, weight: 100, loadType: "barbell" };
const block = { id: "main", type: "main", label: "Main lift", sets: 3, rest: 180, ex: squat };
const set = (weight, reps) => ({ weight, reps, rpe: 8 });
const earlier = [{ date: "2026-11-30", blocks: [{ type: "main", exercises: [{ name: squat.name, loadType: "barbell", sets: [set(100, 5)] }] }] }];

function props(overrides = {}) {
  return {
    session: { name: "Strength A", blocks: [block] }, block, blockIdx: 0, totalBlocks: 1,
    setNum: 1, phase: "A", isSS: false,
    activeEx: squat, resolvedExA: null, resolvedExB: null, resolvedEx: squat,
    swapKey: "main", onSwap: () => {},
    showVid: false, setShowVid: () => {}, getW: () => 100, getR: (e) => e?.reps ?? null,
    editTarget: null, setEditTarget: () => {},
    planWeights: {}, setPlanWeights: () => {}, planReps: {}, setPlanReps: () => {},
    history: earlier, loggedSets: [], awaitRpe: false, ssRoundDone: false,
    restActive: false, restRemain: 180, setRestActive: () => {}, setRestRemain: () => {},
    onCommit: () => {}, onLog: () => {}, onQuit: () => {}, onShowOverview: () => {},
    bodyweight: 80, canReach: false, reachStep: 2.5, reachArmed: false,
    onTakeReach: () => {}, onDeclineReach: () => {},
    ...overrides,
  };
}

const ticksRow = (c) => c.querySelector("[data-tick]").parentElement;

describe("the block seals", () => {
  it("open while sets remain, closed once the last one is logged", () => {
    const { container, rerender } = render(<SessionScreen {...props({ setNum: 3, loggedSets: [set(100, 5), set(100, 5)] })} />);
    expect(ticksRow(container).dataset.sealed).toBeUndefined();
    expect(ticksRow(container).style.gap).toBe("6px");
    rerender(<SessionScreen {...props({ setNum: 4, loggedSets: [set(100, 5), set(100, 5), set(100, 5)] })} />);
    expect(ticksRow(container).dataset.sealed).toBe("true");
    expect(ticksRow(container).style.gap).toBe("0px");
  });
});

describe("a best, said once, mid-session", () => {
  it("shows when today's set beats every earlier one", () => {
    render(<SessionScreen {...props({ setNum: 2, loggedSets: [set(105, 4)] })} />);
    expect(screen.getByText(/^Best:/).textContent.replace(/\s+/g, " ")).toBe("Best: 105 kg × 4");
  });

  it("never credits another lift's sets after a swap", () => {
    render(<SessionScreen {...props({ setNum: 2, loggedSets: [set(105, 4)], loggedFor: "Barbell Front Squat" })} />);
    expect(screen.queryByText(/^Best:/)).toBeNull();
  });

  it("stays quiet when it doesn't, on a first-ever lift, or off a main lift", () => {
    render(<SessionScreen {...props({ setNum: 2, loggedSets: [set(100, 5)] })} />);
    expect(screen.queryByText(/^Best:/)).toBeNull();
    cleanup();
    render(<SessionScreen {...props({ setNum: 2, history: [], loggedSets: [set(105, 4)] })} />);
    expect(screen.queryByText(/^Best:/)).toBeNull();
    cleanup();
    const single = { id: "ass1", type: "single", label: "Accessory", sets: 3, rest: 120, slot: "ass1-B", ex: squat };
    render(<SessionScreen {...props({ block: single, session: { name: "A", blocks: [single] }, setNum: 2, loggedSets: [set(105, 4)] })} />);
    expect(screen.queryByText(/^Best:/)).toBeNull();
  });
});

describe("rest ends on an out-breath", () => {
  const ring = () => screen.getByLabelText(/Resting|Start rest timer/);
  it("rest that runs out exhales; rest tapped away just stops", () => {
    const { rerender } = render(<SessionScreen {...props({ setNum: 2, loggedSets: [set(100, 5)], restActive: true, restRemain: 3 })} />);
    expect(ring().className).toContain("hw-breathe");
    rerender(<SessionScreen {...props({ setNum: 2, loggedSets: [set(100, 5)], restActive: false, restRemain: 0 })} />);
    expect(ring().className).toContain("hw-exhale");
    expect(screen.getByText("Log set").closest("button").className).toContain("hw-ready");
    cleanup();
    const { rerender: r2 } = render(<SessionScreen {...props({ setNum: 2, loggedSets: [set(100, 5)], restActive: true, restRemain: 40 })} />);
    r2(<SessionScreen {...props({ setNum: 2, loggedSets: [set(100, 5)], restActive: false, restRemain: 180 })} />);
    expect(ring().className).not.toContain("hw-exhale");
    expect(screen.getByText("Log set").closest("button").className).not.toContain("hw-ready");
  });
});
