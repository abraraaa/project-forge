// @vitest-environment jsdom
// ─────────────────────────────────────────────────────────────────────────────
// TrainerClientView: one client's training as their trainer sees it, built
// from the real projection (projectForTrainer) of a generated history.
//
// Locks in:
//   - every session's readiness word always shows; the summary carries no
//     felt marks and no lifts table (Sessions and Lifts carry them);
//   - sessions page by 10, newest first;
//   - a record from the trend tier (day 200) is never listed as a session;
//   - set lines: "100 × 5, 5, 5 · RPE 8, 8, 8.5", RIR when RPE is missing,
//     bodyweight as reps or proven added kg;
//   - 24 rhythm cells, all in the Sessions tab with no disclosure; the
//     summary shows the latest 8;
//   - a breather shows as paused, never its reason; a cell's note never
//     breaks inside a word; a travel session says so, and "Away" never shows;
//   - "Stop seeing" asks first, then hands back to the dashboard;
//   - the trainer's own training (self): titled You, no sharing date, no
//     last look, nothing to stop;
//   - the source never imports sessionCount or the device store;
//   - a read-only grant says the client can turn changes on in Profile;
//   - the plan (a client with the trainer's changes on): rows by session
//     with last, next and a waiting change; the lift sheet steps over the
//     implement's rungs inside the validator's bounds, with Hold, Step, Jump
//     and Ease; reps only for bodyweight, seconds for a timed hold; a deload
//     blocks weight and says when; every change goes through the dry run
//     (the real validator behind a fake route) before Send, and the send
//     carries the same set id and ops; refusals, a stale view, Face ID and
//     the weekly limit each say so in the pane's words, never the server's;
//     "Your changes" by set, in the trainer's words, with Withdraw where it
//     still can be taken back, and "Withdraw all" only when the set id
//     reaches nothing they trained at; seconds step on the five-second grid;
//     a lift with no weight yet starts empty; Refresh reports the reload;
//     a never-lifted load names the cold-start cap, the same in the sheet
//     and a refusal; a withdraw that reaches nothing says so; the reps
//     stepper starts inside its range;
//   - sessions you ran (the real projection of session rows): listed apart
//     from "Your changes", newest first, titled with the record's own day
//     words (today, yesterday, a weekday), each status in the trainer's
//     words, Withdraw only while it hasn't reached their phone; the week's
//     count of 7; the summary's Run commit ("Run Strength X with <name>")
//     hands the parent the next letter in their rotation and nothing else;
//     Different session opens the letters in a sheet; both are off at the cap;
//   - a session or ledger row a trainer logged reads Coached;
//   - the house buttons: no press visual inside a bottom sheet, a press on
//     the page's chips, letters and Withdraw, a chip on raised on the
//     surface; commits 56, quiet buttons 46 in ink whatever their state,
//     an off one dimmed to 0.6 as a busy commit is; warnings in ink2 but
//     under minimum, in steel on its flag and in the review; an assisted
//     lift's limits in kg of help.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import TrainerClientView, {
  setsLine, rhythmCellText, refusalText, noHistoryText, leadLine, warningText, sessionStatusText, sessionRunLine, trainerStatusText,
  glanceParts, kickerText, isNewBest, setEfforts, rhythmSince, newSinceLook,
} from "../../components/TrainerClientView.jsx";
import { isoDayMonth } from "../../lib/dates.js";
import Glyph from "../../components/Glyph.jsx";
import { T } from "../../lib/tokens.js";
import { projectForTrainer } from "../../lib/trainer-plan.js";
import { EXERCISE_POOLS } from "../../lib/programme.js";
import { addDaysIso, todayLocalIso } from "../../lib/dates.js";
import { auditHistoryVolume } from "../../lib/volume-audit.js";
import {
  validateChangeSet, SET_ID_RE, MAX_KG, REP_LIMITS, TIMED_SECONDS, WEEK_JUMP_FRACTION, BIG_DROP_FRACTION, AUTO_KEEP_MS, SESSIONS_PER_WEEK, sessionDayWords,
} from "../../lib/trainer-change.js";
import { EFFECTIVE_REP_BAND } from "../../lib/rep-band.js";
import { CD, COACH_DRAFT_KEY, unsentDraft } from "../../lib/session-source.js";
import { newDraftLog, logSet } from "../../lib/storage.js";

afterEach(cleanup);

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const today = todayLocalIso();
// A fixed mid-week Wednesday for the cell-note test: on a Sunday no "so far" cell exists.
const MIDWEEK = "2026-09-30";
const ago = (n) => addDaysIso(today, -n);

const squat = (weight, reps = [5, 5, 5], rpe = [8, 8, 8.5]) => ({
  name: "Barbell Back Squat", muscle: "Quads", loadType: "barbell",
  sets: reps.map((r, i) => ({ weight, reps: r, rpe: rpe[i] ?? null, rir: 2, loadType: "barbell", effectiveLoad: weight, est1rm: 1 })),
});

function rec(daysAgo, { readiness = "normal", weight = 100, letter = "A", extra = [], travel } = {}) {
  const date = ago(daysAgo);
  return {
    v: 2, id: `${date}T07:13:42.000Z`, date, readiness, session: `strength ${letter}`, scheduledLetter: letter,
    ...(travel ? { travel: true } : null),
    blocks: [
      { id: "main", type: "main", exercises: [squat(weight)] },
      ...(extra.length ? [{ id: "acc", type: "accessory", exercises: extra }] : []),
    ],
  };
}

// 25 sessions in the detail tier (every 6 days), one at day 200 (trend tier
// only) with a weight nothing else uses, one past 12 months.
function history() {
  const out = [];
  for (let i = 0; i < 25; i++) {
    out.push(rec(1 + i * 6, {
      readiness: ["fresh", "normal", "cooked"][i % 3],
      weight: 100 + (i % 4) * 2.5,
      letter: "ABC"[i % 3],
    }));
  }
  out.push(rec(200, { weight: 137.5 }));
  out.push(rec(400, { weight: 150 }));
  return out;
}

const view = (hist = history(), meta = {}) => projectForTrainer({ meta, history: hist }, { todayIso: today });
const client = { name: "Sam", since: new Date(2026, 9, 3, 12).getTime() };

/** Opens one of the pane's tabs by name and hands back its panel, the only one shown. Sent may carry a count. */
function tab(name) {
  if (name === "Sent") name = /^Sent(, \d+ waiting)?$/;
  fireEvent.click(screen.getByRole("tab", { name }));
  const panel = screen.getByRole("tabpanel", { name });
  expect(panel.hidden).toBe(false);
  return panel;
}
/** Opens the Sharing sheet from its row and hands it back. */
function sharing() {
  fireEvent.click(screen.getByRole("button", { name: /^Sharing/ }));
  return screen.getByRole("dialog", { name: "Sharing" });
}

describe("TrainerClientView", () => {
  it("every session's readiness word shows; the summary carries no felt marks, so the ramp means plan done only", () => {
    const hist = history();
    hist[0].readiness = null; // the newest session has no check-in
    render(<TrainerClientView client={client} view={view(hist)}/>);
    expect(screen.queryByRole("group", { name: "How they felt, last 24 weeks" })).toBeNull();
    expect(document.querySelector("[data-felt], [data-felt-band]")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Fresh \d+|Normal \d+|Cooked \d+/);
    const rows = tab("Sessions").querySelectorAll("[data-session]");
    expect(rows.length).toBe(10);
    const heads = [...rows].map((r) => r.firstChild.textContent);
    expect(heads[0]).toMatch(/· Readiness not logged$/);
    for (const h of heads.slice(1)) expect(h).toMatch(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2} · [ABC] · (Fresh|Normal|Cooked)$/);
  });

  it("pages sessions by 10, newest first", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    tab("Sessions");
    const dates = () => [...document.querySelectorAll("[data-session]")].map((r) => r.getAttribute("data-session"));
    expect(dates()).toHaveLength(10);
    expect(dates()[0]).toBe(ago(1));
    expect([...dates()].sort().reverse()).toEqual(dates());
    // Scoped: each lift's ledger pages with its own "Show earlier".
    const sessions = () => within(document.querySelector('[data-section="sessions"]'));
    fireEvent.click(sessions().getByText("Show earlier"));
    expect(dates()).toHaveLength(20);
    fireEvent.click(sessions().getByText("Show earlier"));
    expect(dates()).toHaveLength(25);
    expect(sessions().queryByText("Show earlier")).toBeNull();
  });

  it("lists a day-200 record in no session row, though the trend tier holds it", () => {
    const v = view();
    expect(v.tops.map((t) => t.date)).toContain(ago(200));
    render(<TrainerClientView client={client} view={v}/>);
    tab("Sessions");
    let more;
    const sessions = within(document.querySelector('[data-section="sessions"]'));
    while ((more = sessions.queryByText("Show earlier"))) fireEvent.click(more);
    const rows = [...document.querySelectorAll("[data-session]")];
    expect(rows).toHaveLength(25);
    expect(rows.map((r) => r.getAttribute("data-session"))).not.toContain(ago(200));
    for (const r of rows) expect(r.textContent).not.toContain("137.5");
    // It is still a point on the 12-month line, and the best.
    tab("Lifts");
    expect(document.querySelector('[data-section="lifts"]').textContent).toContain("137.5 × 5");
    // Nothing from past 12 months anywhere.
    expect(document.body.textContent).not.toContain("150 ×");
  });

  it("writes set lines with RPE, RIR when RPE is missing, and bodyweight as reps or proven added kg", () => {
    expect(setsLine(squat(100))).toBe("100 × 5, 5, 5 · RPE 8, 8, 8.5");
    expect(setsLine({ name: "Romanian Deadlift", loadType: "barbell", sets: [{ weight: 80, reps: 10, rpe: null, rir: 2 }, { weight: 80, reps: 10, rpe: null, rir: 1 }] }))
      .toBe("80 × 10, 10 · RIR 2, 1");
    expect(setsLine({ name: "Push-up", loadType: "bodyweight", sets: [{ weight: 0, reps: 12 }, { weight: 0, reps: 10 }, { weight: 0, reps: 9 }] }))
      .toBe("12, 10, 9");
    expect(setsLine({ name: "Dip", loadType: "bodyweight", sets: [{ weight: 10, reps: 8 }, { weight: 10, reps: 8 }] }))
      .toBe("+10 kg × 8, 8");
    expect(setsLine({ name: "Pull-Up", loadType: "loaded_bodyweight", sets: [8, 8, 7].map((r) => ({ weight: 0, reps: r })) }))
      .toBe("8, 8, 7");
    expect(setsLine({ name: "Pull-Up", loadType: "loaded_bodyweight", sets: [{ weight: 5, reps: 6 }] }))
      .toBe("+5 kg × 6");
    expect(setsLine({ name: "Assisted Dip", loadType: "assisted_bodyweight", sets: [{ weight: 20, reps: 8 }] }))
      .toBe("20 kg help × 8");

    // Through the projection: a stale working weight on a bodyweight set
    // ships as 0 and reads as reps; proven added kg reads as "+10 kg".
    const hist = history();
    hist[0].blocks[1] = { id: "acc", type: "accessory", exercises: [
      { name: "Push-up", muscle: "Chest", loadType: "bodyweight", sets: [12, 10, 9].map((r) => ({ weight: 20, reps: r, bodyweightUsed: 80, effectiveLoad: 80 })) },
      { name: "Dip", muscle: "Chest", loadType: "bodyweight", sets: [8, 8].map((r) => ({ weight: 10, reps: r, bodyweightUsed: 80, effectiveLoad: 90 })) },
      { name: "Romanian Deadlift", muscle: "Hamstrings", loadType: "barbell", sets: [{ weight: 80, reps: 10, rpe: null, rir: 2 }] },
    ] };
    render(<TrainerClientView client={client} view={view(hist)}/>);
    const newest = tab("Sessions").querySelector("[data-session]");
    // Name on its line, then load and reps, then effort.
    expect(newest.textContent).toContain("Barbell Back Squat100 × 5, 5, 5RPE 8, 8, 8.5");
    expect(newest.textContent).toContain("Push-up12, 10, 9");
    expect(newest.textContent).toContain("Dip+10 kg × 8, 8");
    expect(newest.textContent).toContain("Romanian Deadlift80 × 10RIR 2");
  });

  it("the Sessions tab shows all 24 rhythm cells, with no disclosure and no hint line", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    const panel = tab("Sessions");
    const list = panel.querySelector("ol.forge-wide-rhythm");
    const cells = list.querySelectorAll("li");
    expect(cells).toHaveLength(24);
    // Oldest first; the current week reads "… so far".
    const weeks = [...cells].map((c) => c.getAttribute("data-week"));
    expect([...weeks].sort()).toEqual(weeks);
    expect(cells[23].textContent).toMatch(/\d+ of \d+ so far/);
    expect(list.hasAttribute("data-earlier")).toBe(false);
    expect(document.querySelector(".forge-wide-rhythm-early")).toBeNull();
    expect(screen.queryByText("Earlier weeks")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Oldest first, from the week of/);
  });

  it("words rhythm cells in house copy", () => {
    const w = { planned: 3, plannedSoFar: 3, plannedResting: 0, done: 2, partial: false };
    expect(rhythmCellText(w)).toBe("2/3");
    expect(rhythmCellText({ ...w, partial: true, plannedSoFar: 2, done: 1 })).toBe("1 of 2 so far");
    expect(rhythmCellText({ ...w, planned: 0, plannedResting: 3, done: 0 })).toBe("paused");
    expect(rhythmCellText({ ...w, planned: 1, plannedResting: 2, done: 1 })).toBe("1/1 · part paused");
  });

  it("the rhythm grids keep a paused cell wide enough for 11px: 6 a row under 375, 12 only from 840, the summary two rows of 4 under 375", () => {
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../app/globals.css"), "utf8").replace(/\s+/g, " ");
    expect(css).toContain("@media (max-width: 374.98px) { .forge-wide-rhythm { grid-template-columns: repeat(6, minmax(0, 1fr)); } .forge-summary-rhythm { grid-template-columns: repeat(4, minmax(0, 1fr)); } }");
    expect(css).toContain("@media (min-width: 840px) and (max-width: 1023.98px) { .forge-wide-rhythm { grid-template-columns: repeat(12, minmax(0, 1fr)); } }");
    expect(css.match(/repeat\(12,/g)).toHaveLength(1);
    render(<TrainerClientView client={client} view={view()}/>);
    const strip = /** @type {HTMLElement} */ (document.querySelector("[data-summary-rhythm]"));
    expect(strip.className).toBe("forge-summary-rhythm");
    expect(strip.style.gridTemplateColumns).toBe("");
  });

  it("a rhythm cell shows only the paused note; so far and part paused are screen-reader words", () => {
    const meta = { breaks: [{ id: "b1", start: "2026-08-31", endedAt: "2026-09-14", reason: "injured" }] };
    render(<TrainerClientView client={client} view={projectForTrainer({ meta, history: history() }, { todayIso: MIDWEEK })}/>);
    tab("Sessions");
    const notes = [...document.querySelectorAll("ol.forge-wide-rhythm li > span[aria-hidden] > span")]
      .filter((n) => /^(so far|paused|part paused)$/.test(n.textContent));
    expect(notes.length).toBeGreaterThan(0);
    expect(new Set(notes.map((n) => n.textContent))).toEqual(new Set(["paused"]));
    expect(document.querySelector("ol.forge-wide-rhythm").textContent).toMatch(/\d+ of \d+ so far/);
    for (const n of notes) {
      expect(n.style.fontSize).toBe("11px");
      expect(n.parentElement.parentElement.style.padding).toBe("8px 0px");
      expect(n.style.overflowWrap).toBe("");
      expect(n.getAttribute("style")).not.toMatch(/overflow-wrap|word-break/);
    }
  });

  it("marks a travel session as one, and never says Away", () => {
    const hist = history();
    hist[0] = rec(1, { travel: true });
    const meta = { breaks: [{ id: "b1", start: ago(40), endedAt: ago(34), reason: "travelling" }] };
    render(<TrainerClientView client={client} view={view(hist, meta)}/>);
    const rows = [...tab("Sessions").querySelectorAll("[data-session]")];
    expect(rows[0].textContent).toContain("Travel session");
    expect(rows.filter((r) => r.textContent.includes("Travel session"))).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/\bAway\b/i);
    expect(document.body.textContent).not.toMatch(/travelling/i);
  });

  it("shows a breather as paused, never why", () => {
    const meta = { breaks: [{ id: "b1", start: ago(3), endedAt: null, reason: "injured" }] };
    render(<TrainerClientView client={client} view={view(history(), meta)}/>);
    expect(within(tab("Sessions")).getByText("On a breather")).toBeTruthy();
    expect(screen.getByText("Paused for now. Their numbers are holding.")).toBeTruthy();
    expect(document.body.textContent.toLowerCase()).not.toMatch(/injur|ill\b|away|travelling/);
  });

  it("names muscles under minimum only when flagged, at most three", () => {
    const v = view();
    // The fixture trains squats only, so well over three muscles are flagged.
    const flagged = Object.values(auditHistoryVolume(v.sessions, { weeks: 2 }).perMuscle)
      .filter((m) => m?.status === "under_mev");
    expect(flagged.length).toBeGreaterThan(3);
    render(<TrainerClientView client={client} view={v}/>);
    const under = tab("Sessions").querySelector('[data-section="under"]');
    expect(under).toBeTruthy();
    expect(under.textContent).toMatch(/: under minimum, last 2 weeks$/);
    const named = under.textContent.replace(/^Under minimum/, "").split(":")[0].split(", ");
    expect(named).toHaveLength(3);
    cleanup();
    // Nothing in the last two weeks: nothing is flagged, so no section.
    render(<TrainerClientView client={client} view={view(history().filter((r) => r.date < ago(14)))}/>);
    expect(document.querySelector('[data-section="under"]')).toBeNull();
  });

  it("shows each main lift's best in 12 months and the last top set", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    const lifts = tab("Lifts").querySelector('[data-section="lifts"]');
    expect(within(lifts).getAllByText("Barbell Back Squat").length).toBeGreaterThan(0);
    expect(lifts.textContent).toMatch(/Best in 12 months: [\d.]+ kg e1RM · 137\.5 × 5 · \d{1,2} [A-Z][a-z]{2}/);
    expect(lifts.textContent).toMatch(/Last top set: [\d.]+ × 5/);
    expect(lifts.textContent).toContain("25 sessions in the last 24 weeks");
  });

  it("header: name, sharing since, and when the trainer last looked", () => {
    const now = new Date(2026, 9, 5, 12).getTime();
    render(<TrainerClientView client={client} view={view()} lastLooked={now - 2 * 86_400_000} now={now}/>);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sam");
    expect(screen.getByText("Read only. Sam can let you change their plan in Profile.")).toBeTruthy();
    // The window sentence sits with the sessions.
    expect(tab("Sessions").querySelector('[data-section="sessions"]').textContent).toContain("Sessions from the last 24 weeks; main lifts over 12 months.");
    // The row says since when and whether changes are on; the sheet adds the last look.
    expect(screen.getByRole("button", { name: "Sharing since 3 Oct · changes off" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("You last looked");
    expect(sharing().textContent).toContain("Sharing since 3 Oct · You last looked 2 days ago");
  });

  it("warms the effort marks of sessions new since the last look, newest first, and says how many", () => {
    const v = view();
    const dates = [...new Set(v.sessions.map((s) => s.date))].sort().reverse();
    // Looked on the day of the third-newest session: the two after it are new; that day's is not.
    const lookDay = dates[2];
    const [y, m, d] = lookDay.split("-").map(Number);
    const looked = new Date(y, m - 1, d, 21).getTime();
    const fresh = v.sessions.filter((s) => s.date > lookDay).length;
    render(<TrainerClientView client={client} view={v} lastLooked={looked} now={Date.now()}/>);
    const sessions = tab("Sessions").querySelector('[data-section="sessions"]');
    expect(sessions.querySelector("[data-since-look]").textContent).toBe(`${fresh} session${fresh === 1 ? "" : "s"} since you last looked`);
    const rows = [...sessions.querySelectorAll("[data-session]")];
    const warm = rows.filter((r) => r.querySelector("[data-warm]"));
    expect(warm.map((r) => r.dataset.session)).toEqual(rows.slice(0, fresh).map((r) => r.dataset.session));
    const marks = [...warm[warm.length - 1].querySelectorAll(".hw-heat-arrive")];
    expect(marks.length).toBeGreaterThan(0);
    expect(marks[0].style.animationDelay).toBe(`${(fresh - 1) * 60}ms`);
    cleanup();
    // No look yet, or the trainer's own training: nothing claimed as new.
    render(<TrainerClientView client={client} view={v} now={Date.now()}/>);
    expect(document.querySelector("[data-since-look], [data-warm]")).toBeNull();
  });

  it("rhythm cells fill oldest first on a stagger; lift sparklines draw in row by row", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    const cells = [...tab("Sessions").querySelectorAll(".forge-wide-rhythm [data-week]")];
    expect(cells.length).toBeGreaterThan(2);
    cells.forEach((c, i) => {
      expect(c.classList.contains("forge-rhythm-fill")).toBe(true);
      expect(c.style.animationDelay).toBe(`${i * 30}ms`);
    });
    const sparks = [...tab("Lifts").querySelectorAll("path.hw-spark")];
    expect(sparks.length).toBeGreaterThan(0);
    expect(sparks[0].style.animationDelay).toBe("0ms");
  });

  it("newSinceLook: after the day of the look only, never a skipped day", () => {
    const look = new Date(2026, 11, 3, 23).getTime();
    const rows = [{ id: "a", date: "2026-12-05" }, { id: "s", date: "2026-12-04", allSkipped: true }, { id: "b", date: "2026-12-03" }];
    expect(newSinceLook(rows, look).map((r) => r.id)).toEqual(["a"]);
    expect(newSinceLook(rows, null)).toEqual([]);
  });

  it("falls back to 'Your client' with no name", () => {
    render(<TrainerClientView client={{ name: null }} view={view()}/>);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your client");
    expect(within(sharing()).getByText("Read only. They can stop sharing any time.")).toBeTruthy();
  });

  it("asks before it stops seeing a client, then hands back", async () => {
    const onRemove = vi.fn(async () => true);
    render(<TrainerClientView client={client} view={view()} onRemove={onRemove}/>);
    expect(screen.queryByText("Stop seeing Sam's training")).toBeNull();
    const sheet = sharing();
    expect(within(sheet).getByText("Read only. Sam can stop sharing any time.")).toBeTruthy();
    // The confirm is the same sheet's second step.
    fireEvent.click(within(sheet).getByText("Stop seeing Sam's training"));
    const dialog = screen.getByRole("dialog", { name: "Stop seeing Sam's training?" });
    expect(dialog).toBe(sheet);
    expect(within(dialog).getByText("They'll see you ended it. To see it again, they'd approve a new code.")).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Keep"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(within(sharing()).getByText("Stop seeing Sam's training"));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByText("Stop")); });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the sheet open and says so when stopping didn't go through", async () => {
    const onRemove = vi.fn(async () => false);
    render(<TrainerClientView client={client} view={view()} onRemove={onRemove}/>);
    fireEvent.click(within(sharing()).getByText("Stop seeing Sam's training"));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByText("Stop")); });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("status").textContent).toBe("Couldn't stop that just now. Try again.");
    fireEvent.click(within(dialog).getByText("Keep"));
    fireEvent.click(within(sharing()).getByText("Stop seeing Sam's training"));
    expect(within(screen.getByRole("dialog")).getByRole("status").textContent).toBe("");
  });

  it("for the trainer's own training: titled You, no sharing date, no last look, nothing to stop", () => {
    const now = new Date(2026, 9, 5, 12).getTime();
    render(<TrainerClientView self client={{ name: "Coach Kim", since: new Date(2026, 8, 1).getTime() }} view={view()}
      lastLooked={now - 86_400_000} now={now} onRemove={vi.fn()}/>);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("You");
    expect(screen.getByText("Your training")).toBeTruthy();
    const text = document.body.textContent;
    expect(text).not.toContain("Sharing since");
    expect(text).not.toContain("You last looked");
    expect(text).not.toContain("Shared with you");
    expect(text).not.toMatch(/Stop seeing|can stop sharing/);
    expect(screen.queryByRole("button", { name: /Stop|^Sharing/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "How you felt, last 24 weeks" })).toBeNull();
    // No roster signal for your own training: the kicker names it, and nothing to run.
    expect(document.querySelector("[data-kicker]").textContent).toBe("Your training");
    expect(document.querySelector("[data-run]")).toBeNull();
    expect(document.querySelectorAll("[data-summary-rhythm] li")).toHaveLength(8);
    // The training itself shows as for any client: no plan, so no Plan or Sent tab.
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Lifts", "Sessions"]);
    expect(tab("Sessions").querySelectorAll("[data-session]").length).toBe(10);
  });

  it("a Lifts row whose e1RM is its 12-month best, from the last 7 days, says best after the kg in ink2; otherwise nothing", () => {
    const hist = [rec(13, { weight: 100 }), rec(7, { weight: 100 }), rec(2, { weight: 120 })];
    render(<TrainerClientView client={client} view={view(hist)}/>);
    const row = () => /** @type {HTMLElement} */ (tab("Lifts").querySelector('[data-lift="Barbell Back Squat"] > button'));
    const mark = /** @type {HTMLElement} */ (row().querySelector("[data-best]"));
    expect(row().textContent).toMatch(/^Barbell Back Squat[\d.]+ kg best$/);
    expect([mark.style.color, mark.style.fontFamily]).toEqual(["var(--ink-2)", T.text]);
    // Opened, the chart breathes out once from the best's dot, in bronze.
    fireEvent.click(row());
    const breath = /** @type {SVGElement} */ (tab("Lifts").querySelector("[data-best-breath]"));
    expect(breath.getAttribute("class")).toBe("hw-best-breath");
    expect(breath.getAttribute("stroke")).toBe("var(--progress)");
    cleanup();
    // The same best, ten days ago: noticed then, not now.
    render(<TrainerClientView client={client} view={view([rec(20, { weight: 100 }), rec(15, { weight: 100 }), rec(10, { weight: 120 })])}/>);
    expect(row().querySelector("[data-best]")).toBeNull();
    fireEvent.click(row());
    expect(tab("Lifts").querySelector("svg")).toBeTruthy();
    expect(tab("Lifts").querySelector("[data-best-breath]")).toBeNull();
    cleanup();
    // Not above an earlier one: no mark.
    render(<TrainerClientView client={client} view={view([rec(13, { weight: 120 }), rec(2, { weight: 120 })])}/>);
    expect(row().querySelector("[data-best]")).toBeNull();
    // One point alone is no best to notice.
    expect(isNewBest([{ date: today, est1RM: 100 }], { date: today, est1RM: 100 }, today)).toBe(false);
    expect(isNewBest([{ date: ago(3), est1RM: 90 }, { date: today, est1RM: 100 }], { date: today, est1RM: 100 }, today)).toBe(true);
    expect(isNewBest([{ date: ago(3), est1RM: 90 }, { date: today, est1RM: 100 }], { date: ago(3), est1RM: 90 }, today)).toBe(false);
  });

  it("never imports sessionCount or the device store", () => {
    const src = readFileSync(resolve(root, "components/TrainerClientView.jsx"), "utf8");
    expect(src).not.toMatch(/sessionCount/);
    expect(src).not.toMatch(/lib\/storage/);
    expect(src).not.toMatch(/getActive\(|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML/);
    expect(src).not.toMatch(/PerformanceLab/);
  });
});

