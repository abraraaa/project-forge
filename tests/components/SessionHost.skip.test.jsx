// @vitest-environment jsdom
// ─────────────────────────────────────────────────────────────────────────────
// Skipping a set, through the real host and the real store: one set (a
// superset: one side, one round) at a time. A skip is recorded as skipped,
// never as a set; it counts toward the block, so the fork never points back
// at it; a superset side skipped leaves its partner logged and rated alone;
// both sides skipped is a round with nothing to rate; and the record carries
// the count. Only the router and analytics are stubbed.
//
// Text queries, not getByRole: see SessionScreen.surface.test.jsx.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("@vercel/analytics", () => ({ track: () => {} }));

import SessionHost from "../../components/SessionHost.jsx";
import { P, D, H, BW, SK, SessionIntent } from "../../lib/storage.js";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const WHO = "Sky";
const flat = (s) => s.replace(/\s+/g, " ").trim();
const tap = (re) => fireEvent.click(screen.getByText(re).closest("button"));
const kicker = (re) => screen.queryAllByText((_, el) => !!el && re.test(flat(el.textContent))).at(-1) ?? null;

function start(band = "Normal") {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(Date.parse("2026-10-07T09:00:00.000Z"));
  P.setActive(WHO);
  P.saveWeights(WHO, { "Barbell Back Squat": 100, "Barbell Bench Press": 60 });
  BW.set(WHO, 78);
  SessionIntent.stash(WHO, { sessionIdx: 0 });   // Strength A: two mains, two supersets, a finisher
  render(<SessionHost />);
  fireEvent.click(screen.getByText(band));
  fireEvent.click(screen.getByText(/Start session/));
}
const logSet = () => { tap("Log set"); tap(/Log at/); };
const logRound = () => { tap("Log A — into B"); tap("Log B — round done"); tap(/Log at/); };
const mainsDone = () => { for (let b = 0; b < 2; b++) { for (let s = 0; s < 3; s++) logSet(); tap(/^Next: /); } };
const draft = () => D.load(WHO).draft;
const nameA = () => document.querySelector("h1").textContent;

describe("skipping a set on a straight block", () => {
  it("records it as skipped, never as a set, and the block counts it done", () => {
    start();
    logSet();
    tap("Skip set");
    expect(kicker(/^Last set · /)).toBeTruthy();
    const squat = draft().blocks.a1.exercises["Barbell Back Squat"];
    expect(squat.sets).toHaveLength(1);
    expect(draft().skips).toEqual({ a1: { "Barbell Back Squat": [{ n: 2, after: 1 }] } });
    // The ledger shows it in its own place, with no figures.
    expect(screen.getByText("Skipped")).toBeTruthy();
    logSet();
    // Three of three done: the fork moves on, not back.
    expect(kicker(/^All 3 sets done · /)).toBeTruthy();
    expect(screen.getByText(/^Next: /)).toBeTruthy();
    expect(screen.queryByText(/^Back to /)).toBeNull();
  });

  it("starts no rest: nothing was lifted", () => {
    start();
    tap("Skip set");
    expect(screen.queryByLabelText(/^Resting, /)).toBeNull();
  });
});

describe("skipping a side of a superset", () => {
  it("B carries on alone: logged and rated by itself, A recorded as skipped", () => {
    start();
    mainsDone();
    const a = nameA();
    tap("Skip A this round");
    expect(kicker(/^Round 1 of 3 · Superset B$/)).toBeTruthy();
    expect(screen.getByText(`${a} skipped this round`)).toBeTruthy();
    const b = nameA();
    tap("Log B — round done");
    // The recap rates B; A is named as skipped, with no figures to edit.
    expect(screen.getByText(a).closest("button")).toBeNull();
    expect(screen.getByText("Skipped")).toBeTruthy();
    expect(screen.getByText(b)).toBeTruthy();
    tap(/Log at/);
    const saved = draft().blocks.ass1.exercises;
    expect(Object.keys(saved)).toEqual([b]);
    expect(saved[b].sets).toHaveLength(1);
    expect(draft().skips.ass1).toEqual({ [a]: [{ n: 1, after: 0 }] });
    expect(kicker(/^Round 2 of 3 · Superset A$/)).toBeTruthy();
  });

  it("skipping A mid-rest stops the clock, as Log A does", () => {
    start();
    mainsDone();
    logRound();
    expect(screen.getByLabelText(/^Resting, /)).toBeTruthy();
    tap("Skip A this round");
    tap("Undo");
    expect(screen.queryByLabelText(/^Resting, /)).toBeNull();
  });

  it("B skipped every round: the finished block says done, not logged", () => {
    start();
    mainsDone();
    for (let r = 0; r < 3; r++) { tap("Log A — into B"); tap("Skip B this round"); tap(/Log at/); }
    expect(kicker(/^All 3 rounds done · /)).toBeTruthy();
  });

  it("A done, B skipped: the round is rated on A", () => {
    start();
    mainsDone();
    const a = nameA();
    tap("Log A — into B");
    const b = nameA();
    tap("Skip B this round");
    expect(screen.getByText("How hard was that round?")).toBeTruthy();
    tap(/Log at/);
    expect(Object.keys(draft().blocks.ass1.exercises)).toEqual([a]);
    expect(draft().skips.ass1).toEqual({ [b]: [{ n: 1, after: 0 }] });
  });

  it("both sides skipped: the round is behind you, with nothing to rate", () => {
    start();
    mainsDone();
    const a = nameA();
    tap("Skip A this round");
    const b = nameA();
    tap("Skip B this round");
    expect(screen.queryByText("How hard was that round?")).toBeNull();
    expect(kicker(/^Round 2 of 3 · Superset A$/)).toBeTruthy();
    expect(draft().blocks.ass1).toBeUndefined();
    expect(draft().skips.ass1).toEqual({ [a]: [{ n: 1, after: 0 }], [b]: [{ n: 1, after: 0 }] });
  });
});

