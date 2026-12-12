// @vitest-environment jsdom
// TrainerShareView (/profile/trainer): who sees your training, every look
// they took, Stop sharing in one tap, and adding a trainer as the profile the
// app is already in.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

const { router, server } = vi.hoisted(() => ({
  router: { replace: vi.fn(), back: vi.fn(), push: vi.fn() },
  server: { status: null, posts: [], peek: null, stopReply: null, afterStop: undefined, failReload: false, afterApprove: null },
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/webauthn", () => ({ authenticatePasskey: vi.fn(async () => null) }));
vi.mock("@/lib/net", () => ({
  fetchWithTimeout: vi.fn(async (url, opts) => {
    if (url === "/api/share/peek") return { ok: true, status: 200, json: async () => server.peek };
    if (url === "/api/share/approve") {
      server.status = server.afterApprove;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (opts?.method === "POST") {
      server.posts.push(JSON.parse(opts.body));
      if (server.stopReply) {
        const [code, body] = server.stopReply;
        if (server.afterStop !== undefined) server.status = server.afterStop;
        return { ok: false, status: code, json: async () => body };
      }
      // Stopping ends the share; the reload shows nothing shared.
      server.status = { ...server.status, sharing: null };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (server.failReload && server.posts.length) throw new Error("offline");
    return { ok: true, status: 200, json: async () => server.status };
  }),
}));

import TrainerShareView, { PAIR_LEAD } from "../../components/TrainerShareView.jsx";
import { P } from "@/lib/storage";
import { authenticatePasskey } from "@/lib/webauthn";
import { fetchWithTimeout } from "@/lib/net";

// Wednesday 1 October 2026, 10:00 in London.
const NOW = new Date("2026-10-01T09:00:00").getTime();
const DAY = 86_400_000;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  server.status = null;
  server.posts = [];
  server.peek = null;
  server.stopReply = null;
  server.afterStop = undefined;
  server.failReload = false;
  server.afterApprove = null;
});

const sharing = (over = {}) => ({
  ref: "hwg_abc", name: "Jo", since: new Date("2026-09-03T12:00:00").getTime(), live: true,
  consentVersion: "2026-10", looks: [], lookCount: 0, ...over,
});
const status = (over = {}) => ({ open: true, trainerOpen: false, trainer: false, sharing: null, ended: null, ...over });

async function renderView() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  P.setActive("sam");
  await act(async () => { render(<TrainerShareView />); });
}

describe("TrainerShareView: sharing", () => {
  it("names the trainer, what they see and since when, from the share status", async () => {
    server.status = status({ sharing: sharing() });
    await renderView();
    // today: the device's date, which a change's status is read against.
    expect(fetchWithTimeout).toHaveBeenCalledWith("/api/sync/trainer?profile=sam&today=2026-10-01");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Jo");
    // A reply with no changes switch makes no claim about changes either way.
    fireEvent.click(screen.getByRole("button", { name: "What Jo sees" }));
    expect([...screen.getByRole("list", { name: "What Jo sees" }).querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Your sessions, sets, RPE and how you felt, from the last 24 weeks.",
      "Your main-lift trend and bests over the last 12 months.",
      "On their client list: when you last trained, your sessions this week against your plan, and your 28-day rhythm.",
    ]);
    expect(document.body.textContent).not.toMatch(/read only|change your plan/i);
    expect(screen.getByText("Sharing since 3 September.")).toBeTruthy();
    expect(screen.getByText("Not looked yet.")).toBeTruthy();
  });

  it("the access log tells a look from a roster check-in, holds at most 20 rows, and counts them all", async () => {
    const looks = Array.from({ length: 25 }, (_, i) => (i % 2
      ? { kind: "roster", at: NOW - i * DAY, day: new Date(NOW - i * DAY).toISOString().slice(0, 10) }
      : { kind: "view", at: NOW - i * DAY - 3_600_000 }));
    server.status = status({ sharing: sharing({ looks, lookCount: 37 }) });
    await renderView();
    const rows = screen.getByRole("list", { name: "When Jo looked" }).querySelectorAll("li");
    expect(rows).toHaveLength(20);
    expect(rows[0].textContent).toBe("Jo looked at your training1 hour ago");
    expect(rows[1].textContent).toBe("Jo checked in on the rosteryesterday");
    // en-GB short month, as Home shows dates ("Sep" or "Sept" by ICU version).
    expect(rows[3].textContent).toMatch(/^Jo checked in on the rosterMon 28 Sept?$/);
    expect(screen.getByText("37 looks in all. The latest 20 show here.")).toBeTruthy();
    expect(screen.getByText("Roster check-ins show once a day.")).toBeTruthy();
  });

  it("a roster check-in today says today, and a short log counts what it has", async () => {
    server.status = status({ sharing: sharing({ looks: [{ kind: "roster", at: NOW, day: "2026-10-01" }], lookCount: 1 }) });
    await renderView();
    expect(screen.getByText("today")).toBeTruthy();
    expect(screen.getByText("1 look so far.")).toBeTruthy();
  });

  // A check-in reads from its instant on this device's calendar; the stored day is the trainer's date.
  for (const [what, look, viewer, zone, want] of [
    ["a Tokyo trainer's 08:00 check-in, seen in San Francisco after midnight",
      { kind: "roster", at: Date.parse("2026-12-01T23:00:00.000Z"), day: "2026-12-02" }, Date.parse("2026-12-02T09:00:00.000Z"), "America/Los_Angeles", "yesterday"],
    ["a Tokyo trainer's 08:00 check-in, seen in Tokyo that morning",
      { kind: "roster", at: Date.parse("2026-12-01T23:00:00.000Z"), day: "2026-12-02" }, Date.parse("2026-12-02T01:00:00.000Z"), "Asia/Tokyo", "today"],
    ["a San Francisco trainer's 17:00 check-in, seen in Tokyo at noon",
      { kind: "roster", at: Date.parse("2026-12-02T01:00:00.000Z"), day: "2026-12-01" }, Date.parse("2026-12-02T03:00:00.000Z"), "Asia/Tokyo", "today"],
    ["a San Francisco trainer's 17:00 check-in, seen in San Francisco the next evening",
      { kind: "roster", at: Date.parse("2026-12-02T01:00:00.000Z"), day: "2026-12-01" }, Date.parse("2026-12-03T02:00:00.000Z"), "America/Los_Angeles", "yesterday"],
  ]) {
    it(`${what}: ${want}`, async () => {
      const was = process.env.TZ;
      process.env.TZ = zone;
      try {
        server.status = status({ sharing: sharing({ looks: [look], lookCount: 1 }) });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(viewer);
        P.setActive("sam");
        await act(async () => { render(<TrainerShareView />); });
        const row = screen.getByRole("list", { name: "When Jo looked" }).querySelector("li");
        expect(row?.textContent).toBe(`Jo checked in on the roster${want}`);
      } finally {
        if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
      }
    });
  }

  it("Stop sharing is one tap: no dialog, one POST, then says it stopped", async () => {
    const confirm = vi.spyOn(window, "confirm");
    server.status = status({ sharing: sharing() });
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Stop sharing")); });
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(server.posts).toEqual([{ profile: "sam", stop: "hwg_abc" }]);
    expect(screen.getByText("Stopped. Jo can't see your training now.")).toBeTruthy();
    expect(screen.queryByText("Stop sharing")).toBeNull();
  });

  it("a stop that went through says so even when the reload can't get through", async () => {
    server.status = status({ sharing: sharing() });
    server.failReload = true;
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Stop sharing")); });
    const line = screen.getByText("Stopped. Jo can't see your training now.");
    expect(document.activeElement).toBe(line);
    expect(screen.queryByText("Stop sharing")).toBeNull();
    expect(screen.queryByText(/Sharing since/)).toBeNull();
    expect(document.body.textContent).not.toContain("Couldn't reach Heatwayve");
  });

  it("a refused stop lets the reload speak, and never blames the network", async () => {
    server.status = status({ sharing: sharing() });
    server.stopReply = [404, { error: "Not found" }];
    server.afterStop = status();   // ended elsewhere meanwhile
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Stop sharing")); });
    expect(document.body.textContent).not.toContain("Couldn't reach Heatwayve");
    expect(document.body.textContent).not.toContain("Not found");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("New trainer");
  });

  it("a refused stop with the share still there says it didn't go through", async () => {
    server.status = status({ sharing: sharing() });
    server.stopReply = [503, { error: "Unavailable" }];
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Stop sharing")); });
    expect(screen.getByText("That didn't go through. Try again.")).toBeTruthy();
    expect(screen.getByText("Stop sharing")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Couldn't reach Heatwayve");
  });

  it("a fresh code approved while paused reloads the share and lands on it", async () => {
    server.status = status({ sharing: sharing({ live: false }) });
    server.peek = { trainer: { name: "Jo" }, expiresAt: 1 };
    server.afterApprove = status({ sharing: sharing({ since: NOW }) });
    authenticatePasskey.mockResolvedValueOnce({ authToken: "tok" });
    await renderView();
    expect(screen.getByText("Got a fresh code from Jo?")).toBeTruthy();
    await act(async () => {
      fireEvent.change(screen.getByLabelText("The code your trainer showed you"), { target: { value: "ABCD0EFGH1JK" } });
    });
    await act(async () => { fireEvent.click(screen.getByText("Share with Jo")); });
    expect(screen.queryByText(/^Paused\./)).toBeNull();
    expect(screen.queryByText("Jo can see your training")).toBeNull();
    expect(screen.getByText("Sharing since 1 October.")).toBeTruthy();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Jo");
    expect(document.activeElement).toBe(h1);
  });

  it("Stop sharing keeps focus while it works: aria-disabled, never disabled", async () => {
    server.status = status({ sharing: sharing() });
    await renderView();
    const stop = screen.getByText("Stop sharing").closest("button");
    stop.focus();
    let release;
    fetchWithTimeout.mockImplementationOnce(() => new Promise((done) => { release = done; }));
    await act(async () => { fireEvent.click(stop); });
    expect(stop.textContent).toBe("One moment");
    expect(stop.getAttribute("aria-disabled")).toBe("true");
    expect(stop.disabled).toBe(false);
    expect(document.activeElement).toBe(stop);
    // A second tap while it works sends nothing more.
    await act(async () => { fireEvent.click(stop); });
    expect(fetchWithTimeout.mock.calls.filter(([, o]) => o?.method === "POST")).toHaveLength(1);
    server.status = status();
    await act(async () => { release({ ok: true, status: 200, json: async () => ({ ok: true }) }); });
    expect(screen.getByText("Stopped. Jo can't see your training now.")).toBeTruthy();
  });

  it("paused: Not now on a fresh code goes back to the paused share, not to Profile", async () => {
    server.status = status({ sharing: sharing({ live: false }) });
    server.peek = { trainer: { name: "Jo" }, expiresAt: 1 };
    await renderView();
    await act(async () => {
      fireEvent.change(screen.getByLabelText("The code your trainer showed you"), { target: { value: "ABCD0EFGH1JK" } });
    });
    expect(screen.getByText("Share with Jo")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText("Not now")); });
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.getByText("Paused. Jo can't see your training right now. Stop sharing, or ask Jo for a fresh code.")).toBeTruthy();
    expect(screen.getByLabelText("The code your trainer showed you").value).toBe("");
    expect(screen.queryByText("Share with Jo")).toBeNull();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Jo");
    expect(document.activeElement).toBe(h1);
  });

  it("a paused share says so without a reason, and keeps Stop", async () => {
    server.status = status({ sharing: sharing({ live: false }) });
    await renderView();
    expect(screen.getByText("Paused. Jo can't see your training right now. Stop sharing, or ask Jo for a fresh code.")).toBeTruthy();
    expect(screen.getByText("Stop sharing")).toBeTruthy();
    expect(screen.queryByText(/Sharing since/)).toBeNull();
    // A fresh code goes in under the paused share, below its heading.
    expect(screen.getByLabelText("The code your trainer showed you")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("TrainerShareView: no trainer", () => {
  it("adds a trainer as the active profile, with no name field", async () => {
    server.status = status();
    server.peek = { trainer: { name: "Jo" }, expiresAt: 1 };
    await renderView();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("New trainer");
    // The code is the only thing typed here.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.queryByLabelText(/name/i)).toBeNull();
    await act(async () => {
      fireEvent.change(screen.getByLabelText("The code your trainer showed you"), { target: { value: "ABCD0EFGH1JK" } });
    });
    // One page heading, and it now says whose code it is.
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Jo wants to see your training"]);
    expect(screen.getByText("You'll approve as sam with Face ID.")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText("Share with Jo")); });
    expect(authenticatePasskey).toHaveBeenCalledWith("sam", { quiet: true });
  });

  it("shows the ended notice above the code entry: by the trainer", async () => {
    server.status = status({ ended: { name: "Max", at: new Date("2026-09-20T10:00:00").getTime(), by: "trainer" } });
    await renderView();
    const notice = screen.getByText("Max stopped seeing your training on 20 September.");
    // Kicker, the "New trainer" heading, the notice, then the code field.
    const h1 = screen.getByRole("heading", { level: 1 });
    const field = screen.getByLabelText("The code your trainer showed you");
    expect(h1.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("'Dismiss' posts the notice as seen and hides it; a notice with no ref offers none", async () => {
    server.status = status({ ended: { ref: "hwg_old", name: "Max", at: new Date("2026-09-20T10:00:00").getTime(), by: "trainer" } });
    await renderView();
    expect(screen.getByText("Max stopped seeing your training on 20 September.")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText("Dismiss")); });
    expect(server.posts).toEqual([{ profile: "sam", seen: "hwg_old" }]);
    expect(screen.queryByText(/Max stopped seeing/)).toBeNull();
    expect(screen.queryByText("Dismiss")).toBeNull();
    // The code entry stays, and takes focus.
    expect(document.activeElement).toBe(screen.getByLabelText("The code your trainer showed you"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("New trainer");
    cleanup();
    server.status = status({ ended: { name: "Max", at: NOW - DAY, by: "closed" } });
    await renderView();
    expect(screen.getByText("Max's account has closed. They no longer see your training.")).toBeTruthy();
    expect(screen.queryByText("Dismiss")).toBeNull();
  });

  it("no trainer: over the code field, where a code comes from and what stays theirs; closed pairing titles it No trainer", async () => {
    server.status = status();
    await renderView();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("New trainer");
    expect([...document.querySelectorAll("[data-pair-lead]")].map((p) => p.textContent)).toEqual([...PAIR_LEAD]);
    const lead = document.querySelector("[data-pair-lead]");
    expect(lead.compareDocumentPosition(screen.getByLabelText("The code your trainer showed you")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
    server.status = status({ open: false });
    await renderView();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("No trainer");
    expect(screen.getByText(PAIR_LEAD[1])).toBeTruthy();
    expect(screen.queryByText(PAIR_LEAD[0])).toBeNull();
  });

  it("'Dismiss' with no code entry here: focus lands on the line that replaces the notice", async () => {
    server.status = status({ open: false, ended: { ref: "hwg_old", name: "Max", at: new Date("2026-09-20T10:00:00").getTime(), by: "trainer" } });
    await renderView();
    const btn = screen.getByRole("button", { name: "Dismiss" });
    // A full-size tap target, pressed like the page's other buttons.
    expect(btn.style.minHeight).toBe("44px");
    expect(btn.className).toContain("forge-press");
    btn.focus();
    await act(async () => { fireEvent.click(btn); });
    expect(server.posts).toEqual([{ profile: "sam", seen: "hwg_old" }]);
    expect(screen.queryByText(/Max stopped seeing/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("No trainer sees your training."));
  });

  it("shows the ended notice: by account closure", async () => {
    server.status = status({ ended: { name: "Max", at: NOW - DAY, by: "closed" } });
    await renderView();
    expect(screen.getByText("Max's account has closed. They no longer see your training.")).toBeTruthy();
  });

  it("offers no code entry while sharing isn't open to this account", async () => {
    server.status = status({ open: false });
    await renderView();
    expect(screen.queryByLabelText("The code your trainer showed you")).toBeNull();
  });

  it("says when the status can't be reached", async () => {
    fetchWithTimeout.mockRejectedValueOnce(new Error("offline"));
    await renderView();
    expect(screen.getByRole("status").textContent).toBe("Couldn't reach Heatwayve. Try again.");
    expect(screen.queryByText("Stop sharing")).toBeNull();
  });

  it.each([
    [429, { error: "Too many requests" }, "Too many tries. Wait a minute and try again."],
    [401, { error: "Sign in to see your trainer", requiresAuth: true }, "Sign in again to see your trainer."],
    [500, { error: "Internal error: SENTINEL" }, "Couldn't do that just now. Try again."],
  ])("a %i on the status reads in the house voice, never the server's words", async (code, body, copy) => {
    fetchWithTimeout.mockResolvedValueOnce({ ok: false, status: code, json: async () => body });
    await renderView();
    expect(screen.getByRole("status").textContent).toBe(copy);
    expect(document.body.textContent).not.toContain(body.error);
  });

  it("says One moment while the status loads, not just the back link", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    P.setActive("sam");
    let land;
    fetchWithTimeout.mockImplementationOnce(() => new Promise((r) => { land = r; }));
    await act(async () => { render(<TrainerShareView />); });
    expect(screen.getByRole("status").textContent).toBe("One moment");
    server.status = status({ sharing: sharing() });
    await act(async () => { land({ ok: true, status: 200, json: async () => server.status }); });
    expect(screen.queryByText("One moment")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Jo");
  });

  it("a status that didn't load offers Try again, which loads it again with One moment meanwhile", async () => {
    fetchWithTimeout.mockRejectedValueOnce(new Error("offline"));
    await renderView();
    expect(screen.getByRole("status").textContent).toBe("Couldn't reach Heatwayve. Try again.");
    let land;
    fetchWithTimeout.mockImplementationOnce(() => new Promise((r) => { land = r; }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(screen.getByRole("status").textContent).toBe("One moment");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    server.status = status({ sharing: sharing() });
    await act(async () => { land({ ok: true, status: 200, json: async () => server.status }); });
    expect(fetchWithTimeout).toHaveBeenLastCalledWith("/api/sync/trainer?profile=sam&today=2026-10-01");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Jo");
  });

  it.each([[429, true], [500, true], [401, false]])("a %i on the status offers Try again: %s", async (code, offered) => {
    fetchWithTimeout.mockResolvedValueOnce({ ok: false, status: code, json: async () => ({}) });
    await renderView();
    // Signing in again happens elsewhere, so a 401 has nothing to retry.
    expect(!!screen.queryByRole("button", { name: "Try again" })).toBe(offered);
  });

  it("with no active profile, goes home and fetches nothing", async () => {
    await act(async () => { render(<TrainerShareView />); });
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});
