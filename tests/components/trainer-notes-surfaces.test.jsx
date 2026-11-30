// @vitest-environment jsdom
// A trainer's notes where the client sees them: one quiet line on the lift's
// card in the session view (the tip), one quiet line on Home (a session note,
// once), and the Notes list on their trainer screen, the only place they
// answer one (Got it, Thanks), hide or report it, or turn notes off. Their
// words always render as text.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, within } from "@testing-library/react";

const { router, server } = vi.hoisted(() => ({
  router: { replace: vi.fn(), back: vi.fn(), push: vi.fn() },
  server: { status: /** @type {any} */ (null), posts: /** @type {any[]} */ ([]), reply: /** @type {any} */ (null) },
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@vercel/analytics", () => ({ track: () => {} }));
vi.mock("@/lib/webauthn", () => ({ authenticatePasskey: vi.fn(async () => null) }));
vi.mock("@/lib/net", () => ({
  fetchWithTimeout: vi.fn(async (url, opts) => {
    if (opts?.method === "POST") {
      const body = JSON.parse(opts.body);
      server.posts.push(body);
      const [code, out] = server.reply || [200, { ok: true }];
      return { ok: code === 200, status: code, json: async () => out };
    }
    return { ok: true, status: 200, json: async () => server.status };
  }),
}));

import SessionHost, { tipText } from "../../components/SessionHost.jsx";
import HomeScreen from "../../components/HomeScreen.jsx";
import TrainerShareView, { noteWhere } from "../../components/TrainerShareView.jsx";
import { P, TL, SessionIntent } from "../../lib/storage.js";
import { SHARE_CONSENT_VERSION } from "../../lib/trainer-terms.js";
import { WEEK } from "../../lib/programme.js";
import { makeDayContext, resolveRange, sessionsFrom } from "../../lib/day-state.js";

const NOW = Date.parse("2026-11-28T09:00:00Z");
const DAY = 86_400_000;
const SQUAT = "Barbell Back Squat";
const N1 = "hws_" + "a".repeat(26) + ".00";
const N2 = "hws_" + "b".repeat(26) + ".00";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  window.location.hash = "";
  Object.assign(server, { status: null, posts: [], reply: null });
});

describe("the tip on the lift's card", () => {
  const openSession = (notes) => {
    P.setActive("Tess");
    TL.save("Tess", { pending: [], marks: {}, outbox: { acks: [], reverts: [] }, notes });
    SessionIntent.stash("Tess", { sessionIdx: 0 });
    render(<SessionHost />);
    fireEvent.click(screen.getByText("Normal"));
    fireEvent.click(screen.getByText(/Start session/));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(SQUAT);
  };

  it("one quiet line in ink2, in the trainer's name; no answer controls in the session", () => {
    openSession([{ id: N1, kind: "tip", target: SQUAT, text: "Brace before you sit, knees out", date: null, at: 1, by: "Tia", seen: false }]);
    const line = screen.getByText("Tia: Brace before you sit, knees out");
    expect(line.style.color).toBe("var(--ink-2)");
    expect(line.getAttribute("data-trainer-tip")).toBe("");
    expect(screen.queryByText("Got it")).toBeNull();
    expect(screen.queryByText("Thanks")).toBeNull();
  });

  it("markup in a tip is shown as text, never parsed", () => {
    openSession([{ id: N1, kind: "tip", target: SQUAT, text: "<b>Brace</b> **now**", date: null, at: 1, by: "Tia", seen: false }]);
    const line = screen.getByText("Tia: <b>Brace</b> **now**");
    expect(line.querySelector("b")).toBeNull();
  });

  it("no tip on this lift, or a session note: no line", () => {
    openSession([{ id: N1, kind: "tip", target: "Barbell Bench Press", text: "Arch", date: null, at: 1, by: "Tia", seen: false },
      { id: N2, kind: "note", target: SQUAT, text: "Deep", date: "2026-11-20", at: 2, by: "Tia", seen: false }]);
    expect(document.querySelector("[data-trainer-tip]")).toBeNull();
  });

  it("tipText falls back to 'Your trainer' with no public name", () => {
    expect(tipText({ text: "Brace", by: null })).toBe("Your trainer: Brace");
  });
});

describe("Home's one line", () => {
  const wk = (...types) => types.map((type) => ({ ...WEEK.find((d) => d.type === type), type }));
  const MWF = wk("strength", "rest", "strength", "rest", "strength", "cardio", "rest");
  const home = (props = {}) => {
    const ctx = makeDayContext({ todayIso: "2026-09-25", weekFor: () => MWF });
    const week = resolveRange(ctx, "2026-09-21", "2026-09-27");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    return render(<HomeScreen rhythm={{ completed: 0, expected: 0, ratio: 0 }} profileName="sam" userWeek={week.map((d) => d.shown)}
      strengthDaySessions={sessionsFrom(week)} dayStates={week.map((d) => ({ status: d.status, coveredBy: d.coveredBy }))} {...props}/>);
  };

  it("'<Trainer> left a note', a 44px button that goes to it; no answer controls on Home", () => {
    const open = vi.fn();
    home({ trainerNote: { id: N2, by: "Tia" }, onOpenTrainerNote: open });
    const btn = screen.getByRole("button", { name: "Tia left a note" });
    expect(btn.style.minHeight).toBe("44px");
    expect(btn.style.color).toBe("var(--ink-2)");
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledWith(N2);
    expect(screen.queryByText("Got it")).toBeNull();
    expect(screen.queryByText("Thanks")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("nothing unseen: no line", () => {
    home({ trainerNote: null, onOpenTrainerNote: vi.fn() });
    expect(document.querySelector("[data-trainer-note]")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("the Notes on their trainer screen", () => {
  const sharing = { ref: "hwg_abc", name: "Jo", since: Date.parse("2026-09-03T12:00:00Z"), live: true,
    consentVersion: SHARE_CONSENT_VERSION, looks: [], lookCount: 0 };
  const tip = { id: N1, kind: "tip", target: SQUAT, text: "Brace before you sit", date: null, letter: null, at: NOW - DAY, by: "Jo", reaction: null, seen: false };
  const note = { id: N2, kind: "note", target: "2026-11-20T12:00:00.000Z", text: "Great depth <i>today</i>", date: "2026-11-20", letter: "B",
    at: NOW - 2 * DAY, by: "Jo", reaction: "thanks", seen: false };
  const status = (notes) => ({ open: true, trainerOpen: false, trainer: false, sharing, ended: null, edits: null, changes: [], notes });
  async function renderView() {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    P.setActive("sam");
    await act(async () => { render(<TrainerShareView />); });
  }
  const answers = () => server.posts.filter((p) => !p.seenNotes);

  it("each note as text with where it sits, Got it and Thanks as toggles, Hide and Report; each control 44px", async () => {
    server.status = status({ on: true, rows: [tip, note] });
    await renderView();
    const list = screen.getByRole("list", { name: "Notes from Jo" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Brace before you sit")).toBeTruthy();
    expect(within(rows[0]).getByText("Form tip · Barbell Back Squat")).toBeTruthy();
    // Text, never markup.
    expect(within(rows[1]).getByText("Great depth <i>today</i>").querySelector("i")).toBeNull();
    expect(within(rows[1]).getByText("Your session, Strength B · Fri 20 Nov")).toBeTruthy();
    const thanks = within(rows[1]).getByRole("button", { name: /Thanks/ });
    expect(thanks.getAttribute("aria-pressed")).toBe("true");
    expect(within(rows[1]).getByRole("button", { name: /Got it/ }).getAttribute("aria-pressed")).toBe("false");
    for (const b of within(list).getAllByRole("button")) {
      expect(b.style.minHeight).toBe("44px");
      expect(b.style.color).not.toBe("var(--ink-3)");
    }
  });

  it("Got it sends the reaction, then shows what is true now; a reaction already given sends nothing", async () => {
    server.status = status({ on: true, rows: [tip, note] });
    await renderView();
    server.status = status({ on: true, rows: [{ ...tip, reaction: "got_it" }, note] });
    await act(async () => { fireEvent.click(within(screen.getByText("Brace before you sit").closest("li")).getByRole("button", { name: /Got it/ })); });
    expect(answers()).toEqual([{ profile: "sam", react: { id: N1, reaction: "got_it" } }]);
    expect(screen.getByText("Got it, sent to Jo.")).toBeTruthy();
    expect(within(screen.getByText("Brace before you sit").closest("li")).getByRole("button", { name: /Got it/ }).getAttribute("aria-pressed")).toBe("true");
    await act(async () => { fireEvent.click(within(screen.getByText("Great depth <i>today</i>").closest("li")).getByRole("button", { name: /Thanks/ })); });
    expect(answers()).toHaveLength(1);
  });

  it("Hide and Report each take one tap; a report says it is hidden too", async () => {
    server.status = status({ on: true, rows: [tip, note] });
    await renderView();
    server.status = status({ on: true, rows: [note] });
    await act(async () => { fireEvent.click(within(screen.getByText("Brace before you sit").closest("li")).getByRole("button", { name: "Hide this note from Jo" })); });
    expect(answers()).toEqual([{ profile: "sam", hide: N1 }]);
    expect(screen.queryByText("Brace before you sit")).toBeNull();
    server.status = status({ on: true, rows: [] });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Report this note from Jo" })); });
    expect(answers()[1]).toEqual({ profile: "sam", report: N2 });
    expect(screen.getByText("Reported and hidden. Thanks for telling us.")).toBeTruthy();
    expect(screen.getByText("No notes from Jo yet.")).toBeTruthy();
  });

  it("the switch: 'Notes from Jo', on by default, off in one tap; off, the list goes", async () => {
    server.status = status({ on: true, rows: [tip] });
    await renderView();
    const sw = screen.getByRole("switch", { name: /Notes from Jo/ });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.style.minHeight).toBe("52px");
    server.status = status({ on: false, rows: [] });
    await act(async () => { fireEvent.click(sw); });
    expect(answers()).toEqual([{ profile: "sam", notes: false }]);
    expect(screen.getByRole("switch", { name: /Notes from Jo/ }).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("list", { name: "Notes from Jo" })).toBeNull();
    expect(screen.getByText("Jo can't leave you notes while this is off.")).toBeTruthy();
    server.status = status({ on: true, rows: [tip] });
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: /Notes from Jo/ })); });
    expect(answers()[1]).toEqual({ profile: "sam", notes: true });
  });

  it("an unseen session note marks Home's line seen once; the #notes link focuses the heading", async () => {
    window.location.hash = "#notes";
    server.status = status({ on: true, rows: [tip, note] });
    await renderView();
    expect(server.posts.filter((p) => p.seenNotes)).toEqual([{ profile: "sam", seenNotes: true }]);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Notes" }));
  });

  it("everything seen: no seen report; no grant: no Notes at all", async () => {
    server.status = status({ on: true, rows: [{ ...note, seen: true }] });
    await renderView();
    expect(server.posts).toEqual([]);
    cleanup();
    server.status = status({ on: null, rows: [] });
    await renderView();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("noteWhere words each kind", () => {
    expect(noteWhere(tip)).toBe("Form tip · Barbell Back Squat");
    expect(noteWhere({ ...note, letter: null })).toBe("Your session · Fri 20 Nov");
    expect(noteWhere({ kind: "note", date: null })).toBe("Your session");
  });
});
