// lib/lab-arrival.js — the Lab's arrival beat plays when there is something
// new to arrive: the first visit this app session, or history grew since the
// last one. Held in memory, not storage (same as lib/tick-land.js): a reload
// plays it once more, and nothing is written for it.

/** @type {number|null} */
let seen = null;

/** Whether the beat should play for a history of this many records. Read-only. @param {number} count */
export function arrivalDue(count) { return count > 0 && (seen === null || count > seen); }

/** Record that the beat played for this many records. @param {number} count */
export function markArrived(count) { seen = count; }

/** For tests. */
export function resetArrival() { seen = null; }
