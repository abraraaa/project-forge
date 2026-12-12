// @ts-check
// lib/dates.js
// ─────────────────────────────────────────────────────────────────────────────
// ONE implementation of local-timezone calendar math. Forge dates a user's
// training day by THEIR clock, never UTC — a session finished at 8am in
// Auckland belongs to that morning, not to the UTC day that is still
// "yesterday" at the time. The recurring, expensive bug in this codebase has
// been `new Date(str)` (parses "YYYY-MM-DD" as UTC midnight) or
// `.toISOString().slice(0, 10)` (formats in UTC): near local midnight, and for
// every user not on UTC, both shift the calendar day by one. It has been fixed
// piecemeal at least three times (the rhythm grid, findRecentDays, the BST
// check-in) while other copies quietly kept the bug. This module is the
// single home for the correct math so there is nothing left to re-derive.
//
// RULE: never `toISOString()` a value you intend to read as a calendar date,
// and never `new Date("YYYY-MM-DD")`. Use `parseLocalDate` / `localDateStr`.
//
// Internals are Temporal: a calendar day is a PlainDate, which has no clock
// time for a DST change to move, so the old local-noon anchor is gone. Phones
// without native Temporal get temporal-polyfill (native wins where present).
// "Now" is read from Date.now() and converted, never Temporal.Now's clock, so
// fake timers in tests still steer it. Only this module names Temporal on the
// client (tests/server-time-boundary.test.js).
// ─────────────────────────────────────────────────────────────────────────────

import "temporal-polyfill/global";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The runtime's IANA zone (the zone the old Date getters read). */
const zone = () => Temporal.Now.timeZoneId();

/** @param {number} ms */
const zonedAt = (ms) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone());

/**
 * Any accepted input (a Date, or "YYYY-MM-DD") as the PlainDate of its local
 * calendar day; null for a malformed string, an impossible day (2026-02-30)
 * or an invalid Date.
 * @param {Date | string} input
 * @returns {Temporal.PlainDate | null}
 */
function toPlain(input) {
  try {
    if (input instanceof Date) {
      const ms = input.getTime();
      return Number.isNaN(ms) ? null : zonedAt(ms).toPlainDate();
    }
    if (typeof input !== "string" || !ISO_DATE.test(input)) return null;
    return Temporal.PlainDate.from(input, { overflow: "reject" });
  } catch {
    return null;
  }
}

/**
 * The runtime's timezone at this instant: IANA zone plus the UTC offset in
 * minutes. Stamped onto records so a calendar day can be disambiguated later
 * for users who cross timezones — a bare "YYYY-MM-DD" cannot be.
 *
 * BOTH are captured deliberately. The IANA zone carries the rules (so a past
 * date can be re-resolved correctly, DST included) but is a string that may be
 * unrecognised by a future runtime; the offset is dumb but survives anything.
 * Either alone has a failure mode; together they do not.
 *
 * Degrades to nulls rather than throwing — a missing stamp must never cost
 * someone a logged session.
 *
 * @returns {{ zone: string | null, offset: number | null }}
 */
export function captureZone() {
  let tz = null;
  let offset = null;
  try { tz = zone() || null; } catch { /* leave null */ }
  try {
    // getTimezoneOffset is minutes BEHIND UTC and needs no Intl, so it
    // survives where the zone can't be read. Negated to read as written
    // (+01:00 = 60).
    offset = -new Date().getTimezoneOffset();
  } catch { /* leave null */ }
  return { zone: tz, offset };
}

/**
 * Format a Date as a LOCAL "YYYY-MM-DD" (its calendar day in the runtime's
 * timezone). Never toISOString — that renders the UTC day.
 * @param {Date} d
 */
export function localDateStr(d) {
  const p = toPlain(d);
  // An invalid Date keeps the string it always produced.
  return p ? p.toString() : "NaN-NaN-NaN";
}

/** Today as a local "YYYY-MM-DD". */
export function todayLocalIso() {
  return zonedAt(Date.now()).toPlainDate().toString();
}

/**
 * Parse "YYYY-MM-DD" to a Date at LOCAL midnight (not UTC midnight, which is
 * what `new Date(str)` gives). Returns null for a malformed string or a day
 * the calendar doesn't have.
 * @param {string} dateStr
 * @returns {Date | null}
 */
export function parseLocalDate(dateStr) {
  if (typeof dateStr !== "string") return null;
  const p = toPlain(dateStr);
  return p ? new Date(p.year, p.month - 1, p.day) : null;
}

/**
 * Walk a calendar day forward (or back, negative n) by whole days, returning
 * a local "YYYY-MM-DD". Accepts a Date or a "YYYY-MM-DD" string; null for a
 * malformed string.
 * @param {Date | string} input
 * @param {number} n
 * @returns {string | null}
 */
export function addDaysIso(input, n) {
  const p = toPlain(input);
  if (!p || !Number.isFinite(n)) return null;
  return p.add({ days: Math.trunc(n) }).toString();
}

/**
 * Whole calendar days from `a` to `b` (positive when b is later). Both sides
 * accept a Date or a "YYYY-MM-DD" string; null if either is malformed.
 * Calendar days, not 24h buckets — a DST week still counts 7.
 * @param {Date | string} a
 * @param {Date | string} b
 * @returns {number | null}
 */
export function daysBetween(a, b) {
  const pa = toPlain(a);
  const pb = toPlain(b);
  if (!pa || !pb) return null;
  return pa.until(pb, { largestUnit: "days" }).days;
}

/**
 * A calendar day ("2026-10-14") in en-GB words, e.g. "Tue 14 Oct" with
 * { weekday: "short", day: "numeric", month: "short" }. Read as that day on
 * the calendar: no time of day, no zone. "" for a malformed string.
 * @param {string} iso
 * @param {Intl.DateTimeFormatOptions} options
 * @returns {string}
 */
export function formatDay(iso, options) {
  if (typeof iso !== "string") return "";
  const p = toPlain(iso);
  return p ? p.toLocaleString("en-GB", options) : "";
}

/**
 * Weekday as a MONDAY-START index: 0=Mon..6=Sun. This is the app's week
 * convention (WEEK tables, weekDone, the home strip).
 * @param {Date | string} input
 * @returns {number | null}
 */
export function mondayIndex(input) {
  const p = toPlain(input);
  return p ? p.dayOfWeek - 1 : null;
}

/**
 * Weekday in JS's native SUNDAY-START convention: 0=Sun..6=Sat. Exists ONLY
 * because the record schema's `dow` field has stored this shape since v1 —
 * new code wants `mondayIndex`. Defaults to today.
 * @param {Date | string} [input]
 * @returns {number | null}
 */
export function jsDow(input = new Date()) {
  const p = toPlain(input);
  return p ? p.dayOfWeek % 7 : null;
}

/**
 * The local Monday of the (Monday-anchored) week containing `input`, as a
 * local "YYYY-MM-DD". Accepts a Date or a "YYYY-MM-DD" string. Returns null
 * for a malformed string.
 * @param {Date | string} input
 * @returns {string | null}
 */
export function mondayOfWeekIso(input) {
  const p = toPlain(input);
  return p ? p.subtract({ days: p.dayOfWeek - 1 }).toString() : null;
}

const MON_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "27 Nov" from an ISO date, as the screens print dates; "" when it isn't one. @param {string} iso */
export function isoDayMonth(iso) {
  const [, m, d] = String(iso).split("-").map(Number);
  return m >= 1 && m <= 12 && d ? `${d} ${MON_SHORT[m - 1]}` : "";
}