// ── The plan ────────────────────────────────────────────────────────────────

const bench = (weight) => ({
  name: "Barbell Bench Press", muscle: "Chest", loadType: "barbell",
  sets: [5, 5, 5].map((r) => ({ weight, reps: r, rpe: 8, loadType: "barbell", effectiveLoad: weight })),
});

// Squat last at 100 (W 102.5), bench at 60: the validator's limits for the
// squat are 65 to 110 on the 1.25 kg grid.
function planData(meta = {}) {
  const history = [];
  for (let i = 0; i < 6; i++) {
    const letter = "ABC"[i % 3];
    const date = ago(1 + i * 2);
    history.push({ v: 2, id: `${date}T07:00:00.000Z`, date, readiness: "normal", session: `strength ${letter}`, scheduledLetter: letter,
      blocks: [{ id: "main", type: "main", exercises: [letter === "A" ? squat(100) : bench(60)] }] });
  }
  history.reverse(); // oldest first, as the store keeps it
  return { meta: { weights: { "Barbell Back Squat": 102.5 }, bodyweight: { kg: 80 }, ...meta }, history };
}
const planView = (data = planData(), edits = {}) =>
  projectForTrainer(data, { todayIso: today, edits: { rows: [], used: 3, freeAt: null, ...edits } });

const SERVER_WORDS = "Server words, never shown";
// The change route's answers, from the real validator over the same data
// (app/api/trainer/change/route.js), so a change the pane drafts passes only
// with the ops and basis the route reads.
function fakeRoute(data = planData()) {
  return vi.fn(async (body) => {
    if ("withdraw" in body) return { status: 200, body: { withdrawn: [body.withdraw] } };
    const v = validateChangeSet(body.set, { meta: data.meta, history: data.history, todayIso: today, phase: "write", basis: body.basis || {} });
    if (!v.ok) {
      return v.refusals.length ? { status: 422, body: { refusals: v.refusals, error: SERVER_WORDS } } : { status: 409, body: { stale: true, error: SERVER_WORDS } };
    }
    const ops = v.ops.map(({ i, kind, target, from, before, after, warnings }) => ({ i, kind, target, from, before, after, warnings }));
    if ("dryRun" in body && body.dryRun !== false) return { status: 200, body: { preview: { ops, warnings: v.warnings }, budget: { used: 3, of: 10 } } };
    return { status: 200, body: { sent: { set: body.set.id, ids: ops.map((_, i) => `${body.set.id}.${i}`) }, budget: { used: 4, of: 10 } } };
  });
}

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const openLift = (name) => fireEvent.click(tab("Plan").querySelector(`[data-plan-lift="${name}"]`));
const dialog = () => screen.getByRole("dialog");
const tap = (label) => fireEvent.click(within(dialog()).getByRole("button", { name: label }));
async function review() {
  await act(async () => { fireEvent.click(within(tab("Plan").querySelector("[data-tray]")).getByRole("button", { name: /Review/ })); });
  await settle();
}

