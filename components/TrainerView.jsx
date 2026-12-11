"use client";

// components/TrainerView.jsx
// ─────────────────────────────────────────────────────────────────────────────
// /trainer: the trainer's dashboard. Signed out it asks for a Heatwayve name
// and a quiet Face ID (no lifter cookies are left on this device). Someone
// who isn't a trainer applies here; the admin sets up directly, and a trainer
// who never accepted the Trainer Terms does so here; a Terms change shows
// nothing, as any version accepted stays live. Signed in it lists the clients
// who share with them under the trainer's own training (the "You" row), opens one
// at a time in the pane, and shows an invite code. For a client who has the
// trainer's changes on, the pane sends plan changes through
// /api/trainer/change; a send needs a Face ID within the day, so the pane can
// ask for one here. Running a session with that client opens /trainer/coach
// (runSession below).
//
// Layout is the wide shell (.forge-wide in globals.css): the roster column
// and the client pane, one at a time under 640. The URL stays /trainer;
// opening a client pushes a history entry with only a list index in it, so
// grant ids never reach the address bar, history or analytics. The trainer's
// name lives in memory only.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { T, DISPLAY, heatMarkHeight } from "@/lib/tokens";
import { withNavTransition } from "@/lib/nav-transitions";
import { pressLiftHandlers } from "@/lib/press-lift";
import { useInlineModalA11y } from "@/lib/a11y";
import Glyph from "@/components/Glyph";
import { BTN, Fade, prefersReducedMotion } from "@/components/ui";
import { authenticatePasskey } from "@/lib/webauthn";
import { fetchWithTimeout } from "@/lib/net";
import { todayLocalIso, localDateStr } from "@/lib/dates";
import { formatCode, shareUrl } from "@/lib/trainer-code";
import { TRAINER_TERMS_COPY, TRAINER_TERMS_VERSION } from "@/lib/trainer-terms";
import {
  APPLY_COPY, REPLY_COPY, ABOUT_MAX, ABOUT_COUNT_FROM, LINK_MAX, aboutProblem, deniedLine, linkProblem, linkToSend, toMs,
} from "@/lib/trainer-apply-copy";
import { SELF_REF } from "@/lib/trainer-view";
import TrainerClientView, { Nums, msDayMonth, SR_ONLY } from "@/components/TrainerClientView";
import QrCode from "@/components/QrCode";

const POLL_MS = 3000;
const POLL_FOR_MS = 20 * 60_000;
// A ceremony token is good for 5 minutes at the routes; reuse it inside 4.
const CEREMONY_REUSE_MS = 4 * 60_000;
const FACE_ID_FAILED = "Face ID didn't go through. Try again.";
// A share link is a 37-module symbol with its quiet zone: 5 px a module.
const QR_PX = 185;
// The trainer's own training: the roster's pinned first row. Its history
// entry says self rather than holding an index.
const SELF_ROW = Object.freeze({ ref: SELF_REF, name: null, lastLooked: null });
/** @param {HTMLElement | null} el */
const focusOnMount = (el) => { el?.focus(); };
// The client whose session the trainer went to run: /trainer mounts again
// after /trainer/coach (Send, or its back row) and opens their pane. Memory
// only, taken by the next first roster; a reload forgets it.
const backTo = {
  /** @type {string | null} */ ref: null,
  /** @param {string | null} ref */ set(ref) { this.ref = ref; },
  /** @returns {string | null} */ take() { const r = this.ref; this.ref = null; return r; },
};

/** JSON in, { status, body } out; status 0 when the network failed. */
async function call(path, body) {
  try {
    const res = await fetchWithTimeout(path, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, body: data && typeof data === "object" ? data : {} };
  } catch {
    return { status: 0, body: {} };
  }
}

/** The CSV request: the pane reads the Response itself (body, filename). Network failure is null. */
const exportCsv = (body) => fetchWithTimeout("/api/trainer/export", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}).catch(() => null);

/**
 * The words for a reply with none of its own. The server's text is never shown.
 * @param {{ status: number }} r
 */
function replyError(r) {
  if (r.status === 0) return REPLY_COPY.offline;
  if (r.status === 429) return REPLY_COPY.tooMany;
  if (r.status === 401) return FACE_ID_FAILED;
  return REPLY_COPY.wentWrong;
}

/**
 * Which 503 the apply route sent: the queue cap, before launch, or neither
 * (an outage, which reads as something went wrong).
 * @param {{ body: any }} r
 * @returns {"paused" | "notOpen" | null}
 */
const applyClosed = (r) => {
  const said = String(r.body.error ?? "");
  if (r.body.paused === true || /paused/i.test(said)) return "paused";
  if (r.body.notOpen === true || /not open/i.test(said)) return "notOpen";
  return null;
};

/**
 * What /trainer shows for an application the server already holds, or null
 * for the form (none, withdrawn, or a denial whose wait is over).
 * @param {any} app
 * @returns {{ kind: "applied" | "denied", nextAt?: number | null } | null}
 */
function resultFor(app) {
  if (app?.status === "applied") return { kind: "applied" };
  const next = toMs(app?.nextAt);
  if (app?.status === "denied" && next != null && next > Date.now()) return { kind: "denied", nextAt: next };
  return null;
}

/** "Trained 2 days ago", or the same for today, yesterday and none in a year. @param {number | null | undefined} d */
const lastText = (d) => (d == null ? "No sessions in the last year"
  : d === 0 ? "Trained today"
  : d === 1 ? "Trained yesterday"
  : `Trained ${d} days ago`);

/**
 * A roster line: "Trained 2 days ago · 2 of 3 this week · rhythm 86%".
 * Paused clients show no week count or rhythm. With no signal (the roster
 * look could not be logged) only the sharing date shows. rhythm: false
 * leaves the rhythm out, for a card whose mark prints it.
 * @param {any} signal
 * @param {number | null} since
 * @param {{ rhythm?: boolean }} [opts]
 */
export function signalText(signal, since, { rhythm = true } = {}) {
  if (!signal) return since ? `Sharing since ${msDayMonth(since)}` : "Sharing with you";
  const d = signal.lastTrainedDaysAgo;
  const last = lastText(d);
  if (signal.paused) return `${last} · paused`;
  if (d == null) return last;
  const parts = [last];
  if (signal.weekPlanned > 0) parts.push(`${signal.weekDone} of ${signal.weekPlanned} this week`);
  if (rhythm && signal.rhythmPct != null) parts.push(`rhythm ${signal.rhythmPct}%`);
  return parts.join(" · ");
}

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The rhythm the card's mark prints, or null: none while paused or with no plan to measure against. @param {any} signal */
export const rosterRhythm = (signal) => (signal && !signal.paused && Number.isFinite(signal.rhythmPct) ? signal.rhythmPct : null);

/** "Strength A" from "A". @param {unknown} letter */
const keptName = (letter) => (letter === "A" || letter === "B" || letter === "C" ? `Strength ${letter}` : null);

/**
 * A roster card's one line, two parts at most, by priority: paused ("Paused ·
 * trained 9 days ago"); then what this trainer has waiting on them ("1
 * session waiting · 2 changes waiting": sessions on their phone, changes not
 * landed), where a session they kept today ("Kept Strength A today", stated,
 * on this device's calendar; "Kept Strength A" beside changes) takes the
 * sessions' place; then the signal line, without the rhythm when the card's
 * mark prints it. Worded to fit one line beside the mark at 390.
 * @param {{ signal?: any, since?: number | null, waiting?: { changes?: number, sessions?: number } | null, kept?: { letter?: string, at?: number } | null }} client
 * @param {string} [todayIso]  this device's date
 */
