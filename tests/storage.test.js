// @vitest-environment jsdom
// tests/storage.test.js
// ─────────────────────────────────────────────────────────────────────────────
// Durability contract — see the DURABILITY CONTRACT block at the top of
// lib/storage.js. The contract: every persisted store is either SYNCED
// (round-tripped to blob through the four seams) or DEVICE-LOCAL (with an
// explicit reason). Adding a store without picking a side IS a regression.
//
// What this file asserts:
//
//   1. Every exported store with a key:() or hard-coded storage key has an
//      entry in the inventory comment AND a row in INVENTORY below.
//   2. Every SYNCED store appears in all four seams:
//        getLocalProfile  — reads it into the snapshot
//        persistToLocal   — writes it back from merged blob
//        mergeProfileData — has a merge rule for it
//        pushUserStateSnapshot (ForgeApp.jsx) — pushes on mutation
//   3. New stores can't sneak in without forcing a contract decision —
//      the test enumerates exported store identifiers and fails on any
//      that aren't accounted for.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { P, getLocalProfile, pushNow, backgroundSync, weeksSince } from "../lib/storage.js";
import { DeltaSync } from "../lib/sync-delta.js";

const __dirname  = dirname(fileURLToPath(import.meta.url));
const storageSrc = readFileSync(resolve(__dirname, "../lib/storage.js"), "utf8");

// Authoritative inventory of every store that ships persistence. If you add
// a store and don't update this list, the "no orphan stores" test fails —
// forcing a deliberate disposition choice.
//
// disposition:
//   "synced"        — included in blob meta payload (or own blob, for H)
//   "device-local"  — intentionally not synced; reason recorded below
const INVENTORY = {
  // P still owns dayDone / bonusDone keys on disk for read-only rescue by
  // Days._foldLegacy on a peer pulling a pre-cutover blob — but those keys
  // are no longer part of the sync contract (the four-seams test). Days
  // is the single SYNCED store for per-date completion now.
  P:  { disposition: "synced", keys: ["weights", "reps", "streak", "mainLifts", "addedLoads"] },
  H:  { disposition: "synced", keys: ["history"], note: "own blob, server-side merge by id" },
  W:  { disposition: "synced", keys: ["weekConfig"] },
  PB: { disposition: "synced", keys: ["programmeBlock"] },
  F:  { disposition: "synced", keys: ["focus"] },
  BW: { disposition: "synced", keys: ["bw"] },
  TS:   { disposition: "synced", keys: ["trainingState"] },
  SK:   { disposition: "synced", keys: ["skippedDays"], note: "dates a session was started and every set skipped; never history, sent only once one exists" },
  Days: { disposition: "synced", keys: ["days", "daysProjected"], note: "unified Day completion entity (date-keyed); replaces dayDone/bonusDone/weekDone projection during cutover" },
  PN:   { disposition: "device-local", keys: ["passkeyNudge"], reason: "per-device nudge cadence" },
  PQ: { disposition: "device-local", keys: ["pendingPushes"], reason: "retry queue, derived from failures on this device" },
  D:  { disposition: "device-local", keys: ["draft"], reason: "transient in-session draft, recovered locally only" },
  AN: { disposition: "device-local", keys: ["absenceNudge"], reason: "which absence this device's nudge was dismissed for; a UI courtesy, derived absence itself is never stored" },
  TRAVEL: { disposition: "device-local", keys: ["travel"], reason: "describes where the DEVICE is, not who the user is — syncing it would put the phone left at home into travel mode" },
  TL: { disposition: "device-local", keys: ["trainerLocal"], reason: "trainer changes as this device saw them (waiting rows, who set a number, unreported outcomes); the server keeps the log and redelivers anything unreported" },
  // LS and SyncStatus are utilities, not stores. They don't own data.
};

const UTILITIES = new Set(["LS", "SyncStatus"]);

