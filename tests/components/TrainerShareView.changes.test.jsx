// @vitest-environment jsdom
// TrainerShareView: the trainer's changes to the client's plan. Each shows what
// it was before and where it stands; Undo is one tap while it waits or sits in
// the plan; the list marks the notice seen; the changes switch is off in one tap
// and on with Face ID. The page never writes the plan itself.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, within } from "@testing-library/react";

const { router, server } = vi.hoisted(() => ({
  router: { replace: vi.fn(), back: vi.fn(), push: vi.fn() },
  server: { status: /** @type {any} */ (null), posts: /** @type {any[]} */ ([]), reply: /** @type {any} */ (null), after: /** @type {any} */ (null) },
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/webauthn", () => ({ authenticatePasskey: vi.fn(async () => null) }));
vi.mock("@/lib/net", () => ({
  fetchWithTimeout: vi.fn(async (url, opts) => {
    if (opts?.method === "POST") {
      const body = JSON.parse(opts.body);
      server.posts.push(body);
      if (body.seenChanges) return { ok: true, status: 200, json: async () => ({ ok: true }) };
      const [code, out] = server.reply || [200, { ok: true }];
      if (server.after) server.status = server.after(server.status, body);
      return { ok: code === 200, status: code, json: async () => out };
    }
    return { ok: true, status: 200, json: async () => server.status };
  }),
}));

import TrainerShareView, { CHANGE_STEP, CHANGE_HOLD } from "../../components/TrainerShareView.jsx";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { P } from "@/lib/storage";
import { authenticatePasskey } from "@/lib/webauthn";
import { fetchWithTimeout } from "@/lib/net";
import { SHARE_CONSENT_VERSION } from "@/lib/trainer-terms";
import { keepsAtWords } from "../../components/TrainerSessionSheet.jsx";

const NOW = new Date("2026-10-14T09:00:00").getTime();
const DAY = 86_400_000;
const S1 = "hws_" + "a".repeat(26);
const S2 = "hws_" + "b".repeat(26);
const SQUAT = "Barbell Back Squat";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  Object.assign(server, { status: null, posts: [], reply: null, after: null });
});

const sharing = (over = {}) => ({
  ref: "hwg_abc", name: "Jo", since: new Date("2026-09-03T12:00:00").getTime(), live: true,
  consentVersion: SHARE_CONSENT_VERSION, looks: [], lookCount: 0, ...over,
});
const change = (over = {}) => ({
  id: `${S1}.0`, set: S1, kind: "weight", target: SQUAT, before: 102.5, after: 105, from: null,
  status: "waiting", reason: null, date: null, at: NOW - DAY, undoable: true, warnings: [], by: "Jo", ...over,
});
const status = (over = {}) => ({ open: true, trainerOpen: false, trainer: false, sharing: sharing(), ended: null,
  edits: { on: true, since: NOW - 30 * DAY }, changes: [], ...over });

async function renderView() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  P.setActive("sam");
  await act(async () => { render(<TrainerShareView />); });
}
const posts = () => server.posts.filter((p) => !p.seenChanges);
const rowOf = (text) => screen.getByText(text).closest("li");

describe("the page's order", () => {
  it("the changes lead under the name; the consent rows sit behind What Jo sees; Stop sharing stays on the page", async () => {
    server.status = status({ changes: [change()] });
    await renderView();
    const h1 = screen.getByRole("heading", { level: 1 });
    const changes = screen.getByRole("heading", { name: "Changes from Jo" });
    const row = screen.getByRole("button", { name: "What Jo sees" });
    const stop = screen.getByRole("button", { name: "Stop sharing" });
    const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(h1, changes) && after(changes, row) && after(row, stop)).toBe(true);
    // Behind the row, never removed: hidden until tapped, then all of it.
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("list", { name: "What Jo sees" })).toBeNull();
    const region = /** @type {HTMLElement} */ (document.getElementById(/** @type {string} */ (row.getAttribute("aria-controls"))));
    expect(region.hidden).toBe(true);
    expect(region.textContent).toContain("Your current working weights");
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("list", { name: "What Jo sees" }).querySelectorAll("li")).toHaveLength(4);
    expect(screen.getByText("Sharing since 3 September.")).toBeTruthy();
    // Stop sharing is a house quiet button, one tap away throughout.
    expect([stop.className, stop.style.height, stop.style.fontSize, stop.style.color]).toEqual(["forge-press forge-tint", "46px", "14px", "var(--ink)"]);
  });
});

