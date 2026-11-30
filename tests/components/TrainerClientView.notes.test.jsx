// @vitest-environment jsdom
// TrainerClientView: a trainer's notes to the client, one way. A form tip sits
// on the lift's row in the Plan tab and is written from the lift's sheet; a
// session note sits under the session in the Sessions tab. Each shows the
// client's reaction; the note sheet sends through onNote with a minted id,
// refuses what the route would refuse before sending, and takes one back.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, act } from "@testing-library/react";
import TrainerClientView, { reactionWords } from "../../components/TrainerClientView.jsx";
import { projectForTrainer } from "../../lib/trainer-plan.js";
import { addDaysIso, todayLocalIso } from "../../lib/dates.js";
import { SET_ID_RE } from "../../lib/trainer-change.js";

afterEach(cleanup);

const today = todayLocalIso();
const ago = (n) => addDaysIso(today, -n);
const SQUAT = "Barbell Back Squat";
const N1 = "hws_" + "a".repeat(26) + ".00";
const N2 = "hws_" + "b".repeat(26) + ".00";

const squat = (weight) => ({
  name: SQUAT, muscle: "Quads", loadType: "barbell",
  sets: [5, 5, 5].map((r) => ({ weight, reps: r, rpe: 8, loadType: "barbell", effectiveLoad: weight })),
});
function planData() {
  const history = [];
  for (let i = 0; i < 3; i++) {
    const date = ago(1 + i * 2);
    history.push({ v: 2, id: `${date}T07:00:00.000Z`, date, readiness: "normal", session: "strength A", scheduledLetter: "A",
      blocks: [{ id: "main", type: "main", exercises: [squat(100)] }] });
  }
  history.reverse();
  return { meta: { weights: { [SQUAT]: 102.5 } }, history };
}
const view = projectForTrainer(planData(), { todayIso: today, edits: { rows: [], used: 0, freeAt: null } });
const newest = view.sessions[view.sessions.length - 1];
const client = { name: "Sam", since: Date.UTC(2026, 9, 3, 12) };
const notes = (rows = [], on = true) => ({ on, rows, budget: { used: rows.length, of: 30, freeAt: null } });
const tipRow = { id: N1, kind: "tip", target: SQUAT, text: "Brace before you sit", date: null, at: 2, reaction: "got_it" };
const noteRow = { id: N2, kind: "note", target: newest.id, text: "Great depth", date: newest.date, at: 3, reaction: null };

function tab(name) {
  fireEvent.click(screen.getByRole("tab", { name }));
  return screen.getByRole("tabpanel", { name });
}
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const dialog = () => screen.getByRole("dialog");