export function rosterLine({ signal = null, since = null, waiting = null, kept = null }, todayIso = todayLocalIso()) {
  if (signal?.paused) {
    const last = lastText(signal.lastTrainedDaysAgo);
    return `Paused · ${last.charAt(0).toLowerCase()}${last.slice(1)}`;
  }
  const sessions = Number(waiting?.sessions) || 0;
  const changes = Number(waiting?.changes) || 0;
  const keptToday = keptName(kept?.letter) && Number.isFinite(kept?.at) && localDateStr(new Date(/** @type {number} */ (kept?.at))) === todayIso
    ? `Kept ${keptName(kept?.letter)}` : null;
  if (sessions > 0 || changes > 0 || keptToday) {
    const parts = [];
    if (keptToday) parts.push(changes > 0 ? keptToday : `${keptToday} today`);
    else if (sessions > 0) parts.push(`${counted(sessions, "session", "sessions")} waiting`);
    if (changes > 0) parts.push(`${counted(changes, "change", "changes")} waiting`);
    return parts.join(" · ");
  }
  return signalText(signal, since, { rhythm: rosterRhythm(signal) === null });
}

/**
 * The card's rhythm mark: 24 px wide, on the rhythm cells' eucalyptus steps (a full
 * 28 days, half or more, some, none), its height paired to the step, and the
 * percentage printed beside it. None is a hairline outline.
 * @param {{ pct: number }} props
 */
