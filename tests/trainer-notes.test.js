// A trainer's notes (lib/trainer-notes.js): the one text rule the pane, the
// route and the store share, and what the client's app reads from the notes
// it keeps (the tip per lift, Home's one line).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanNoteText, deviceNote, tipsByLift, homeNote, homeNoteText,
  NOTE_KINDS, NOTE_STATUS, NOTE_MAX_CHARS, NOTES_PER_WEEK, REACTIONS, REACTION_WORDS, NOTE_REFUSALS,
} from "../lib/trainer-notes.js";

const ch = (...codes) => String.fromCharCode(...codes);
const ZWSP = ch(0x200b);
const RLO = ch(0x202e);
const NUL = ch(0);
const BELL = ch(7);
const C1 = ch(0x85);
const LSEP = ch(0x2028);

describe("the limits", () => {
  it("two kinds, a status of their own, 280 characters, 30 a week, two reactions in words", () => {
    expect(NOTE_KINDS).toEqual(["tip", "note"]);
    expect(NOTE_STATUS).toBe("note");
    expect(NOTE_STATUS).not.toBe("sent");
    expect(NOTE_MAX_CHARS).toBe(280);
    expect(NOTES_PER_WEEK).toBe(30);
    expect(REACTIONS).toEqual(["got_it", "thanks"]);
    expect(REACTION_WORDS).toEqual({ got_it: "Got it", thanks: "Thanks" });
    for (const w of Object.values(REACTION_WORDS)) expect(w).toMatch(/^[A-Za-z ]+$/);
    expect(Object.isFrozen(REACTIONS) && Object.isFrozen(NOTE_KINDS) && Object.isFrozen(REACTION_WORDS)).toBe(true);
  });
});

describe("cleanNoteText", () => {
  it("trims, and keeps ordinary words as typed", () => {
    expect(cleanNoteText("  Brace before you sit, knees out.  ")).toEqual({ ok: true, text: "Brace before you sit, knees out." });
    expect(cleanNoteText("Nice work: 5 x 5 at 100 kg!")).toEqual({ ok: true, text: "Nice work: 5 x 5 at 100 kg!" });
  });

  it("1 to 280 characters after cleaning, counted as characters, not code units", () => {
    expect(cleanNoteText("a")).toEqual({ ok: true, text: "a" });
    expect(cleanNoteText("a".repeat(280))).toEqual({ ok: true, text: "a".repeat(280) });
    expect(cleanNoteText("a".repeat(281))).toEqual({ ok: false, code: "long" });
    // Padding that cleans away does not count.
    expect(cleanNoteText(`   ${"a".repeat(280)}   `).ok).toBe(true);
    // An emoji outside the BMP is one character, two code units.
    const flex = ch(0xd83d, 0xdcaa);
    expect(cleanNoteText(flex.repeat(280)).ok).toBe(true);
    expect(cleanNoteText(flex.repeat(281))).toEqual({ ok: false, code: "long" });
    // Far past anything that could clean down to 280: refused before any work.
    expect(cleanNoteText(" ".repeat(10_000))).toEqual({ ok: false, code: "long" });
  });

  it("empty, blank or not a string is refused", () => {
    for (const v of ["", "   ", "\n\t", `${ZWSP}${ZWSP}`, NUL, undefined, null, 5, {}, ["hi"]]) {
      expect(cleanNoteText(v), String(v)).toEqual({ ok: false, code: "empty" });
    }
  });

  it("control characters and line breaks collapse to one space: a note is one line", () => {
    expect(cleanNoteText("Brace\n\nthen\tsit")).toEqual({ ok: true, text: "Brace then sit" });
    expect(cleanNoteText(`a${NUL}b${BELL}c${C1}d${LSEP}e\r\nf`)).toEqual({ ok: true, text: "a b c d e f" });
  });

  it("format characters that hide or reorder text are removed", () => {
    expect(cleanNoteText(`Kn${ZWSP}ees ${RLO}out`)).toEqual({ ok: true, text: "Knees out" });
  });

  it("refuses a link: http://, https://, www., in any case, even split by a hidden character or typed full-width", () => {
    for (const v of ["see http://x.io", "HTTPS://example.com/form", "go to www.example.com", "WWW.EXAMPLE.COM",
      `w${ZWSP}ww.example.com`, `ht${ZWSP}tps://x.io`, ch(0xff57, 0xff57, 0xff57, 0xff0e) + "example"]) {
      expect(cleanNoteText(v), v).toEqual({ ok: false, code: "link" });
    }
    // Words that only look like part of one are fine.
    for (const v of ["http is a protocol", "www is three letters", "Rest 2:30 between sets"]) {
      expect(cleanNoteText(v).ok, v).toBe(true);
    }
  });

  it("markup stays text: nothing is stripped or interpreted", () => {
    expect(cleanNoteText("<b>Brace</b> & **sit**")).toEqual({ ok: true, text: "<b>Brace</b> & **sit**" });
  });

  it("every refusal has words for the trainer", () => {
    for (const code of ["empty", "long", "link"]) expect(typeof NOTE_REFUSALS[code]).toBe("string");
  });
});