describe("TrainerClientView: the plan", () => {
  it("says what the trainer can do: change the plan (in the Sharing sheet), or ask for changes in Profile", () => {
    render(<TrainerClientView client={client} view={planView()}/>);
    // Changes on: no lead line on the page; the consent copy lives in the Sharing sheet.
    expect(screen.queryByText("You can change their plan. They see every change and can undo it.")).toBeNull();
    expect(document.querySelector("[data-lead]")).toBeNull();
    expect(tab("Plan").querySelector('[data-section="plan"]')).toBeTruthy();
    const sheet = sharing();
    expect(within(sheet).getByText("You can change their plan. They see every change and can undo it.")).toBeTruthy();
    expect(within(sheet).getByText("Sam can stop sharing any time.")).toBeTruthy();
    cleanup();
    // No plan on the view: read only, and the way to change that.
    render(<TrainerClientView client={client} view={view()}/>);
    expect(screen.queryByRole("tab", { name: "Plan" })).toBeNull();
    expect(document.querySelector('[data-section="plan"]')).toBeNull();
    expect(within(sharing()).getByText("Read only. Sam can stop sharing any time.")).toBeTruthy();
    cleanup();
    // Your own training never carries a plan section.
    render(<TrainerClientView self client={{ name: "Coach Kim" }} view={planView()}/>);
    expect(screen.queryByRole("tab", { name: "Plan" })).toBeNull();
    expect(document.querySelector('[data-section="plan"]')).toBeNull();
    expect(screen.getByText("Read only.")).toBeTruthy();
  });

  it("changes off, a fresh approval needed, and a plan that couldn't load each read differently", () => {
    const lead = (edits) => {
      const v = { ...view(), ...(edits === undefined ? {} : { edits }) };
      render(<TrainerClientView client={client} view={v}/>);
      const text = document.querySelector("p").textContent;
      cleanup();
      return text;
    };
    const tail = "";
    expect(lead("off")).toBe(`Read only. Sam can let you change their plan in Profile.${tail}`);
    expect(lead("fresh")).toBe(`Read only. Sam needs to approve a fresh code before you can change their plan.${tail}`);
    expect(lead("unavailable")).toBe(`Couldn't load their plan just now. Try again in a moment.${tail}`);
    expect(lead(undefined)).toBe(lead("off"));
    expect(new Set(["off", "fresh", "unavailable"].map(lead)).size).toBe(3);
    // No name: still a sentence.
    expect(leadLine("fresh", null)).toBe("Read only. They need to approve a fresh code before you can change their plan.");
    expect(leadLine("off", null)).toBe("Read only. They can let you change their plan in Profile.");
    // On, with the plan: the plan line; on without one (it couldn't be read) is the unavailable line.
    render(<TrainerClientView client={client} view={{ ...view(), edits: "on" }}/>);
    expect(document.querySelector("p").textContent).toBe(`Couldn't load their plan just now. Try again in a moment.${tail}`);
    // Changes on but unread: the Sharing row and sheet don't call it read only.
    expect(screen.getByRole("button", { name: "Sharing since 3 Oct · changes on" })).toBeTruthy();
    expect(within(sharing()).getByText("Sam can stop sharing any time.")).toBeTruthy();
    cleanup();
    render(<TrainerClientView client={client} view={planView()}/>);
    expect(document.querySelector("[data-lead]")).toBeNull();
    expect(within(sharing()).getByText(leadLine("on", "Sam"))).toBeTruthy();
  });

  it("the Plan tab: no tray until a draft, then rows by session: last, next, and a waiting change", () => {
    const rows = [{ id: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa.0", set: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa", kind: "weight", target: "Barbell Back Squat",
      before: 102.5, after: 105, from: null, at: Date.now() - 3600e3, appliedAt: null, outcome: null, undoneAt: null }];
    render(<TrainerClientView client={client} view={planView(planData(), { rows })}/>);
    const panel = tab("Plan");
    // Nothing drafted: no tray, and no dead button.
    expect(panel.querySelector("[data-tray]")).toBeNull();
    expect(within(panel).queryByRole("button", { name: /Review|No changes yet/ })).toBeNull();
    // What was sent lists on the Sent tab, not here.
    expect(panel.querySelector('[data-section="changes"], [data-section="coach"]')).toBeNull();
    const squatRow = panel.querySelector('[data-plan-lift="Barbell Back Squat"]');
    expect(squatRow.closest("[data-plan-session]").getAttribute("data-plan-session")).toBe("A");
    expect(squatRow.textContent).toBe("Barbell Back SquatMain liftlast 100 × 5 · next 102.5 × 5 · yours 105 (waiting)");
    expect(document.querySelector('[data-plan-lift="Barbell Bench Press"]').textContent).toContain("last 60 × 5 · next 5 reps");
    expect(document.querySelector('[data-plan-lift="45-Degree Hip Extension"]').textContent).toContain("not lifted yet · next 15 reps");
  });

  it("each session opens to its main lifts and any lift with a change; the rest sit behind one tap, in order", () => {
    const rows = [{ id: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa.0", set: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa", kind: "weight", target: "Chest-Supported DB Row",
      before: 20, after: 22.5, from: null, at: Date.now() - 3600e3, appliedAt: null, outcome: null, undoneAt: null }];
    const v = planView(planData(), { rows });
    render(<TrainerClientView client={client} view={v}/>);
    const panel = tab("Plan");
    const a = /** @type {HTMLElement} */ (panel.querySelector('[data-plan-session="A"]'));
    const shown = () => [...a.querySelectorAll("[data-plan-lift]")].filter((r) => !r.closest("[hidden]")).map((r) => r.getAttribute("data-plan-lift"));
    const all = v.plan.lifts.filter((l) => l.session === "A").map((l) => l.name);
    // The two main lifts, and the row whose change is waiting.
    expect(shown()).toEqual(["Barbell Back Squat", "Barbell Bench Press", "Chest-Supported DB Row"]);
    const more = within(a).getByRole("button", { name: `${all.length - 3} more lifts` });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(shown()).toEqual(all);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.textContent).toBe("Fewer lifts");
    // A lift drafted while open stays in sight once the session closes again.
    openLift("Standing Calf Raise"); tap("More reps"); tap("Add to changes");
    fireEvent.click(more);
    expect(shown()).toEqual(["Barbell Back Squat", "Barbell Bench Press", "Chest-Supported DB Row", "Standing Calf Raise"]);
    // Every session past A has its main lifts out and its own tap.
    expect(panel.querySelectorAll("[data-plan-more]")).toHaveLength(3);
  });

  it("steps the weight over the implement's rungs inside the validator's bounds, with Hold, Step, Jump and Ease", () => {
    render(<TrainerClientView client={client} view={planView()}/>);
    openLift("Barbell Back Squat");
    const d = dialog();
    // One range line, and no note for the presets: each chip says its kg.
    expect(d.querySelector("[data-range]").textContent).toBe("65 to 110 kg");
    expect(d.textContent).not.toMatch(/Not below|last top set 100 kg|Step is their|Jump is the/);
    expect(d.textContent).not.toContain("A one-off");
    const pace = within(d).getByRole("group", { name: "Pace" });
    expect([...pace.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Hold 100 kg", "Step 102.5 kg", "Jump 110 kg", "Ease 95 kg"]);
    const kg = () => within(d).getByLabelText("Weight in kg").value;
    expect(kg()).toBe("102.5");
    tap("More weight");
    expect(kg()).toBe("103.75");
    fireEvent.click(within(pace).getByText("Jump"));
    expect(kg()).toBe("110");
    expect(within(d).getByRole("button", { name: "More weight" }).disabled).toBe(true);
    // Typed: snapped to the grid and held inside the range, on show.
    const input = within(d).getByLabelText("Weight in kg");
    fireEvent.change(input, { target: { value: "131" } });
    fireEvent.blur(input);
    expect(kg()).toBe("110");
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.blur(input);
    expect(kg()).toBe("65");
    expect(within(d).getByRole("button", { name: "Less weight" }).disabled).toBe(true);
    // A big drop warns, never blocks.
    expect(d.textContent).toContain("More than 15% under their last top set.");
  });

  it("a bodyweight lift changes reps only; a timed hold changes seconds", () => {
    const v = planView();
    v.plan.lifts.push({ name: "L-Sit Hold", session: "C", loadType: "bodyweight", w: null, reps: "20s", anchor: null, bounds: null, blocked: null, pending: null,
      basis: { anchorDate: null, anchorKg: null, w: null, r: null } });
    render(<TrainerClientView client={client} view={v}/>);
    openLift("45-Degree Hip Extension");
    expect(dialog().querySelector("[data-weight]")).toBeNull();
    expect(dialog().textContent).toContain("Bodyweight, so reps only.");
    expect(within(dialog()).getByRole("group", { name: "Reps" }).textContent).toContain("15");
    tap("Cancel");
    expect(document.querySelector('[data-plan-lift="L-Sit Hold"]').textContent).toContain("next 20 s");
    openLift("L-Sit Hold");
    expect(dialog().textContent).toContain("A timed hold, so seconds only.");
    const secs = within(dialog()).getByRole("group", { name: "Seconds" });
    expect(secs.textContent).toContain("20");
    tap("More seconds");
    expect(secs.textContent).toContain("25");
  });

  it("a deload blocks weight changes and says when it ends; reps still change", () => {
    const data = planData({ trainingState: { mesocycle: { activeDeload: { startedAt: new Date(`${ago(2)}T08:00:00`).toISOString(), plannedDays: 7 } } } });
    render(<TrainerClientView client={client} view={planView(data)}/>);
    const until = isoDayMonthOf(addDaysIso(ago(2), 7));
    expect(document.querySelector("[data-deload]").textContent).toBe(`On a deload until about ${until}. Weights can change once it ends.`);
    openLift("Barbell Back Squat");
    expect(dialog().querySelector("[data-weight]").textContent).toContain(`After their deload ends, about ${until}`);
    expect(within(dialog()).queryByLabelText("Weight in kg")).toBeNull();
    expect(within(dialog()).getByRole("button", { name: "More reps" }).disabled).toBe(false);
  });

  /** The plan data with a Standing Calf Raise top set at kg, yesterday. */
  const calfAt = (kg) => {
    const data = planData();
    const calf = { name: "Standing Calf Raise", muscle: "Calves", loadType: "machine",
      sets: [12, 12, 12].map((r) => ({ weight: kg, reps: r, rir: 2, loadType: "machine", effectiveLoad: kg })) };
    data.history.push({ v: 2, id: `${ago(1)}T09:00:00.000Z`, date: ago(1), readiness: "normal", session: "strength A", scheduledLetter: "A",
      blocks: [{ id: "main", type: "main", exercises: [calf] }] });
    return data;
  };

  it("a 100 kg calf raise top set takes changes up to 110 kg, past the cold-start cap", () => {
    const view = planView(calfAt(100));
    const calf = view.plan.lifts.find((l) => l.name === "Standing Calf Raise");
    expect(calf.blocked).toBe(null);
    expect(calf.bounds).toMatchObject({ min: 70, max: 110 });
    render(<TrainerClientView client={client} view={view}/>);
    openLift("Standing Calf Raise");
    expect(dialog().querySelector("[data-range]").textContent).toBe("70 to 110 kg");
    expect(within(dialog()).getByLabelText("Weight in kg")).toBeTruthy();
  });

  it("a top set whose deload weight is over the app's top blocks weight changes and says why; reps still change", () => {
    const view = planView(calfAt(600));
    expect(view.plan.lifts.find((l) => l.name === "Standing Calf Raise").blocked).toEqual({ code: "range", until: null });
    render(<TrainerClientView client={client} view={view}/>);
    openLift("Standing Calf Raise");
    expect(dialog().querySelector("[data-weight]").textContent).toContain(`Their last top set is over ${MAX_KG} kg, the most their app takes. Change their reps instead.`);
    expect(within(dialog()).queryByLabelText("Weight in kg")).toBeNull();
    expect(within(dialog()).getByRole("button", { name: "More reps" }).disabled).toBe(false);
  });

  it("every change goes through the dry run first; Send carries the same set and ops, once", async () => {
    const route = fakeRoute();
    const onChanged = vi.fn();
    render(<TrainerClientView client={client} view={planView()} onChange={route} onChanged={onChanged}/>);
    openLift("Barbell Back Squat");
    tap("More weight"); tap("More weight");
    tap("Add to changes");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector('[data-plan-lift="Barbell Back Squat"]').textContent).toContain("new 105, not sent");
    expect(route).not.toHaveBeenCalled();

    await review();
    expect(route).toHaveBeenCalledTimes(1);
    const check = route.mock.calls[0][0];
    expect(check.dryRun).toBe(true);
    expect(check.set.id).toMatch(SET_ID_RE);
    expect(check.set.ops).toEqual([{ kind: "weight", lift: "Barbell Back Squat", kg: 105, from: null }]);
    expect(check.basis).toEqual({ lifts: { "Barbell Back Squat": { anchorDate: ago(1), anchorKg: 100, w: 102.5, r: null } }, mains: {}, week: {} });
    const d = dialog();
    expect(within(d).getByText("Change Sam's plan?")).toBeTruthy();
    expect(d.querySelector('[data-op="0"]').textContent).toBe("Barbell Back Squat · 102.5 → 105 kg");
    expect(d.textContent).toContain("They'll see each change and can undo it.");
    expect(d.textContent).toContain("3 of 10 changes this week");

    // A double tap sends one set: the same id and ops the dry run passed.
    await act(async () => { tap("Send to Sam"); tap("Send to Sam"); });
    await settle();
    expect(route).toHaveBeenCalledTimes(2);
    const sent = route.mock.calls[1][0];
    expect("dryRun" in sent).toBe(false);
    expect(sent.set).toEqual(check.set);
    expect(sent.basis).toEqual(check.basis);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector('[data-section="plan"]').textContent).toContain("Sent to Sam.");
    expect(tab("Plan").querySelector("[data-tray]")).toBeNull();
  });

  it("after Send a row's draft reads as yours, waiting, at once, fading in on that span alone; reduced motion swaps it", async () => {
    const onChanged = vi.fn(async () => true);
    const { rerender } = render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()} onChanged={onChanged}/>);
    const row = () => /** @type {HTMLElement} */ (document.querySelector('[data-plan-lift="Barbell Back Squat"]'));
    openLift("Barbell Back Squat");
    tap("More weight"); tap("More weight");
    tap("Add to changes");
    expect(row().querySelector('[data-row-tail="draft"]')?.textContent).toBe(" · new 105, not sent");
    await review();
    await act(async () => { tap("Send to Sam"); });
    await settle();
    // Before the reload lands: the words the reloaded plan will say, on a span that fades in.
    const tail = /** @type {HTMLElement} */ (row().querySelector('[data-row-tail="yours"]'));
    expect(tail.textContent).toBe(" · yours 105 (waiting)");
    expect(tail.className).toBe("forge-swap forge-tail-change forge-sent");
    expect(row().textContent).not.toContain("not sent");
    expect(document.querySelector('[data-section="plan"]').textContent).toContain("Sent to Sam.");
    // The reload says the same: the same span stays, with nothing to fade again.
    const rows = [{ id: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa.0", set: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa", kind: "weight", target: "Barbell Back Squat",
      before: 102.5, after: 105, from: null, at: Date.now(), appliedAt: null, outcome: null, undoneAt: null }];
    rerender(<TrainerClientView client={client} view={planView(planData(), { rows })} onChange={fakeRoute()} onChanged={onChanged}/>);
    expect(row().querySelector('[data-row-tail="yours"]')).toBe(tail);
    expect(tail.textContent).toBe(" · yours 105 (waiting)");
    expect(tail.className).toBe("forge-tail-change");
    // 160 ms on opacity, the sent words lift 1 px and settle; none under reduced motion.
    const css = readFileSync(resolve(root, "app/globals.css"), "utf8");
    expect(css).toMatch(/\n\.forge-swap \{ animation: fadeIn 160ms [^}]*\}/);
    expect(css).toMatch(/\n\.forge-sent \{ display: inline-block; animation: fadeIn 160ms [^;]*, forge-sent-lift 320ms [^}]*\}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.forge-swap, \.forge-sent \{ animation: none; \}/);
    // The change's figures are progress bronze, waiting or just sent.
    expect(css).toContain(".forge-tail-change > span { color: var(--progress); }");
  });

  for (const [how, reload] of [["has not returned", () => new Promise(() => {})], ["returned false", async () => false]]) {
    it(`a second send while the first's reload ${how} keeps both batches reading waiting`, async () => {
      const onChanged = vi.fn(reload);
      render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()} onChanged={onChanged}/>);
      const tail = (lift) => document.querySelector(`[data-plan-lift="${lift}"] [data-row-tail="yours"]`)?.textContent;
      openLift("Barbell Back Squat");
      tap("More weight"); tap("More weight");
      tap("Add to changes");
      await review();
      await act(async () => { tap("Send to Sam"); });
      await settle();
      expect(tail("Barbell Back Squat")).toBe(" · yours 105 (waiting)");
      openLift("Standing Calf Raise"); tap("More reps"); tap("Add to changes");
      await review();
      await act(async () => { tap("Send to Sam"); });
      await settle();
      expect(onChanged).toHaveBeenCalledTimes(2);
      expect(tail("Barbell Back Squat")).toBe(" · yours 105 (waiting)");
      expect(tail("Standing Calf Raise")).toBe(" · yours 16 reps (waiting)");
    });
  }

  it("Review names a change still waiting that the new one replaces", async () => {
    const rows = [{ id: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa.0", set: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa", kind: "weight", target: "Barbell Back Squat",
      before: 102.5, after: 107.5, from: null, at: Date.now() - 3600e3, appliedAt: null, outcome: null, undoneAt: null }];
    render(<TrainerClientView client={client} view={planView(planData(), { rows })} onChange={fakeRoute()}/>);
    openLift("Barbell Back Squat");
    tap("More weight");
    tap("Add to changes");
    await review();
    const op = /** @type {HTMLElement} */ (dialog().querySelector('[data-op="0"]'));
    expect(op.querySelector("[data-replaces]")?.textContent).toBe("107.5 waiting, replaced");
    expect(/** @type {HTMLElement} */ (op.querySelector("[data-replaces]")).style.color).toBe("var(--ink-2)");
    tap("Keep editing");
    cleanup();
    // Nothing waiting on the lift: nothing to name.
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()}/>);
    openLift("Barbell Back Squat");
    tap("More weight");
    tap("Add to changes");
    await review();
    expect(dialog().querySelector("[data-replaces]")).toBeNull();
  });

  it("a send whose reload fails keeps the sent line and says the list may be behind", async () => {
    const onChanged = vi.fn(async () => false);
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()} onChanged={onChanged}/>);
    openLift("Barbell Back Squat");
    tap("More weight");
    tap("Add to changes");
    await review();
    await act(async () => { tap("Send to Sam"); });
    await settle();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(within(document.querySelector('[data-section="plan"]')).getAllByRole("status")[0].textContent)
      .toBe("Sent to Sam. Couldn't get their latest just now. Try again.");
  });

  it("the top of the range passes the route's own check; reps ride in the same set with their warning", async () => {
    // Stored reps, so raising both reads as a double step.
    const data = planData({ reps: { "Barbell Back Squat": 5 } });
    const route = fakeRoute(data);
    render(<TrainerClientView client={client} view={planView(data)} onChange={route}/>);
    openLift("Barbell Back Squat");
    fireEvent.click(within(within(dialog()).getByRole("group", { name: "Pace" })).getByText("Jump"));
    tap("More reps"); tap("More reps"); tap("More reps");
    tap("Add to changes");
    await review();
    const d = dialog();
    expect(route.mock.calls[0][0].set.ops).toEqual([
      { kind: "weight", lift: "Barbell Back Squat", kg: 110, from: null },
      { kind: "reps", lift: "Barbell Back Squat", reps: 8, from: null },
    ]);
    expect(d.querySelector('[data-op="0"]').textContent).toBe("Barbell Back Squat · 102.5 → 110 kgRaises weight and reps together.");
    expect(d.querySelector('[data-op="1"]').textContent).toContain("Barbell Back Squat · 5 → 8 reps");
    expect(within(d).getByRole("button", { name: "Send to Sam" }).getAttribute("aria-disabled")).toBe("false");
  });

  it("a lift with no cap (max 0) reads as blocked, never as up to 0 kg; reps only names the lift", () => {
    const blocked = "Not lifted yet. Their app sets the first weight.";
    expect(noHistoryText(0)).toBe(blocked);
    expect(refusalText("no_history", { bounds: { max: 0 } })).toBe(blocked);
    expect(refusalText("reps_only", { lift: "Pull-Up" })).toBe("Pull-Up's last top set has no weight to show here. Change their reps instead.");
    expect(refusalText("reps_only")).toBe("That lift's last top set has no weight to show here. Change their reps instead.");
  });

  it("range and rep refusals read the validator's own limits", () => {
    expect(MAX_KG).toBe(400);
    expect(REP_LIMITS).toEqual({ min: 3, max: 30 });
    expect(refusalText("range")).toBe("Pick a weight up to 400 kg.");
    expect(refusalText("reps_range")).toBe("3 to 30 reps.");
    const src = readFileSync(resolve(root, "components/TrainerClientView.jsx"), "utf8");
    expect(src).toContain('case "range": return `Pick a weight up to ${MAX_KG} kg.`;');
    expect(src).toContain('case "reps_range": return `${REP_LIMITS.min} to ${REP_LIMITS.max} reps.`;');
  });

  it("the weekly and timed refusals read the validator's own limits, and the weekly one holds when the week-ago set is withheld", () => {
    expect(WEEK_JUMP_FRACTION).toBe(0.15);
    expect(TIMED_SECONDS).toEqual({ min: 5, max: 180, step: 5 });
    expect(refusalText("per_week", { bounds: { max: 110 } })).toBe("Up to 110 kg this week.");
    expect(refusalText("per_week")).toBe("Up to 15% a week over their top set of a week ago, or one step when that set can't be shown here.");
    expect(refusalText("timed_range")).toBe("5 to 180 seconds, in steps of 5.");
    const src = readFileSync(resolve(root, "components/TrainerClientView.jsx"), "utf8");
    expect(src).toContain("Math.round(WEEK_JUMP_FRACTION * 100)");
    expect(src).toContain("`${TIMED_SECONDS.min} to ${TIMED_SECONDS.max} seconds");
    expect(src).not.toContain("Up to 15%");
    expect(src).not.toMatch(/\b(?:5|180) (?:to|seconds)\b/);
    // Each copy moves with its constant, not with a number typed beside it.
    const body = (code) => src.slice(src.indexOf(`case "${code}":`), src.indexOf("case ", src.indexOf(`case "${code}":`) + 6));
    expect(body("per_week")).toContain("WEEK_JUMP_FRACTION");
    expect(body("per_week")).not.toMatch(/\d+%/);
    expect(body("timed_range")).toContain("TIMED_SECONDS.min");
    expect(body("timed_range")).toContain("TIMED_SECONDS.max");
    expect(body("timed_range")).toContain("TIMED_SECONDS.step");
    expect(body("timed_range")).not.toMatch(/\b(?:180|5) /);
  });

  it("the big-drop and rep-band warnings read their constants", () => {
    expect(BIG_DROP_FRACTION).toBe(0.85);
    expect(EFFECTIVE_REP_BAND.min).toBe(3);
    expect(warningText("big_drop")).toBe("More than 15% under their last top set.");
    expect(warningText("below_rep_band")).toBe("Under 3 reps: heavier work than the programme's band.");
    const src = readFileSync(resolve(root, "components/TrainerClientView.jsx"), "utf8");
    const body = (code) => src.slice(src.indexOf(`case "${code}":`), src.indexOf("case ", src.indexOf(`case "${code}":`) + 6));
    expect(body("big_drop")).toContain("BIG_DROP_FRACTION");
    expect(body("big_drop")).not.toMatch(/\d+%/);
    expect(body("below_rep_band")).toContain("EFFECTIVE_REP_BAND.min");
    expect(body("below_rep_band")).not.toMatch(/Under \d/);
  });

  it("a never-lifted lift with no known top says review checks it", () => {
    expect(noHistoryText(null)).toBe("Not lifted yet. Review checks a first weight.");
    expect(noHistoryText(undefined)).toBe("Not lifted yet. Review checks a first weight.");
    expect(refusalText("no_history")).toBe("Not lifted yet. Review checks a first weight.");
    expect(refusalText("no_history", { bounds: { max: null } })).toBe("Not lifted yet. Review checks a first weight.");
    const src = readFileSync(resolve(root, "components/TrainerClientView.jsx"), "utf8");
    expect(src).not.toContain("There's a top for a first weight");
    expect(src).not.toContain("A first weight has a top for this lift");
  });

  it("a never-lifted load names the public number (the cap, or the template where larger): the sheet and a refusal say the same, at any bodyweight", () => {
    const line = "Not lifted yet. Up to 250 kg for a first weight.";
    expect(noHistoryText(250)).toBe(line);
    expect(refusalText("no_history", { bounds: { max: 250 } })).toBe(line);
    for (const kg of [40, 160]) {
      render(<TrainerClientView client={client} view={planView(planData({ bodyweight: { kg } }))}/>);
      openLift("Hex Bar Deadlift");
      expect(dialog().textContent).toContain(line);
      const input = within(dialog()).getByLabelText("Weight in kg");
      fireEvent.change(input, { target: { value: "300" } });
      fireEvent.blur(input);
      expect(input.value).toBe("250");
      cleanup();
      // The calf raise takes the machine ceiling (120) over its 35 kg template: the sheet names 120.
      render(<TrainerClientView client={client} view={planView(planData({ bodyweight: { kg } }))}/>);
      openLift("Standing Calf Raise");
      expect(dialog().textContent).toContain("Not lifted yet. Up to 120 kg for a first weight.");
      cleanup();
    }
  });

  it("a refused change names the validator's reason in the pane's words, and can be left out", async () => {
    const route = fakeRoute();
    // A view without the cap (an older projection): the pane can't know the top, the route can.
    const v = planView();
    v.plan.lifts.find((l) => l.name === "Hex Bar Deadlift").bounds.max = null;
    render(<TrainerClientView client={client} view={v} onChange={route}/>);
    openLift("Hex Bar Deadlift");
    expect(dialog().textContent).toContain("Not lifted yet. Review checks a first weight.");
    const input = within(dialog()).getByLabelText("Weight in kg");
    fireEvent.change(input, { target: { value: "300" } });
    fireEvent.blur(input);
    tap("Add to changes");
    openLift("Barbell Back Squat");
    tap("More weight");
    tap("Add to changes");
    await review();
    const d = dialog();
    expect(d.querySelector('[data-op="0"]').textContent).toBe("Hex Bar Deadlift · 300 kgNot lifted yet. Review checks a first weight.");
    expect(d.querySelector('[data-op="1"] [data-refused]')).toBeNull();
    expect(within(d).getByRole("status").textContent).toBe("Some of these are outside their limits.");
    expect(within(d).queryByRole("button", { name: "Send to Sam" })).toBeNull();
    expect(document.body.textContent).not.toContain(SERVER_WORDS);
    fireEvent.click(within(d).getByRole("button", { name: "Leave those out" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector('[data-plan-lift="Hex Bar Deadlift"]').textContent).not.toContain("not sent");
    expect(document.querySelector('[data-plan-lift="Barbell Back Squat"]').textContent).toContain("new 103.75, not sent");
  });

  it("a main lift's options: the send carries the choice and what the pane showed", async () => {
    const route = fakeRoute();
    render(<TrainerClientView client={client} view={planView()} onChange={route}/>);
    openLift("Barbell Back Squat");
    const group = within(dialog()).getByRole("radiogroup", { name: "Main lift" });
    expect([...group.querySelectorAll('[role="radio"]')].map((b) => b.textContent)).toEqual(["Barbell Back Squat", "Front Squat", "Hack Squat"]);
    fireEvent.click(within(group).getByText("Front Squat"));
    expect(dialog().querySelector("[data-weight]")).toBeNull();
    expect(dialog().textContent).toContain("Front Squat takes this slot from their next session.");
    tap("Add to changes");
    expect(document.querySelector('[data-plan-lift="Barbell Back Squat"]').textContent).toContain("new main lift Front Squat, not sent");
    await review();
    expect(route.mock.calls[0][0].set.ops).toEqual([{ kind: "mainLift", canonical: "Barbell Back Squat", choice: "Front Squat", from: null }]);
    expect(route.mock.calls[0][0].basis.mains).toEqual({ "Barbell Back Squat": "Barbell Back Squat" });
    expect(dialog().querySelector('[data-op="0"]').textContent).toBe("Main lift · Barbell Back Squat → Front Squat");
  });

  it("a stale view asks for a refresh; Face ID is asked for, then the check runs again", async () => {
    // The client trained since the pane loaded: the route's data moved on.
    const moved = planData({ weights: { "Barbell Back Squat": 103.75 } });
    const onChanged = vi.fn();
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute(moved)} onChanged={onChanged}/>);
    openLift("Barbell Back Squat"); tap("More weight"); tap("Add to changes");
    await review();
    expect(within(dialog()).getByRole("status").textContent).toBe("They've trained or changed it since you looked. Refresh to see their latest.");
    expect(document.body.textContent).not.toContain(SERVER_WORDS);
    fireEvent.click(within(dialog()).getByRole("button", { name: "Refresh" }));
    expect(onChanged).toHaveBeenCalledTimes(1);
    cleanup();

    const real = fakeRoute();
    let fresh = false;
    const route = vi.fn(async (body) => (fresh ? real(body) : { status: 403, body: { needsFaceId: true } }));
    const onFaceId = vi.fn(async () => { fresh = true; return true; });
    render(<TrainerClientView client={client} view={planView()} onChange={route} onFaceId={onFaceId}/>);
    openLift("Barbell Back Squat"); tap("More weight"); tap("Add to changes");
    await review();
    expect(within(dialog()).getByRole("status").textContent).toBe("Confirm it's you to check changes.");
    await act(async () => { tap("Confirm it's you"); });
    await settle();
    expect(onFaceId).toHaveBeenCalledTimes(1);
    expect(route).toHaveBeenCalledTimes(2);
    expect(route.mock.calls[1][0].dryRun).toBe(true);
    expect(within(dialog()).getByRole("button", { name: "Send to Sam" }).getAttribute("aria-disabled")).toBe("false");
  });

  it("this week's limit: Review is off and says when more come", () => {
    const freeAt = new Date(2026, 9, 12, 9).getTime();
    render(<TrainerClientView client={client} view={planView(planData(), { used: 10, freeAt })} onChange={fakeRoute()}/>);
    openLift("Barbell Back Squat"); tap("More weight"); tap("Add to changes");
    expect(within(tab("Plan").querySelector("[data-tray]")).getByRole("button", { name: /Review/ }).disabled).toBe(true);
    expect(tab("Sent").querySelector('[data-section="changes"]').textContent).toContain("10 of 10 changes this week · more from Mon 12 Oct");
  });

  it("your changes: by set, newest first, in the trainer's words, with Withdraw only where it can be taken back", async () => {
    const v = planView();
    const at = Date.now();
    v.plan.changes = [
      { id: "s1.0", set: "s1", kind: "weight", target: "Barbell Back Squat", before: 102.5, after: 105, from: null, status: "waiting", reason: null, date: null, at, warnings: [] },
      { id: "s1.1", set: "s1", kind: "reps", target: "Barbell Bench Press", before: 5, after: 8, from: null, status: "in_force", reason: null, date: null, at, warnings: ["off_programme_reps"] },
      { id: "s0.0", set: "s0", kind: "weight", target: "Barbell Bench Press", before: 57.5, after: 60, from: null, status: "trained_yours", reason: null, date: ago(3), cooked: true, at: at - 5 * 864e5, warnings: [] },
      { id: "s0.1", set: "s0", kind: "mainLift", target: "Barbell Back Squat", before: "Barbell Back Squat", after: "Front Squat", from: null, status: "not_applied", reason: "superseded", date: null, at: at - 5 * 864e5, warnings: [] },
      { id: "s0.2", set: "s0", kind: "reps", target: "Barbell Back Squat", before: 5, after: 6, from: null, status: "withdrawn", reason: null, date: null, at: at - 5 * 864e5, warnings: [] },
    ];
    const route = fakeRoute();
    const onChanged = vi.fn();
    render(<TrainerClientView client={client} view={v} onChange={route} onChanged={onChanged}/>);
    const box = tab("Sent").querySelector('[data-section="changes"]');
    expect([...box.querySelectorAll("[data-set]")].map((n) => n.getAttribute("data-set"))).toEqual(["s1", "s0"]);
    const row = (id) => box.querySelector(`[data-change="${id}"]`);
    expect(row("s1.0").textContent).toBe("Barbell Back Squat · 105 kg, was 102.5Waiting for Sam's appWithdraw");
    expect(row("s1.1").textContent).toBe("Barbell Bench Press · 8 reps, was 5In their planOutside the programme's usual reps for this lift.Withdraw");
    expect(row("s0.0").textContent).toBe(`Barbell Bench Press · 60 kg, was 57.5Done at your number · ${isoDayMonthOf(ago(3))} · cooked day`);
    expect(row("s0.1").textContent).toBe("Main lift · Front Squat, was Barbell Back SquatThey trained before it arrived");
    expect(row("s0.2").textContent).toBe("Barbell Back Squat · 6 reps, was 5Withdrawn");
    expect(within(box.querySelector('[data-set="s1"]')).getByRole("button", { name: "Withdraw all" })).toBeTruthy();
    expect(box.querySelector('[data-set="s0"]').querySelector("button")).toBeNull();

    await act(async () => { fireEvent.click(within(row("s1.0")).getByRole("button", { name: "Withdraw" })); });
    await settle();
    expect(route).toHaveBeenCalledTimes(1);
    expect(route.mock.calls[0][0]).toEqual({ withdraw: "s1.0" });
    expect(within(box).getByRole("status").textContent).toBe("Withdrawn. It won't reach Sam.");
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("Withdraw all only when the set id reaches nothing they trained at or changed since; Face ID keeps the set's wording", async () => {
    const v = planView();
    const at = Date.now();
    const ch = (id, set, status, extra = {}) => ({ id, set, kind: "weight", target: "Barbell Back Squat", before: 102.5, after: 105, from: null, status, reason: null, date: null, at, warnings: [], ...extra });
    v.plan.changes = [
      // Mixed: a withdraw by set id would also mark the trained row withdrawn.
      ch("m.0", "m", "trained_yours", { date: ago(1) }),
      ch("m.1", "m", "in_force", { kind: "reps", target: "Barbell Bench Press", before: 5, after: 8 }),
      ch("m.2", "m", "waiting", { target: "Barbell Bench Press", before: 60, after: 62.5 }),
      // Sent while changes were off: never lands, and the set id reaches it too.
      ch("o.0", "o", "not_applied", { reason: "stopped", at: at - 864e5 }),
      ch("o.1", "o", "waiting", { at: at - 864e5 }),
      ch("o.2", "o", "waiting", { kind: "reps", at: at - 864e5 }),
      // Waiting first, in force second: the whole set goes, and some of it was in force.
      ch("w.0", "w", "waiting", { at: at - 2 * 864e5 }),
      ch("w.1", "w", "in_force", { kind: "reps", before: 5, after: 6, at: at - 2 * 864e5 }),
    ];
    let fresh = false;
    const route = vi.fn(async (body) => (fresh ? { status: 200, body: { withdrawn: [body.withdraw] } } : { status: 403, body: { needsFaceId: true } }));
    const onFaceId = vi.fn(async () => { fresh = true; return true; });
    render(<TrainerClientView client={client} view={v} onChange={route} onFaceId={onFaceId} onChanged={vi.fn()}/>);
    const box = tab("Sent").querySelector('[data-section="changes"]');
    const set = (id) => box.querySelector(`[data-set="${id}"]`);
    expect(within(set("m")).queryByRole("button", { name: "Withdraw all" })).toBeNull();
    expect(within(set("m")).getAllByRole("button", { name: "Withdraw" })).toHaveLength(2);
    expect(within(set("o")).queryByRole("button", { name: "Withdraw all" })).toBeNull();
    expect(within(set("o")).getAllByRole("button", { name: "Withdraw" })).toHaveLength(2);

    await act(async () => { fireEvent.click(within(set("w")).getByRole("button", { name: "Withdraw all" })); });
    await settle();
    expect(route.mock.calls[0][0]).toEqual({ withdraw: "w" });
    expect(within(box).getByRole("status").textContent).toBe("Confirm it's you to withdraw a change.");
    await act(async () => { fireEvent.click(within(box).getByRole("button", { name: "Confirm it's you" })); });
    await settle();
    expect(route.mock.calls.map((c) => c[0])).toEqual([{ withdraw: "w" }, { withdraw: "w" }]);
    expect(within(box).getByRole("status").textContent).toBe("Withdrawn. Sam's app puts it back next time it opens.");
  });

  it("a withdraw that reaches nothing says so, and reloads", async () => {
    const v = planView();
    v.plan.changes = [{ id: "s1.0", set: "s1", kind: "weight", target: "Barbell Back Squat", before: 102.5, after: 105, from: null, status: "waiting", reason: null, date: null, at: Date.now(), warnings: [] }];
    const route = vi.fn(async () => ({ status: 200, body: { withdrawn: [] } }));
    const onChanged = vi.fn();
    render(<TrainerClientView client={client} view={v} onChange={route} onChanged={onChanged}/>);
    const box = tab("Sent").querySelector('[data-section="changes"]');
    await act(async () => { fireEvent.click(within(box).getByRole("button", { name: "Withdraw" })); });
    await settle();
    expect(within(box).getByRole("status").textContent).toBe("Nothing to withdraw. It's already undone, or it can't be taken back now.");
    expect(within(box).getByRole("status").textContent).not.toContain("Withdrawn");
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("a plan that couldn't load offers Try again, which reloads the pane and says when that fails too", async () => {
    let ok = false;
    const onChanged = vi.fn(async () => ok);
    render(<TrainerClientView client={client} view={{ ...view(), edits: "on" }} onChanged={onChanged}/>);
    const box = document.querySelector("[data-plan-retry]");
    expect(within(box).getByRole("status").textContent).toBe("");
    await act(async () => { fireEvent.click(within(box).getByRole("button", { name: "Try again" })); });
    await settle();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(within(box).getByRole("status").textContent).toBe("Couldn't get their latest just now. Try again.");
    ok = true;
    await act(async () => { fireEvent.click(within(box).getByRole("button", { name: "Try again" })); });
    await settle();
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(within(box).getByRole("status").textContent).toBe("");
    cleanup();
    // No way to reload, or a lead that isn't the unavailable one: no Try again.
    render(<TrainerClientView client={client} view={{ ...view(), edits: "on" }}/>);
    expect(document.querySelector("[data-plan-retry]")).toBeNull();
    cleanup();
    render(<TrainerClientView client={client} view={{ ...view(), edits: "off" }} onChanged={onChanged}/>);
    expect(document.querySelector("[data-plan-retry]")).toBeNull();
  });

  it("a withdraw whose reload fails says so after the withdrawn line", async () => {
    const v = planView();
    v.plan.changes = [{ id: "s1.0", set: "s1", kind: "weight", target: "Barbell Back Squat", before: 102.5, after: 105, from: null, status: "waiting", reason: null, date: null, at: Date.now(), warnings: [] }];
    const onChanged = vi.fn(async () => false);
    render(<TrainerClientView client={client} view={v} onChange={fakeRoute()} onChanged={onChanged}/>);
    const box = tab("Sent").querySelector('[data-section="changes"]');
    await act(async () => { fireEvent.click(within(box).getByRole("button", { name: "Withdraw" })); });
    await settle();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(within(box).getByRole("status").textContent).toBe("Withdrawn. It won't reach Sam. Couldn't get their latest just now. Try again.");
  });

  it("the reps stepper starts inside its range, so every step lands inside it", () => {
    for (const [plan, shown, after] of [[40, "30", "29"], [2, "3", "4"]]) {
      const v = planView();
      v.plan.lifts.find((l) => l.name === "Barbell Back Squat").reps = plan;
      render(<TrainerClientView client={client} view={v}/>);
      openLift("Barbell Back Squat");
      const reps = within(dialog()).getByRole("group", { name: "Reps" });
      expect(reps.querySelector("span").textContent).toBe(shown);
      const [less, more] = within(reps).getAllByRole("button");
      expect((plan > 30 ? more : less).disabled).toBe(true);
      tap(plan > 30 ? "Less reps" : "More reps");
      expect(reps.querySelector("span").textContent).toBe(after);
      cleanup();
    }
  });

  it("seconds step onto the five-second grid from a value off it", () => {
    const v = planView();
    v.plan.lifts.push({ name: "L-Sit Hold", session: "C", loadType: "bodyweight", w: null, reps: "32s", anchor: null, bounds: null, blocked: null, pending: null,
      basis: { anchorDate: null, anchorKg: null, w: null, r: null } });
    render(<TrainerClientView client={client} view={v}/>);
    openLift("L-Sit Hold");
    const secs = within(dialog()).getByRole("group", { name: "Seconds" });
    expect(secs.textContent).toContain("32");
    tap("More seconds");
    expect(secs.textContent).toContain("35");
    tap("Less seconds"); tap("Less seconds");
    expect(secs.textContent).toContain("25");
    expect(secs.textContent).not.toContain("27");
  });

  it("the weight field widens for a number on the 1.25 kg grid", () => {
    render(<TrainerClientView client={client} view={planView()}/>);
    openLift("Barbell Back Squat");
    tap("More weight");
    const input = within(dialog()).getByLabelText("Weight in kg");
    expect(input.value).toBe("103.75");
    expect(input.style.width).toBe("7ch");
  });

  it("a lift with limits but no weight yet starts empty, not at one step, and only a touched weight becomes a change", () => {
    const v = planView();
    const lm = v.plan.lifts.find((l) => l.name === "Landmine Press");
    expect(lm).toMatchObject({ w: null, anchor: null, bounds: { min: 1.25 } });
    render(<TrainerClientView client={client} view={v}/>);
    openLift("Landmine Press");
    const kg = () => within(dialog()).getByLabelText("Weight in kg");
    expect(kg().value).toBe("");
    expect(within(dialog()).getByRole("button", { name: "Less weight" }).disabled).toBe(true);
    tap("Add to changes");
    expect(tab("Plan").querySelector("[data-tray]")).toBeNull();
    openLift("Landmine Press");
    fireEvent.change(kg(), { target: { value: "30.6" } });
    fireEvent.blur(kg());
    expect(kg().value).toBe("30");
    tap("Add to changes");
    expect(document.querySelector('[data-plan-lift="Landmine Press"]').textContent).toContain("new 30, not sent");
  });

  it("Refresh says it shows their latest only once the reload lands, and says so when it didn't", async () => {
    const moved = planData({ weights: { "Barbell Back Squat": 103.75 } });
    for (const [answer, line] of [[false, "Couldn't get their latest just now. Try again."], [true, "Showing their latest."]]) {
      let land;
      const onChanged = vi.fn(() => new Promise((r) => { land = r; }));
      render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute(moved)} onChanged={onChanged}/>);
      openLift("Barbell Back Squat"); tap("More weight"); tap("Add to changes");
      await review();
      await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Refresh" })); });
      const status = () => document.querySelector('[data-section="plan"] > [role="status"]').textContent;
      expect(status()).toBe("Getting their latest.");
      await act(async () => { land(answer); });
      await settle();
      expect(status()).toBe(line);
      cleanup();
    }
  });

  it("the pane never fetches: every request goes through the parent", () => {
    const src = readFileSync(resolve(root, "components/TrainerClientView.jsx"), "utf8");
    expect(src).not.toMatch(/\bfetch(WithTimeout)?\(|@\/lib\/net/);
  });
});

/** "7 Oct" from an ISO date, as the pane prints it. */
function isoDayMonthOf(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}`;
}

// ── Sessions you ran ────────────────────────────────────────────────────────

/** A sent session's record, as the change route stores it: only its day, letter and size matter here. */
const ranRecord = (letter, date, sets = 3) => ({
  date, session: `strength-${letter.toLowerCase()}`, scheduledLetter: letter,
  blocks: [{ id: `${letter.toLowerCase()}1`, type: "main", exercises: [{ name: "Barbell Back Squat", sets: Array.from({ length: sets }, () => ({ weight: 100, reps: 5 })) }] }],
});
/** A session row as dbChangesForTrainer returns it. */
const ranRow = (id, letter, date, at, extra = {}) => ({
  id, set: id.split(".")[0], kind: "session", target: `${date}:${letter}`, before: null, after: { record: ranRecord(letter, date, extra.sets), drum: {} },
  from: date, at, appliedAt: null, outcome: null, undoneAt: null, undoneBy: null, deliveredAt: null, editsLive: true, warnings: null, ...extra,
});
const ranBox = () => /** @type {HTMLElement} */ (tab("Sent").querySelector('[data-section="coach"]'));
const ranRowEl = (id) => ranBox().querySelector(`[data-ran="${id}"]`);

describe("TrainerClientView: sessions you ran", () => {
  const now = Date.now();
  const hourAgo = new Date(now - 3600e3).toISOString();
  // Newest first by when it was sent.
  const rows = [
    ranRow("w.00", "A", today, now - 1e3, { sets: 26 }),
    ranRow("seen.00", "B", today, now - 2e3, { deliveredAt: hourAgo }),
    ranRow("off.00", "C", today, now - 3e3, { deliveredAt: hourAgo, editsLive: false }),
    ranRow("kept.00", "B", ago(1), now - 4e3, { outcome: "kept", appliedAt: hourAgo, deliveredAt: hourAgo }),
    ranRow("auto.00", "A", ago(1), now - 5e3, { outcome: "auto_kept", appliedAt: hourAgo, deliveredAt: hourAgo }),
    ranRow("disc.00", "C", ago(2), now - 6e3, { outcome: "discarded", deliveredAt: hourAgo }),
    ranRow("sup.00", "C", ago(2), now - 7e3, { outcome: "superseded" }),
    ranRow("wd.00", "A", ago(3), now - 8e3, { undoneAt: now - 9e3, undoneBy: "trainer" }),
    ranRow("stop.00", "B", ago(3), now - 9e3, { editsLive: false }),
    ranRow("lim.00", "B", ago(4), now - 10e3, { outcome: "limits" }),
  ];
  const ranView = (extra = {}) => planView(planData(), { rows, sessions: { used: 2, freeAt: null }, ...extra });

  it("lists sessions apart from your changes, newest first, by the record's own day, each status in the trainer's words, Withdraw only before it arrives", () => {
    render(<TrainerClientView client={client} view={ranView()} onChange={fakeRoute()}/>);
    // Never among the plan changes.
    expect(tab("Sent").querySelector('[data-section="changes"]').textContent).toContain("Nothing sent yet.");
    expect(document.querySelector('[data-section="changes"] [data-change]')).toBeNull();
    const box = ranBox();
    expect(box.querySelector("[data-session-budget]").textContent).toBe(`2 of ${SESSIONS_PER_WEEK} this week`);
    // Five, then the rest behind Show earlier.
    expect([...box.querySelectorAll("[data-ran]")].map((n) => n.getAttribute("data-ran"))).toEqual(["w.00", "seen.00", "off.00", "kept.00", "auto.00"]);
    fireEvent.click(within(box).getByRole("button", { name: "Show earlier sessions you ran" }));
    expect(box.querySelectorAll("[data-ran]")).toHaveLength(10);

    const weekday = sessionDayWords(ago(2), today);
    expect(weekday).toMatch(/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]{2}$/);
    const text = (id) => ranRowEl(id).textContent;
    expect(text("w.00")).toBe("Strength A, today · 26 setsSent · waiting for Sam's phoneWithdraw");
    expect(text("seen.00")).toMatch(/^Strength B, today · 3 setsOn Sam's phone · kept at \d\d:\d\d( tomorrow)? unless they say otherwise$/);
    expect(text("off.00")).toBe("Strength C, today · 3 setsOn Sam's phone · it waits for Sam to decide");
    expect(text("kept.00")).toBe("Strength B, yesterday · 3 setsKept by Sam");
    expect(text("auto.00")).toBe("Strength A, yesterday · 3 setsKept after five hours");
    expect(text("disc.00")).toBe(`Strength C, ${weekday} · 3 setsSam didn't keep it`);
    expect(text("sup.00")).toBe(`Strength C, ${weekday} · 3 setsSam logged Strength C themselves`);
    expect(text("wd.00")).toBe(`Strength A, ${sessionDayWords(ago(3), today)} · 3 setsWithdrawn`);
    expect(text("stop.00")).toBe(`Strength B, ${sessionDayWords(ago(3), today)} · 3 setsStopped before it arrived`);
    expect(text("lim.00")).toBe(`Strength B, ${sessionDayWords(ago(4), today)} · 3 setsDidn't arrive`);
    // Withdraw on the one still on its way, and nowhere else.
    expect(within(box).getAllByRole("button", { name: "Withdraw" })).toHaveLength(1);
    expect(within(ranRowEl("w.00")).getByRole("button", { name: "Withdraw" })).toBeTruthy();
  });

  it("withdraws by the change's id; Face ID first when asked; one that reached their phone meanwhile says so", async () => {
    let fresh = false;
    let reached = false;
    const route = vi.fn(async (body) => (!fresh ? { status: 403, body: { needsFaceId: true, error: SERVER_WORDS } }
      : { status: 200, body: { withdrawn: reached ? [] : [body.withdraw] } }));
    const onFaceId = vi.fn(async () => { fresh = true; return true; });
    const onChanged = vi.fn();
    render(<TrainerClientView client={client} view={ranView()} onChange={route} onFaceId={onFaceId} onChanged={onChanged}/>);
    tab("Sent");
    const status = () => within(ranBox()).getByRole("status").textContent;
    await act(async () => { fireEvent.click(within(ranRowEl("w.00")).getByRole("button", { name: "Withdraw" })); });
    await settle();
    expect(route.mock.calls[0][0]).toEqual({ withdraw: "w.00" });
    expect(status()).toBe("Confirm it's you to withdraw a session.");
    await act(async () => { fireEvent.click(within(ranBox()).getByRole("button", { name: "Confirm it's you" })); });
    await settle();
    expect(onFaceId).toHaveBeenCalledTimes(1);
    expect(route.mock.calls.map((c) => c[0])).toEqual([{ withdraw: "w.00" }, { withdraw: "w.00" }]);
    expect(status()).toBe("Withdrawn. It won't reach Sam.");
    expect(onChanged).toHaveBeenCalledTimes(1);

    reached = true;
    await act(async () => { fireEvent.click(within(ranRowEl("w.00")).getByRole("button", { name: "Withdraw" })); });
    await settle();
    expect(status()).toBe("Nothing to withdraw. It's already withdrawn, or on Sam's phone now.");
    expect(document.body.textContent).not.toContain(SERVER_WORDS);
  });

  it("Run hands the parent the next letter in their rotation; Different session opens the letters in a sheet; nothing else", () => {
    const onRun = vi.fn();
    const route = fakeRoute();
    render(<TrainerClientView client={client} view={ranView()} onChange={route} onRunSession={onRun}/>);
    // Their last was A (planData), so B is next: the commit says so.
    const run = screen.getByRole("button", { name: "Run Strength B with Sam" });
    expect(run.closest("[data-summary]")).toBeTruthy();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.click(run);
    expect(onRun).toHaveBeenLastCalledWith("B");
    fireEvent.click(screen.getByRole("button", { name: "Different session" }));
    const sheet = screen.getByRole("dialog", { name: "A different session" });
    expect(sheet.textContent).toContain("Strength B is next for Sam.");
    const pick = within(sheet).getByRole("radiogroup", { name: "Session to run" });
    expect(within(pick).getAllByRole("radio").map((r) => [r.textContent, r.getAttribute("aria-checked")]))
      .toEqual([["Strength A", "false"], ["Strength B", "true"], ["Strength C", "false"]]);
    fireEvent.click(within(pick).getByRole("radio", { name: "Strength C" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Run Strength C with Sam" }));
    expect(onRun).toHaveBeenLastCalledWith("C");
    expect(screen.queryByRole("dialog")).toBeNull();
    // Cancel runs nothing.
    fireEvent.click(screen.getByRole("button", { name: "Different session" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRun).toHaveBeenCalledTimes(2);
    // Running one is the parent's: the pane posts nothing.
    expect(route).not.toHaveBeenCalled();
  });

  it("the next letter counts sessions sent and not yet decided, and follows a reload", () => {
    const runName = () => within(document.querySelector("[data-run]")).getAllByRole("button")[0].textContent;
    const at = (rs) => planView(planData(), { rows: rs, sessions: { used: rs.length, freeAt: null } });
    const { rerender } = render(<TrainerClientView client={client} view={at([])} onRunSession={vi.fn()}/>);
    // Their last kept was A: B is next.
    expect(runName()).toBe("Run Strength B with Sam");
    // B sent today, still on its way: C is next.
    rerender(<TrainerClientView client={client} view={at([ranRow("w.00", "B", today, Date.now())])} onRunSession={vi.fn()}/>);
    expect(runName()).toBe("Run Strength C with Sam");
    // One they decided on counts only once it's in their history.
    const hourAgo = new Date(Date.now() - 3600e3).toISOString();
    rerender(<TrainerClientView client={client} view={at([ranRow("d.00", "B", today, Date.now(), { outcome: "discarded", deliveredAt: hourAgo })])} onRunSession={vi.fn()}/>);
    expect(runName()).toBe("Run Strength B with Sam");
    // The sheet starts on the next one.
    fireEvent.click(screen.getByRole("button", { name: "Different session" }));
    expect(within(screen.getByRole("dialog")).getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.textContent)).toEqual(["Strength B"]);
  });

  it("a pane left open moves past the five hours on its own", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      const delivered = new Date(Date.now() - AUTO_KEEP_MS + 30e3).toISOString();
      render(<TrainerClientView client={client} view={planView(planData(), { rows: [ranRow("s.00", "A", today, Date.now(), { deliveredAt: delivered })] })}/>);
      expect(ranRowEl("s.00").textContent).toMatch(/kept at \d\d:\d\d( tomorrow)? unless they say otherwise$/);
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(ranRowEl("s.00").textContent).toMatch(/kept when Sam's app next opens$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("at the week's cap, Run is off and says when more come, with no other letter on offer", () => {
    const freeAt = new Date(2026, 9, 12, 9).getTime();
    const onRun = vi.fn();
    render(<TrainerClientView client={client} view={ranView({ sessions: { used: SESSIONS_PER_WEEK, freeAt } })} onRunSession={onRun}/>);
    const run = screen.getByRole("button", { name: "Run Strength B with Sam" });
    expect(run.disabled).toBe(true);
    fireEvent.click(run);
    expect(onRun).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Different session" })).toBeNull();
    expect(document.querySelector("[data-run]").textContent).toContain(`${SESSIONS_PER_WEEK} of ${SESSIONS_PER_WEEK} sessions this week · more from Mon 12 Oct`);
    expect(ranBox().querySelector("[data-session-budget]").textContent).toBe(`${SESSIONS_PER_WEEK} of ${SESSIONS_PER_WEEK} this week · more from Mon 12 Oct`);
    // Plan changes keep their own budget.
    expect(tab("Sent").querySelector('[data-section="changes"]').textContent).toContain("3 of 10 changes this week");
  });

  it("no way to run one without the parent's handler or the programme; never on your own training", () => {
    render(<TrainerClientView client={client} view={ranView()}/>);
    expect(document.querySelector("[data-run]")).toBeNull();
    expect(ranBox().querySelectorAll("[data-ran]").length).toBe(5);
    cleanup();
    const v = ranView();
    delete v.plan.programme;
    render(<TrainerClientView client={client} view={v} onRunSession={vi.fn()}/>);
    expect(document.querySelector("[data-run]")).toBeNull();
    cleanup();
    render(<TrainerClientView self client={{ name: "Coach Kim" }} view={ranView()} onRunSession={vi.fn()}/>);
    expect(document.querySelector('[data-section="coach"]')).toBeNull();
    expect(document.querySelector("[data-run]")).toBeNull();
  });

  it("nothing sent yet says so, and the count starts at none", () => {
    render(<TrainerClientView client={client} view={planView()} onRunSession={vi.fn()}/>);
    expect(ranBox().querySelector("[data-session-budget]").textContent).toBe(`0 of ${SESSIONS_PER_WEEK} this week`);
    expect(ranBox().textContent).toContain("None sent yet.");
  });

  it("with changes off: the sessions you ran, without the plan; one on their phone waits for them to decide", () => {
    const off = rows.map((r) => ({ ...r, editsLive: false }));
    const v = projectForTrainer(planData(), { todayIso: today, edits: { rows: off, used: 3, freeAt: null, sessions: { used: 2, freeAt: null } }, status: "off" });
    expect(v).not.toHaveProperty("plan");
    render(<TrainerClientView client={client} view={v} onChange={fakeRoute()} onRunSession={vi.fn()}/>);
    // Nothing of the plan: no lifts, no changes, nothing to run.
    expect(document.querySelector('[data-section="plan"]')).toBeNull();
    expect(tab("Sent").querySelector('[data-section="changes"]')).toBeNull();
    expect(ranBox().closest('[data-section="ran"]')).toBeTruthy();
    expect(document.querySelector("[data-run]")).toBeNull();
    expect(ranBox().querySelector("[data-session-budget]").textContent).toBe(`2 of ${SESSIONS_PER_WEEK} this week`);
    expect(ranRowEl("seen.00").textContent).toBe("Strength B, today · 3 setsOn Sam's phone · it waits for Sam to decide");
    expect(ranRowEl("w.00").textContent).toBe("Strength A, today · 26 setsStopped before it arrived");
    expect(within(ranBox()).queryByRole("button", { name: "Withdraw" })).toBeNull();
    expect(document.body.textContent).toContain(leadLine("off", "Sam"));
    cleanup();
    // None sent and nothing on this device: no section at all.
    render(<TrainerClientView client={client} view={projectForTrainer(planData(), { todayIso: today, edits: { rows: [] }, status: "off" })} onRunSession={vi.fn()}/>);
    expect(document.querySelector('[data-section="ran"]')).toBeNull();
  });

  describe("a session run on this device and not sent yet", () => {
    const REF = "hwg_pane_sam";
    afterEach(() => localStorage.clear());
    /** Plant a Strength B draft with two squat sets as this device's coached draft for `ref`. */
    const plant = (ref = REF, letter = "B") => {
      const draft = newDraftLog({ profileName: null, session: `strength-${letter.toLowerCase()}`, blockNumber: 1, readiness: "normal" });
      for (let i = 0; i < 2; i++) {
        logSet(draft, { blockId: "b1", blockType: "main", exerciseName: "Barbell Back Squat", muscle: "Quads", swapped: false, fromPool: null,
          loadType: "barbell", bodyweight: null, weight: 100, reps: 5, rpe: 8, prescribed: { reps: 5, weight: 100, sets: 3 } });
      }
      CD.save(ref, { letter, name: "Sam", plan: null, draft, swaps: {}, sessionWeights: {}, sessionReps: {}, addedLoads: {}, readiness: "normal", readinessReason: null });
    };

    it("unsentDraft reads this client's entry of the coached draft, and nothing else", () => {
      plant("hwg_other", "C");
      expect(unsentDraft(REF)).toBeNull();
      plant();
      expect(unsentDraft(REF)).toEqual({ letter: "B", date: today, sets: 2 });
      expect(unsentDraft(null)).toBeNull();
      localStorage.setItem(COACH_DRAFT_KEY, "not json");
      expect(unsentDraft(REF)).toBeNull();
    });

    it("lists first as not sent, with its letter and day, and Continue opens it whatever letter is picked", () => {
      plant();
      const onRun = vi.fn();
      const route = fakeRoute();
      render(<TrainerClientView client={client} clientRef={REF} view={ranView()} onChange={route} onRunSession={onRun} unsent={unsentDraft(REF)}/>);
      const row = /** @type {HTMLElement} */ (ranBox().querySelector("[data-unsent]"));
      expect(row.textContent).toBe("Strength B, today · 2 setsNot sent yet · on this device");
      // First: before every sent one.
      const first = ranBox().querySelector("[data-ran]");
      expect(row.compareDocumentPosition(/** @type {Node} */ (first)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // The commit continues it; no other letter is offered.
      expect(screen.queryByRole("button", { name: /^Run Strength/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Different session" })).toBeNull();
      const cont = screen.getByRole("button", { name: "Continue" });
      expect(cont.closest("[data-summary]")).toBeTruthy();
      fireEvent.click(cont);
      expect(onRun).toHaveBeenCalledWith("B");
      expect(route).not.toHaveBeenCalled();
      expect(ranBox().textContent).not.toContain("None sent yet.");
    });

    it("Continue stays at the week's cap and with changes off, so it can still be sent or discarded", () => {
      plant();
      const onRun = vi.fn();
      render(<TrainerClientView client={client} clientRef={REF} view={ranView({ sessions: { used: SESSIONS_PER_WEEK, freeAt: null } })} onRunSession={onRun} unsent={unsentDraft(REF)}/>);
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(onRun).toHaveBeenCalledWith("B");
      cleanup();
      render(<TrainerClientView client={client} clientRef={REF} view={projectForTrainer(planData(), { todayIso: today, edits: { rows: [] }, status: "off" })} onRunSession={onRun} unsent={unsentDraft(REF)}/>);
      expect(ranBox().querySelector("[data-unsent]").textContent).toBe("Strength B, today · 2 setsNot sent yet · on this device");
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(onRun).toHaveBeenCalledTimes(2);
      cleanup();
      // Another client's draft is not this one's.
      render(<TrainerClientView client={client} clientRef="hwg_someone_else" view={ranView()} onRunSession={onRun} unsent={unsentDraft("hwg_someone_else")}/>);
      expect(ranBox().querySelector("[data-unsent]")).toBeNull();
      expect(screen.getByRole("button", { name: "Run Strength B with Sam" })).toBeTruthy();
      // Your own training never shows one.
      cleanup();
      render(<TrainerClientView self client={{ name: "Coach Kim" }} view={ranView()} onRunSession={onRun} unsent={unsentDraft(REF)}/>);
      expect(document.querySelector("[data-unsent]")).toBeNull();
    });
  });

  it("status words: when it will be kept, by the viewer's clock; past the five hours, at their next open; no name still reads", () => {
    const nowMs = new Date(2026, 9, 10, 11, 40).getTime();
    const at = (h, m) => new Date(2026, 9, 10, h, m).getTime();
    const seen = (deliveredMs, extra = {}) => ({ kind: "session", status: "seen", reason: null, delivered: new Date(deliveredMs).toISOString(), after: { letter: "A" }, ...extra });
    expect(sessionStatusText(seen(at(10, 0)), "Sam", nowMs)).toBe("On Sam's phone · kept at 15:00 unless they say otherwise");
    expect(sessionStatusText(seen(at(21, 30)), "Sam", nowMs)).toBe("On Sam's phone · kept at 02:30 tomorrow unless they say otherwise");
    expect(sessionStatusText(seen(at(10, 0) + 2 * 864e5), "Sam", nowMs)).toBe("On Sam's phone · kept at 15:00 Mon 12 Oct unless they say otherwise");
    expect(sessionStatusText(seen(nowMs - AUTO_KEEP_MS), "Sam", nowMs)).toBe("On Sam's phone · kept when Sam's app next opens");
    expect(sessionStatusText(seen(at(10, 0), { delivered: null }), "Sam", nowMs)).toBe("On Sam's phone · kept after five hours unless they say otherwise");
    expect(sessionStatusText({ status: "waiting" }, null)).toBe("Sent · waiting for their phone");
    expect(sessionStatusText({ status: "kept" }, null)).toBe("Kept");
    expect(sessionStatusText({ status: "discarded" }, null)).toBe("They didn't keep it");
    expect(sessionStatusText({ status: "superseded", after: { letter: "B" } }, null)).toBe("They logged Strength B themselves");
    expect(sessionStatusText({ status: "seen", reason: "stopped" }, null)).toBe("On their phone · it waits for them to decide");
    // The plan list's words hand a session to the same words.
    expect(trainerStatusText({ kind: "session", status: "auto_kept" }, "Sam")).toBe("Kept after five hours");
    // The line: the record's day, never the send's; a size of one.
    expect(sessionRunLine({ after: { letter: "C", date: "2026-10-06", sets: 1 } }, "2026-10-10")).toBe("Strength C, Tuesday 6 Oct · 1 set");
    expect(sessionRunLine({ after: { letter: "A", date: "2026-10-10", sets: 2 } }, "2026-10-11")).toBe("Strength A, yesterday · 2 sets");
  });
});

describe("TrainerClientView: a session a trainer logged", () => {
  it("reads Coached on its session row and its ledger rows, and never says who", () => {
    const hist = [0, 1].map((i) => {
      const date = ago(2 + i * 3);
      return { v: 2, id: `${date}T07:00:00.000Z`, date, readiness: "normal", session: "strength A", scheduledLetter: "A",
        ...(i === 0 ? { loggedBy: { by: "trainer", name: "Coach Kim", changeId: "hws_aaaaaaaaaaaaaaaaaaaaaaaaaa.00" } } : {}),
        blocks: [{ id: "main", type: "main", exercises: [squat(100)] }] };
    }).reverse();
    render(<TrainerClientView client={client} view={view(hist)}/>);
    const rowsOf = [...document.querySelectorAll("[data-session]")];
    expect(rowsOf.map((r) => !!r.querySelector("[data-coached]"))).toEqual([true, false]);
    expect(rowsOf[0].querySelector("[data-coached]").textContent).toBe("Coached");
    const ledger = /** @type {HTMLElement} */ (tab("Lifts").querySelector('[data-ledger="Barbell Back Squat"]'));
    expect([...ledger.querySelectorAll("[data-ledger-narrow] [data-ledger-row]")].map((r) => r.querySelector("[data-ledger-mark]")?.textContent ?? null)).toEqual(["Coached", null]);
    expect([...ledger.querySelectorAll("[data-ledger-wide] tbody[data-ledger-row]")].map((r) => r.querySelector("[data-ledger-mark]")?.textContent ?? null)).toEqual(["Coached", null]);
    expect(document.body.textContent).not.toContain("Coach Kim");
  });
});

// ── The ledger ──────────────────────────────────────────────────────────────

const SQUAT = "Barbell Back Squat";
const ledgerEl = (lift = SQUAT) => /** @type {HTMLElement} */ (tab("Lifts").querySelector(`[data-ledger="${lift}"]`));
const narrowRows = () => [...ledgerEl().querySelectorAll("[data-ledger-narrow] [data-ledger-row]")];
const wideRows = () => [...ledgerEl().querySelectorAll("[data-ledger-wide] tbody[data-ledger-row]")];

describe("TrainerClientView: the ledger", () => {
  it("sits under the bests, for a read-only grant too: a compact row per session under 640, a table from 640", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    const l = ledgerEl();
    const detail = /** @type {HTMLElement} */ (l.closest("[data-lift-detail]"));
    expect(detail.hidden).toBe(false);
    const best = within(/** @type {HTMLElement} */ (detail)).getByText(/^Best in 12 months/);
    expect(best.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The tiers pick one: the compact rows hide from 640, the table under it.
    expect(l.querySelector("[data-ledger-narrow]")?.className).toBe("forge-wide-n-only");
    expect(l.querySelector("[data-ledger-wide]")?.className).toBe("forge-wide-mw-only");
    const css = readFileSync(resolve(root, "app/globals.css"), "utf8");
    // Every rule of a top-level media block, up to its closing brace at column 0.
    const block = (head) => css.split(`${head} {\n`).slice(1).map((b) => b.split("\n}\n")[0]).join("\n");
    expect(block("@media (max-width: 639.98px)")).toContain(".forge-wide-mw-only { display: none; }");
    expect(block("@media (min-width: 640px)")).toContain(".forge-wide-n-only { display: none; }");
    // Compact: date · best set · session volume, newest first, ten to a page.
    expect(narrowRows()).toHaveLength(10);
    expect(narrowRows()[0].querySelector("button")?.textContent).toBe(`${isoDayMonthOf(ago(1))} · 100 × 5 · 1500 kg`);
    // Table: date, reps, kg and volume; one row per session under Top sets.
    const heads = [...l.querySelectorAll("[data-ledger-wide] thead th")].map((th) => th.textContent);
    expect(heads).toEqual(["Date", "Reps", "kg", "Volume"]);
    expect(wideRows()).toHaveLength(10);
    expect(wideRows()[0].querySelectorAll("tr")).toHaveLength(1);
    expect(wideRows()[0].textContent).toBe(`${isoDayMonthOf(ago(1))}51001500 kg`);
  });

  it("toggles Top sets and All sets: every set, numbered and marked, and every compact row open", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    const group = within(ledgerEl()).getByRole("group", { name: `${SQUAT} ledger sets` });
    const topBtn = within(group).getByRole("button", { name: `Top sets for ${SQUAT}` });
    const allBtn = within(group).getByRole("button", { name: `All sets for ${SQUAT}` });
    expect(topBtn.getAttribute("aria-pressed")).toBe("true");
    expect(narrowRows().every((r) => r.querySelector("button")?.getAttribute("aria-expanded") === "false")).toBe(true);
    fireEvent.click(allBtn);
    expect(allBtn.getAttribute("aria-pressed")).toBe("true");
    expect(topBtn.getAttribute("aria-pressed")).toBe("false");
    const heads = [...ledgerEl().querySelectorAll("[data-ledger-wide] thead th")].map((th) => th.textContent);
    expect(heads).toEqual(["Date", "Set", "Reps", "kg", "Top set", "Volume"]);
    const trs = [...wideRows()[0].querySelectorAll("tr")];
    expect(trs).toHaveLength(3);
    expect(trs.map((tr) => [...tr.querySelectorAll("td")].slice(0, 4).map((td) => td.textContent))).toEqual([
      ["1", "5", "100", "Top"], ["2", "5", "100", ""], ["3", "5", "100", ""],
    ]);
    expect(narrowRows().every((r) => r.querySelector("button")?.getAttribute("aria-expanded") === "true")).toBe(true);
    expect([...narrowRows()[0].querySelectorAll("[data-ledger-set]")].map((s) => s.textContent))
      .toEqual(["Set 1 · 100 × 5 · Top", "Set 2 · 100 × 5", "Set 3 · 100 × 5"]);
    fireEvent.click(topBtn);
    expect(wideRows()[0].querySelectorAll("tr")).toHaveLength(1);
  });

  it("a compact row opens to its sets on tap, and closes again", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    const row = narrowRows()[1];
    const btn = /** @type {HTMLElement} */ (row.querySelector("button"));
    expect(row.querySelector("[data-ledger-sets]")).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(row.querySelectorAll("[data-ledger-set]")).toHaveLength(3);
    expect(narrowRows()[0].querySelector("[data-ledger-sets]")).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(row.querySelector("[data-ledger-sets]")).toBeNull();
  });

  it("pages by ten, and past 24 weeks lists the top-set tier, marked", () => {
    const v = view();
    render(<TrainerClientView client={client} view={v}/>);
    let more;
    while ((more = within(ledgerEl()).queryByText("Show earlier"))) fireEvent.click(more);
    expect(narrowRows()).toHaveLength(26);
    const last = narrowRows()[25];
    expect(last.getAttribute("data-tier")).toBe("top");
    expect(last.textContent).toContain(`${isoDayMonthOf(ago(200))} · 137.5 × 5 · top set only`);
    expect(ledgerEl().querySelector("[data-ledger-narrow] [data-ledger-older]")?.textContent).toBe(`Before ${isoDayMonthOf(v.window.from)}: top sets only.`);
    expect(ledgerEl().querySelector("[data-ledger-wide] [data-ledger-older]")?.textContent).toBe(`Before ${isoDayMonthOf(v.window.from)}: top sets only.`);
    expect(wideRows()[25].textContent).toContain("top set only");
    expect(ledgerEl().querySelector("[data-ledger-empty]")).toBeNull();
  });

  it("says when nothing was logged for the lift in 24 weeks, plainly, and still lists older top sets", () => {
    render(<TrainerClientView client={client} view={view([rec(200, { weight: 120 }), rec(230, { weight: 117.5 })])}/>);
    const empty = ledgerEl().querySelector("[data-ledger-empty]");
    expect(empty?.textContent).toBe("Nothing logged for this lift in the last 24 weeks.");
    expect(empty?.textContent).not.toContain("!");
    expect(narrowRows().map((r) => r.getAttribute("data-tier"))).toEqual(["top", "top"]);
  });

  it("shows a reps-only set as its reps: no kg derived from bodyweight or a planted load", () => {
    const hist = history();
    hist[0].blocks[0].exercises[0].sets = [8, 8].map((r) => ({ weight: null, reps: r, rpe: 8, loadType: "barbell", effectiveLoad: 83.7, est1rm: 105.6, volume: 669.6 }));
    render(<TrainerClientView client={client} view={view(hist, { bodyweight: { kg: 83.7 } })}/>);
    const btn = /** @type {HTMLElement} */ (narrowRows()[0].querySelector("button"));
    expect(btn.textContent).toBe(`${isoDayMonthOf(ago(1))} · 8 reps · 16 reps in all`);
    fireEvent.click(btn);
    expect([...narrowRows()[0].querySelectorAll("[data-ledger-set]")].map((s) => s.textContent)).toEqual(["Set 1 · 8 reps · Top", "Set 2 · 8 reps"]);
    expect([...wideRows()[0].querySelectorAll("td")].map((td) => td.textContent)).toEqual(["8", "–", "16 reps in all"]);
    expect(document.body.textContent).not.toContain("83.7");
  });

  it("names the trainer's change on the session they trained it at, where the plan carries it", () => {
    const v = planView();
    const at = new Date(2026, 9, 3, 12).getTime();
    v.plan.changes = [
      { id: "hws_x.0", set: "hws_x", kind: "weight", target: SQUAT, before: 97.5, after: 100, from: null, status: "trained_yours", reason: null, date: ago(1), at, warnings: [] },
      { id: "hws_x.1", set: "hws_x", kind: "reps", target: SQUAT, before: 6, after: 5, from: null, status: "trained_yours", reason: null, date: ago(1), at, warnings: [] },
    ];
    render(<TrainerClientView client={client} view={v}/>);
    const heads = [...ledgerEl().querySelectorAll("[data-ledger-wide] thead th")].map((th) => th.textContent);
    expect(heads).toEqual(["Date", "Prescribed", "Reps", "kg", "Volume", "Change"]);
    // Sent together: one line in the table; the reps change is the prescription.
    expect([...wideRows()[0].querySelectorAll("[data-ledger-change]")].map((c) => c.textContent)).toEqual([`You, ${isoDayMonthOf("2026-10-03")}`]);
    expect([...wideRows()[0].querySelectorAll("td")][0].textContent).toBe("5");
    expect(wideRows()[1].querySelector("[data-ledger-change]")).toBeNull();
    const btn = /** @type {HTMLElement} */ (narrowRows()[0].querySelector("button"));
    expect(btn.textContent).toContain("Your change");
    fireEvent.click(btn);
    expect([...narrowRows()[0].querySelectorAll("[data-ledger-change]")].map((c) => c.textContent)).toEqual([
      `Your change, 100 kg, sent ${isoDayMonthOf("2026-10-03")}`, `Your change, 5 reps, sent ${isoDayMonthOf("2026-10-03")}`,
    ]);
    expect(narrowRows()[0].textContent).toContain("Prescribed 5 reps");
  });

  it("prints a string prescription and a string reps change as they are, a number with 'reps'", () => {
    const v = planView();
    const at = new Date(2026, 9, 3, 12).getTime();
    v.plan.changes = [
      { id: "hws_y.0", set: "hws_y", kind: "reps", target: SQUAT, before: 6, after: "8/leg", from: null, status: "trained_yours", reason: null, date: ago(1), at, warnings: [] },
    ];
    render(<TrainerClientView client={client} view={v}/>);
    fireEvent.click(/** @type {HTMLElement} */ (narrowRows()[0].querySelector("button")));
    const text = narrowRows()[0].textContent;
    expect(text).toContain("Prescribed 8/leg");
    expect(text).not.toContain("8/leg reps");
    expect([...narrowRows()[0].querySelectorAll("[data-ledger-change]")].map((c) => c.textContent))
      .toEqual([`Your change, 8/leg, sent ${isoDayMonthOf("2026-10-03")}`]);
    expect([...wideRows()[0].querySelectorAll("td")][0].textContent).toBe("8/leg");
  });

  it("names every Show earlier, Top sets and All sets by its lift, so no two buttons share a name", () => {
    const BENCH = "Barbell Bench Press";
    const hist = history();
    for (const r of hist) {
      r.blocks[0].exercises.push({ ...squat(80), name: BENCH, muscle: "Chest" });
    }
    render(<TrainerClientView client={client} view={view(hist)}/>);
    // Every such button a screen reader can reach, across the lifts and tabs.
    const reachable = () => screen.getAllByRole("button").filter((b) => /^(Show earlier|Top sets|All sets)$/.test(b.textContent ?? ""))
      .map((b) => b.getAttribute("aria-label"));
    const named = [];
    for (const lift of [SQUAT, BENCH]) {
      fireEvent.click(/** @type {HTMLElement} */ (tab("Lifts").querySelector(`[data-lift="${lift}"] > button`)));
      const l = within(ledgerEl(lift));
      expect(l.getByRole("button", { name: `Top sets for ${lift}` }).textContent).toBe("Top sets");
      expect(l.getByRole("button", { name: `All sets for ${lift}` }).textContent).toBe("All sets");
      expect(l.getByRole("button", { name: `Show earlier ${lift} sessions` }).textContent).toBe("Show earlier");
      named.push(...reachable());
    }
    const sessions = within(/** @type {HTMLElement} */ (tab("Sessions").querySelector('[data-section="sessions"]')));
    expect(sessions.getByRole("button", { name: "Show earlier sessions" }).textContent).toBe("Show earlier");
    named.push(...reachable());
    expect(named).toHaveLength(7);
    expect(named.every(Boolean)).toBe(true);
    expect(new Set(named).size).toBe(named.length);
  });
});

// ── The CSV download ────────────────────────────────────────────────────────

describe("TrainerClientView: Download CSV", () => {
  const CSV = "\uFEFF# Heatwayve export for Sam\r\ndate,session\r\n";
  const csvResponse = (headers = { "Content-Disposition": `attachment; filename="heatwayve-sam-${today}.csv"` }) =>
    new Response(CSV, { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8", ...headers } });
  // The parent's side (components/TrainerView.jsx): the pane's body, POSTed as JSON through its fetch.
  const parentExport = (f) => (body) => f("/api/trainer/export", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  /** @type {{ href: string, download: string, inDoc: boolean }[]} */
  let clicks;
  let created, revoked;
  // URL's statics as they were, so the stubs never leak past this block.
  const URL_STATICS = /** @type {const} */ (["createObjectURL", "revokeObjectURL"]);
  const urlBefore = URL_STATICS.map((k) => Object.getOwnPropertyDescriptor(URL, k));
  const setup = () => {
    clicks = [];
    created = vi.fn(() => "blob:https://heatwayve.app/0f1e2d");
    revoked = vi.fn();
    for (const [k, f] of [["createObjectURL", created], ["revokeObjectURL", revoked]]) {
      Object.defineProperty(URL, k, { value: f, writable: true, configurable: true });
    }
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      clicks.push({ href: this.href, download: this.download, inDoc: document.body.contains(this) });
    });
    // Local noon of the file's today: the pane dates the body and the fallback name at click time.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date(`${today}T12:00:00`));
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    URL_STATICS.forEach((k, i) => {
      const d = urlBefore[i];
      if (d) Object.defineProperty(URL, k, d);
      else Reflect.deleteProperty(URL, k);
    });
  });
  // A client's export sits in the Sharing sheet; your own is a link on the page.
  const download = async () => {
    if (!screen.queryByRole("button", { name: "Download CSV" })) sharing();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download CSV" })); });
  };
  const status = () => /** @type {HTMLElement} */ (document.querySelector("[data-export] [role=status]")).textContent;

  it("POSTs the ref and today in a JSON body, saves the file by the route's name, then revokes the URL; no ref in any URL", async () => {
    setup();
    const fetchMock = vi.fn(async () => csvResponse());
    render(<TrainerClientView client={client} view={view()} clientRef="hwg_ab/c" onExport={parentExport(fetchMock)}/>);
    await download();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/trainer/export");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ ref: "hwg_ab/c", today: todayLocalIso() });
    expect(created).toHaveBeenCalledTimes(1);
    const blob = created.mock.calls[0][0];
    expect(new Uint8Array(await blob.arrayBuffer()).slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(clicks).toEqual([{ href: "blob:https://heatwayve.app/0f1e2d", download: `heatwayve-sam-${today}.csv`, inDoc: true }]);
    // The temporary anchor is gone; the URL is revoked once the save has started.
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revoked).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoked).toHaveBeenCalledWith("blob:https://heatwayve.app/0f1e2d");
    for (const u of [url, ...clicks.map((c) => c.href), ...revoked.mock.calls.map((c) => c[0])]) expect(u).not.toContain("hwg_");
    expect(document.querySelector('a[href*="hwg_"]')).toBeNull();
    expect(status()).toBe("");
  });

  it("without a usable name from the route, names it heatwayve-<name>-<date>.csv, never by the ref", async () => {
    setup();
    for (const [c, headers, want] of [
      [client, {}, `heatwayve-sam-${today}.csv`],
      [client, { "Content-Disposition": 'attachment; filename="../../etc.csv"' }, `heatwayve-sam-${today}.csv`],
      [{ name: null }, {}, `heatwayve-client-${today}.csv`],
      [{ name: "名前" }, {}, `heatwayve-client-${today}.csv`],
    ]) {
      clicks.length = 0;
      render(<TrainerClientView client={c} view={view()} clientRef="hwg_abc" onExport={parentExport(vi.fn(async () => csvResponse(headers)))}/>);
      await download();
      expect(clicks.map((k) => k.download)).toEqual([want]);
      cleanup();
    }
  });

  it("a refusal or a network failure says so in the pane's words, never the server's, and saves nothing", async () => {
    setup();
    for (const onExport of [
      parentExport(vi.fn(async () => Response.json({ error: SERVER_WORDS }, { status: 429 }))),
      parentExport(vi.fn(async () => Response.json({ error: SERVER_WORDS }, { status: 404 }))),
      parentExport(vi.fn(async () => { throw new TypeError("Failed to fetch"); })),
      vi.fn(async () => null),
    ]) {
      render(<TrainerClientView client={client} view={view()} clientRef="hwg_abc" onExport={onExport}/>);
      await download();
      expect(status()).toBe("Couldn't download just now.");
      expect(document.body.textContent).not.toContain(SERVER_WORDS);
      expect(document.body.textContent).not.toContain("Failed to fetch");
      cleanup();
    }
    expect(clicks).toEqual([]);
    expect(created).not.toHaveBeenCalled();
  });

  it("your own training downloads too, as 'me'; nothing to download without a ref or without the parent's export", async () => {
    setup();
    const fetchMock = vi.fn(async () => csvResponse({ "Content-Disposition": `attachment; filename="heatwayve-kim-${today}.csv"` }));
    render(<TrainerClientView client={{ name: "Kim" }} view={view()} self onExport={parentExport(fetchMock)}/>);
    await download();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ref: "me", today: todayLocalIso() });
    expect(clicks.map((k) => k.download)).toEqual([`heatwayve-kim-${today}.csv`]);
    cleanup();
    render(<TrainerClientView client={client} view={view()} onExport={parentExport(fetchMock)}/>);
    sharing();
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
    cleanup();
    render(<TrainerClientView client={client} view={view()} clientRef="hwg_abc"/>);
    sharing();
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Download CSV" })).toBeNull();
  });
});

// ── Closing the sheets ──────────────────────────────────────────────────────

describe("TrainerClientView: every sheet closes from its foot control, Escape and the scrim", () => {
  const CLOSERS = [
    ["its control", (d, label) => fireEvent.click(within(d).getByRole("button", { name: label }))],
    ["Escape", (d) => fireEvent.keyDown(d, { key: "Escape" })],
    ["the scrim", (d) => fireEvent.click(d.parentElement)],
  ];

  it.each(CLOSERS)("stop sharing: Keep, from %s, stops nothing", (_, close) => {
    const onRemove = vi.fn(async () => true);
    render(<TrainerClientView client={client} view={view()} onRemove={onRemove}/>);
    fireEvent.click(within(sharing()).getByText("Stop seeing Sam's training"));
    close(screen.getByRole("dialog", { name: "Stop seeing Sam's training?" }), "Keep");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it.each(CLOSERS)("sharing: Done, from %s, stops nothing", (_, close) => {
    const onRemove = vi.fn(async () => true);
    render(<TrainerClientView client={client} view={view()} onRemove={onRemove}/>);
    close(sharing(), "Done");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it.each(CLOSERS)("a lift: Cancel, from %s, drafts nothing", (_, close) => {
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()}/>);
    openLift("Barbell Back Squat");
    tap("More weight");
    close(screen.getByRole("dialog", { name: "Barbell Back Squat" }), "Cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector('[data-plan-lift="Barbell Back Squat"]').textContent).not.toContain("not sent");
  });

  it.each(CLOSERS)("the review: Keep editing, from %s, sends nothing and keeps the draft", async (_, close) => {
    const route = fakeRoute();
    render(<TrainerClientView client={client} view={planView()} onChange={route}/>);
    openLift("Barbell Back Squat");
    tap("More weight"); tap("More weight");
    tap("Add to changes");
    await review();
    close(screen.getByRole("dialog", { name: "Change Sam's plan?" }), "Keep editing");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(route.mock.calls.every(([b]) => b.dryRun === true)).toBe(true);
    expect(document.querySelector('[data-plan-lift="Barbell Back Squat"]').textContent).toContain("new 105, not sent");
  });
});

// ── The house buttons ───────────────────────────────────────────────────────

/** The controls in `el` with a press visual: a sheet's take none (app/globals.css). */
const pressIn = (el) => [...el.querySelectorAll(".forge-press, .forge-tint, .forge-lift")].map((b) => b.textContent);
/** The open dialog, which is a bottom sheet. */
const sheetEl = () => {
  const d = dialog();
  expect(d.classList.contains("forge-sheet-ground")).toBe(true);
  return d;
};
/** Height, size, weight and ink: what tells the house buttons apart. */
const size = (b) => [b.style.height, b.style.fontSize, b.style.fontWeight, b.style.color];
const QUIET = ["46px", "14px", "500", "var(--ink)"];
const COMMIT = ["56px", "17px", "500", "var(--commit-ink)"];
/** A glyph's markup, to find it in a control. */
function glyphHtml(props) {
  const { container, unmount } = render(<Glyph {...props}/>);
  const html = container.innerHTML;
  unmount();
  return html;
}

describe("TrainerClientView: the house buttons", () => {
  it("no control inside a trainer bottom sheet carries a press class", async () => {
    render(<TrainerClientView client={client} view={view()} clientRef="hwg_abc" onExport={vi.fn(async () => null)} onRemove={vi.fn(async () => true)}/>);
    sharing();
    expect(within(sheetEl()).getByRole("button", { name: "Download CSV" })).toBeTruthy();
    expect(pressIn(sheetEl())).toEqual([]);
    fireEvent.click(within(sheetEl()).getByText("Stop seeing Sam's training"));
    expect(within(sheetEl()).getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(pressIn(sheetEl())).toEqual([]);
    cleanup();

    // The lift sheet with its main-lift options and pace chips, then the review in each phase.
    for (const [phase, route, action] of [
      ["ready", fakeRoute(), "Send to Sam"],
      ["stale", fakeRoute(planData({ weights: { "Barbell Back Squat": 103.75 } })), "Refresh"],
      ["face", vi.fn(async () => ({ status: 403, body: { needsFaceId: true } })), "Confirm it's you"],
      ["error", vi.fn(async () => ({ status: 500, body: {} })), "Check again"],
    ]) {
      render(<TrainerClientView client={client} view={planView()} onChange={route}/>);
      openLift("Barbell Back Squat");
      expect(within(sheetEl()).getAllByRole("radio").length, phase).toBeGreaterThan(1);
      expect(within(within(sheetEl()).getByRole("group", { name: "Pace" })).getAllByRole("button"), phase).toHaveLength(4);
      expect(pressIn(sheetEl()), phase).toEqual([]);
      tap("More weight"); tap("Add to changes");
      await review();
      expect(within(sheetEl()).getByRole("button", { name: action }), phase).toBeTruthy();
      expect(pressIn(sheetEl()), phase).toEqual([]);
      cleanup();
    }

    const v = planView();
    v.plan.lifts.find((l) => l.name === "Hex Bar Deadlift").bounds.max = null;
    render(<TrainerClientView client={client} view={v} onChange={fakeRoute()}/>);
    openLift("Hex Bar Deadlift");
    const input = within(sheetEl()).getByLabelText("Weight in kg");
    fireEvent.change(input, { target: { value: "300" } });
    fireEvent.blur(input);
    tap("Add to changes");
    await review();
    expect(within(sheetEl()).getByRole("button", { name: "Leave those out" })).toBeTruthy();
    expect(pressIn(sheetEl())).toEqual([]);
  });

  it("the page's chips, session letters and Withdraw press; a chip on is raised on the surface, a chip off is a hairline", () => {
    const at = Date.now();
    const v = planView(planData(), { rows: [ranRow("w.00", "A", today, at)] });
    const ch = (id, target) => ({ id, set: "s1", kind: "weight", target, before: 60, after: 62.5, from: null, status: "waiting", reason: null, date: null, at, warnings: [] });
    v.plan.changes = [...v.plan.changes, ch("s1.0", "Barbell Back Squat"), ch("s1.1", "Barbell Bench Press")];
    render(<TrainerClientView client={client} view={v} onChange={fakeRoute()} onRunSession={vi.fn()}/>);
    const PRESS = "forge-press forge-tint";
    const changes = /** @type {HTMLElement} */ (tab("Sent").querySelector('[data-section="changes"]'));
    const all = within(changes).getByRole("button", { name: "Withdraw all" });
    const withdraws = [all, ...within(changes).getAllByRole("button", { name: "Withdraw" }), within(ranBox()).getByRole("button", { name: "Withdraw" })];
    expect(withdraws.map((b) => b.className)).toEqual([PRESS, PRESS, PRESS, PRESS]);
    expect([all.style.minHeight, all.style.borderRadius, all.style.fontSize, all.style.fontWeight, all.style.color]).toEqual(["44px", "8px", "13px", "400", "var(--ink-2)"]);
    fireEvent.click(/** @type {HTMLElement} */ (tab("Lifts").querySelector(`[data-lift="${SQUAT}"] > button`)));
    const [top, every] = within(within(ledgerEl()).getByRole("group", { name: `${SQUAT} ledger sets` })).getAllByRole("button");
    expect([top.className, every.className]).toEqual([PRESS, PRESS]);

    const chip = (b) => [b.style.background, b.style.boxShadow, b.style.fontWeight, b.style.color, b.style.minHeight, b.style.borderRadius];
    expect(chip(top)).toEqual(["var(--surface)", "var(--elev)", "500", "var(--ink)", "44px", "8px"]);
    expect(top.style.borderColor).toBe("transparent");
    expect(chip(every)).toEqual(["transparent", "none", "400", "var(--ink-2)", "44px", "8px"]);
    // The session letters live in a sheet: chips without press, 44 tall.
    fireEvent.click(screen.getByRole("button", { name: "Different session" }));
    const letters = within(screen.getByRole("dialog", { name: "A different session" })).getAllByRole("radio");
    expect(letters.map((r) => r.className)).toEqual(["", "", ""]);
    const picked = letters.filter((r) => r.getAttribute("aria-checked") === "true");
    expect(picked.map(chip)).toEqual([[...chip(top).slice(0, 4), "44px", "8px"]]);
  });

  it("commits are 56 at 17/500, Run and Continue whatever their state; quiet buttons 46 at 14/500 in ink", async () => {
    render(<TrainerClientView client={client} view={planView(planData(), { sessions: { used: SESSIONS_PER_WEEK, freeAt: null } })}
      onChange={fakeRoute()} onRunSession={vi.fn()} onRemove={vi.fn(async () => true)}/>);
    const run = screen.getByRole("button", { name: "Run Strength B with Sam" });
    expect(run.disabled).toBe(true);
    expect(size(run)).toEqual(COMMIT);
    expect(size(within(sharing()).getByRole("button", { name: "Stop seeing Sam's training" }))).toEqual(QUIET);
    fireEvent.click(within(sheetEl()).getByText("Stop seeing Sam's training"));
    expect(size(within(sheetEl()).getByRole("button", { name: "Stop" }))).toEqual(COMMIT);
    tap("Keep");
    openLift("Barbell Back Squat");
    expect(size(within(sheetEl()).getByRole("button", { name: "Add to changes" }))).toEqual(QUIET);
    const cancel = within(sheetEl()).getByRole("button", { name: "Cancel" });
    expect([cancel.style.fontSize, cancel.style.color]).toEqual(["13px", "var(--ink-2)"]);
    tap("More weight"); tap("Add to changes");
    expect(size(within(/** @type {HTMLElement} */ (tab("Plan").querySelector("[data-tray]"))).getByRole("button", { name: /Review/ }))).toEqual(QUIET);
    await review();
    expect(size(within(sheetEl()).getByRole("button", { name: "Send to Sam" }))).toEqual(COMMIT);
    cleanup();
    render(<TrainerClientView client={client} view={planView()} onRunSession={vi.fn()} unsent={{ letter: "B", date: today, sets: 2 }}/>);
    expect(size(screen.getByRole("button", { name: "Continue" }))).toEqual(COMMIT);
    cleanup();
    render(<TrainerClientView client={client} view={view()}/>);
    expect(size(within(/** @type {HTMLElement} */ (tab("Sessions").querySelector('[data-section="sessions"]'))).getByRole("button", { name: "Show earlier sessions" }))).toEqual(QUIET);
  });

  it("an off button keeps its ink and dims to 0.6, as a busy commit does: Run at the cap, Review with no sends left", () => {
    const tray = () => /** @type {HTMLButtonElement} */ (tab("Plan").querySelector("[data-tray] button"));
    const run = () => /** @type {HTMLButtonElement} */ (screen.getByRole("button", { name: "Run Strength B with Sam" }));
    const look = (b) => [b.disabled, b.style.color, b.style.opacity];
    const draft = () => { openLift("Barbell Back Squat"); tap("More weight"); tap("Add to changes"); };
    render(<TrainerClientView client={client} view={planView(planData(), { sessions: { used: SESSIONS_PER_WEEK, freeAt: null } })}
      onChange={fakeRoute()} onRunSession={vi.fn()}/>);
    expect(look(run())).toEqual([true, "var(--commit-ink)", "0.6"]);
    expect(tray()).toBeNull();
    draft();
    expect(look(tray())).toEqual([false, "var(--ink)", "1"]);
    cleanup();
    render(<TrainerClientView client={client} view={planView(planData(), { used: 10 })} onChange={fakeRoute()} onRunSession={vi.fn()}/>);
    expect(look(run())).toEqual([false, "var(--commit-ink)", "1"]);
    draft();
    expect(tray().textContent).toBe("1 change · Review");
    expect(look(tray())).toEqual([true, "var(--ink)", "0.6"]);
  });

  it("plan status punctuation: a sentence ends with a full stop; a data line joins with a middle dot and takes none", () => {
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()} onRunSession={vi.fn()}/>);
    openLift("Barbell Back Squat"); tap("More weight"); tap("Add to changes");
    const status = () => /** @type {HTMLElement} */ (tab("Plan").querySelector('[role="status"]')).textContent;
    expect(status()).toBe("1 change to review");
    fireEvent.click(within(tab("Plan")).getByRole("button", { name: "Clear" }));
    expect(status()).toBe("Cleared.");
    expect(trainerStatusText({ status: "trained_yours", date: "2026-10-12" }, "Sam")).toBe(`Done at your number · ${isoDayMonthOf("2026-10-12")}`);
    expect(trainerStatusText({ status: "trained_yours", date: null, cooked: true }, "Sam")).toBe("Done at your number · cooked day");
  });

  it("validator warnings read in ink2; under minimum keeps the steel, on its flag and in the review", async () => {
    const v = planView();
    v.plan.changes = [{ id: "s1.1", set: "s1", kind: "reps", target: "Barbell Bench Press", before: 5, after: 8, from: null, status: "in_force", reason: null, date: null, at: Date.now(), warnings: ["off_programme_reps"] }];
    // The validator never raises under_mev today (K4 comes with S2), so this route adds one.
    const base = fakeRoute();
    const route = vi.fn(async (body) => {
      const r = await base(body);
      for (const op of r.body.preview?.ops || []) op.warnings.push("under_mev");
      return r;
    });
    render(<TrainerClientView client={client} view={v} onChange={route}/>);
    expect(screen.getByText("Outside the programme's usual reps for this lift.").style.color).toBe("var(--ink-2)");
    expect(/** @type {HTMLElement} */ (document.querySelector('[data-section="under"] span')).style.color).toBe("var(--under)");
    openLift("Barbell Back Squat");
    const input = within(dialog()).getByLabelText("Weight in kg");
    fireEvent.change(input, { target: { value: "65" } });
    fireEvent.blur(input);
    expect(within(dialog()).getByText("More than 15% under their last top set.").style.color).toBe("var(--ink-2)");
    // The review is where it's read before the send.
    tap("Add to changes");
    await review();
    expect(within(dialog()).getByText("More than 15% under their last top set.").style.color).toBe("var(--ink-2)");
    expect(within(dialog()).getByText("Some muscles would sit under minimum.").style.color).toBe("var(--under)");
  });

  it("plan rows are house rows: the arrow at the right, Main lift as a Tag", () => {
    render(<TrainerClientView client={client} view={planView()}/>);
    const row = /** @type {HTMLElement} */ (tab("Plan").querySelector('[data-plan-lift="Barbell Back Squat"]'));
    expect(row.textContent).toBe("Barbell Back SquatMain liftlast 100 × 5 · next 102.5 × 5");
    expect(row.lastElementChild?.outerHTML).toBe(glyphHtml({ name: "arrowRight", size: 13, color: "var(--ink-3)" }));
    const tag = within(row).getByText("Main lift");
    const mark = /** @type {HTMLElement} */ (tag.firstElementChild);
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect([mark.style.width, mark.style.height]).toEqual(["16px", "4px"]);
    expect([tag.style.fontSize, tag.style.fontWeight]).toEqual(["12px", "500"]);
  });

  it("Download CSV is a house link: 13 px in ink2 with the arrow, never underlined", () => {
    render(<TrainerClientView client={client} view={view()} clientRef="hwg_abc" onExport={vi.fn(async () => null)}/>);
    const btn = within(sharing()).getByRole("button", { name: "Download CSV" });
    expect([btn.style.fontSize, btn.style.color, btn.style.textDecoration]).toEqual(["13px", "var(--ink-2)", ""]);
    expect(btn.lastElementChild?.outerHTML).toBe(glyphHtml({ name: "arrowRight", size: 11 }));
  });

  it("an assisted lift's limits say kg of help, in its sheet and its refusals; a loaded lift keeps its words", async () => {
    const AP = "Assisted Pull-Up";
    const data = planData({
      weights: { "Barbell Back Squat": 102.5, [AP]: 18.75 },
      programmeBlock: { number: 1, config: { "bss1-B": EXERCISE_POOLS["bss1-B"].pool.find((p) => p.name === AP) } },
    });
    const sets = [1, 2, 3].map(() => ({ weight: 20, reps: 8, rpe: 7, rir: 3, loadType: "assisted_bodyweight", bodyweightUsed: 80, effectiveLoad: 60 }));
    data.history.push({ v: 2, id: `${ago(2)}T09:00:00.000Z`, date: ago(2), readiness: "normal", session: "strength B", scheduledLetter: "B",
      blocks: [{ id: "acc", type: "accessory", exercises: [{ name: AP, muscle: "Lats", loadType: "assisted_bodyweight", sets }] }] });
    data.history.sort((a, b) => a.date.localeCompare(b.date));
    const v = planView(data);
    const bounds = v.plan.lifts.find((l) => l.name === AP).bounds;
    expect(bounds).toMatchObject({ min: 17.5, max: 100 });
    // Less help is the harder way: the step limits name the least help.
    expect(refusalText("per_change", { bounds, assisted: true })).toBe("Not below 17.5 kg of help in one change from their last top set.");
    expect(refusalText("per_week", { bounds, assisted: true })).toBe("Not below 17.5 kg of help this week.");
    expect(refusalText("per_week", { assisted: true })).toBe("Up to 15% less help a week than their top set of a week ago, or one step when that set can't be shown here.");
    expect(refusalText("per_change", { assisted: true })).toBe("Too big a step from their last top set.");
    expect(refusalText("no_history", { bounds: { max: 100 }, assisted: true })).toBe("Not lifted yet. Up to 100 kg of help for a first weight.");
    expect(noHistoryText(0, true)).toBe("Not lifted yet. Their app sets the first weight.");
    // Loaded: today's words.
    expect(refusalText("per_change", { bounds: { min: 65, max: 110 } })).toBe("Up to 110 kg in one change from their last top set.");
    expect(refusalText("per_week", { bounds: { min: 65, max: 110 } })).toBe("Up to 110 kg this week.");
    expect(noHistoryText(100)).toBe("Not lifted yet. Up to 100 kg for a first weight.");

    // The route refuses the step: the review names it in kg of help.
    const route = vi.fn(async () => ({ status: 422, body: { refusals: [{ i: 0, code: "per_change" }], error: SERVER_WORDS } }));
    render(<TrainerClientView client={client} view={v} onChange={route}/>);
    openLift(AP);
    expect(dialog().querySelector("[data-range]").textContent).toBe("17.5 to 100 kg of help");
    tap("Less assistance");
    tap("Add to changes");
    await review();
    expect(route.mock.calls[0][0].set.ops).toEqual([{ kind: "weight", lift: AP, kg: 17.5, from: null }]);
    expect(dialog().querySelector('[data-op="0"] [data-refused]')?.textContent).toBe("Not below 17.5 kg of help in one change from their last top set.");
    expect(document.body.textContent).not.toContain(SERVER_WORDS);
    cleanup();
    render(<TrainerClientView client={client} view={v}/>);
    openLift("Barbell Back Squat");
    expect(dialog().querySelector("[data-range]").textContent).toBe("65 to 110 kg");
    expect(dialog().textContent).not.toContain("of help");
  });
});

describe("TrainerClientView: the summary", () => {
  const SIGNAL = { lastTrainedDaysAgo: 1, weekDone: 2, weekPlanned: 3, rhythmPct: 86, paused: false };
  const kicker = () => /** @type {HTMLElement} */ (document.querySelector("[data-kicker]"));

  it("the kicker reads the roster signal in place of Shared with you, numerals in the measured face; paused says so; no strip below", () => {
    render(<TrainerClientView client={client} view={view()} signal={SIGNAL}/>);
    expect(kicker().textContent).toBe("2 of 3 this week · last trained yesterday");
    expect([...kicker().querySelectorAll("span")].map((n) => [n.textContent, n.style.fontFamily])).toEqual(["2", "3"].map((d) => [d, T.measured]));
    expect(document.querySelector("[data-glance]")).toBeNull();
    expect(document.body.textContent).not.toContain("Shared with you");
    expect(document.body.textContent).not.toContain("rhythm 86%");
    cleanup();
    render(<TrainerClientView client={client} view={view()} signal={{ ...SIGNAL, paused: true, lastTrainedDaysAgo: 9 }}/>);
    expect(kicker().textContent).toBe("Paused · last trained 9 days ago");
    cleanup();
    render(<TrainerClientView client={client} view={view()}/>);
    expect(kicker().textContent).toBe("Shared with you");
    expect(document.querySelectorAll("[data-summary-rhythm] li")).toHaveLength(8);
  });

  it("glanceParts and kickerText: today, never, and a week with no plan", () => {
    expect(glanceParts(null)).toEqual([]);
    expect(kickerText(null)).toBeNull();
    expect(glanceParts({ ...SIGNAL, lastTrainedDaysAgo: 0 })).toEqual(["2 of 3 this week", "trained today"]);
    expect(kickerText({ ...SIGNAL, lastTrainedDaysAgo: null, weekPlanned: 0, rhythmPct: null })).toBe("No sessions in the last year");
  });

  it("Run sits right under the name and the eight cells, ahead of anything else in the summary", () => {
    const at = Date.now();
    const v = planView(planData());
    v.plan.changes = [...v.plan.changes, { id: "s1.0", set: "s1", kind: "weight", target: "Barbell Back Squat", before: 100, after: 102.5, from: null, status: "waiting", reason: null, date: null, at, warnings: [] }];
    render(<TrainerClientView client={client} view={v} signal={SIGNAL} onRunSession={vi.fn()}/>);
    const cells = /** @type {HTMLElement} */ (document.querySelector("[data-summary-rhythm]"));
    expect(cells.nextElementSibling?.hasAttribute("data-run")).toBe(true);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.compareDocumentPosition(cells) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("no lifts table in the summary: each main lift, its spark and e1RM live on Lifts alone", () => {
    render(<TrainerClientView client={client} view={view()}/>);
    expect(document.querySelector("[data-summary-lifts], [data-summary-lift]")).toBeNull();
    expect(document.querySelector("[data-summary]").textContent).not.toContain("Barbell Back Squat");
    const row = /** @type {HTMLElement} */ (tab("Lifts").querySelector('[data-lift="Barbell Back Squat"] > button'));
    expect(row.querySelector("svg")).toBeTruthy();
    expect(row.textContent).toMatch(/^Barbell Back Squat[\d.]+ kg$/);
  });

  it("no tags in the summary: what is waiting is a count on the Sent tab, and under minimum stays in Sessions", () => {
    // Flagged under minimum, nothing sent: no tag, no Sent tab; the steel flag is in Sessions.
    render(<TrainerClientView client={client} view={view()}/>);
    expect(document.querySelector("[data-pending], [data-tag]")).toBeNull();
    expect(document.querySelector("[data-summary]").textContent).not.toContain("Under minimum");
    expect(/** @type {HTMLElement} */ (tab("Sessions").querySelector('[data-section="under"] span')).style.color).toBe("var(--under)");
    cleanup();
    const at = Date.now();
    const hourAgo = new Date(at - 3600e3).toISOString();
    const v = planView(planData(), { rows: [ranRow("seen.00", "B", today, at, { deliveredAt: hourAgo })] });
    v.plan.changes = [...v.plan.changes, { id: "s1.0", set: "s1", kind: "weight", target: "Barbell Back Squat", before: 100, after: 102.5, from: null, status: "waiting", reason: null, date: null, at, warnings: [] }];
    render(<TrainerClientView client={client} view={v}/>);
    expect(document.querySelector("[data-pending], [data-tag]")).toBeNull();
    // One change waiting and one session on their phone: Sent 2, the figure in the measured face.
    const sent = screen.getByRole("tab", { name: "Sent, 2 waiting" });
    const count = /** @type {HTMLElement} */ (sent.querySelector("[data-sent-count]"));
    expect([count.textContent, count.style.fontFamily, count.getAttribute("aria-hidden")]).toEqual(["2", T.measured, "true"]);
    cleanup();
    // Nothing waiting: the tab is the word alone.
    render(<TrainerClientView client={client} view={planView()}/>);
    expect(screen.getByRole("tab", { name: "Sent" }).textContent).toBe("Sent");
  });
});

// ── The tabs ────────────────────────────────────────────────────────────────

describe("TrainerClientView: the tabs", () => {
  const names = () => screen.getAllByRole("tab").map((t) => t.textContent);
  const current = () => screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.textContent);

  it("opens on Plan when changes are on, and on Sessions for a read-only grant, which has no Plan", () => {
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()}/>);
    expect(names()).toEqual(["Plan", "Sent", "Lifts", "Sessions"]);
    expect(current()).toEqual(["Plan"]);
    expect(screen.getByRole("tabpanel").getAttribute("data-tab-panel")).toBe("plan");
    cleanup();
    render(<TrainerClientView client={client} view={view()}/>);
    expect(names()).toEqual(["Lifts", "Sessions"]);
    expect(current()).toEqual(["Sessions"]);
    expect(screen.getByRole("tabpanel").getAttribute("data-tab-panel")).toBe("sessions");
    cleanup();
    // Changes off with sessions the trainer ran: Sent lists them, and Sessions still opens.
    const v = view();
    v.ran = { changes: [ranRow("w.00", "A", today, Date.now())], budget: { used: 1, of: SESSIONS_PER_WEEK, freeAt: null } };
    render(<TrainerClientView client={client} view={v}/>);
    expect(names()).toEqual(["Sent", "Lifts", "Sessions"]);
    expect(current()).toEqual(["Sessions"]);
  });

  it("only the current panel is reachable: the others are hidden, their controls out of the tree", () => {
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()}/>);
    const panels = [...document.querySelectorAll('[role="tabpanel"]')];
    expect(panels.map((p) => /** @type {HTMLElement} */ (p).hidden)).toEqual([false, true, true, true]);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    const sessionsShown = () => [...document.querySelectorAll('[data-section="sessions"]')].some((el) => !el.closest("[hidden]"));
    expect(sessionsShown()).toBe(false);
    tab("Sessions");
    expect(sessionsShown()).toBe(true);
    expect(screen.queryByRole("button", { name: /Review|No changes yet/ })).toBeNull();
  });

  it("a draft and its tray survive a trip to another tab", () => {
    render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()}/>);
    openLift("Barbell Back Squat"); tap("More weight"); tap("Add to changes");
    tab("Sessions");
    tab("Lifts");
    const panel = tab("Plan");
    expect(within(/** @type {HTMLElement} */ (panel.querySelector("[data-tray]"))).getAllByRole("button")[0].textContent).toBe("1 change · Review");
    expect(panel.querySelector('[data-plan-lift="Barbell Back Squat"]').textContent).toContain("not sent");
  });

  it("a reload of the pane keeps the tab, the open lift and the sessions shown; another client starts afresh", () => {
    const BENCH = "Barbell Bench Press";
    const hist = history();
    for (const r of hist) r.blocks[0].exercises.push({ ...squat(80), name: BENCH, muscle: "Chest" });
    const data = () => ({ meta: planData().meta, history: hist });
    const { rerender } = render(<TrainerClientView key="a" client={client} view={planView(data())} onChange={fakeRoute()}/>);
    tab("Sessions");
    fireEvent.click(within(/** @type {HTMLElement} */ (document.querySelector('[data-section="sessions"]'))).getByText("Show earlier"));
    tab("Lifts");
    fireEvent.click(/** @type {HTMLElement} */ (document.querySelector(`[data-lift="${BENCH}"] > button`)));
    // The parent hands a fresh view after a send, a withdraw or a retry.
    rerender(<TrainerClientView key="a" client={client} view={planView(data())} onChange={fakeRoute()}/>);
    expect(current()).toEqual(["Lifts"]);
    expect(document.querySelector(`[data-lift="${BENCH}"]`).hasAttribute("data-open")).toBe(true);
    expect(tab("Sessions").querySelectorAll("[data-session]")).toHaveLength(20);
    // The parent keys the pane by client: another one opens at its own default.
    rerender(<TrainerClientView key="b" client={{ name: "Bea" }} view={planView(data())} onChange={fakeRoute()}/>);
    expect(current()).toEqual(["Plan"]);
  });

  it("a plan that arrives on a retry opens Plan, unless a tab was picked", () => {
    const { rerender } = render(<TrainerClientView client={client} view={{ ...view(), edits: "on" }} onChanged={vi.fn()}/>);
    expect(current()).toEqual(["Sessions"]);
    rerender(<TrainerClientView client={client} view={planView()} onChanged={vi.fn()}/>);
    expect(current()).toEqual(["Plan"]);
    cleanup();
    const again = render(<TrainerClientView client={client} view={{ ...view(), edits: "on" }} onChanged={vi.fn()}/>);
    tab("Lifts");
    again.rerender(<TrainerClientView client={client} view={planView()} onChanged={vi.fn()}/>);
    expect(current()).toEqual(["Lifts"]);
  });

  it("a tab picked that a reload takes away falls back to the default", () => {
    const { rerender } = render(<TrainerClientView client={client} view={planView()} onChange={fakeRoute()}/>);
    tab("Sent");
    // Changes turned off, nothing ran: no Sent tab any more.
    rerender(<TrainerClientView client={client} view={view()}/>);
    expect(current()).toEqual(["Sessions"]);
  });

  it("the Sharing row is a house row that opens one sheet; no export or stop control sits on the page", () => {
    render(<TrainerClientView client={client} view={view()} clientRef="hwg_abc" onExport={vi.fn(async () => null)} onRemove={vi.fn(async () => true)}/>);
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Stop seeing/ })).toBeNull();
    const row = screen.getByRole("button", { name: "Sharing since 3 Oct · changes off" });
    expect(row.className).toBe("forge-press forge-tint");
    expect(row.getAttribute("aria-haspopup")).toBe("dialog");
    expect(row.lastElementChild?.outerHTML).toBe(glyphHtml({ name: "arrowRight", size: 13, color: T.ink3 }));
    const sheet = sharing();
    expect(within(sheet).getAllByRole("button").map((b) => b.textContent?.trim())).toEqual(["Download CSV", "Stop seeing Sam's training", "Done"]);
    // The hint lines are gone.
    expect(document.body.textContent).not.toMatch(/Oldest first|opens where you left it/);
  });
});