function RhythmMark({ pct }) {
  const step = pct >= 100 ? 3 : pct >= 50 ? 2 : pct > 0 ? 1 : 0;
  return (
    <span data-rhythm-mark="" style={{ display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
      <span aria-hidden="true" className="forge-rhythm-fill" style={{
        width: 24, height: step ? heatMarkHeight(6 + step) : 3, boxSizing: "border-box", borderRadius: T.rMark, flexShrink: 0,
        background: step ? T.tint[step] : "transparent", border: step ? "none" : `1px solid ${T.rule}`,
      }}/>
      {/* A fixed width for "100%", so every card's mark stands at one place. */}
      <span style={{ fontFamily: T.measured, fontSize: 15, color: T.ink, minWidth: 40, textAlign: "right" }}>
        <span style={SR_ONLY}>rhythm </span>{pct}<span style={{ fontFamily: T.text, fontSize: 11, color: T.ink2 }}>%</span>
      </span>
    </span>
  );
}

/** When a look happens: read at the open's reply, never in render. */
function lookTime() {
  return Date.now();
}

/** "14:32", the device's own clock. @param {number} ms */
function clockTime(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Where the loading pane's hairlines stand, px apart: under the name, the tabs, then the first rows. */
const PANE_RULES = [28, 44, 36, 36, 36];

/** @type {import("react").CSSProperties} */
const kickerStyle = { fontSize: 13, color: T.ink2, marginBottom: 8 };
/** The two-column desk layout (app/globals.css, .forge-wide at 1024+). */
const WIDE_QUERY = "(min-width: 1024px)";

/** @type {import("react").CSSProperties} */
const h1Style = { ...DISPLAY, fontSize: 38, color: T.ink, margin: "0 0 10px", overflowWrap: "anywhere" };
/** A roster row's button: a hairline row. --press is the press itself, never a resting fill. @type {import("react").CSSProperties} */
const rowStyle = {
  position: "relative", display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "12px 8px", background: "none",
  border: "none", cursor: "pointer", textAlign: "left", fontFamily: T.text, color: T.ink,
};
/**
 * The open row's mark, at its left edge. Under 640 the roster hides while a
 * client is open, so it only ever shows on the wide layout.
 * @type {import("react").CSSProperties}
 */
const openMark = { position: "absolute", left: 0, top: 0, bottom: 0, width: 3, background: T.ink };
/** @type {import("react").CSSProperties} */
const rowTitle = { display: "block", fontSize: 15, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
/** @type {import("react").CSSProperties} */
const rowLine = { display: "block", fontSize: 12, color: T.ink2, marginTop: 3, lineHeight: 1.45 };
/** A client's row: a hairline row like the library's lists, a little taller than the self row. @type {import("react").CSSProperties} */
const cardButton = { ...rowStyle, minHeight: 64, padding: "14px 8px" };
/** @type {import("react").CSSProperties} */
const cardTitle = { ...rowTitle, fontSize: 17 };
/** @type {import("react").CSSProperties} */
const cardLine = { ...rowLine, fontSize: 13, marginTop: 4 };

export default function TrainerView() {
  const router = useRouter();
  // loading · signedOut · apply (not a trainer yet) · upgrade (the admin, not a
  // trainer yet) · terms (never accepted the Trainer Terms) · error · roster
  const [phase, setPhase] = useState("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notOpen, setNotOpen] = useState(false);
  const [legacy, setLegacy] = useState(false);
  // The name typed at sign-in; never written to the device.
  const [who, setWho] = useState("");
  const nameRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  // The last quiet ceremony: reused once for the upgrade or the application,
  // so it costs one Face ID.
  const ceremony = useRef(/** @type {{ name: string, token: string, at: number } | null} */ (null));
  // The application being written (memory only; kept across a sign-in bounce)
  // and what came back: { kind: 'sent' | 'applied' | 'denied', nextAt }.
  const [about, setAbout] = useState("");
  const [link, setLink] = useState("");
  const [applyResult, setApplyResult] = useState(/** @type {{ kind: string, nextAt?: number | null } | null} */ (null));

  const [me, setMe] = useState(null);
  const [clients, setClients] = useState([]);
  const [loadedAt, setLoadedAt] = useState(0);
  // The refs on the first roster this visit: a card past them has just
  // arrived (a code used), and enters once with the house fade.
  const [known, setKnown] = useState(/** @type {Set<string> | null} */ (null));
  // The open client (or SELF_ROW, i -1): { i, ref, name, lastLooked } and its pane state.
  const [open, setOpen] = useState(null);
  const [pane, setPane] = useState(null); // { ref, state: 'loading' | 'missing' | 'error' } | { ref, state: 'ready', client, view, self }
  const mainRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  // Only the latest pane request may fill the pane; an earlier reply that
  // lands late is dropped.
  const paneSeq = useRef(0);
  // Reloads of the open pane after a change, in order among themselves.
  const refreshSeq = useRef(0);
  // The client the history entry was made for; its index can point elsewhere
  // once the roster reloads.
  const entryRef = useRef(/** @type {string | null} */ (null));

  const [invite, setInvite] = useState(null); // { code, expiresAt, issuedAt } | { error } | { issuing: true }
  // Only the latest issue may fill the sheet; closing it drops any reply still out.
  const inviteSeq = useRef(0);

  const reset = () => {
    setMe(null); setClients([]); setKnown(null); setOpen(null); setPane(null); setInvite(null); setApplyResult(null);
    ceremony.current = null; paneSeq.current += 1; inviteSeq.current += 1; entryRef.current = null;
  };

  // A session with no Terms accepted: no client stays half-open, so the
  // roster comes back clean once they agree.
  const toTerms = () => {
    paneSeq.current += 1; entryRef.current = null;
    setOpen(null); setPane(null);
    if (window.history.state?.view === "client") window.history.replaceState({}, "");
    setPhase("terms");
  };

  const fetchRoster = () => call("/api/trainer/clients", { today: todayLocalIso() });
  const applyRoster = (r) => {
    if (r.status === 200) {
      setMe(r.body.me?.name ?? null);
      const list = Array.isArray(r.body.clients) ? r.body.clients : [];
      setClients(list);
      setKnown((k) => k ?? new Set(list.map((c) => c?.ref)));
      setLoadedAt(Date.now());
      setPhase("roster");
    } else if (r.status === 401) {
      reset(); setPhase("signedOut");
    } else if (r.status === 403 && r.body.needsTerms) {
      toTerms();
    } else if (phase !== "roster") {
      setPhase("error");
    }
  };
  const loadRoster = async () => applyRoster(await fetchRoster());
  const onFirstRoster = useEffectEvent(applyRoster);
  // The first roster's answer, which the way back from a session reads too (below).
  const firstRoster = useRef(/** @type {Promise<{ status: number, body: any }> | null} */ (null));
  useEffect(() => {
    let off = false;
    const p = fetchRoster();
    firstRoster.current = p;
    p.then((r) => { if (!off) onFirstRoster(r); });
    return () => { off = true; };
  }, []);

  // ── Sign-in, the application and the upgrade ──────────────────────────────

  const typedName = () => (nameRef.current?.value ?? who).trim();

  /** A quiet passkey ceremony for `name`; null when cancelled or failed (error shown). */
  const runCeremony = async (name) => {
    try {
      const auth = await authenticatePasskey(name, { quiet: true });
      if (!auth?.authToken) return null;
      ceremony.current = { name, token: auth.authToken, at: Date.now() };
      return ceremony.current;
    } catch (e) {
      setError(e?.message === "WebAuthn not supported" ? "This browser can't use passkeys." : FACE_ID_FAILED);
      return null;
    }
  };

  const signIn = async () => {
    if (busy) return;
    const name = typedName();
    if (!name) { setError("Type your Heatwayve name first."); nameRef.current?.focus(); return; }
    setWho(name); setBusy(true); setError(null); setNotOpen(false); setLegacy(false);
    const c = await runCeremony(name);
    if (!c) { setBusy(false); return; }
    const r = await call("/api/trainer/session", { authToken: c.token, profile: c.name });
    setBusy(false);
    if (r.status === 200) {
      ceremony.current = null;
      if (typeof r.body.name === "string") setMe(r.body.name);
      await loadRoster();
      return;
    }
    // The panels name the trainer as clients see them: the server's name.
    if (r.status === 403 && typeof r.body.name === "string") setMe(r.body.name);
    // Not a trainer: the admin sets up directly; everyone else applies, or
    // sees where their application stands.
    if (r.status === 403 && r.body.notTrainer) {
      if (r.body.admin === true) { setPhase("upgrade"); return; }
      setApplyResult(resultFor(r.body.application));
      setPhase("apply");
      return;
    }
    if (r.status === 403 && r.body.needsTerms) { setPhase("terms"); return; }
    if (r.status === 409 && r.body.needsNativePasskey) { setLegacy(true); return; }
    if (r.status === 503) { setNotOpen(true); return; }
    ceremony.current = null;
    setError(replyError(r));
  };

  // "Send application": the fields are checked first, then one quiet Face ID
  // (sign-in's, while fresh). Tapping is the acceptance: 18+ and the current
  // Trainer Terms ride in the body, as for the upgrade.
  const sendApplication = async () => {
    if (busy) return;
    const bad = aboutProblem(about) || linkProblem(link);
    if (bad) { setError(bad); return; }
    const text = about.trim();
    const url = linkToSend(link);
    const fresh = ceremony.current && Date.now() - ceremony.current.at < CEREMONY_REUSE_MS ? ceremony.current : null;
    const name = fresh?.name || typedName();
    if (!name) { setError("Type your Heatwayve name first."); nameRef.current?.focus(); return; }
    setWho(name); setBusy(true); setError(null); setNotOpen(false); setLegacy(false);
    const c = fresh || await runCeremony(name);
    if (!c) { setBusy(false); return; }
    const r = await call("/api/trainer/apply", {
      authToken: c.token, profile: c.name, about: text, ...(url ? { link: url } : {}),
      terms: { version: TRAINER_TERMS_VERSION }, adult: true,
    });
    ceremony.current = null;
    setBusy(false);
    if (r.status === 200) { setAbout(""); setLink(""); setApplyResult({ kind: "sent" }); return; }
    if (r.status === 409 && r.body.needsNativePasskey) { setLegacy(true); return; }
    if (r.status === 409 && r.body.status === "applied") { setApplyResult({ kind: "applied" }); return; }
    if (r.status === 409 && r.body.status === "denied") { setApplyResult({ kind: "denied", nextAt: toMs(r.body.nextAt) }); return; }
    // Already a trainer (approved or set up since sign-in): sign in for the roster.
    if ((r.status === 403 && r.body.trainer) || (r.status === 409 && r.body.status === "approved")) { reset(); setPhase("signedOut"); setError(APPLY_COPY.alreadyTrainer); return; }
    if (r.status === 401) { reset(); setPhase("signedOut"); setError(APPLY_COPY.signInAgain); return; }
    const closed = r.status === 503 ? applyClosed(r) : null;
    if (closed === "paused") { setError(APPLY_COPY.paused); return; }
    if (closed === "notOpen") { setNotOpen(true); return; }
    setError(r.status === 400 ? APPLY_COPY.checkFields : replyError(r));
  };

  // "Set me up as a trainer" / "Agree with Face ID". Tapping is the
  // acceptance: 18+ and the current Trainer Terms ride in the body.
  const agree = async () => {
    if (busy) return;
    const fresh = ceremony.current && Date.now() - ceremony.current.at < CEREMONY_REUSE_MS ? ceremony.current : null;
    const name = fresh?.name || typedName();
    if (!name) { setError("Type your Heatwayve name first."); nameRef.current?.focus(); return; }
    setWho(name); setBusy(true); setError(null); setNotOpen(false); setLegacy(false);
    const c = fresh || await runCeremony(name);
    if (!c) { setBusy(false); return; }
    const r = await call("/api/trainer/upgrade", {
      authToken: c.token, profile: c.name, terms: { version: TRAINER_TERMS_VERSION }, adult: true,
    });
    ceremony.current = null;
    setBusy(false);
    if (r.status === 200) { await loadRoster(); return; }
    // Setting up directly is the admin's (and a trainer who never accepted); anyone else applies.
    if (r.status === 403 && r.body.apply) { setPhase("apply"); return; }
    if (r.status === 409 && r.body.needsNativePasskey) { setLegacy(true); return; }
    if (r.status === 503) { setNotOpen(true); return; }
    setError(replyError(r));
  };

  const [signOutOpen, setSignOutOpen] = useState(false);
  const signOut = async (everywhere) => {
    if (busy) return;
    setBusy(true);
    await call("/api/trainer/session/end", everywhere ? { everywhere: true } : {});
    setBusy(false);
    reset(); setError(null); setPhase("signedOut");
    if (window.history.state?.view === "client") window.history.replaceState({}, "");
  };

  // ── The client pane ───────────────────────────────────────────────────────

  const clearPane = () => { setOpen(null); setPane(null); };

  const showClient = async (i, c, { quiet = false } = {}) => {
    const seq = ++paneSeq.current;
    setOpen({ i, ref: c.ref, name: c.name, lastLooked: c.lastLooked });
    setPane({ ref: c.ref, state: "loading" });
    // The pane's top into view once it renders (under 640 it replaces the roster).
    if (!quiet) window.requestAnimationFrame?.(() => mainRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }));
    const r = await call("/api/trainer/client", { ref: c.ref, today: todayLocalIso() });
    if (seq !== paneSeq.current) return;
    if (r.status === 200 && r.body.view) {
      setPane({ ref: c.ref, state: "ready", client: r.body.client, view: r.body.view, notes: r.body.notes ?? null, self: r.body.self === true });
      // This open is now their last look: reopening before the roster
      // reloads compares against it, so nothing seen is warmed as new twice.
      if (r.body.self !== true) markLooked(c.ref);
    }
    else if (r.status === 404) setPane({ ref: c.ref, state: "missing" });
    else if (r.status === 401) { reset(); setPhase("signedOut"); }
    else if (r.status === 403 && r.body.needsTerms) toTerms();
    else setPane({ ref: c.ref, state: "error" });
  };

  // An open is the trainer's newest look at that client.
  const markLooked = (ref) => {
    const at = lookTime();
    setClients((cs) => cs.map((x) => (x.ref === ref ? { ...x, lastLooked: at } : x)));
  };

  const openRow = (i, c) => {
    if (!c || open?.ref === c.ref) return;
    // One entry for "a client is open": switching clients replaces it, so
    // Back always returns to no selection.
    const state = c === SELF_ROW ? { view: "client", self: true } : { view: "client", i };
    if (window.history.state?.view === "client") window.history.replaceState(state, "");
    else window.history.pushState(state, "");
    entryRef.current = c.ref;
    showClient(i, c);
  };
  const openClient = (i) => openRow(i, clients[i]);
  const openSelf = () => openRow(-1, SELF_ROW);
  // Back from a session with a client (the coach page's Send, or its back
  // row): /trainer mounts again, and their pane opens once the first roster
  // is in, where the new row shows.
  const onBack = useEffectEvent((r) => {
    const ref = backTo.take();
    const list = r?.status === 200 && Array.isArray(r.body?.clients) ? r.body.clients : [];
    const i = ref ? list.findIndex((c) => c?.ref === ref) : -1;
    if (i >= 0) openRow(i, list[i]);
  });
  useEffect(() => {
    let off = false;
    firstRoster.current?.then((r) => { if (!off) onBack(r); });
    return () => { off = true; };
  }, []);

  // On a desk the pane never starts empty: the first time a roster is in
  // (on load, or after signing in) with nothing open, your own training
  // opens in place, with no history entry, so Back still leaves the roster.
  // Never a client's: opening one logs a look in their access log, and a
  // look is only ever the trainer's own choice. A narrow window doesn't use
  // up the default: widening to a desk later still opens it, once.
  const deskOpened = useRef(false);
  const openDesk = useEffectEvent(() => {
    if (deskOpened.current || !window.matchMedia?.(WIDE_QUERY).matches) return;
    deskOpened.current = true;
    if (!open) showClient(-1, SELF_ROW, { quiet: true });
  });
  useEffect(() => {
    if (phase === "signedOut") deskOpened.current = false;
    if (phase !== "roster") return;
    const mq = window.matchMedia?.(WIDE_QUERY);
    const onChange = () => openDesk();
    onChange();
    mq?.addEventListener?.("change", onChange);
    return () => mq?.removeEventListener?.("change", onChange);
  }, [phase]);

  const closeClient = () => {
    if (window.history.state?.view === "client") window.history.back();
    else clearPane();
  };

  const onPop = useEffectEvent((e) => {
    const st = e.state;
    const c = st?.view !== "client" ? null : st.self === true ? SELF_ROW : clients[st.i];
    if (c && c.ref === entryRef.current) {
      if (open?.ref !== c.ref) showClient(st.i, c);
    } else {
      clearPane();
    }
  });
  useEffect(() => {
    const h = (e) => onPop(e);
    window.addEventListener("popstate", h);
    return () => window.removeEventListener("popstate", h);
  }, []);

  // Review without the roster (desk): J opens the next client, K the one
  // before, each with the pane's settle; K from the first client opens your
  // own training. Each step is the trainer's own key, so it logs a look as a
  // click does. Never while typing, with a modifier held, or with a sheet open.
  const stepClient = (by) => {
    if (!clients.length) return;
    const at = !open || open.ref === SELF_REF ? -1 : clients.findIndex((c) => c.ref === open.ref);
    const to = at + by;
    if (to === -1) openSelf();
    else if (to >= 0 && to < clients.length) openClient(to);
  };
  const onReviewKey = useEffectEvent((e) => {
    if (phase !== "roster" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key !== "j" && e.key !== "k") return;
    const t = /** @type {HTMLElement | null} */ (e.target);
    if (t?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
    if (document.querySelector('[role="dialog"]')) return;
    if (!window.matchMedia?.(WIDE_QUERY).matches) return;
    e.preventDefault();
    stepClient(e.key === "j" ? 1 : -1);
  });
  useEffect(() => {
    const h = (e) => onReviewKey(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // `ref` is the pane's own client, the one its confirm sheet names. False
  // keeps the sheet open with a line saying it didn't go through; a 404
  // means it had already ended.
  const removeClient = async (ref) => {
    const r = await call("/api/trainer/clients", { remove: ref });
    if (r.status === 401) { reset(); setPhase("signedOut"); return true; }
    if (r.status !== 200 && r.status !== 404) return false;
    if (open?.ref === ref) closeClient();
    await loadRoster();
    return true;
  };

  // ── Changes to a client's plan ────────────────────────────────────────────

  // The pane's change route: its grant and today's date ride every call.
  const changePlan = async (ref, body) => {
    const r = await call("/api/trainer/change", { ...body, ref, today: todayLocalIso() });
    if (r.status === 401) { reset(); setPhase("signedOut"); }
    else if (r.status === 403 && r.body.needsTerms) toTerms();
    return r;
  };

  // The pane's note route (POST /api/trainer/note): its grant and today's date ride every call.
  const notePlan = async (ref, body) => {
    const r = await call("/api/trainer/note", { ...body, ref, today: todayLocalIso() });
    if (r.status === 401) { reset(); setPhase("signedOut"); }
    else if (r.status === 403 && r.body.needsTerms) toTerms();
    return r;
  };

  // A fresh Face ID for a change: the quiet sign-in again, for the name
  // signed in, which mints a new session. False when cancelled or failed.
  const confirmFaceId = async () => {
    const name = (who || me || "").trim();
    if (!name) return false;
    let auth;
    try {
      auth = await authenticatePasskey(name, { quiet: true });
    } catch {
      return false;
    }
    if (!auth?.authToken) return false;
    const r = await call("/api/trainer/session", { authToken: auth.authToken, profile: name });
    if (r.status === 200) {
      if (typeof r.body.name === "string") setMe(r.body.name);
      return true;
    }
    if (r.status === 401) { reset(); setPhase("signedOut"); }
    else if (r.status === 403 && r.body.needsTerms) toTerms();
    return false;
  };

  // After a send or a withdraw the open pane reloads in place: no "One
  // moment", so its place on the page and its last line stay. A reply that
  // lands after another client opened, or behind a later reload, is dropped
  // (null). True when the pane reloaded, false when it didn't.
  const refreshPane = async (ref) => {
    const seq = paneSeq.current;
    const mine = ++refreshSeq.current;
    const r = await call("/api/trainer/client", { ref, today: todayLocalIso() });
    if (seq !== paneSeq.current || mine !== refreshSeq.current) return null;
    if (r.status === 200 && r.body.view) { setPane({ ref, state: "ready", client: r.body.client, view: r.body.view, notes: r.body.notes ?? null, self: r.body.self === true }); return true; }
    if (r.status === 404) setPane({ ref, state: "missing" });
    else if (r.status === 401) { reset(); setPhase("signedOut"); }
    else if (r.status === 403 && r.body.needsTerms) toTerms();
    return false;
  };

  // ── A session with a client ───────────────────────────────────────────────

  // /trainer/coach runs it on this device. The ref rides the fragment, which
  // never reaches a server or analytics (components/AnalyticsScrubbed.jsx
  // drops it), and the coach page takes it out of the address bar as it
  // opens. The name signed in goes along in memory only, for the Face ID a
  // send may ask for, and the ref stays in memory (backTo) so the pane opens
  // again on the way back. lib/session-source is loaded on the tap, so the
  // device stores stay out of the /trainer bundle; from the tap on they run
  // here as they do on /trainer/coach, which opens next.
  const runSession = async (ref, letter) => {
    const name = (who || me || "").trim();
    backTo.set(ref);
    try {
      const { coachTrainer } = await import("@/lib/session-source");
      coachTrainer.set(name || null);
    } catch {
      // Offline before the page loaded: the coach page asks for Face ID by name, and says when it can't.
    }
    // Untyped: the forward slide, as Home to a session.
    withNavTransition(() => router.push(`/trainer/coach#${new URLSearchParams({ ref, letter })}`));
  };

  // ── The invite ────────────────────────────────────────────────────────────

  const issue = async () => {
    const seq = ++inviteSeq.current;
    setInvite({ issuing: true });
    const r = await call("/api/trainer/invite", { action: "issue" });
    if (seq !== inviteSeq.current) return;
    if (r.status === 200 && r.body.code) {
      setInvite({ code: r.body.code, expiresAt: r.body.expiresAt, issuedAt: Date.now() });
    } else if (r.status === 401) {
      reset(); setPhase("signedOut");
    } else {
      setInvite({ error: r.status === 503 ? APPLY_COPY.notOpen : replyError(r) });
    }
  };
  const closeInvite = () => { inviteSeq.current += 1; setInvite(null); };

  // Back, not a push, as on the other pages under Profile: a pushed /profile
  // would leave this page behind it. An open client's own entry sits on top,
  // so step past that too.
  const toProfile = () => withNavTransition(() => {
    const steps = window.history.state?.view === "client" ? 2 : 1;
    if (window.history.length <= steps) router.replace("/profile");
    else if (steps === 2) window.history.go(-2);
    else router.back();
  }, "nav-back");
  // Signed out on a page opened cold (a shared link or a typed address: this
  // page was the document the browser loaded, not a route reached inside the
  // app) there is no Profile to go back to, so the row is the public pages'
  // "← Heatwayve" to /. Read from the navigation entry, never the device's stores.
  const [openedCold] = useState(() => {
    try {
      const entry = performance.getEntriesByType("navigation")[0];
      return !!entry && new URL(entry.name).pathname === window.location.pathname;
    } catch { return false; }
  });
  const outside = phase === "signedOut" && openedCold;
  const toHome = () => withNavTransition(() => router.push("/"), "nav-back");
  // The house back row, as Profile's "← Home": the text link, its label in ink2.
  const profileRow = (style) => (
    <button type="button" onClick={outside ? toHome : toProfile} style={{ ...BTN.text, color: T.ink2, ...style }}>
      <Glyph name="arrowLeft" size={12} color={T.ink3}/> {outside ? "Heatwayve" : "Profile"}
    </button>
  );

  // ── Render ────────────────────────────────────────────────────────────────

  // A session with the open client run on this device and not sent yet, for
  // their pane. lib/session-source is loaded once a client's pane is up, as
  // on the tap that runs one; it only reads here.
  const [unsent, setUnsent] = useState(/** @type {{ ref: string, draft: any } | null} */ (null));
  const unsentRef = phase === "roster" && open && pane?.ref === open.ref && pane.state === "ready" && !pane.self ? pane.ref : null;
  useEffect(() => {
    if (!unsentRef) return undefined;
    let live = true;
    import("@/lib/session-source")
      .then((m) => { if (live) setUnsent({ ref: unsentRef, draft: m.unsentDraft(unsentRef) }); })
      .catch(() => {});
    return () => { live = false; };
  }, [unsentRef]);

  const root = {
    className: "forge-wide",
    style: { paddingTop: 72, paddingBottom: 48, fontFamily: T.text, color: T.ink, WebkitFontSmoothing: "antialiased" },
  };

  if (phase !== "roster") {
    return (
      <div {...root}>
        <div className="forge-wide-solo">
          {profileRow({ marginBottom: 32 })}
          {phase === "loading" && <div role="status" style={{ fontSize: 13, color: T.ink2 }}>One moment</div>}
          {phase === "error" && (
            <>
              <div style={kickerStyle}>For trainers</div>
              <h1 style={h1Style}>Your clients</h1>
              <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6 }}>Couldn't load your clients just now.</p>
              <button type="button" onClick={() => { setPhase("loading"); loadRoster(); }} className="forge-press forge-tint" style={{ ...BTN.quiet, width: "100%", marginTop: 12 }}>Try again</button>
            </>
          )}
          {phase === "signedOut" && (
            <>
              <div style={kickerStyle}>For trainers</div>
              <h1 style={h1Style}>Your clients</h1>
              <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, margin: "0 0 32px" }}>Sign in to see training your clients share with you.</p>
              <NameField inputRef={nameRef} disabled={busy}/>
              <button type="button" onClick={signIn} aria-disabled={busy} className="forge-press forge-lift" {...pressLiftHandlers}
                style={{ ...BTN.commit, opacity: busy ? 0.6 : 1 }}>
                {busy ? "One moment" : "Sign in with Face ID"}
              </button>
            </>
          )}
          {phase === "apply" && (
            <ApplyPanel who={me || who} askName={!who} nameRef={nameRef} busy={busy} result={applyResult}
              about={about} link={link} onAbout={setAbout} onLink={setLink} onSend={sendApplication}/>
          )}
          {(phase === "upgrade" || phase === "terms") && (
            <UpgradePanel terms={phase === "terms"} who={me || who} askName={phase === "terms" && !who}
              nameRef={nameRef} busy={busy} onAgree={agree}/>
          )}
          {legacy && (
            <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "16px 0 0" }}>
              This needs a passkey for heatwayve.app. Update it in the Heatwayve app on your phone, then sign in here.
            </p>
          )}
          <div role="status" aria-live="polite" style={{ fontSize: 12, color: T.ink2, marginTop: 10, minHeight: 16 }}>
            {notOpen ? APPLY_COPY.notOpen : error || ""}
          </div>
        </div>
      </div>
    );
  }

  const selected = open ? clients.findIndex((c) => c.ref === open.ref) : -1;
  // A kept session reads on the day it was kept, on this device's calendar.
  const todayIso = todayLocalIso();
  const selfOpen = open?.ref === SELF_REF;
  const shown = open && pane?.ref === open.ref ? pane : null;
  return (
    <div {...root} data-view={open ? "client" : "roster"}>
      {/* Above both columns; under 640 the open client's own row stands in. The shell's gap spaces it. */}
      <div className="forge-wide-back">{profileRow()}</div>
      <div className="forge-wide-roster">
        <div style={kickerStyle}>For trainers</div>
        <h1 style={{ ...h1Style, marginBottom: 20 }}>Your clients</h1>
        {/* Your own training, pinned first; a hairline sets it apart from clients. */}
        <div data-self-row="" style={{ borderTop: `1px solid ${T.rule}`, borderBottom: `1px solid ${T.rule}` }}>
          <button type="button" onClick={openSelf} aria-current={selfOpen ? "true" : undefined}
            className="forge-press forge-tint" style={rowStyle}>
            {selfOpen && <span aria-hidden="true" style={openMark}/>}
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={rowTitle}>Your training</span>
              <span style={rowLine}>As you&apos;d share it, read only</span>
            </span>
            <span className="forge-wide-n-only" style={{ flexShrink: 0, lineHeight: 0 }}>
              <Glyph name="arrowRight" size={12} color={T.ink3}/>
            </span>
          </button>
        </div>
        {clients.length === 0 ? (
          <p className="forge-wide-n-only" style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, margin: "14px 0 0" }}>{EMPTY_ROSTER}</p>
        ) : (
          <ul aria-label="Clients" style={{ listStyle: "none", margin: "16px 0 0", padding: 0, borderTop: `1px solid ${T.rule}` }}>
            {clients.map((c, i) => {
              const line = rosterLine(c, todayIso);
              const pct = rosterRhythm(c.signal);
              const current = i === selected;
              const arrived = !!known && !known.has(c.ref);
              const card = (
                <div style={{ borderBottom: `1px solid ${T.rule}` }}>
                  <button type="button" onClick={() => openClient(i)} aria-current={current ? "true" : undefined}
                    className="forge-press forge-tint" style={cardButton}>
                    {current && <span aria-hidden="true" style={openMark}/>}
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={cardTitle}>{c.name || "Your client"}</span>
                      <span className="forge-wide-signal" title={line} style={cardLine}>
                        <Nums text={line}/>
                      </span>
                    </span>
                    {pct !== null && <RhythmMark pct={pct}/>}
                    <span className="forge-wide-n-only" style={{ flexShrink: 0, lineHeight: 0 }}>
                      <Glyph name="arrowRight" size={12} color={T.ink3}/>
                    </span>
                  </button>
                </div>
              );
              // Reduced motion: it appears.
              return (
                <li key={c.ref} data-arrived={arrived ? "" : undefined}>
                  {arrived ? <Fade opaque={prefersReducedMotion()}>{card}</Fade> : card}
                </li>
              );
            })}
          </ul>
        )}
        {/* A quiet text row under the rows: the clients lead. */}
        <button type="button" onClick={issue} data-add-client=""
          style={{ ...BTN.text, color: T.ink2, fontSize: 14, minHeight: 44, marginTop: 8, padding: clients.length ? "0 8px" : 0 }}>
          <Glyph name="plus" size={12} color={T.ink3}/> Add a client
        </button>
        <div style={{ marginTop: 28, fontSize: 12, color: T.ink2 }}>
          {me && <div style={{ marginBottom: 4 }}>Signed in as {me}</div>}
          <button type="button" onClick={() => setSignOutOpen(true)} style={{ ...BTN.text, padding: "8px 0" }}>Sign out</button>
        </div>
        {signOutOpen && <SignOutSheet onPick={(everywhere) => { setSignOutOpen(false); signOut(everywhere); }} onClose={() => setSignOutOpen(false)}/>}
      </div>

      <div className="forge-wide-main" ref={mainRef} style={{ minWidth: 0 }}>
        {open && (
          // The tier class sits on the wrapper: the button's inline display would beat it.
          <div className="forge-wide-n-only">
            <button type="button" onClick={closeClient} style={{ ...BTN.text, color: T.ink2, marginBottom: 32 }}>
              <Glyph name="arrowLeft" size={12} color={T.ink3}/> Clients
            </button>
          </div>
        )}
        {!open && (
          <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, margin: "8px 0 0" }}>
            {clients.length === 0 ? EMPTY_ROSTER : "Pick a client to see their training."}
          </p>
        )}
        {shown?.state === "loading" && (
          <div role="status" data-pane-wait="">
            <span style={SR_ONLY}>One moment</span>
            {PANE_RULES.map((top, i) => (
              <span key={i} aria-hidden="true" className="forge-pane-rule"
                style={{ display: "block", height: 1, background: T.ruleFaint, marginTop: top, width: i === 0 ? "46%" : "100%", animationDelay: `${150 + 70 * i}ms` }}/>
            ))}
          </div>
        )}
        {(shown?.state === "missing" || shown?.state === "error") && (
          <div>
            <p style={{ fontSize: 15, color: T.ink, margin: "0 0 14px" }}>
              {shown.state === "missing" ? "Not shared with you now." : "Couldn't open that just now."}
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {shown.state === "error" && (
                <button type="button" onClick={() => showClient(open.i, open)} className="forge-press forge-tint" style={BTN.quiet}>Try again</button>
              )}
              <button type="button" onClick={() => { closeClient(); loadRoster(); }} className="forge-press forge-tint" style={BTN.quiet}>Back to clients</button>
            </div>
          </div>
        )}
        {shown?.state === "ready" && (
          <div key={shown.ref} className="forge-pane-in" data-pane-in="">
          <TrainerClientView key={shown.ref} client={shown.client} view={shown.view} self={shown.self}
            lastLooked={open.lastLooked} now={loadedAt} onRemove={shown.self ? undefined : () => removeClient(shown.ref)}
            onChange={shown.self ? undefined : (body) => changePlan(shown.ref, body)}
            notes={shown.self ? null : shown.notes ?? null}
            onNote={shown.self ? undefined : (body) => notePlan(shown.ref, body)}
            onFaceId={shown.self ? undefined : confirmFaceId}
            onChanged={shown.self ? undefined : () => refreshPane(shown.ref)}
            clientRef={shown.self ? null : shown.ref} onExport={exportCsv}
            onRunSession={shown.self ? undefined : (letter) => runSession(shown.ref, letter)}
            unsent={!shown.self && unsent?.ref === shown.ref ? unsent.draft : null}
            signal={!shown.self && selected >= 0 ? clients[selected].signal ?? null : null} onClose={closeClient}/>
          {/* The next client, without going back to the roster (J does the same on a desk). */}
          {clients[selected + 1] && (
            <button type="button" onClick={() => openClient(selected + 1)} data-next-client="" className="forge-press forge-tint"
              aria-keyshortcuts="J"
              style={{ ...BTN.text, display: "flex", alignItems: "center", gap: 8, width: "100%", minHeight: 52, marginTop: 36, padding: "0 2px",
                borderTop: `1px solid ${T.rule}`, color: T.ink2, fontSize: 14 }}>
              <span style={{ flex: 1, textAlign: "left" }}>Next: <span style={{ color: T.ink }}>{clients[selected + 1].name || "Your client"}</span></span>
              <Glyph name="arrowRight" size={12} color={T.ink3}/>
            </button>
          )}
          </div>
        )}
      </div>

      {invite && (
        <InviteSheet invite={invite} onIssue={issue} onClose={closeInvite} onUsed={loadRoster}/>
      )}
    </div>
  );
}