describe("what the client's app reads from its notes", () => {
  const tip = (over = {}) => ({ id: "hws_a.00", kind: "tip", target: "Back Squat", text: "Brace", date: null, at: 10, by: "Tia", seen: false, ...over });
  const note = (over = {}) => ({ id: "hws_b.00", kind: "note", target: "2026-11-20T12:00:00.000Z", text: "Great depth", date: "2026-11-20", at: 20, by: "Tia", seen: false, ...over });

  it("deviceNote keeps a well-formed note and drops anything else", () => {
    expect(deviceNote(tip())).toEqual(tip());
    expect(deviceNote({ ...tip(), extra: "x" })).toEqual(tip());
    for (const bad of [null, "x", { ...tip(), kind: "weight" }, { ...tip(), text: "" }, { ...tip(), text: "a".repeat(281) },
      { ...tip(), id: "" }, { ...tip(), target: 5 }]) {
      expect(deviceNote(bad)).toBeNull();
    }
    expect(deviceNote({ ...note(), date: "20 Nov", at: "soon", by: "", seen: "yes" })).toMatchObject({ date: null, at: null, by: null, seen: false });
  });

  it("tipsByLift: one tip per lift, the latest wins; session notes are not tips", () => {
    const out = tipsByLift([tip(), tip({ id: "hws_c.00", text: "Knees out", at: 30 }), tip({ id: "hws_d.00", target: "Bench", text: "Arch", by: null }), note()]);
    expect(out).toEqual({ "Back Squat": { text: "Knees out", by: "Tia" }, Bench: { text: "Arch", by: null } });
    expect(tipsByLift(undefined)).toEqual({});
    expect(tipsByLift([{ junk: true }])).toEqual({});
  });

  it("homeNote: the newest session note not yet seen; none once seen; tips never", () => {
    expect(homeNote([tip(), note(), note({ id: "hws_e.00", at: 40, by: "Nia" })])).toEqual({ id: "hws_e.00", by: "Nia" });
    expect(homeNote([note({ seen: true }), tip()])).toBeNull();
    expect(homeNote(null)).toBeNull();
    expect(homeNoteText("Tia")).toBe("Tia left a note");
    expect(homeNoteText(null)).toBe("Your trainer left a note");
  });
});

describe("source", () => {
  it("pure and dependency-free: no imports, no storage, no fetch, no markup", () => {
    const src = readFileSync(resolve(__dirname, "../lib/trainer-notes.js"), "utf8");
    expect(src).not.toMatch(/^import /m);
    expect(src).not.toMatch(/localStorage|fetch\(|dangerouslySetInnerHTML|innerHTML/);
  });
});