describe("the list", () => {
  it("groups by set, says what changed and where it stands, with warnings in words", async () => {
    server.status = status({ changes: [
      change({ id: `${S2}.0`, set: S2, at: NOW - DAY, warnings: ["big_drop", "nonsense"], kind: "weight", before: 120, after: 100, target: "Barbell Deadlift" }),
      change({ id: `${S2}.1`, set: S2, at: NOW - DAY, kind: "reps", target: "DB Reverse Lunge", before: "8/leg", after: "10/leg", status: "in_force" }),
      change({ id: `${S1}.0`, at: NOW - 3 * DAY, status: "trained_yours", date: "2026-10-12", undoable: false }),
      change({ id: `${S1}.1`, at: NOW - 3 * DAY, kind: "mainLift", target: SQUAT, before: SQUAT, after: "Front Squat", status: "not_applied", reason: "superseded", undoable: false }),
      change({ id: `${S1}.2`, at: NOW - 3 * DAY, target: "Barbell Bench Press", before: null, after: 60, status: "withdrawn", undoable: false }),
    ] });
    await renderView();
    expect(screen.getByRole("heading", { name: "Changes from Jo" })).toBeTruthy();
    const sets = screen.getAllByRole("region", { name: /^Sent/ });
    expect(sets.map((s) => s.getAttribute("aria-label"))).toEqual(["Sent 13 Oct", "Sent 11 Oct"]);
    expect(within(rowOf("Barbell Deadlift · 100 kg, was 120")).getByText("Next time you open the app")).toBeTruthy();
    expect(within(rowOf("Barbell Deadlift · 100 kg, was 120")).getByText("A big drop from your last top set.")).toBeTruthy();
    expect(within(rowOf("DB Reverse Lunge · 10 reps a leg, was 8")).getByText("In your plan")).toBeTruthy();
    expect(within(rowOf("Barbell Back Squat · 105 kg, was 102.5")).getByText("You trained at it, 12 Oct")).toBeTruthy();
    expect(within(rowOf("Main lift · Front Squat, was Barbell Back Squat")).getByText("You trained before it arrived")).toBeTruthy();
    expect(within(rowOf("Barbell Bench Press · 60 kg")).getByText("Withdrawn by Jo")).toBeTruthy();
    // Undo only where it can be undone; Undo all on a set with more than one.
    expect(screen.getAllByRole("button", { name: /^Undo (?!all$)/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Undo Barbell Deadlift · 100 kg, was 120", "Undo DB Reverse Lunge · 10 reps a leg, was 8",
    ]);
    expect(within(sets[0]).getByText("Undo all")).toBeTruthy();
    expect(within(sets[1]).queryByText("Undo all")).toBeNull();
    // Server words never show: an unknown warning code says nothing.
    expect(document.body.textContent).not.toContain("nonsense");
  });

  it("a set sent since they last looked settles in once, its rows staggered, a bronze edge breathing out; older sets and an unknown mark stay still", async () => {
    server.status = status({
      changesSeenAt: NOW - 2 * DAY,
      changes: [
        change({ id: `${S2}.0`, set: S2, target: "Overhead Press", before: 40, after: 42.5, at: NOW - DAY }),
        change({ id: `${S2}.1`, set: S2, target: "Barbell Bench Press", at: NOW - DAY }),
        change({ at: NOW - 3 * DAY }),
      ],
    });
    await renderView();
    const fresh = [...document.querySelectorAll("[data-change-new]")];
    expect(fresh.map((li) => [li.className, /** @type {HTMLElement} */ (li).style.animationDelay])).toEqual([
      ["forge-change-new", `0ms, ${CHANGE_HOLD}ms`], ["forge-change-new", `${CHANGE_STEP}ms, ${CHANGE_STEP + CHANGE_HOLD}ms`]]);
    expect(rowOf(`${SQUAT} · 105 kg, was 102.5`).hasAttribute("data-change-new")).toBe(false);
    cleanup();
    server.status = status({ changesSeenAt: null, changes: [change()] });
    await renderView();
    expect(document.querySelectorAll("[data-change-new]")).toHaveLength(0);
    // The edge is the progress hue, and reduced motion keeps everything still.
    const css = readFileSync(resolve(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toMatch(/@keyframes forge-change-edge \{\s*from \{ box-shadow: inset 2px 0 0 var\(--progress\); \}/);
    // The edge's own delay in the CSS is the hold the inline delays add to.
    expect(css).toContain(`forge-change-edge 1400ms ease-out ${CHANGE_HOLD}ms backwards`);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.forge-change-new \{ animation: none; \}/);
  });

  it("shows the latest three sets, then Show earlier reveals the rest", async () => {
    const id = (n) => "hws_" + String.fromCharCode(99 + n).repeat(26);
    // Newest first, as the route sends them: five sets a day apart.
    server.status = status({ changes: [0, 1, 2, 3, 4].map((n) => change({ id: `${id(n)}.0`, set: id(n), at: NOW - (n + 1) * DAY, after: 105 + n * 2.5 })) });
    await renderView();
    const labels = () => screen.getAllByRole("region", { name: /^Sent/ }).map((s) => s.getAttribute("aria-label"));
    expect(labels()).toEqual(["Sent 13 Oct", "Sent 12 Oct", "Sent 11 Oct"]);
    const more = screen.getByRole("button", { name: "Show earlier changes" });
    expect(more.textContent).toBe("Show earlier");
    fireEvent.click(more);
    expect(labels()).toEqual(["Sent 13 Oct", "Sent 12 Oct", "Sent 11 Oct", "Sent 10 Oct", "Sent 9 Oct"]);
    expect(screen.queryByRole("button", { name: "Show earlier changes" })).toBeNull();
  });

  it("three sets or fewer show without Show earlier", async () => {
    server.status = status({ changes: [change(), change({ id: `${S2}.0`, set: S2, at: NOW - 2 * DAY })] });
    await renderView();
    expect(screen.getAllByRole("region", { name: /^Sent/ })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show earlier changes" })).toBeNull();
  });

  it("a warning reads in ink2, never the under-minimum steel", async () => {
    server.status = status({ changes: [change({ warnings: ["big_drop"], before: 120, after: 100, target: "Barbell Deadlift" })] });
    await renderView();
    expect(screen.getByText("A big drop from your last top set.").style.color).toBe("var(--ink-2)");
  });

  it("with changes on, the live line says what they see (the control below says they can change it); off, that they can't", async () => {
    server.status = status();
    await renderView();
    const sees = () => {
      const row = screen.getByRole("button", { name: "What Jo sees" });
      if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row);
      return [...screen.getByRole("list", { name: "What Jo sees" }).querySelectorAll("li")].map((li) => li.textContent);
    };
    expect(sees()).toEqual([
      "Your sessions, sets, RPE and how you felt, from the last 24 weeks.",
      "Your main-lift trend and bests over the last 12 months.",
      "On their client list: when you last trained, your sessions this week against your plan, and your 28-day rhythm.",
      "Your current working weights, reps and main lifts for every lift in your programme, whether you're on a deload, your planned week up to 4 weeks ahead, and each lift's most recent top set, however long ago.",
    ]);
    cleanup();
    server.status = status({ edits: { on: false, since: null } });
    await renderView();
    expect(sees()).toEqual([
      "Your sessions, sets, RPE and how you felt, from the last 24 weeks.",
      "Your main-lift trend and bests over the last 12 months.",
      "On their client list: when you last trained, your sessions this week against your plan, and your 28-day rhythm.",
      "Can't change your plan.",
    ]);
    expect(document.body.textContent).not.toMatch(/read only/i);
  });

  it("a stopped change says why; a week in the plan offers no Undo here", async () => {
    server.status = status({ edits: { on: false, since: null }, changes: [
      change({ status: "not_applied", reason: "stopped", undoable: false }),
      change({ id: `${S1}.1`, kind: "week", target: "week", before: null, after: [], from: "2026-10-12", status: "in_force", undoable: true }),
    ] });
    await renderView();
    expect(screen.getByText("Changes were off")).toBeTruthy();
    expect(screen.getByText("Your week from Mon 12 Oct")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Undo / })).toBeNull();
  });

  it("why a change never arrived comes from the change, not from the switch as it is now", async () => {
    const stopped = (over) => change({ status: "not_applied", reason: "stopped", undoable: false, ...over });
    // Changes went off, then back on: a change cancelled on this share still reads as changes off.
    server.status = status({ edits: { on: true, since: NOW - DAY / 2 }, changes: [stopped({ at: NOW - DAY })] });
    await renderView();
    expect(within(rowOf("Barbell Back Squat · 105 kg, was 102.5")).getByText("Changes were off")).toBeTruthy();
    cleanup();
    // The same trainer, re-added with a fresh code: a change from the earlier share ended when that sharing stopped,
    // even with changes off on this one.
    server.status = status({ sharing: sharing({ since: NOW - 2 * DAY }), edits: { on: false, since: null },
      changes: [stopped({ at: NOW - 5 * DAY })] });
    await renderView();
    expect(within(rowOf("Barbell Back Squat · 105 kg, was 102.5")).getByText("Sharing stopped")).toBeTruthy();
    cleanup();
    // No share now: sharing stopped.
    server.status = status({ sharing: null, edits: null, changes: [stopped()] });
    await renderView();
    expect(within(rowOf("Barbell Back Squat · 105 kg, was 102.5")).getByText("Sharing stopped")).toBeTruthy();
    cleanup();
    // This share, paused.
    server.status = status({ sharing: sharing({ live: false }), changes: [stopped()] });
    await renderView();
    expect(within(rowOf("Barbell Back Squat · 105 kg, was 102.5")).getByText("Sharing paused")).toBeTruthy();
  });

  it("a session a trainer logged with them reads as a session, in their words, never as their week", async () => {
    const preview = (letter, date) => ({ letter, date, day: null, exercises: 7, sets: 21 });
    const sess = (n, date, over) => change({ id: `${S1}.${n}`, kind: "session", target: `${date}:A`, before: null, after: preview("A", date),
      from: date, undoable: false, warnings: [], ...over });
    const keepsAt = NOW + 2 * 3_600_000;
    server.status = status({ changes: [
      sess(0, "2026-10-01", { status: "waiting" }),
      sess(1, "2026-10-02", { status: "seen", deliveredAt: new Date(keepsAt - 5 * 3_600_000).toISOString(), keepsAt }),
      sess(2, "2026-10-03", { status: "seen", reason: "stopped", keepsAt: null }),
      sess(3, "2026-10-05", { status: "kept" }),
      sess(4, "2026-10-06", { status: "auto_kept" }),
      sess(5, "2026-10-07", { status: "discarded" }),
      sess(6, "2026-10-08", { status: "superseded" }),
      sess(7, "2026-10-09", { status: "not_applied", reason: "limits" }),
      sess(8, "2026-10-10", { status: "not_applied", reason: "stopped" }),
      sess(9, "2026-10-12", { status: "withdrawn" }),
    ] });
    await renderView();
    const row = (date) => within(rowOf(`Strength A with Jo · ${date}`));
    expect(row("Thu 1 Oct").getByText("Waiting for you")).toBeTruthy();
    expect(row("Fri 2 Oct").getByText(`Keep or discard by ${keepsAtWords(keepsAt, NOW)}`)).toBeTruthy();
    expect(row("Sat 3 Oct").getByText("On Home until you decide")).toBeTruthy();
    expect(row("Mon 5 Oct").getByText("You kept it")).toBeTruthy();
    expect(row("Tue 6 Oct").getByText("Kept after five hours")).toBeTruthy();
    expect(row("Wed 7 Oct").getByText("You didn't keep it")).toBeTruthy();
    expect(row("Thu 8 Oct").getByText("You logged it yourself")).toBeTruthy();
    expect(row("Fri 9 Oct").getByText("Outside the app's limits when it arrived")).toBeTruthy();
    expect(row("Sat 10 Oct").getByText("Sharing stopped before it arrived")).toBeTruthy();
    expect(row("Mon 12 Oct").getByText("Withdrawn by Jo")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Your week");
    expect(screen.queryByRole("button", { name: /^Undo / })).toBeNull();
  });

  it("after sharing ends, changes still show and those in the plan can still be undone", async () => {
    server.status = status({ sharing: null, edits: null, changes: [change({ status: "in_force" })] });
    await renderView();
    expect(screen.getByRole("heading", { name: "Changes to your plan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo Barbell Back Squat · 105 kg, was 102.5" })).toBeTruthy();
  });

  it("marks the notice seen once the list shows, and never with nothing to show", async () => {
    server.status = status({ changes: [change()] });
    await renderView();
    expect(server.posts).toEqual([{ profile: "sam", seenChanges: true }]);
    cleanup();
    server.posts = [];
    server.status = status();
    await renderView();
    expect(server.posts).toEqual([]);
  });
});

describe("Undo", () => {
  it("is one tap: one POST naming the change, no dialog, then says what happens; the plan on this device is untouched", async () => {
    P.saveWeights("sam", { [SQUAT]: 105 });
    const confirm = vi.spyOn(window, "confirm");
    server.status = status({ changes: [change({ status: "in_force" })] });
    server.reply = [200, { ok: true, undone: [`${S1}.0`] }];
    server.after = (s) => ({ ...s, changes: s.changes.map((c) => ({ ...c, status: "undone", undoable: false })) });
    await renderView();
    const before = JSON.stringify({ ...localStorage });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo Barbell Back Squat · 105 kg, was 102.5" })); });
    expect(confirm).not.toHaveBeenCalled();
    expect(posts()).toEqual([{ profile: "sam", undo: `${S1}.0` }]);
    // today: this device's date, which the server reads the change's status against.
    expect(vi.mocked(fetchWithTimeout).mock.calls.filter(([, o]) => o?.method === "POST" && "undo" in JSON.parse(o.body)).map(([u]) => u))
      .toEqual(["/api/sync/trainer?today=2026-10-14"]);
    const line = screen.getByText("Undone. Back to 102.5 kg next time you open the app.");
    expect(line.getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(line);
    expect(within(rowOf("Barbell Back Squat · 105 kg, was 102.5")).getByText("Undone")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Undo / })).toBeNull();
    // The app puts it back on its next pull; this page writes nothing on the device.
    expect(JSON.stringify({ ...localStorage })).toBe(before);
  });

  it("a waiting change: it won't change the plan", async () => {
    server.status = status({ changes: [change()] });
    server.reply = [200, { ok: true, undone: [`${S1}.0`] }];
    await renderView();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Undo / })); });
    expect(screen.getByText("Undone. It won't change your plan.")).toBeTruthy();
  });

  it("a weight or reps they never had: the plan goes back, the one normal line; this page writes nothing", async () => {
    const undoOne = async (c) => {
      server.status = status({ changes: [c] });
      server.reply = [200, { ok: true, undone: [c.id] }];
      await renderView();
      const before = JSON.stringify({ ...localStorage });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Undo / })); });
      expect(JSON.stringify({ ...localStorage })).toBe(before);
    };
    const BACK = "Undone. Your plan goes back next time you open the app.";
    // A lift with a template weight goes back to none all the same: the line never names a number.
    await undoOne(change({ status: "in_force", before: null }));
    expect(screen.getByText(BACK)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/stays until|null|starting weight/);
    cleanup();
    P.setMainLift("sam", SQUAT, "Front Squat");
    await undoOne(change({ status: "in_force", before: null, target: "Front Squat" }));
    expect(screen.getByText(BACK)).toBeTruthy();
    cleanup();
    await undoOne(change({ status: "in_force", kind: "reps", before: null, after: 8 }));
    expect(screen.getByText(BACK)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/stays until|null/);
    cleanup();
    // With a number to go back to, the line names it, as before.
    await undoOne(change({ status: "in_force" }));
    expect(screen.getByText("Undone. Back to 102.5 kg next time you open the app.")).toBeTruthy();
  });

  it("Undo all sends the set and says the plan goes back", async () => {
    server.status = status({ changes: [change({ status: "in_force" }), change({ id: `${S1}.1`, target: "Barbell Bench Press", before: 80, after: 82.5, status: "in_force" })] });
    server.reply = [200, { ok: true, undone: [`${S1}.0`, `${S1}.1`] }];
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Undo all")); });
    expect(posts()).toEqual([{ profile: "sam", undo: S1 }]);
    expect(screen.getByText("Undone. Your plan goes back next time you open the app.")).toBeTruthy();
  });

  it("Undo all with a weight or reps they never had: the one normal line, never that a number stays", async () => {
    const undoAll = async (rows) => {
      server.status = status({ changes: rows });
      server.reply = [200, { ok: true, undone: rows.map((r) => r.id) }];
      await renderView();
      const before = JSON.stringify({ ...localStorage });
      await act(async () => { fireEvent.click(screen.getByText("Undo all")); });
      expect(JSON.stringify({ ...localStorage })).toBe(before);
    };
    const BACK = "Undone. Your plan goes back next time you open the app.";
    const bench = { id: `${S1}.1`, target: "Barbell Bench Press", before: 80, after: 82.5, status: "in_force" };
    const repsNew = { id: `${S1}.2`, kind: "reps", before: null, after: 8, status: "in_force" };
    for (const rows of [
      [change({ ...bench, id: `${S1}.0` }), change(repsNew)],
      [change({ ...bench }), change({ status: "in_force", before: null })],
      [change({ status: "in_force", before: null }), change(repsNew)],
    ]) {
      await undoAll(rows);
      expect(screen.getByText(BACK)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/stays until|stay until/);
      cleanup();
    }
    // A waiting row changes nothing: one live row they never had reads as the single line.
    await undoAll([change({ ...bench, status: "waiting" }), change(repsNew)]);
    expect(screen.getByText(BACK)).toBeTruthy();
  });

  it("refused (trained at since) or offline: says so in its own words", async () => {
    server.status = status({ changes: [change({ status: "in_force" })] });
    server.reply = [409, { error: "SERVER-WORDS" }];
    await renderView();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Undo / })); });
    expect(screen.getByText("That can't be undone now. You've trained at it since, or it was already changed.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("SERVER-WORDS");
  });
});

