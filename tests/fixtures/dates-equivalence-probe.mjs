// tests/fixtures/dates-equivalence-probe.mjs
// Run by tests/dates-temporal-equivalence.test.js in a child process per zone
// (TZ must be set before the runtime starts). Compares lib/dates.js against the
// frozen pre-Temporal copy for every day 2020-2030 and prints the mismatches.
// FORCE_POLYFILL=1 swaps the global for temporal-polyfill's own implementation
// first, so the same sweep also runs on the code path older iPhones get.

if (process.env.FORCE_POLYFILL === "1") {
  const { Temporal } = await import("temporal-polyfill/implementation");
  Object.defineProperty(globalThis, "Temporal", { value: Temporal, configurable: true, writable: true });
}

const next = await import("../../lib/dates.js");
const old = await import("./dates-legacy.js");

const mismatches = [];
const same = (label, a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b) && mismatches.length < 20) mismatches.push({ label, new: a, old: b });
};

// Every calendar day, as a string and as Dates at three local times of day.
const days = [];
for (let d = new Date(2020, 0, 1, 12); d.getFullYear() < 2031; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)) {
  days.push(old.localDateStr(d));
}
for (let i = 0; i < days.length; i++) {
  const iso = days[i];
  const [y, m, dd] = iso.split("-").map(Number);
  for (const [h, min] of [[0, 30], [12, 0], [23, 30]]) {
    const at = new Date(y, m - 1, dd, h, min);
    same(`localDateStr ${iso} ${h}:${min}`, next.localDateStr(at), old.localDateStr(at));
    same(`mondayIndex(Date) ${iso} ${h}`, next.mondayIndex(at), old.mondayIndex(at));
    same(`addDaysIso(Date) ${iso} ${h}`, next.addDaysIso(at, 1), old.addDaysIso(at, 1));
  }
  same(`parseLocalDate ${iso}`, next.parseLocalDate(iso)?.getTime(), old.parseLocalDate(iso)?.getTime());
  same(`mondayIndex ${iso}`, next.mondayIndex(iso), old.mondayIndex(iso));
  same(`jsDow ${iso}`, next.jsDow(iso), old.jsDow(iso));
  same(`mondayOfWeekIso ${iso}`, next.mondayOfWeekIso(iso), old.mondayOfWeekIso(iso));
  for (const n of [-400, -8, -1, 0, 1, 7, 31, 366]) same(`addDaysIso ${iso} ${n}`, next.addDaysIso(iso, n), old.addDaysIso(iso, n));
  const other = days[(i * 37) % days.length];
  same(`daysBetween ${iso} ${other}`, next.daysBetween(iso, other), old.daysBetween(iso, other));
  same(`daysBetween +7 ${iso}`, next.daysBetween(iso, days[i + 7] ?? iso), old.daysBetween(iso, days[i + 7] ?? iso));
}
// Malformed input reads as null on both sides.
for (const bad of ["", "2026-7-1", "26-07-01", "2026/07/01", null, undefined, 42]) {
  same(`addDaysIso bad ${bad}`, next.addDaysIso(/** @type {any} */ (bad), 1), old.addDaysIso(/** @type {any} */ (bad), 1));
  same(`daysBetween bad ${bad}`, next.daysBetween(/** @type {any} */ (bad), "2026-01-01"), old.daysBetween(/** @type {any} */ (bad), "2026-01-01"));
}
same("todayLocalIso", next.todayLocalIso(), old.todayLocalIso());
const cz = [next.captureZone(), old.captureZone()];
same("captureZone", cz[0], cz[1]);

process.stdout.write(JSON.stringify({ days: days.length, engine: globalThis.Temporal?.Now ? "ok" : "none", mismatches }));
