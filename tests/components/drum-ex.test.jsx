import { describe, it, expect } from "vitest";
import { drumExFor } from "../../components/SessionScreen.jsx";
import { SESSIONS, applyFocusToSession } from "../../lib/programme.js";

describe("the drum resolves the lift it edits", () => {
  it("a Strong single opens on its own lift and template weight", () => {
    const single = applyFocusToSession(SESSIONS[0], "Strong").blocks.find((b) => b.id === "ass1");
    const ex = drumExFor(single, single.ex.name);
    expect(ex.name).toBe("Landmine Press");
    expect(ex.weight).toBeGreaterThan(0);
  });

  it("a superset picks the side named; a main lift its ex", () => {
    const ss = SESSIONS[0].blocks.find((b) => b.id === "ass2");
    expect(drumExFor(ss, ss.exA.name)).toBe(ss.exA);
    expect(drumExFor(ss, ss.exB.name)).toBe(ss.exB);
    const main = SESSIONS[0].blocks[0];
    expect(drumExFor(main, main.ex.name)).toBe(main.ex);
  });
});
