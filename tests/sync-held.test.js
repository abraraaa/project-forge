// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { blobPush, blobPull, PQ, SyncStatus, SYNC_STATE_HELD } from "../lib/storage.js";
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