const EMPTY_ROSTER = "No clients yet. Show them a code; they add you under Profile.";

function NameField({ inputRef, disabled }) {
  return (
    <>
      <label htmlFor="hw-trainer-name" style={{ display: "block", fontSize: 13, color: T.ink2, marginBottom: 6 }}>Your Heatwayve name</label>
      <input id="hw-trainer-name" ref={inputRef} defaultValue="" autoComplete="username" autoCapitalize="none"
        autoCorrect="off" spellCheck={false} disabled={disabled}
        style={{ width: "100%", boxSizing: "border-box", height: 48, padding: "0 14px", fontFamily: T.text, fontSize: 16, color: T.ink, background: "transparent", border: `1px solid ${T.ink3}`, borderRadius: T.r, marginBottom: 20 }}/>
    </>
  );
}

/** @type {import("react").CSSProperties} */
const fieldLabel = { display: "block", fontSize: 13, color: T.ink2, marginBottom: 6 };
/** @type {import("react").CSSProperties} */
const fieldStyle = {
  width: "100%", boxSizing: "border-box", padding: "12px 14px", fontFamily: T.text, fontSize: 16, color: T.ink,
  background: "transparent", border: `1px solid ${T.ink3}`, borderRadius: T.r,
};

// What being a trainer means, and the name clients see.
function Pitch({ who }) {
  return (
    <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, margin: "0 0 20px" }}>
      {"See your clients' training, never their photos, bodyweight, sleep or why they're on a breather, and change their plan when they allow it. "
        + (who ? `They approve you with Face ID, can stop any time, and see you as ${who}.` : "They approve you with Face ID and can stop any time.")}
    </p>
  );
}

