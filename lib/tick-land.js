// lib/tick-land.js — today's tick lands once on Home after a session.
// A one-shot held in memory, not storage: the finish marks the day, Home's
// first mount back reads it and then clears it. A reload, or any later
// visit, shows the tick already filled.

/** @type {string|null} */
let pending = null;

/** @param {string} iso the day the session finished */
export function markTickLand(iso) { pending = iso; }

/** Whether today's tick should land. Read-only, so a double render agrees. @param {string} iso */
export function tickLandsOn(iso) { return pending !== null && pending === iso; }

/** Spend the one-shot once the tick has been drawn. */
export function spendTickLand() { pending = null; }