describe("TrainerClientView: effort marks, dates and the rhythm's start", () => {
  it("setEfforts reads RPE per counted set, RIR as 10 − RIR, null where none", () => {
    expect(setEfforts({ sets: [{ weight: 100, reps: 5, rpe: 6 }, { weight: 100, reps: 5, rir: 1 }, { weight: 100, reps: 5 }, null] }))
      .toEqual([6, 9, null]);
    expect(setEfforts({})).toEqual([]);
  });

  it("chart dates read as day and month", () => {
    expect(isoDayMonth("2026-11-27")).toBe("27 Nov");
    expect(isoDayMonth("2026-01-05")).toBe("5 Jan");
    expect(isoDayMonth("")).toBe("");
  });

  it("Sessions shows the long rhythm past eight weeks, and leaves a short one to the summary row", () => {
    const rhythm = { name: "Weekly sessions against plan, oldest first" };
    render(<TrainerClientView client={client} view={view()}/>);
    tab("Sessions");
    expect(screen.getByRole("list", rhythm).querySelectorAll("li")).toHaveLength(24);
    cleanup();
    render(<TrainerClientView client={client} view={view([rec(1), rec(8)])}/>);
    tab("Sessions");
    expect(screen.queryByRole("list", rhythm)).toBeNull();
    const summary = /** @type {HTMLElement} */ (document.querySelector("[data-summary-rhythm]"));
    expect(summary.querySelectorAll("li").length).toBeLessThanOrEqual(3);
    expect(summary.getAttribute("aria-label")).toBe(`Weekly sessions against plan, the latest ${summary.querySelectorAll("li").length} weeks, oldest first`);
  });

  it("a day started with every set skipped reads as its own line among the sessions", () => {
    const v = view([rec(1), rec(8)]);
    v.skipped = [ago(4)];
    render(<TrainerClientView client={client} view={v}/>);
    tab("Sessions");
    const order = [...document.querySelectorAll("[data-session], [data-skipped-day]")].map((el) => el.getAttribute("data-session") ?? el.getAttribute("data-skipped-day"));
    expect(order).toEqual([ago(1), ago(4), ago(8)]);
    expect(document.querySelector(`[data-skipped-day="${ago(4)}"]`)?.textContent).toMatch(/Started, all skipped$/);
  });

  it("rhythmSince drops the weeks before the first record, and keeps all without records", () => {
    const weeks = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].map((mondayIso) => ({ mondayIso }));
    expect(rhythmSince(weeks, [{ date: "2026-10-21" }, { date: "2026-10-28" }]).map((w) => w.mondayIso)).toEqual(["2026-10-19", "2026-10-26"]);
    expect(rhythmSince(weeks, [{ date: "2026-10-18" }]).map((w) => w.mondayIso)).toEqual(["2026-10-12", "2026-10-19", "2026-10-26"]);
    expect(rhythmSince(weeks, [])).toBe(weeks);
  });
});