// The Trainer Terms summary, the commit, and the 18+ and Terms line under
// it: the commit is the acceptance.
function TermsCommit({ label, busy, onCommit }) {
  const line = TRAINER_TERMS_COPY.line;
  const cut = line.indexOf("Trainer Terms");
  return (
    <>
      <ul style={{ listStyle: "none", margin: "0 0 24px", padding: 0, borderTop: `1px solid ${T.rule}` }}>
        {TRAINER_TERMS_COPY.summary.map((s) => (
          <li key={s} style={{ padding: "12px 2px", borderBottom: `1px solid ${T.rule}`, fontSize: 14, color: T.ink, lineHeight: 1.5 }}>{s}</li>
        ))}
      </ul>
      <button type="button" onClick={onCommit} aria-disabled={busy} aria-describedby="hw-trainer-terms"
        className="forge-press forge-lift" {...pressLiftHandlers} style={{ ...BTN.commit, opacity: busy ? 0.6 : 1 }}>
        {busy ? "One moment" : label}
      </button>
      <p id="hw-trainer-terms" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "10px 0 0" }}>
        {cut >= 0 ? (
          <>
            {line.slice(0, cut)}
            <a href={TRAINER_TERMS_COPY.href} target="_blank" rel="noopener noreferrer"
              style={{ color: "inherit", textDecoration: "underline", textUnderlineOffset: 3 }}>Trainer Terms</a>
            {line.slice(cut + "Trainer Terms".length)}
          </>
        ) : line}
      </p>
    </>
  );
}

