// Temporal stage two: date-only labels and calendar-day maths read the same
// as before on every day 2020–2030, and stay right across clock changes.
import { describe, it, expect } from "vitest";
import { Temporal as Poly } from "temporal-polyfill/implementation";
import { formatDay, addDaysIso, parseLocalDate, daysBetween } from "../lib/dates.js";
import { isoDayLabel } from "../components/TrainerClientView.jsx";

const DAY_LABEL = { weekday: "short", day: "numeric", month: "short" };
const oldDayLabel = new Intl.DateTimeFormat("en-GB", { ...DAY_LABEL, timeZone: "UTC" });
const oldShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const OLD_DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function* days() {
  for (let d = Temporal.PlainDate.from("2020-01-01"); Temporal.PlainDate.compare(d, Temporal.PlainDate.from("2030-12-31")) <= 0; d = d.add({ days: 1 })) yield d.toString();
}

describe("date-only labels match the old noon-UTC formatting", () => {
  it("formatDay, native and polyfill, on every day 2020–2030", () => {
    let n = 0;
    for (const iso of days()) {
      const noon = new Date(Date.parse(`${iso}T12:00:00Z`));
      expect(formatDay(iso, DAY_LABEL)).toBe(oldDayLabel.format(noon));
      expect(formatDay(iso, { day: "numeric", month: "short" })).toBe(oldShort.format(noon));
      expect(Poly.PlainDate.from(iso).toLocaleString("en-GB", DAY_LABEL)).toBe(oldDayLabel.format(noon));
      n++;
    }
    expect(n).toBe(4018);
  });

  it("isoDayLabel keeps its weekday on every day 2020–2030", () => {
    for (const iso of days()) {
      const [y, m, d] = iso.split("-").map(Number);
      expect(isoDayLabel(iso).split(" ")[0]).toBe(OLD_DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]);
    }
  });

  it("malformed and impossible days read as empty", () => {
    expect(formatDay("2026-02-30", DAY_LABEL)).toBe("");
    expect(formatDay(undefined, DAY_LABEL)).toBe("");
    expect(isoDayLabel("2026-13-01")).toBe("");
  });
});

describe("calendar days across a clock change", () => {
  // London springs forward 29 Mar 2026; Sydney falls back 5 Apr 2026. A 24 h
  // step from 00:30 the day after lands two days back; a calendar step doesn't.
  it("a day back from the day after the change is the change day", () => {
    expect(addDaysIso("2026-03-30", -1)).toBe("2026-03-29");
    expect(addDaysIso("2026-10-26", -1)).toBe("2026-10-25");
    expect(parseLocalDate(addDaysIso("2026-03-30", -1)).getDate()).toBe(29);
  });
  it("a week spanning a change still counts 7 days", () => {
    expect(daysBetween("2026-03-26", "2026-04-02")).toBe(7);
    expect(daysBetween("2026-10-22", "2026-10-29")).toBe(7);
  });
});
