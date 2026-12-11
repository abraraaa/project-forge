// lib/photo-lock.js
// The photo lock (boss call, 2026-12-11): one Face ID opens the Locker room's
// photos for 60 minutes, about one workout, so flipping in and out costs
// nothing; after that the next look asks again. Measured from the ceremony
// itself (authAt, else createdAt) and never renewed by use, so looking every
// 50 minutes cannot hold the room open. This replaced the sliding 7-day
// window (2026-07-21): a cookie minted under the old window is refused once
// its ceremony is an hour old, and its record simply expires, nothing deleted.

import { durationMs, readInstantMs } from "./server-time.js";

export const PHOTO_LOCK_MS = durationMs({ minutes: 60 });

/**
 * True once the Face ID behind a photo-scope token is PHOTO_LOCK_MS old, or
 * its time can't be read.
 * @param {{ authAt?: unknown, createdAt?: unknown }} token
 * @param {number} now
 */
export function photoLockElapsed({ authAt, createdAt }, now) {
  const age = now - readInstantMs(authAt || createdAt || 0);
  return !Number.isFinite(age) || age >= PHOTO_LOCK_MS;
}

/**
 * Milliseconds until the lock shuts, 0 if it already has. Sent to the page as
 * a duration, not an instant, so the phone's clock can't stretch it.
 * @param {{ authAt?: unknown, createdAt?: unknown }} token
 * @param {number} now
 */
export function photoLockRemainingMs({ authAt, createdAt }, now) {
  const left = readInstantMs(authAt || createdAt || 0) + PHOTO_LOCK_MS - now;
  return Number.isFinite(left) ? Math.max(0, Math.min(PHOTO_LOCK_MS, left)) : 0;
}