// Not a trainer yet: the application, or where it stands once sent.
function ApplyPanel({ who, askName, nameRef, busy, result, about, link, onAbout, onLink, onSend }) {
  const counting = about.length >= ABOUT_COUNT_FROM;
  return (
    <>
      <div style={kickerStyle}>For trainers</div>
      <h1 style={h1Style}>Heatwayve for trainers</h1>
      {result ? (
        // Replaces the form and its Send button: announced, and focus lands here.
        <div data-apply-result={result.kind} role="status" tabIndex={-1} ref={focusOnMount} style={{ outline: "none" }}>
          <p style={{ fontSize: 15, color: T.ink, lineHeight: 1.5, margin: "0 0 8px" }}>
            {result.kind === "sent" ? APPLY_COPY.sent : result.kind === "applied" ? APPLY_COPY.applied : deniedLine(result.nextAt)}
          </p>
          <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, margin: 0 }}>{APPLY_COPY.carryOn}</p>
        </div>
      ) : (
        <>
          <Pitch who={who}/>
          <p style={{ fontSize: 14, color: T.ink, lineHeight: 1.6, margin: "0 0 20px" }}>{APPLY_COPY.lead}</p>
          {askName && <NameField inputRef={nameRef} disabled={busy}/>}
          <label htmlFor="hw-apply-about" style={fieldLabel}>{APPLY_COPY.aboutLabel}</label>
          <textarea id="hw-apply-about" value={about} onChange={(e) => onAbout(e.target.value)} maxLength={ABOUT_MAX}
            rows={4} placeholder={APPLY_COPY.aboutHint} disabled={busy} aria-describedby={counting ? "hw-apply-count" : undefined}
            style={{ ...fieldStyle, display: "block", resize: "vertical", lineHeight: 1.45 }}/>
          {/* The count shows near the limit only; the line keeps its height so nothing jumps. */}
          <div id="hw-apply-count" style={{ fontSize: 12, color: T.ink2, textAlign: "right", minHeight: 16, margin: "4px 0 12px" }}>
            {counting ? <Nums text={`${ABOUT_MAX - about.length} left`}/> : null}
          </div>
          <label htmlFor="hw-apply-link" style={fieldLabel}>{APPLY_COPY.linkLabel}</label>
          <input id="hw-apply-link" type="url" inputMode="url" value={link} onChange={(e) => onLink(e.target.value)}
            maxLength={LINK_MAX} placeholder={APPLY_COPY.linkHint} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            disabled={busy} style={{ ...fieldStyle, height: 48, padding: "0 14px", marginBottom: 24 }}/>
          <TermsCommit label={APPLY_COPY.send} busy={busy} onCommit={onSend}/>
        </>
      )}
    </>
  );
}

