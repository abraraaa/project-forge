// tests/dates-temporal-equivalence.test.js
// lib/dates.js moved onto Temporal. It must answer exactly as the old Date
// version did for every day 2020-2030, in zones either side of UTC with and
// without DST, on native Temporal and on the polyfill older iPhones load.

import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROBE = fileURLToPath(new URL("./fixtures/dates-equivalence-probe.mjs", import.meta.url));
const ZONES = ["Europe/London", "Asia/Karachi", "America/New_York", "Australia/Sydney", "Asia/Kathmandu"];

const run = (tz, polyfill) => JSON.parse(execFileSync(process.execPath, ["--no-warnings", PROBE], {
  env: { ...process.env, TZ: tz, FORCE_POLYFILL: polyfill ? "1" : "0" },
  encoding: "utf8",
  timeout: 60_000,
}));

describe("lib/dates.js on Temporal answers as the Date version did", () => {
  for (const polyfill of [false, true]) {
    for (const tz of ZONES) {
      it(`${tz}, ${polyfill ? "polyfill" : "native"}`, () => {
        const out = run(tz, polyfill);
        expect(out.days).toBe(4018);
        expect(out.mismatches).toEqual([]);
      });
    }
  }
});

describe("where the two deliberately differ", () => {
  it("a day the calendar doesn't have is null, not rolled into the next month", async () => {
    const { parseLocalDate, addDaysIso } = await import("../lib/dates.js");
    expect(parseLocalDate("2026-02-30")).toBe(null);
    expect(addDaysIso("2026-02-30", 1)).toBe(null);
  });
});