describe("storage durability contract", () => {
  it("every exported store is accounted for in INVENTORY", () => {
    const exportedStores = [...storageSrc.matchAll(/^export const ([A-Z]+) = \{/gm)]
      .map(([, name]) => name)
      .filter((n) => !UTILITIES.has(n));
    for (const name of exportedStores) {
      expect(INVENTORY[name], `store "${name}" exported from lib/storage.js but missing from tests/storage.test.js INVENTORY — pick SYNCED or DEVICE-LOCAL and document it`).toBeDefined();
    }
  });

  it("device-local stores carry a reason", () => {
    for (const [name, entry] of Object.entries(INVENTORY)) {
      if (entry.disposition === "device-local") {
        expect(entry.reason, `${name}: device-local stores must declare a reason`).toBeTruthy();
      }
    }
  });

  it("every SYNCED meta store is read by getLocalProfile", () => {
    const getLocalProfile = sliceFunction(storageSrc, "getLocalProfile");
    const required = {
      P:    ["weights", "reps", "streak", "mainLifts", "addedLoads"],
      W:    ["userWeek"],
      PB:   ["programmeBlock"],
      F:    ["userFocus"],
      BW:   ["bodyweight"],
      TS:   ["trainingState"],
      Days: ["days"],
      Bk:   ["breaks"],
      SK:   ["skippedDays"],
    };
    for (const [store, fields] of Object.entries(required)) {
      for (const field of fields) {
        expect(getLocalProfile.includes(field), `getLocalProfile() must read ${store} as meta.${field}`).toBe(true);
      }
    }
  });

  it("getLocalProfile reads the raw weights/reps maps, so an unset ships", () => {
    const getLocalProfile = sliceFunction(storageSrc, "getLocalProfile");
    expect(getLocalProfile).toContain("weights: P.getWeightsRaw(profile)");
    expect(getLocalProfile).toContain("reps: P.getRepsRaw(profile)");
  });

  it("every SYNCED meta store is written by persistToLocal", () => {
    const persistToLocal = sliceFunction(storageSrc, "persistToLocal");
    // dayDone / bonusDone retained ONLY as inbound rescue paths from
    // pre-cutover peers (the substring still appears in the function body).
    // The required-list below is the active sync contract; the rescue lines
    // are exercised via the storage-days projection tests.
    const required = ["weights", "reps", "streak", "mainLifts", "programmeBlock", "userWeek", "userFocus", "bodyweight", "trainingState", "days", "breaks", "addedLoads"];
    for (const field of required) {
      expect(persistToLocal.includes(field), `persistToLocal() must hydrate meta.${field} back to local`).toBe(true);
    }
  });

  it("every SYNCED meta store has a merge rule in mergeMeta (lib/sync-merge.js)", () => {
    // The merge moved to lib/sync-merge.js (shared with the server PUT
    // route, sync audit S3) — the contract check follows it.
    const mergeSrc = readFileSync(resolve(__dirname, "../lib/sync-merge.js"), "utf-8");
    const mergeFn = sliceFunction(mergeSrc, "mergeMeta");
    const required = ["weights", "reps", "streak", "mainLifts", "programmeBlock", "userWeek", "userFocus", "bodyweight", "trainingState", "days", "breaks", "addedLoads"];
    for (const field of required) {
      expect(mergeFn.includes(field), `mergeProfileData must declare a merge rule for meta.${field}`).toBe(true);
    }
  });

  // Note: a separate assertion used to parse `pushUserStateSnapshot` in
  // ForgeApp.jsx for the same field list. That helper has been replaced by
  // `pushNow` in storage.js, which builds the snapshot via `getLocalProfile`
  // — already covered by the read test above. Removed to avoid duplicate
  // coverage of the same composition.
});

// Extract a function body. Walks past the params (which can have their own
// braces via destructuring like `function f({ a, b })`) by balancing the
// opening `(` to its matching `)`, then locates the body's opening `{` and
// balances that. Substring assertions only — not a parser.
function sliceFunction(src, name) {
  const patterns = [
    new RegExp(`export function ${name}\\s*\\(`),
    new RegExp(`function ${name}\\s*\\(`),
    new RegExp(`const ${name}\\s*=\\s*\\(`),
    new RegExp(`const ${name}\\s*=\\s*useCallback`),
  ];
  let m = null;
  for (const p of patterns) {
    const hit = src.match(p);
    if (hit && hit.index !== undefined) { m = hit; break; }
  }
  if (!m) throw new Error(`Could not locate function ${name} in source`);
  const start = m.index;
  // Walk past params: balance the `(` at end of the matched declaration.
  let i = start + m[0].length - 1; // index of "("
  let paren = 0;
  for (; i < src.length; i++) {
    if (src[i] === "(") paren++;
    else if (src[i] === ")") { paren--; if (paren === 0) { i++; break; } }
  }
  // Now find the function body's opening "{" and balance it.
  i = src.indexOf("{", i);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { i++; break; } }
  }
  return src.slice(start, i);
}

