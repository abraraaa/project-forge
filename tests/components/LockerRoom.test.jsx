// @vitest-environment jsdom
// ─────────────────────────────────────────────────────────────────────────────
// The Locker Room page at the surface.
//
// Locks in:
//   - A failed upload or delete says a house line, never the server's or the
//     exception's words.
//   - A frame whose image is still in flight says "One moment", not blank.
//   - With no weights logged, "Log a weight" opens the bodyweight sheet and a
//     saved weight lands on the chart.
//   - The page says who can see the photos, before and at the first photo.
//   - Leaving the page (app switch, lock) shuts the photo layer at once.
//   - Open, the photo leads: one curve (the scrubber, a real slider), the
//     first frame on a hold, and Add photo / Log weight as the last row.
//
// next/navigation, the photo API and the auth session are mocked; storage is
// real (tests/setup.js clears it between tests) apart from the sync push.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));
vi.mock("@/lib/auth-session", () => ({ ensurePhotoAccess: vi.fn() }));
vi.mock("@/lib/photos", () => ({
  preparePhoto: vi.fn(async () => new Blob(["x"], { type: "image/jpeg" })),
  uploadPhoto: vi.fn(),
  deletePhoto: vi.fn(),
  fetchPhotoIndex: vi.fn(),
  fetchPhotoObjectUrl: vi.fn(() => new Promise(() => {})),
}));
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal()),
  pushNow: vi.fn(async () => {}),
}));

import LockerRoom from "../../app/locker-room/page.jsx";
import { P, BW, pushNow } from "@/lib/storage";
import { ensurePhotoAccess } from "@/lib/auth-session";
import { uploadPhoto, deletePhoto } from "@/lib/photos";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const RAW = "Raw words SENTINEL";

async function revealWith(photos) {
  ensurePhotoAccess.mockResolvedValueOnce({ token: "t", result: { ok: true, photos } });
  render(<LockerRoom />);
  await act(async () => { fireEvent.click(screen.getByText("Show photos")); });
}