describe("undo, for a mis-tap", () => {
  it("brings the last skipped set back to do", () => {
    start();
    logSet();
    tap("Skip set");
    expect(kicker(/^Last set · /)).toBeTruthy();
    tap("Undo");
    expect(kicker(/^Set 2 of 3 · /)).toBeTruthy();
    expect(draft().skips).toEqual({});
    expect(screen.queryByText("Skipped")).toBeNull();
    expect(screen.queryByText("Undo")).toBeNull();
  });

  it("a reach skipped and brought back is still a reach", () => {
    start("Fresh");
    logSet();
    logSet();
    tap(/^Take it up/);
    tap("Skip set");
    // The skip carries the reach in the draft, so a reload can't lose it.
    expect(draft().skips.a1["Barbell Back Squat"]).toEqual([{ n: 3, after: 2, reach: true }]);
    tap("Undo");
    logSet();
    const sets = draft().blocks.a1.exercises["Barbell Back Squat"].sets;
    expect(sets).toHaveLength(3);
    expect(sets[2].reach).toBe(true);
  });

  it("the ledger keeps the order things happened in", () => {
    start();
    tap("Skip set");
    logSet();
    tap("Skip set");
    const rows = [...document.querySelectorAll("span")].filter((el) => /^Set \d+$/.test(flat(el.textContent)))
      .map((el) => `${flat(el.textContent)}:${el.parentElement.textContent.includes("Skipped") ? "skip" : "set"}`);
    // Newest first: skip, the logged set, skip.
    expect(rows).toEqual(["Set 3:skip", "Set 2:set", "Set 1:skip"]);
  });

  it("is gone once a set is logged after the skip", () => {
    start();
    tap("Skip set");
    logSet();
    expect(screen.getByText("Skipped")).toBeTruthy();
    expect(screen.queryByText("Undo")).toBeNull();
  });

  it("superset: A skipped, then Undo before B, puts A back in front of you", () => {
    start();
    mainsDone();
    const a = nameA();
    tap("Skip A this round");
    tap("Undo");
    expect(nameA()).toBe(a);
    expect(kicker(/^Round 1 of 3 · Superset A$/)).toBeTruthy();
    logRound();
    expect(Object.keys(draft().blocks.ass1.exercises)).toHaveLength(2);
    expect(draft().skips?.ass1).toBeUndefined();
  });

  it("superset: B skipped at the rating, Undo takes you back to B", () => {
    start();
    mainsDone();
    tap("Log A — into B");
    const b = nameA();
    tap("Skip B this round");
    expect(screen.getByText("How hard was that round?")).toBeTruthy();
    tap("Undo");
    expect(nameA()).toBe(b);
    expect(screen.queryByText("How hard was that round?")).toBeNull();
  });

  it("superset: a whole round skipped comes back whole", () => {
    start();
    mainsDone();
    tap("Skip A this round");
    tap("Skip B this round");
    expect(kicker(/^Round 2 of 3 · Superset A$/)).toBeTruthy();
    tap("Undo");
    expect(kicker(/^Round 1 of 3 · Superset A$/)).toBeTruthy();
    expect(draft().skips).toEqual({});
  });
});

describe("a session with every set skipped", () => {
  it("records nothing: finishing ends it as a Quit does", () => {
    start();
    const before = H.get(WHO).length;
    for (let s = 0; s < 3; s++) tap("Skip set");
    tap(/^Next: /);
    for (let s = 0; s < 3; s++) tap("Skip set");
    tap(/^Next: /);
    for (let b = 0; b < 3; b++) {
      for (let r = 0; r < (b === 2 ? 4 : 3); r++) { tap("Skip A this round"); tap("Skip B this round"); }
      tap(b === 2 ? "Finish session" : /^Next: /);
    }
    expect(H.get(WHO).length).toBe(before);
    expect(D.load(WHO)).toBeNull();
    // Only the mark for the trainer: today's date, once.
    expect(Object.keys(SK.getRaw(WHO))).toHaveLength(1);
  });
});

describe("the finished record", () => {
  it("carries the skips as a count per lift; the sets are only those lifted", () => {
    start();
    logSet();
    tap("Skip set");
    tap("Skip set");
    tap(/^Next: /);
    for (let s = 0; s < 3; s++) logSet();
    tap(/^Next: /);
    const a = nameA();
    for (let r = 0; r < 3; r++) { tap("Skip A this round"); tap("Log B — round done"); tap(/Log at/); }
    tap(/^Next: /);
    for (let r = 0; r < 3; r++) logRound();
    tap(/^Next: /);
    for (let r = 0; r < 4; r++) logRound();
    tap("Finish session");
    const rec = H.get(WHO).at(-1);
    expect(rec.skips).toEqual([
      { block: "a1", name: "Barbell Back Squat", sets: 2 },
      { block: "ass1", name: a, sets: 3 },
    ]);
    const squat = rec.blocks.find((bl) => bl.id === "a1").exercises[0];
    expect(squat.sets).toHaveLength(1);
    expect(rec.blocks.find((bl) => bl.id === "ass1").exercises.map((e) => e.name)).not.toContain(a);
  });
});