// ── Unset: null with a fresh stamp ──────────────────────────────────────────
describe("unset of one lift's weight or reps", () => {
  const PROFILE = "sam";
  const SQUAT = "Barbell Back Squat";
  const BENCH = "Barbell Bench Press";
  const OLD = "2026-10-01T10:00:00.000Z";
  const NOON = new Date("2026-10-05T12:00:00.000Z");
  const LATER = new Date("2026-10-05T13:00:00.000Z");
  /** Every key in localStorage, sorted. */
  const snap = () => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out[k] = localStorage.getItem(k); }
    return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
  };
  let fetchCalls;
  const stubFetch = (responder) => {
    vi.stubGlobal("fetch", async (url, opts = {}) => {
      fetchCalls.push({ url: String(url), method: opts.method || "GET", body: opts.body ? JSON.parse(String(opts.body)) : null });
      const { status = 200, body = { ok: true } } = (await responder(String(url), opts)) || {};
      return { ok: status >= 200 && status < 300, status, json: async () => body };
    });
  };
  /** A profile with a stamped squat and bench, in delta mode with nothing dirty. */
  const seed = () => {
    P.add(PROFILE);
    P.setActive(PROFILE);
    P.saveWeightsRaw(PROFILE, { [SQUAT]: 105, [BENCH]: 60 }, { [SQUAT]: OLD, [BENCH]: OLD });
    P.saveRepsRaw(PROFILE, { [SQUAT]: 5, [BENCH]: 8 }, { [SQUAT]: OLD, [BENCH]: OLD });
    DeltaSync.setCursor(PROFILE, "2026-10-01T11:00:00.000Z");
    DeltaSync.commitPushState(PROFILE, getLocalProfile(PROFILE));
  };

  beforeEach(() => {
    localStorage.clear();
    fetchCalls = [];
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  for (const [label, unset, raw, view, stampsOf, save] of [
    ["weight", P.unsetWeight, P.getWeightsRaw, P.getWeights, P.getWeightStamps, P.saveWeights],
    ["reps", P.unsetReps, P.getRepsRaw, P.getReps, P.getRepStamps, P.saveReps],
  ]) {
    it(`${label}: writes null with a fresh stamp; readers see no stored value; other lifts untouched`, () => {
      seed();
      const before = snap();
      expect(unset(PROFILE, SQUAT)).toBe(true);
      expect(raw(PROFILE)).toEqual({ [SQUAT]: null, [BENCH]: label === "weight" ? 60 : 8 });
      expect(Object.hasOwn(raw(PROFILE), SQUAT)).toBe(true);
      expect(stampsOf(PROFILE)).toEqual({ [SQUAT]: NOON.toISOString(), [BENCH]: OLD });
      expect(view(PROFILE)[SQUAT]).toBeUndefined();
      expect(Object.hasOwn(view(PROFILE), SQUAT)).toBe(false);
      // Overwrites in place: the same keys, nothing removed.
      expect(Object.keys(snap())).toEqual(Object.keys(before));
    });

    it(`${label}: an unset of a lift already unset, or never set, writes nothing`, () => {
      seed();
      unset(PROFILE, SQUAT);
      const after = snap();
      vi.setSystemTime(LATER);
      expect(unset(PROFILE, SQUAT)).toBe(false);
      expect(unset(PROFILE, "Never Lifted")).toBe(false);
      expect(snap()).toEqual(after);
    });

    it(`${label}: a whole-map save from a reader's copy keeps the unset and its stamp; naming the lift sets it again`, () => {
      seed();
      unset(PROFILE, SQUAT);
      vi.setSystemTime(LATER);
      save(PROFILE, { ...view(PROFILE), [BENCH]: 9 });
      expect(raw(PROFILE)[SQUAT]).toBeNull();
      expect(stampsOf(PROFILE)[SQUAT]).toBe(NOON.toISOString());
      expect(stampsOf(PROFILE)[BENCH]).toBe(LATER.toISOString());
      // The raw map written back unchanged mints no stamp.
      save(PROFILE, raw(PROFILE));
      expect(stampsOf(PROFILE)[SQUAT]).toBe(NOON.toISOString());
      // A session that sets the lift again wins with a newer stamp.
      save(PROFILE, { ...view(PROFILE), [SQUAT]: 100 });
      expect(raw(PROFILE)[SQUAT]).toBe(100);
      expect(stampsOf(PROFILE)[SQUAT]).toBe(LATER.toISOString());
    });
  }

  it("the unset ships in the next delta: the field hash changes and the value travels with its stamp", async () => {
    seed();
    const hashes = DeltaSync.getPushState(PROFILE).fieldHashes;
    P.unsetWeight(PROFILE, SQUAT);
    expect(DeltaSync.diffMeta(getLocalProfile(PROFILE).meta, hashes).newHashes.weights).not.toBe(hashes.weights);
    stubFetch(() => ({}));
    expect(await pushNow(PROFILE)).toBe(true);
    const put = fetchCalls.filter((c) => c.method === "PUT");
    expect(put).toHaveLength(1);
    expect(put[0].body.delta.meta).toEqual({
      weights: { [SQUAT]: null, [BENCH]: 60 },
      weightStamps: { [SQUAT]: NOON.toISOString(), [BENCH]: OLD },
    });
  });

  it("a later pull carrying an older number does not bring the weight back", async () => {
    seed();
    P.unsetWeight(PROFILE, SQUAT);
    P.unsetReps(PROFILE, SQUAT);
    stubFetch((url) => (url.startsWith("/api/sync?") ? { body: {
      delta: true, history: [], cursor: "2026-10-05T12:30:00.000Z",
      meta: { weights: { [SQUAT]: 105 }, weightStamps: { [SQUAT]: OLD }, reps: { [SQUAT]: 5 }, repStamps: { [SQUAT]: OLD } },
    } } : {}));
    await backgroundSync(PROFILE);
    expect(P.getWeights(PROFILE)[SQUAT]).toBeUndefined();
    expect(P.getWeightsRaw(PROFILE)[SQUAT]).toBeNull();
    expect(P.getWeightStamps(PROFILE)[SQUAT]).toBe(NOON.toISOString());
    expect(P.getReps(PROFILE)[SQUAT]).toBeUndefined();
    expect(P.getRepsRaw(PROFILE)[SQUAT]).toBeNull();
  });
});