// The admin setting up directly, or a trainer who never accepted the Trainer Terms.
function UpgradePanel({ terms, who, askName, nameRef, busy, onAgree }) {
  return (
    <>
      <div style={kickerStyle}>For trainers</div>
      <h1 style={h1Style}>{terms ? "The Trainer Terms" : "Heatwayve for trainers"}</h1>
      <Pitch who={who}/>
      {askName && <NameField inputRef={nameRef} disabled={busy}/>}
      <TermsCommit label={terms ? "Agree with Face ID" : "Set me up as a trainer"} busy={busy} onCommit={onAgree}/>
    </>
  );
}

// "Add a client": the code, how the client uses it, and whether they have.
// It polls while open and visible, and stops after 20 minutes. Sheets carry
// no press visuals.
/** Sign out of this device, or of every device the trainer session is on. */
function SignOutSheet({ onPick, onClose }) {
  const { containerRef, onKeyDown } = useInlineModalA11y(true, onClose);
  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="trainer-signout-title" tabIndex={-1}
        onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum"
        style={{ padding: "26px 24px calc(24px + env(safe-area-inset-bottom))", width: "100%", animation: `slideUp 260ms ${T.ease}`, boxSizing: "border-box", outline: "none", fontFamily: T.text, color: T.ink }}>
        <div id="trainer-signout-title" style={{ fontSize: 18, fontWeight: 500, lineHeight: 1.3, marginBottom: 6 }}>Sign out</div>
        <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: "0 0 18px" }}>Everywhere ends this trainer sign-in on every device. Your training app stays signed in.</p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" onClick={() => onPick(false)} style={BTN.quiet}>This device</button>
          <button type="button" onClick={() => onPick(true)} style={BTN.quiet}>Everywhere</button>
        </div>
        <button type="button" onClick={onClose} style={{ ...BTN.text, padding: "8px 0", display: "block", margin: "18px auto 0" }}>Cancel</button>
      </div>
    </div>
  );
}

