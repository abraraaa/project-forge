// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { blobPush, blobPull, backgroundSync, H, PQ, SyncStatus, SYNC_STATE_HELD } from "../lib/storage.js";
import { notePasskey } from "../lib/passkeyless.js";

// A push the server answered but didn't take is held, not offline; a push
// that never reached the server is offline. Both keep the queue.
describe("held versus offline", () => {
  beforeEach(() => {
    localStorage.clear();
    notePasskey("Sam", true);
    SyncStatus._set({ state: "idle", lastSync: null, error: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a 409 after the server's own retries is held, and queued", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "stale" }), { status: 409 })));
    expect(await blobPush("Sam", { weights: {} })).toBe(false);
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
    expect(SyncStatus.get().error).toBeNull();
    expect(PQ.get()).toContain("Sam");
  });

  it("a pull that lands while the push is still queued stays held, not Synced", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 409 })));
    await blobPush("Sam", { weights: {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ meta: {}, history: [] }), { status: 200 })));
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
    PQ.clear("Sam");
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe("idle");
  });

  it("a pull keeps the push's own reason: a 413 or an offline push stays an error", async () => {
    for (const fail of [async () => new Response("", { status: 413 }), async () => { throw new TypeError("Failed to fetch"); }]) {
      vi.stubGlobal("fetch", vi.fn(fail));
      await blobPush("Sam", { weights: {} });
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ meta: {}, history: [] }), { status: 200 })));
      await blobPull("Sam");
      expect(SyncStatus.get().state).toBe("error");
    }
  });

  it("the reason outlives a reload with the queue; with none on file, the write reads held", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 413 })));
    await blobPush("Sam", { weights: {} });
    expect(JSON.parse(localStorage.getItem("forge:pushFail")).Sam.state).toBe("error");
    localStorage.removeItem("forge:pushFail");   // a queue from before this version
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ meta: {}, history: [] }), { status: 200 })));
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
  });

  it("a reason goes with its attempt: a later success, or a new queueing, leaves none behind", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 409 })));
    await blobPush("Sam", { weights: {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    await blobPush("Sam", { weights: {} });
    expect(JSON.parse(localStorage.getItem("forge:pushFail") || "{}")).not.toHaveProperty("Sam");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 409 })));
    await blobPush("Sam", { weights: {} });
    PQ.add("Sam");   // re-asserted while still queued: the reason stands
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ meta: {}, history: [] }), { status: 200 })));
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
    PQ.clear("Sam");
    PQ.add("Sam");   // a fresh entry starts with no reason
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
  });

  it("a 5xx is held too", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await blobPush("Sam", { weights: {} });
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
  });

  it("a 413 or 400 fails the same way every time, so it is never held", async () => {
    for (const status of [413, 400]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
      await blobPush("Sam", { weights: {} });
      expect(SyncStatus.get().state).toBe("error");
    }
  });

  it("a push that never reached the server stays offline", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await blobPush("Sam", { weights: {} });
    expect(SyncStatus.get().state).toBe("error");
    expect(PQ.get()).toContain("Sam");
  });
});

// The label is read off this device's queue, not the last call's outcome.
describe("the label follows the queue", () => {
  beforeEach(() => {
    localStorage.clear();
    notePasskey("Sam", true);
    SyncStatus._set({ state: "idle", lastSync: null, error: null, profile: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a pull 5xx with nothing queued reads Waiting, not Offline, and keeps the last sync time", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    await blobPush("Sam", { weights: {} });
    const at = SyncStatus.get().lastSync;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe("waiting");
    expect(SyncStatus.get().lastSync).toBe(at);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ meta: {}, history: [] }), { status: 200 })));
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe("idle");
  });

  it("a pull failure doesn't overwrite a held push", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 409 })));
    await blobPush("Sam", { weights: {} });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await blobPull("Sam");
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
  });

  it("history queued after a missed pull takes the miss: offline reads error, a 5xx reads held", async () => {
    H.save("Sam", [{ id: "2026-12-01T10:00:00.000Z", date: "2026-12-01", sets: [] }]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await backgroundSync("Sam");
    expect(PQ.get()).toContain("Sam");
    expect(SyncStatus.get().state).toBe("error");
    PQ.clear("Sam");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502 })));
    await backgroundSync("Sam");
    expect(SyncStatus.get().state).toBe(SYNC_STATE_HELD);
  });

  it("subscribers hear the queue move", async () => {
    const seen = [];
    const off = SyncStatus.subscribe(s => seen.push(s.state));
    SyncStatus._set({ profile: "Sam" });
    PQ.add("Sam");
    PQ.clear("Sam");
    off();
    expect(seen.slice(-2)).toEqual([SYNC_STATE_HELD, "idle"]);
  });
});

describe("a push whose queue entry didn't land", () => {
  beforeEach(() => {
    localStorage.clear();
    notePasskey("Sam", true);
    SyncStatus._set({ state: "idle", lastSync: null, error: null, profile: null });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("keeps the push's error when storage is full, never Synced", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (k, v) {
      if (k === "forge:pendingPushes") throw new DOMException("full", "QuotaExceededError");
      return set.call(this, k, v);
    });
    await blobPush("Sam", { weights: {} });
    expect(PQ.get()).not.toContain("Sam");
    expect(SyncStatus.get().state).toBe("error");
  });
});

describe("bugbot follow-ups", () => {
  beforeEach(() => {
    localStorage.clear();
    notePasskey("Sam", true);
    SyncStatus._set({ state: "idle", lastSync: null, error: null, profile: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("after a reload, before any call, a queued write for the active profile still reads its reason", () => {
    localStorage.setItem("forge:active", JSON.stringify("Sam"));
    localStorage.setItem("forge:pendingPushes", JSON.stringify(["Sam"]));
    localStorage.setItem("forge:pushFail", JSON.stringify({ Sam: { state: "error", error: "Failed to fetch" } }));
    expect(SyncStatus.get().state).toBe("error");
  });

  it("a 401 pull after an offline miss doesn't file the old miss", async () => {
    H.save("Sam", [{ id: "2026-12-01T10:00:00.000Z", date: "2026-12-01", sets: [] }]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await blobPull("Sam");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
    await backgroundSync("Sam");
    expect(PQ.get()).toContain("Sam");
    expect(JSON.parse(localStorage.getItem("forge:pushFail") || "{}")).not.toHaveProperty("Sam");
  });
});

describe("a queued write whose reason couldn't be saved", () => {
  beforeEach(() => {
    localStorage.clear();
    notePasskey("Sam", true);
    SyncStatus._set({ state: "idle", lastSync: null, error: null, profile: null });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("keeps the push's own error, not held", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (k, v) {
      if (k === "forge:pushFail") throw new DOMException("full", "QuotaExceededError");
      return set.call(this, k, v);
    });
    await blobPush("Sam", { weights: {} });
    expect(PQ.get()).toContain("Sam");
    expect(SyncStatus.get().state).toBe("error");
  });
});