describe("Locker room: failures speak house lines", () => {
  it.each([
    ["a server refusal", { ok: false, error: `Not a JPEG ${RAW}` }],
    ["an aborted request", { ok: false, error: `The operation was aborted. ${RAW}` }],
    ["an expired sign-in", { ok: false, error: RAW, requiresAuth: true }],
  ])("a failed upload (%s) says the house line", async (_, res) => {
    P.setActive("sam");
    uploadPhoto.mockResolvedValueOnce(res);
    await revealWith([]);
    const input = document.getElementById("scrub-photo-input");
    const file = new File(["x"], "me.jpg", { type: "image/jpeg" });
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
    expect(await screen.findByText("That one didn't stick. Try it again?")).toBeTruthy();
    expect(document.body.textContent).not.toContain("SENTINEL");
  });

  it.each([
    ["a server refusal", { ok: false, error: `Not found ${RAW}` }],
    ["an expired sign-in", { ok: false, error: RAW, requiresAuth: true }],
  ])("a failed delete (%s) says the house line", async (_, res) => {
    P.setActive("sam");
    deletePhoto.mockResolvedValueOnce(res);
    await revealWith([{ date: "2026-11-01", bodyweightAt: 80 }]);
    fireEvent.click(screen.getByText("Remove this photo"));
    await act(async () => { fireEvent.click(screen.getByText("Remove")); });
    expect(await screen.findByText("Couldn't remove it — try again.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("SENTINEL");
  });
});

describe("Locker room: who sees, and the door shutting", () => {
  const WHO = /Not your trainer, not your AI coach, not a share link/;

  it("says who can see the photos while the door is shut", () => {
    P.setActive("sam");
    render(<LockerRoom />);
    expect(screen.getByText(WHO)).toBeTruthy();
  });

  it("says it again at the first photo, and offers nothing to hide", async () => {
    P.setActive("sam");
    await revealWith([]);
    expect(screen.getByText(WHO)).toBeTruthy();
    expect(screen.queryByText("Hide photos")).toBeNull();
  });

  it("shuts the photo layer the moment the page is hidden", async () => {
    P.setActive("sam");
    await revealWith([{ date: "2026-11-01", bodyweightAt: 80 }]);
    expect(screen.getByText("Hide photos")).toBeTruthy();
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    } finally {
      delete document.visibilityState;
      if (desc) Object.defineProperty(Document.prototype, "visibilityState", desc);
    }
    expect(screen.queryByText("Hide photos")).toBeNull();
    expect(screen.queryByText("Remove this photo")).toBeNull();
    expect(screen.getByText("Show photos")).toBeTruthy();
  });
});

describe("Locker room: pagehide alone shuts the door", () => {
  it("shuts on pagehide even while the page still reads visible", async () => {
    P.setActive("sam");
    await revealWith([{ date: "2026-11-01", bodyweightAt: 80 }]);
    expect(document.visibilityState).toBe("visible");
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    expect(screen.queryByText("Hide photos")).toBeNull();
    expect(screen.getByText("Show photos")).toBeTruthy();
  });
});

describe("Locker room: the open room", () => {
  const THREE = [
    { date: "2026-10-01", bodyweightAt: 84 },
    { date: "2026-11-01", bodyweightAt: 82 },
    { date: "2026-12-01", bodyweightAt: 80.5 },
  ];
  const seedLine = () => {
    localStorage.setItem("forge:sam:bodyweightLog", JSON.stringify({
      "2026-10-01": { kg: 84, updatedAt: "2026-10-01T08:00:00Z" },
      "2026-12-01": { kg: 80.5, updatedAt: "2026-12-01T08:00:00Z" },
    }));
  };

  it("draws the line once: the reading stays, the curve moves under the photo", async () => {
    P.setActive("sam");
    seedLine();
    render(<LockerRoom />);
    expect(screen.getByRole("button", { name: "Log today's weight" })).toBeTruthy();
    const closedSvgs = document.querySelectorAll("svg polyline").length;
    expect(closedSvgs).toBe(1);
    ensurePhotoAccess.mockResolvedValueOnce({ token: "t", result: { ok: true, photos: THREE } });
    await act(async () => { fireEvent.click(screen.getByText("Show photos")); });
    expect(document.querySelectorAll("svg polyline").length).toBe(1);
    expect(screen.getByRole("slider", { name: "Photo timeline" })).toBeTruthy();
  });

  it("the timeline is a slider the arrow keys move", async () => {
    P.setActive("sam");
    await revealWith(THREE);
    const slider = screen.getByRole("slider", { name: "Photo timeline" });
    expect(slider.getAttribute("aria-valuenow")).toBe("2");
    expect(slider.getAttribute("aria-valuemax")).toBe("2");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("aria-valuenow")).toBe("1");
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(slider.getAttribute("aria-valuetext")).toMatch(/84 kg$/);
    fireEvent.keyDown(slider, { key: "End" });
    expect(slider.getAttribute("aria-valuenow")).toBe("2");
  });

  it("holding the compare button shows where you started, letting go comes back", async () => {
    P.setActive("sam");
    await revealWith(THREE);
    const hold = screen.getByRole("button", { name: "Hold to see where you started" });
    fireEvent.keyDown(hold, { key: " " });
    expect(hold.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Where you started")).toBeTruthy();
    expect(screen.getByText("84 kg")).toBeTruthy();
    fireEvent.keyUp(hold, { key: " " });
    expect(hold.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText("Where you started")).toBeNull();
    expect(screen.getByText("80.5 kg")).toBeTruthy();
  });

  it("a bare click on the compare button (screen reader, switch) toggles it; a hold's own click doesn't", async () => {
    P.setActive("sam");
    await revealWith(THREE);
    const hold = screen.getByRole("button", { name: "Hold to see where you started" });
    fireEvent.click(hold);
    expect(hold.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Where you started")).toBeTruthy();
    fireEvent.click(hold);
    expect(hold.getAttribute("aria-pressed")).toBe("false");
    fireEvent.keyDown(hold, { key: " " });
    fireEvent.keyUp(hold, { key: " " });
    fireEvent.click(hold);
    expect(hold.getAttribute("aria-pressed")).toBe("false");
  });

  it("closes an open room when the photo lock's hour runs out", async () => {
    P.setActive("sam");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      ensurePhotoAccess.mockResolvedValueOnce({ token: "t", result: { ok: true, photos: THREE, lockInMs: 5000 } });
      render(<LockerRoom />);
      await act(async () => { fireEvent.click(screen.getByText("Show photos")); });
      expect(screen.getByText("Hide photos")).toBeTruthy();
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(screen.queryByText("Hide photos")).toBeNull();
      expect(screen.getByText(/photos locked again/)).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it("the lock still runs after Hide photos, and says nothing to a closed room", async () => {
    P.setActive("sam");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      ensurePhotoAccess.mockResolvedValueOnce({ token: "t", result: { ok: true, photos: THREE, lockInMs: 5000 } });
      render(<LockerRoom />);
      await act(async () => { fireEvent.click(screen.getByText("Show photos")); });
      await act(async () => { fireEvent.click(screen.getByText("Hide photos")); });
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(screen.queryByText(/photos locked again/)).toBeNull();
      // Opening again goes back to the server, which asks for Face ID.
      ensurePhotoAccess.mockResolvedValueOnce({ token: null, result: { ok: false, requiresAuth: true } });
      await act(async () => { fireEvent.click(screen.getByText("Show photos")); });
      expect(ensurePhotoAccess).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("Hide photos")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("ends on Add photo and Log weight; Log weight opens the bodyweight sheet", async () => {
    P.setActive("sam");
    await revealWith(THREE);
    expect(screen.getByRole("button", { name: /Add photo/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Log weight" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("Locker room: a frame in flight", () => {
  it("says One moment while the image loads, not a blank card", async () => {
    P.setActive("sam");
    await revealWith([{ date: "2026-11-01", bodyweightAt: 80 }]);
    const status = screen.getByText("One moment").closest('[role="status"]');
    expect(status).toBeTruthy();
    expect(screen.queryByText(/Didn.t load/)).toBeNull();
  });
});

describe("Locker room: the empty bodyweight chart", () => {
  it("Log a weight opens the bodyweight sheet, and a saved weight lands on the chart", async () => {
    P.setActive("sam");
    render(<LockerRoom />);
    expect(screen.getByText(/Log a weight\. The line needs two points/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Log a weight" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText("Confirm")); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(BW.getKg("sam")).toBe(75);
    expect(pushNow).toHaveBeenCalledWith("sam");
    expect(screen.getByText("First point on the curve — the next one draws the line.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log a weight" })).toBeNull();
  });
});

describe("Locker room: hydration", () => {
  it("the server HTML holds no profile content, and hydrating it raises no mismatch", async () => {
    P.setActive("sam");
    const { renderToString } = await import("react-dom/server");
    const { hydrateRoot } = await import("react-dom/client");
    const html = renderToString(<LockerRoom />);
    expect(html).not.toContain("Show photos");
    expect(html).not.toContain("No active profile");
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.appendChild(host);
    const onRecoverableError = vi.fn();
    let root;
    await act(async () => { root = hydrateRoot(host, <LockerRoom />, { onRecoverableError }); });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Show photos");
    act(() => root.unmount());
    host.remove();
  });
});