describe("the changes switch", () => {
  it("on: one tap turns it off, with no Face ID", async () => {
    server.status = status();
    server.after = (s) => ({ ...s, edits: { on: false, since: null } });
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Stop Jo changing your plan")); });
    expect(authenticatePasskey).not.toHaveBeenCalled();
    expect(posts()).toEqual([{ profile: "sam", edits: false }]);
    expect(screen.getByText("Jo can't change your plan now. Anything not in it yet won't arrive.")).toBeTruthy();
    expect(screen.getByText("Let Jo change your plan")).toBeTruthy();
    expect(screen.getByText(/Can't change your plan\.$/)).toBeTruthy();
  });

  it("off: Face ID first, then on; a cancelled Face ID sends nothing", async () => {
    server.status = status({ edits: { on: false, since: null } });
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Let Jo change your plan")); });
    expect(authenticatePasskey).toHaveBeenCalledWith("sam", { quiet: true });
    expect(posts()).toEqual([]);
    vi.mocked(authenticatePasskey).mockResolvedValueOnce({ authToken: "cer" });
    server.after = (s) => ({ ...s, edits: { on: true, since: NOW } });
    await act(async () => { fireEvent.click(screen.getByText("Let Jo change your plan")); });
    expect(posts()).toEqual([{ profile: "sam", edits: true, authToken: "cer" }]);
    expect(screen.getByText("Jo can change your plan now. Every change shows here.")).toBeTruthy();
    expect(screen.getByText("Stop Jo changing your plan")).toBeTruthy();
  });

  it("a share from before changes existed asks for a fresh code instead of offering the switch", async () => {
    server.status = status({ sharing: sharing({ consentVersion: "2026-10-04" }), edits: { on: false, since: null } });
    await renderView();
    expect(screen.getByText("Ask Jo for a fresh code to let them change your plan.")).toBeTruthy();
    expect(screen.queryByText("Let Jo change your plan")).toBeNull();
  });

  it("a share approved on an earlier consent that covers changes offers the switch, not a fresh code", async () => {
    for (const consentVersion of ["2026-10-05", "2026-10-05b"]) {
      server.status = status({ sharing: sharing({ consentVersion }), edits: { on: false, since: null } });
      await renderView();
      expect(screen.getByText("Let Jo change your plan")).toBeTruthy();
      expect(screen.queryByText("Ask Jo for a fresh code to let them change your plan.")).toBeNull();
      cleanup();
    }
  });

  it("the server says a fresh code is needed: says so", async () => {
    server.status = status({ edits: { on: false, since: null } });
    server.reply = [409, { fresh: true }];
    vi.mocked(authenticatePasskey).mockResolvedValueOnce({ authToken: "cer" });
    await renderView();
    await act(async () => { fireEvent.click(screen.getByText("Let Jo change your plan")); });
    expect(screen.getAllByText("Ask Jo for a fresh code to let them change your plan.")).toHaveLength(1);
  });

  it("no switch on a paused share, or with no live grant", async () => {
    server.status = status({ sharing: sharing({ live: false }) });
    await renderView();
    expect(screen.queryByText(/changing your plan|change your plan$/)).toBeNull();
    cleanup();
    server.status = status({ edits: null });
    await renderView();
    expect(screen.queryByText("Stop Jo changing your plan")).toBeNull();
    expect(screen.queryByText("Let Jo change your plan")).toBeNull();
  });
});
