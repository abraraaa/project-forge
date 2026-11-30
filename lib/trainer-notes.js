// @ts-check
// SPDX-License-Identifier: LicenseRef-PolyForm-Strict-1.0.0
// Copyright (c) 2024-2026 abraraaa. Verification-only licence; no reuse. See LICENSE, NOTICE.
// lib/trainer-notes.js
// ─────────────────────────────────────────────────────────────────────────────
// A trainer's notes to a client: short plain text, one way. Two kinds:
//   · tip: a standing form tip on one lift in the client's plan (target: the
//     lift's name). The client sees it on that lift's card every session until
//     the trainer edits or removes it.
//   · note: a note on one session the client logged (target: that session's id
//     in the trainer's view, lib/trainer-view.js projectForTrainer). The client
//     sees it in their trainer screen's Notes, and once on Home.
// The client answers only with a fixed reaction, never with text.
//
// Pure and dependency-free: the trainer route, the store (lib/trainer-notes-
// store.js) and both apps read the limits and the text rule here, so a note
// the pane accepts is a note the route stores. A note is never HTML or
// markdown anywhere: every surface renders it as a text node.
// ─────────────────────────────────────────────────────────────────────────────

export const TIP_KIND = "tip";
export const NOTE_KIND = "note";
/** The kinds a note row takes in trainer_changes. */
export const NOTE_KINDS = Object.freeze([TIP_KIND, NOTE_KIND]);
/**
 * trainer_changes.status for a note row. Never 'sent': every read, list and
 * count of plan changes filters status 'sent', so a note can never be applied,
 * listed as a change or spend the plan's budget.
 */
export const NOTE_STATUS = "note";
/** Characters in a note, after it is cleaned (code points, so an emoji is one). */
export const NOTE_MAX_CHARS = 280;
/** Notes and tips between one client and one trainer per rolling 7 days, edits included. */
export const NOTES_PER_WEEK = 30;
/** The client's only answers. */
export const REACTIONS = Object.freeze(["got_it", "thanks"]);
/** How each reaction reads, to both of them. */
export const REACTION_WORDS = Object.freeze({ got_it: "Got it", thanks: "Thanks" });

// Format characters that hide or reorder text: soft hyphen, the Arabic letter
// mark, the Mongolian vowel separator, zero-width characters, bidi marks,
// embeddings, overrides and isolates, word joiners and the BOM. Removed.
const FORMAT_RE = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
// Control characters (C0, DEL, C1) and the line and paragraph separators:
// each run becomes one space, so a note is one line.
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g;
// A link, as typed: a scheme or a www. host. Read on the NFKC form, so
// full-width letters are caught too.
const LINK_RE = /https?:\/\/|www\./i;

/**
 * A note's text, cleaned: format characters removed, control characters and
 * runs of white space collapsed to one space, trimmed. Refused when empty,
 * over NOTE_MAX_CHARS, or carrying a link (http://, https://, www.).
 * @param {unknown} raw
 * @returns {{ ok: true, text: string } | { ok: false, code: "empty" | "long" | "link" }}
 */
export function cleanNoteText(raw) {
  if (typeof raw !== "string") return { ok: false, code: "empty" };
  // A bound on the work before any of it: far past what could clean down to 280.
  if (raw.length > NOTE_MAX_CHARS * 8) return { ok: false, code: "long" };
  const text = raw.replace(FORMAT_RE, "").replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  const n = [...text].length;
  if (n === 0) return { ok: false, code: "empty" };
  if (n > NOTE_MAX_CHARS) return { ok: false, code: "long" };
  if (LINK_RE.test(text) || LINK_RE.test(text.normalize("NFKC"))) return { ok: false, code: "link" };
  return { ok: true, text };
}

/** What each refusal says, to the trainer. */
export const NOTE_REFUSALS = Object.freeze({
  empty: "Write a few words first.",
  long: `Keep it to ${NOTE_MAX_CHARS} characters.`,
  link: "Notes can't carry links.",
});

/**
 * A note as the client's app keeps it (trainerLocal.notes), from the pull's
 * row; null for anything malformed. Text stays text: nothing here parses it.
 * @param {any} r
 * @returns {{ id: string, kind: string, target: string, text: string, date: string | null, at: number | null, by: string | null, seen: boolean } | null}
 */
export function deviceNote(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id || r.id.length > 64) return null;
  if (!NOTE_KINDS.includes(r.kind) || typeof r.target !== "string" || !r.target || r.target.length > 128) return null;
  if (typeof r.text !== "string" || !r.text || [...r.text].length > NOTE_MAX_CHARS) return null;
  return {
    id: r.id, kind: r.kind, target: r.target, text: r.text,
    date: typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
    at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : null,
    by: typeof r.by === "string" && r.by ? r.by : null,
    seen: r.seen === true,
  };
}

/**
 * The tip on each lift, from the notes this device holds: the latest per lift
 * wins (the server keeps one live, this only guards a stale copy).
 * @param {unknown} notes  trainerLocal.notes
 * @returns {Record<string, { text: string, by: string | null }>}
 */
export function tipsByLift(notes) {
  /** @type {Record<string, { text: string, by: string | null, at: number }>} */
  const out = {};
  for (const n of Array.isArray(notes) ? notes : []) {
    const d = deviceNote(n);
    if (!d || d.kind !== TIP_KIND) continue;
    const at = d.at ?? 0;
    if (!Object.hasOwn(out, d.target) || at > out[d.target].at) out[d.target] = { text: d.text, by: d.by, at };
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { text: v.text, by: v.by }]));
}

/**
 * Home's one line: the newest session note not yet seen, or null.
 * @param {unknown} notes  trainerLocal.notes
 * @returns {{ id: string, by: string | null } | null}
 */
export function homeNote(notes) {
  let best = null;
  for (const n of Array.isArray(notes) ? notes : []) {
    const d = deviceNote(n);
    if (!d || d.kind !== NOTE_KIND || d.seen) continue;
    if (!best || (d.at ?? 0) > (best.at ?? 0)) best = d;
  }
  return best ? { id: best.id, by: best.by } : null;
}

/** Home's words for it. @param {string | null | undefined} by */
export const homeNoteText = (by) => `${by || "Your trainer"} left a note`;