function InviteSheet({ invite, onIssue, onClose, onUsed }) {
  const { containerRef, onKeyDown } = useInlineModalA11y(true, onClose);
  const [status, setStatus] = useState(null); // { code, status, usedBy } for the code shown
  const [now, setNow] = useState(invite.issuedAt || 0);
  const [shared, setShared] = useState(null);
  const [cancelFailed, setCancelFailed] = useState(/** @type {string | null} */ (null)); // the code a cancel failed for
  const code = invite.code || null;
  const usedNow = useEffectEvent(() => { onUsed?.(); });
  // The code that reached a final status (used, run out, cancelled): its
  // poll stops and coming back to the tab does not start it again.
  const finalFor = useRef(/** @type {string | null} */ (null));

  useEffect(() => {
    if (!code) return undefined;
    let off = false;
    let timer = null;
    const stopAt = invite.issuedAt + POLL_FOR_MS;
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    const tick = async () => {
      if (finalFor.current === code) { stop(); return; }
      const t = Date.now();
      setNow(t);
      if (t >= invite.expiresAt) { finalFor.current = code; stop(); return; }
      if (t > stopAt || document.visibilityState !== "visible") return;
      const r = await call("/api/trainer/invite");
      if (off || finalFor.current === code || r.status !== 200) return;
      const st = r.body.status;
      if (st === "used" || st === "expired") {
        finalFor.current = code;
        stop();
        setStatus({ code, status: st, usedBy: r.body.usedBy ?? null });
        if (st === "used") usedNow();
      }
    };
    const start = () => { if (!timer) timer = setInterval(tick, POLL_MS); };
    const onVisible = () => {
      if (finalFor.current === code) return;
      if (document.visibilityState === "visible") { tick(); start(); } else stop();
    };
    start();
    document.addEventListener("visibilitychange", onVisible);
    return () => { off = true; stop(); document.removeEventListener("visibilitychange", onVisible); };
  }, [code, invite.issuedAt, invite.expiresAt]);

  const mine = status?.code === code ? status : null;
  // A new code starts its own clock; the last tick may belong to the old one.
  const at = Math.max(now, invite.issuedAt || 0);
  const state = mine?.status === "used" ? "used"
    : mine?.status === "expired" || mine?.status === "cancelled" || (code && at >= invite.expiresAt) ? "expired"
    : "pending";
  const minsLeft = code ? Math.max(0, Math.ceil((invite.expiresAt - at) / 60_000)) : 0;

  const onShare = async () => {
    const url = shareUrl(code);
    try {
      if (typeof navigator.share === "function") { await navigator.share({ url }); return; }
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
    try { await navigator.clipboard.writeText(url); setShared("copied"); } catch { setShared("fail"); }
  };
  const onCancel = async () => {
    setCancelFailed(null);
    const r = await call("/api/trainer/invite", { action: "cancel" });
    if (r.status === 200) { finalFor.current = code; setStatus({ code, status: "cancelled", usedBy: null }); }
    else setCancelFailed(code);
  };

  // A final status (used, run out, cancelled) is what to read: it leads, and
  // the dead code fades under it.
  const final = state !== "pending";
  const statusText = !code ? ""
    : mine?.status === "cancelled" ? "Cancelled. This code no longer works."
    : state === "used" ? `${mine.usedBy || "Your client"} is in.`
    : state === "expired" ? "This code has run out."
    : "Waiting for them…";

  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="trainer-invite-title" tabIndex={-1}
        onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum"
        style={{ padding: "26px 24px calc(24px + env(safe-area-inset-bottom))", width: "100%", animation: `slideUp 260ms ${T.ease}`, boxSizing: "border-box", outline: "none", fontFamily: T.text, color: T.ink }}>
        <div id="trainer-invite-title" style={{ fontSize: 18, fontWeight: 500, lineHeight: 1.3, marginBottom: 14 }}>Show them this</div>

        {invite.issuing && <div role="status" style={{ fontSize: 13, color: T.ink2, minHeight: 32 }}>One moment</div>}
        {invite.error && <div role="status" style={{ fontSize: 14, color: T.ink2, lineHeight: 1.5 }}>{invite.error}</div>}
        {/* Not open yet stays so until launch; a retry can't change it. */}
        {invite.error && invite.error !== APPLY_COPY.notOpen && (
          <button type="button" onClick={onIssue} style={{ ...BTN.quiet, marginTop: 14 }}>Try again</button>
        )}
        {code && (
          // One live region throughout, so a change is announced. It sits first
          // in the DOM; while the code is live, order moves it below the how-to.
          <div style={{ display: "flex", flexDirection: "column" }}>
            {/* The QR only while the code works. Its light plate lines up with
                the text's left edge, inside the sheet's padding. */}
            {state === "pending" && (
              <div data-qr="" style={{ margin: "0 0 14px", width: QR_PX }}>
                <QrCode text={shareUrl(code)} width={QR_PX} height={QR_PX}/>
              </div>
            )}
            <div role="status" aria-live="polite" data-final={final ? "" : undefined}
              style={final
                ? { fontSize: 15, fontWeight: 500, color: T.ink, lineHeight: 1.4, margin: "0 0 10px", minHeight: 20 }
                : { order: 3, fontSize: 14, color: T.ink, margin: "14px 0 18px", minHeight: 20 }}>
              {statusText}
            </div>
            <div data-code="" style={{ fontFamily: T.measured, fontSize: 22, color: final ? T.ink3 : T.ink, margin: "0 0 14px", opacity: final ? 0.3 : 1 }}>
              {formatCode(code)}
            </div>
            {!final && (
              <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: "0 0 4px" }}>
                In Heatwayve, they go to Profile → Add a trainer and type this code. Works once, until <span style={{ fontFamily: T.measured }}>{clockTime(invite.expiresAt)}</span>.
              </p>
            )}
            {state === "pending" && (
              <p style={{ fontSize: 12, color: T.ink2, margin: 0 }}><Nums text={`${minsLeft} min left`}/></p>
            )}
            <div style={{ order: 4, display: "flex", gap: 10, flexWrap: "wrap", marginTop: final ? 18 : 0 }}>
              {state === "pending" && (
                <>
                  <button type="button" onClick={onShare} style={BTN.quiet}>{shared === "copied" ? "Copied" : "Share link"}</button>
                  <button type="button" onClick={onCancel} style={BTN.quiet}>Cancel code</button>
                </>
              )}
              {state !== "pending" && (
                <button type="button" onClick={onIssue} style={BTN.quiet}>New code</button>
              )}
            </div>
            {shared === "fail" && <div style={{ order: 5, fontSize: 12, color: T.ink2, marginTop: 8 }}>Couldn't reach the clipboard. Read the code out instead.</div>}
            {cancelFailed === code && state === "pending" && <div role="status" style={{ order: 5, fontSize: 12, color: T.ink2, marginTop: 8 }}>Couldn't cancel that just now. Try again.</div>}
          </div>
        )}
        <button type="button" onClick={onClose} style={{ ...BTN.text, width: "100%", justifyContent: "center", padding: 12, marginTop: 14 }}>
          Done
        </button>
      </div>
    </div>
  );
}