describe("weeksSince counts calendar days on this device's calendar, floored to weeks", () => {
  /** Run `fn` with the device's clock at `ms` and its zone `zone`. */
  function onDevice(ms, zone, fn) {
    const was = process.env.TZ;
    process.env.TZ = zone;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(ms);
    try { return fn(); } finally {
      vi.useRealTimers();
      if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
    }
  }
  const START = "2026-12-01";

  it("San Francisco at 20:00 on day 6 is 0 weeks; Tokyo at 08:00 on day 7 is 1", () => {
    // 20:00 on 7 December in San Francisco is already 8 December in UTC.
    expect(onDevice(Date.parse("2026-12-08T04:00:00.000Z"), "America/Los_Angeles", () => weeksSince(START))).toBe(0);
    // 08:00 on 8 December in Tokyo is still 7 December in UTC.
    expect(onDevice(Date.parse("2026-12-07T23:00:00.000Z"), "Asia/Tokyo", () => weeksSince(START))).toBe(1);
  });

  it("whole weeks, by calendar day; an unreadable date is NaN", () => {
    const at = Date.parse("2026-12-22T12:00:00.000Z");
    expect(onDevice(at, "UTC", () => [START, "2026-12-15", "2026-12-16", "2026-12-22", "2026-12-29"].map(weeksSince))).toEqual([3, 1, 0, 0, -1]);
    for (const bad of [undefined, null, "", "garbage", "12/01/2026"]) expect(onDevice(at, "UTC", () => weeksSince(bad)), String(bad)).toBeNaN();
  });
});