describe("form tips on the Plan tab", () => {
  it("the lift's row shows the tip and the client's answer, one line, in ink2", () => {
    render(<TrainerClientView client={client} view={view} notes={notes([tipRow])} onNote={vi.fn()}/>);
    const row = tab("Plan").querySelector(`[data-plan-lift="${SQUAT}"]`);
    const line = within(/** @type {HTMLElement} */ (row)).getByText("Form tip: Brace before you sit · Got it");
    expect(line.style.color).toBe("var(--ink-2)");
    expect(line.style.whiteSpace).toBe("nowrap");
  });

  it("from the lift's sheet: a new tip goes out with a minted id, the cleaned words, and the pane reloads", async () => {
    const onNote = vi.fn(async () => ({ status: 200, body: { sent: { id: "x" } } }));
    const onChanged = vi.fn(async () => true);
    render(<TrainerClientView client={client} view={view} notes={notes()} onNote={onNote} onChanged={onChanged}/>);
    fireEvent.click(tab("Plan").querySelector(`[data-plan-lift="${SQUAT}"]`));
    const add = within(dialog()).getByRole("button", { name: /Add a form tip/ });
    expect(add.style.minHeight).toBe("44px");
    fireEvent.click(add);
    expect(within(dialog()).getByText(`Form tip · ${SQUAT}`)).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText("Your tip"), { target: { value: "  Knees\nout " } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Send to Sam" })); });
    await settle();
    expect(onNote).toHaveBeenCalledTimes(1);
    const body = onNote.mock.calls[0][0];
    expect(body.note).toMatchObject({ kind: "tip", target: SQUAT, text: "Knees out" });
    expect(SET_ID_RE.test(body.note.id)).toBe(true);
    expect(onChanged).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a link or nothing at all is refused in the sheet; nothing is sent", async () => {
    const onNote = vi.fn();
    render(<TrainerClientView client={client} view={view} notes={notes()} onNote={onNote}/>);
    fireEvent.click(tab("Plan").querySelector(`[data-plan-lift="${SQUAT}"]`));
    fireEvent.click(within(dialog()).getByRole("button", { name: /Add a form tip/ }));
    fireEvent.change(within(dialog()).getByLabelText("Your tip"), { target: { value: "watch www.example.com" } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Send to Sam" })); });
    expect(within(dialog()).getByText("Notes can't carry links.")).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText("Your tip"), { target: { value: "   " } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Send to Sam" })); });
    expect(within(dialog()).getByText("Write a few words first.")).toBeTruthy();
    expect(onNote).not.toHaveBeenCalled();
  });

  it("an existing tip: Edit form tip, then Remove takes it back", async () => {
    const onNote = vi.fn(async () => ({ status: 200, body: { withdrawn: [N1] } }));
    render(<TrainerClientView client={client} view={view} notes={notes([tipRow])} onNote={onNote} onChanged={vi.fn()}/>);
    fireEvent.click(tab("Plan").querySelector(`[data-plan-lift="${SQUAT}"]`));
    fireEvent.click(within(dialog()).getByRole("button", { name: /Edit form tip/ }));
    expect(/** @type {HTMLTextAreaElement} */ (within(dialog()).getByLabelText("Your tip")).value).toBe("Brace before you sit");
    await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Remove tip" })); });
    await settle();
    expect(onNote).toHaveBeenCalledWith({ withdraw: N1 });
  });

  it("Face ID first when the route asks, then the same note again", async () => {
    const onNote = vi.fn()
      .mockResolvedValueOnce({ status: 403, body: { needsFaceId: true } })
      .mockResolvedValueOnce({ status: 200, body: { sent: { id: "x" } } });
    const onFaceId = vi.fn(async () => true);
    render(<TrainerClientView client={client} view={view} notes={notes()} onNote={onNote} onFaceId={onFaceId} onChanged={vi.fn()}/>);
    fireEvent.click(tab("Plan").querySelector(`[data-plan-lift="${SQUAT}"]`));
    fireEvent.click(within(dialog()).getByRole("button", { name: /Add a form tip/ }));
    fireEvent.change(within(dialog()).getByLabelText("Your tip"), { target: { value: "Knees out" } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Send to Sam" })); });
    await settle();
    await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Confirm it's you" })); });
    await settle();
    expect(onFaceId).toHaveBeenCalled();
    expect(onNote.mock.calls[1][0]).toEqual(onNote.mock.calls[0][0]);
  });

  it("notes off: the sheet says so and offers no tip", () => {
    render(<TrainerClientView client={client} view={view} notes={notes([], false)} onNote={vi.fn()}/>);
    fireEvent.click(tab("Plan").querySelector(`[data-plan-lift="${SQUAT}"]`));
    expect(within(dialog()).getByText("Sam has notes off.")).toBeTruthy();
    expect(within(dialog()).queryByRole("button", { name: /form tip/ })).toBeNull();
  });
});

describe("session notes on the Sessions tab", () => {
  it("under each session: your note with their answer, and Edit note; Leave a note where there is none", async () => {
    const onNote = vi.fn(async () => ({ status: 200, body: { sent: { id: "x" } } }));
    render(<TrainerClientView client={client} view={view} notes={notes([noteRow])} onNote={onNote} onChanged={vi.fn()}/>);
    const panel = tab("Sessions");
    expect(within(panel).getByText("Your note: Great depth")).toBeTruthy();
    expect(within(panel).getAllByRole("button", { name: "Edit note" })).toHaveLength(1);
    const leave = within(panel).getAllByRole("button", { name: "Leave a note" });
    expect(leave).toHaveLength(view.sessions.length - 1);
    expect(leave[0].style.minHeight).toBe("44px");
    fireEvent.click(leave[0]);
    fireEvent.change(within(dialog()).getByLabelText("Your note"), { target: { value: "Solid" } });
    await act(async () => { fireEvent.click(within(dialog()).getByRole("button", { name: "Send to Sam" })); });
    await settle();
    expect(onNote.mock.calls[0][0].note).toMatchObject({ kind: "note", target: view.sessions[view.sessions.length - 2].id, text: "Solid" });
  });

  it("notes off: one line says so, and no session offers a note", () => {
    render(<TrainerClientView client={client} view={view} notes={notes([], false)} onNote={vi.fn()}/>);
    const panel = tab("Sessions");
    expect(within(panel).getByText("Sam has notes off.")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: /note/ })).toBeNull();
  });

  it("your own training: no notes anywhere", () => {
    render(<TrainerClientView client={{ name: "You" }} view={projectForTrainer(planData(), { todayIso: today })} self notes={notes([noteRow])} onNote={vi.fn()}/>);
    expect(screen.queryByText(/Your note/)).toBeNull();
    expect(screen.queryByRole("button", { name: /note/ })).toBeNull();
  });

  it("reactionWords reads only the fixed answers", () => {
    expect(reactionWords({ reaction: "thanks" })).toBe("Thanks");
    expect(reactionWords({ reaction: "love" })).toBeNull();
    expect(reactionWords(null)).toBeNull();
  });
});
