"use client";

// components/TrainerClientView.jsx
// ─────────────────────────────────────────────────────────────────────────────
// One client's training, as their trainer sees it: the pane of /trainer.
// With `self`, the trainer's own training through the same projection: no
// sharing dates, no looks, nothing to stop. When the client has the trainer's
// changes on, the view carries their plan: the trainer can change it, and
// the client sees every change and can undo it (the plan section below).
// The trainer can also run a session with them on /trainer/coach and see
// what became of each one sent (Sessions you ran), which stays listed after
// changes stop (view.ran). Otherwise read only. Every number is computed here from the projection the trainer
// routes send (lib/trainer-view.js projectForTrainer), with the same pure
// functions the client's own Lab uses. Nothing about the viewer's own device
// is read: an unsent coached draft for this client comes from the parent
// (unsent). Sessions carry synthetic ids, so nothing here parses an id as a
// time. The trainer can also leave the client short notes, one way: a form
// tip on a lift (Plan tab) and a note under a logged session (Sessions tab),
// through onNote (POST /api/trainer/note); each shows the client's reaction.
// ─────────────────────────────────────────────────────────────────────────────

import { Fragment, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { T, DISPLAY, heatMark, heatMarkHeight, heatForRpe } from "@/lib/tokens";
import { pressLiftHandlers } from "@/lib/press-lift";
import { useInlineModalA11y } from "@/lib/a11y";
import Glyph from "@/components/Glyph";
import { BTN, Tag, TabStrip, TabPanel } from "@/components/ui";
import { InkSpark, LineChart } from "@/components/LiftCharts";
import { mainLiftTrend } from "@/lib/analytics";
import { auditHistoryVolume, AUDIT_MUSCLE_ORDER } from "@/lib/volume-audit";
import { makeDayContext, weeklyStrength } from "@/lib/day-state";
import { isResting } from "@/lib/breaks";
import { localDateStr, todayLocalIso, addDaysIso, isoDayMonth, jsDow } from "@/lib/dates";
import { runsWeekFor, SELF_REF } from "@/lib/trainer-view";
import { ledgerFor, ledgerKg, ledgerReps, ledgerRepsText, ledgerSetText, ledgerVolumeText, ledgerSetsShown, ledgerMarkText } from "@/lib/trainer-ledger";
import { exportFilename } from "@/lib/trainer-export";
import {
  MAX_OPS, MAX_KG, REP_LIMITS, TIMED_SECONDS, WEEK_JUMP_FRACTION, BIG_DROP_FRACTION,
  SESSION_KIND, SESSIONS_PER_WEEK, AUTO_KEEP_MS, sessionDayWords,
} from "@/lib/trainer-change";
import { EFFECTIVE_REP_BAND } from "@/lib/rep-band";
import { nextRung, snapToImplement, isBodyweightMovement } from "@/lib/lift-translations";
import { timedTargetFor, nextStrengthIdx, SESSIONS } from "@/lib/programme";
import { TIP_KIND, NOTE_KIND, NOTE_MAX_CHARS, REACTION_WORDS, NOTE_REFUSALS, cleanNoteText } from "@/lib/trainer-notes";

const PAGE = 10;
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BAND = { fresh: "Fresh", normal: "Normal", cooked: "Cooked" };

/** Screen-reader-only text. */
export const SR_ONLY = /** @type {import("react").CSSProperties} */ ({
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1,
  overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
});

/** "Mon 29 Sep" from an ISO date. @param {string} iso */
export function isoDayLabel(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return "";
  const dow = jsDow(String(iso));
  return dow === null ? "" : `${DOW[dow]} ${d} ${MON[m - 1]}`;
}

/** "3 Oct" from epoch ms, in the viewer's own calendar. @param {number} ms */
export function msDayMonth(ms) {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? `${d.getDate()} ${MON[d.getMonth()]}` : "";
}

/** "2 hours ago". Local, so this pane pulls in nothing server-side. */
export function agoText(ms, now) {
  if (!ms || !now) return null;
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 90) return "just now";
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 36) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24); return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** Numbers in a line set in the measured face, words left in the text face. @param {{ text: string }} props */
export function Nums({ text }) {
  const parts = String(text).split(/(\d+(?:\.\d+)?)/);
  return parts.map((p, i) => (i % 2 === 1
    ? <span key={i} style={{ fontFamily: T.measured }}>{p}</span>
    : p));
}

/** A rhythm cell's words: house copy, not the AI formatter. */
export function rhythmCellText(w) {
  if (w.planned === 0 && w.plannedResting > 0) return "paused";
  if (w.partial) return `${w.done} of ${w.plannedSoFar} so far`;
  if (w.plannedResting > 0) return `${w.done}/${w.planned} · part paused`;
  return `${w.done}/${w.planned}`;
}

const loadTypeOf = (s, ex) => s?.loadType ?? ex?.loadType;
const counted = (s) => s && (s.weight != null || (s.reps != null && s.reps !== ""));

/**
 * One exercise's sets as { work, feel }: "100 × 5, 5, 5" and "RPE 8, 8, 8.5"
 * (feel is "" when no effort was logged), or null with no sets. Bodyweight sets
 * (loaded or not) read as reps, or "+10 kg × 8, 8" when added kg is proven
 * (the projection ships 0 otherwise); assisted ones as "20 kg help × 8".
 * A set with no RPE but a RIR reads "RIR 2".
 */
export function setsParts(ex) {
  const sets = (Array.isArray(ex?.sets) ? ex.sets : []).filter(counted);
  if (!sets.length) return null;
  const reps = sets.map((s) => (s.reps == null || s.reps === "" ? "–" : String(s.reps)));
  const load = sets.map((s) => {
    const w = typeof s.weight === "number" ? s.weight : null;
    const lt = loadTypeOf(s, ex);
    if (lt === "assisted_bodyweight") return w && w > 0 ? `${w} kg help` : null;
    if (isBodyweightMovement(lt)) return w && w > 0 ? `+${w} kg` : null;
    return w;
  });
  let work;
  if (load.every((l) => l === null)) work = reps.join(", ");
  else if (load.every((l) => l === load[0])) work = `${load[0]} × ${reps.join(", ")}`;
  else work = sets.map((_, i) => (load[i] === null ? reps[i] : `${load[i]} × ${reps[i]}`)).join(", ");

  const effort = sets.map((s) => (typeof s.rpe === "number" ? { k: "RPE", v: s.rpe } : typeof s.rir === "number" ? { k: "RIR", v: s.rir } : null));
  const known = effort.filter(Boolean);
  let feel = "";
  if (known.length) {
    const one = known.every((e) => e.k === known[0].k) && known.length === effort.length;
    feel = one
      ? `${known[0].k} ${known.map((e) => e.v).join(", ")}`
      : effort.map((e) => (e ? `${e.k} ${e.v}` : "–")).join(", ");
  }
  return { work, feel };
}

/**
 * One exercise's effort per counted set, on the RPE scale (a RIR-only set
 * reads 10 − RIR), null where none was logged: what the row's heat marks draw.
 */
export function setEfforts(ex) {
  return (Array.isArray(ex?.sets) ? ex.sets : []).filter(counted)
    .map((s) => (typeof s.rpe === "number" ? s.rpe : typeof s.rir === "number" ? 10 - s.rir : null));
}

/**
 * The set log's heat marks, one per set, as the athlete's ledger draws them.
 * The RPE words carry the value. `warm` (ms delay, or null): the marks of a
 * session new since the trainer's last look arrive from heat-0 to their own
 * stop, as a logged set's mark does on the session screen (.hw-heat-arrive;
 * reduced motion: at their colour at once).
 */
function EffortTicks({ efforts, warm = null }) {
  if (!efforts.some((e) => e !== null)) return null;
  return (
    <span aria-hidden="true" data-effort-marks="" data-warm={warm !== null ? "" : undefined} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "flex-end", gap: 4, marginLeft: 10, verticalAlign: "baseline" }}>
      {efforts.map((e, i) => e === null
        ? <span key={i} style={{ width: 14, height: 3, background: T.rule, borderRadius: T.rMark }}/>
        : <span key={i} className={warm !== null ? "hw-heat-arrive" : undefined}
          style={/** @type {any} */ ({ width: 14, height: heatMarkHeight(e), ...heatMark(e), borderRadius: T.rMark,
            ...(warm !== null ? { "--heat-to": heatForRpe(e), "--t-bloom": T.tBloom, animationDelay: `${warm}ms` } : null) })}/>)}
    </span>
  );
}

/** Cells apart, in ms, as a rhythm grid fills, oldest first. */
export const RHYTHM_STEP = 30;

/** Rows apart, in ms, as new sessions warm, newest first. */
const WARM_STEP = 60;

/**
 * Sessions new since the trainer's last look: dated after the day of that
 * look, on this device's calendar. Session times never reach the trainer,
 * so a session on the day of the look is never claimed as new. No look yet
 * (a first open) claims nothing.
 * @template {{ date: string, allSkipped?: boolean }} S
 * @param {S[]} newestFirst
 * @param {number | null} lastLooked
 */
export function newSinceLook(newestFirst, lastLooked) {
  if (lastLooked == null || !Number.isFinite(lastLooked)) return [];
  const lookDay = localDateStr(new Date(lastLooked));
  return newestFirst.filter((s) => !s.allSkipped && s.date > lookDay);
}

/**
 * One exercise's sets as one line: "100 × 5, 5, 5 · RPE 8, 8, 8.5".
 * @param {any} ex
 */
export function setsLine(ex) {
  const p = setsParts(ex);
  if (!p) return null;
  return p.feel ? `${p.work} · ${p.feel}` : p.work;
}

/** The point with the highest e1RM, first on ties. */
function bestOf(points) {
  let best = null;
  for (const p of points || []) if (!best || p.est1RM > best.est1RM) best = p;
  return best;
}

/** @type {import("react").CSSProperties} */
const kicker = { fontSize: 13, color: T.ink2, paddingBottom: 8, borderBottom: `1px solid ${T.rule}`, marginBottom: 12 };
/** @type {import("react").CSSProperties} */
const section = { marginTop: 32 };
/** @type {import("react").CSSProperties} */
const tabTop = { marginTop: 24 };

/**
 * @param {{
 *   client: { name: string | null, since?: number | null },
 *   view: any,
 *   lastLooked?: number | null,
 *   now?: number,
 *   onRemove?: () => Promise<boolean> | boolean | void,
 *   self?: boolean,
 *   onChange?: (body: any) => Promise<{ status: number, body: any }>,
 *   onFaceId?: () => Promise<boolean>,
 *   onChanged?: () => Promise<unknown> | unknown,
 *   clientRef?: string | null,
 *   onExport?: (body: { ref: string, today: string }) => Promise<Response | null | undefined>,
 *   onRunSession?: (letter: "A" | "B" | "C") => void,
 *   unsent?: { letter: "A" | "B" | "C", date: string | null, sets: number } | null,
 *   signal?: { lastTrainedDaysAgo: number | null, weekDone: number, weekPlanned: number, rhythmPct: number | null, paused: boolean } | null,
 *   onClose?: () => void,
 *   notes?: { on?: boolean, rows?: any[], budget?: { used: number, of: number, freeAt: number | null } } | null,
 *   onNote?: (body: any) => Promise<{ status: number, body: any }>,
 * }} props
 * notes: the trainer's live notes to this client, as the client route reads
 * them (lib/trainer-notes-store.js dbNotesForTrainer); onNote posts to
 * /api/trainer/note for this client, as onChange does for changes.
 * signal: this client's roster signal (lib/trainer-view.js rosterSignal),
 * for the glance strip; none for your own training. onClose closes the pane.
 * unsent: a session with this client run on this device and not sent yet
 * (lib/session-source.js unsentDraft, read by the parent).
 * clientRef is the ref the parent opened this pane by (a client's; your own
 * training is "me"). onExport posts the body to /api/trainer/export through
 * the parent's fetch, as onChange does, and hands back the raw response; the
 * pane saves it as a file. The ref rides in the body, never a URL.
 * onChange posts to /api/trainer/change for this client (the parent adds
 * the grant and the date); onFaceId runs the trainer's sign-in again for a
 * fresh Face ID; onChanged reloads the pane after a send or a withdraw, and
 * answers false when the reload didn't land. onRunSession opens a session
 * with this client on the trainer's device, at the letter picked.
 */
export default function TrainerClientView({ client, view, lastLooked = null, now = 0, onRemove, self = false, onChange, onFaceId, onChanged, clientRef = null, onExport, onRunSession, unsent: unsentProp = null, signal = null, onClose, notes = null, onNote }) {
  const name = client?.name || null;
  const title = self ? "You" : name || "Your client";
  const todayIso = view?.window?.to;
  const from = view?.window?.from;
  const sessions = useMemo(() => (Array.isArray(view?.sessions) ? view.sessions : []), [view]);
  const tops = useMemo(() => (Array.isArray(view?.tops) ? view.tops : []), [view]);
  const breaks = useMemo(() => (Array.isArray(view?.breaks) ? view.breaks : []), [view]);

  const resting = isResting(breaks);
  const weeks = useMemo(() => (todayIso
    ? rhythmSince(weeklyStrength(makeDayContext({ todayIso, history: sessions, breaks, weekFor: runsWeekFor(view?.schedule) }), { weeks: 24 }), [...tops, ...sessions])
    : []), [todayIso, sessions, tops, breaks, view]);
  // The line leaves cooked sessions out, as the Lab does; the bests count them.
  const line = useMemo(() => mainLiftTrend([...tops, ...sessions]), [tops, sessions]);
  const all = useMemo(() => mainLiftTrend([...tops, ...sessions], { includeCooked: true }), [tops, sessions]);
  const lifts = Object.keys(all);
  // Each main lift's ledger: every set over 24 weeks, then top sets to 12 months.
  const ledgers = useMemo(() => Object.fromEntries(Object.keys(all).map((l) => [l, ledgerFor(view, l)])), [view, all]);
  const audit = useMemo(() => auditHistoryVolume(sessions, { weeks: 2 }), [sessions]);
  const under = audit && !audit.away
    ? AUDIT_MUSCLE_ORDER.filter((m) => audit.perMuscle?.[m]?.status === "under_mev")
    : [];

  // Their notes to this client (null: not read, or your own training): the
  // live tip per lift and note per session, whether the client has notes on,
  // and the week's count. The note sheet edits one at a time.
  const noteRows = useMemo(() => (!self && Array.isArray(notes?.rows) ? notes.rows : []), [self, notes]);
  const tips = useMemo(() => byTarget(noteRows, TIP_KIND), [noteRows]);
  const sessionNotes = useMemo(() => byTarget(noteRows, NOTE_KIND), [noteRows]);
  const notesOn = !self && !!onNote && notes?.on === true;
  const notesOff = !self && !!onNote && notes?.on === false;
  const [noteSheet, setNoteSheet] = useState(/** @type {{ kind: string, target: string, title: string } | null} */ (null));

  const [openLift, setOpenLift] = useState(null);
  const shownLift = openLift && lifts.includes(openLift) ? openLift : lifts[0];
  const [shown, setShown] = useState(PAGE);
  // Sessions and the days started with every set skipped, newest first.
  const newestFirst = useMemo(() => {
    const skippedDays = (Array.isArray(view?.skipped) ? view.skipped : []).map((date) => ({ id: `skipped:${date}`, date, allSkipped: true }));
    return [...sessions, ...skippedDays].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).reverse();
  }, [sessions, view]);
  // New since the last look: their effort marks warm in, newest first.
  const warmAt = useMemo(() => {
    const fresh = self ? [] : newSinceLook(newestFirst, lastLooked);
    return new Map(fresh.map((s, i) => [s.id, i * WARM_STEP]));
  }, [newestFirst, lastLooked, self]);

  // The Sharing sheet: the export and Stop seeing, whose confirm is its second step.
  const [sharing, setSharing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  const closeSharing = () => { if (!removing) { setSharing(false); setConfirming(false); setStopFailed(false); } };
  const { containerRef, onKeyDown } = useInlineModalA11y(sharing, closeSharing);
  // False from onRemove: it didn't go through, so the sheet stays and says so.
  const onStop = async () => {
    if (removing) return;
    setRemoving(true); setStopFailed(false);
    const ok = await onRemove?.();
    setRemoving(false);
    if (ok === false) setStopFailed(true);
    else { setConfirming(false); setSharing(false); }
  };

  const looked = self ? null : agoText(lastLooked, now);
  const since = self ? null : client?.since;
  const sentenceName = name || "They";
  // The plan comes only for a client who has the trainer's changes on.
  const plan = !self && view?.plan && typeof view.plan === "object" ? view.plan : null;
  // Otherwise the sessions the trainer ran still come (view.ran), with no plan.
  const ran = !self && !plan && view?.ran && typeof view.ran === "object" ? view.ran : null;
  const ranRows = useMemo(() => (Array.isArray(ran?.changes) ? ran.changes.filter((c) => c?.kind === SESSION_KIND) : []), [ran]);
  // A session run on this device and not sent yet (the parent reads it).
  const unsent = !self && unsentProp && LETTERS.includes(unsentProp.letter) ? unsentProp : null;
  // What the summary needs of the sessions sent: the plan's, or view.ran's once changes stopped.
  const planAll = useMemo(() => (Array.isArray(plan?.changes) ? plan.changes : []), [plan]);
  const sentSessions = useMemo(() => (plan ? planAll.filter((c) => c?.kind === SESSION_KIND) : ranRows), [plan, planAll, ranRows]);
  const waitingChanges = planAll.filter((c) => c?.kind !== SESSION_KIND && c?.status === "waiting").length;
  const onPhone = sentSessions.filter((c) => c?.status === "seen").length;
  const runBudget = plan ? plan.budget?.sessions : null;
  const runUsed = Number.isFinite(runBudget?.used) ? Number(runBudget.used) : 0;
  const runOf = Number.isFinite(runBudget?.of) ? Number(runBudget.of) : SESSIONS_PER_WEEK;
  // A new session needs the plan's programme; a read-only grant has none.
  const runState = !self && plan?.programme && onRunSession ? {
    next: nextLetter(sentSessions, sessions), full: runUsed >= runOf, used: runUsed, of: runOf,
    freeAt: typeof runBudget?.freeAt === "number" ? runBudget.freeAt : null,
  } : null;
  // Where their changes stand (view.edits); "on" without a plan means it couldn't be read.
  const edits = plan ? "on" : view?.edits === "on" ? "unavailable" : view?.edits;
  const lead = self ? "Read only." : leadLine(edits, name);
  const [planRetrying, setPlanRetrying] = useState(false);
  const [planRetryFailed, setPlanRetryFailed] = useState(false);
  const onPlanRetry = async () => {
    if (planRetrying) return;
    setPlanRetrying(true); setPlanRetryFailed(false);
    const ok = await onChanged?.();
    setPlanRetrying(false);
    if (ok === false) setPlanRetryFailed(true);
  };
  // The export: a client's (the pane only renders while the grant is live) or
  // your own, which the route serves as "me".
  const exportRef = self ? SELF_REF : typeof clientRef === "string" && clientRef ? clientRef : null;
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const onDownload = async () => {
    if (exporting || !exportRef || !onExport) return;
    setExporting(true); setExportFailed(false);
    const ok = await downloadCsv(onExport, exportRef, self ? SELF_REF : "", name);
    setExporting(false);
    if (!ok) setExportFailed(true);
  };

  // The plan's lists the Plan and Sent tabs share.
  const planLifts = useMemo(() => (Array.isArray(plan?.lifts) ? plan.lifts : []), [plan]);
  const planChanges = useMemo(() => planAll.filter((c) => c?.kind !== SESSION_KIND), [planAll]);
  const planBudget = plan?.budget || { used: 0, of: 10, freeAt: null };

  // Tabs: Plan only with changes on, Sent once anything can be listed there.
  // The pick is React state, so a reload of this pane keeps it; the parent
  // keys the pane by client, so another client starts at the default.
  const idBase = useId();
  const hasSent = !!plan || ranRows.length > 0 || !!unsent;
  // What has not landed yet, counted on the Sent tab: changes waiting and sessions on their phone.
  const inFlight = waitingChanges + onPhone;
  const sentLabel = inFlight > 0 ? (
    <>Sent<span aria-hidden="true" data-sent-count="" style={{ fontFamily: T.measured, marginLeft: 6 }}>{inFlight}</span><span style={SR_ONLY}>, {inFlight} waiting</span></>
  ) : "Sent";
  const tabs = [
    plan && { key: "plan", label: "Plan" },
    hasSent && { key: "sent", label: sentLabel },
    { key: "lifts", label: "Lifts" },
    { key: "sessions", label: "Sessions" },
  ].filter(Boolean);
  const [picked, setPicked] = useState(/** @type {string | null} */ (null));
  const tab = picked && tabs.some((t) => t.key === picked) ? picked : plan ? "plan" : "sessions";
  const changesWord = edits === "on" || edits === "unavailable" ? "changes on" : "changes off";
  const glance = kickerText(self ? null : signal);

  return (
    <div style={{ fontFamily: T.text, color: T.ink }}>
      {/* 1. Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
        {/* The kicker carries the roster signal: this week and the last session. */}
        <div data-kicker="" style={{ flex: 1, minWidth: 0, fontSize: 13, color: T.ink2 }}>
          {self ? "Your training" : glance ? <Nums text={glance}/> : "Shared with you"}
        </div>
        {/* From 640 the roster stays beside the pane, so the pane closes itself. */}
        {onClose && (
          <span className="forge-wide-mw-only" style={{ flexShrink: 0 }}>
            <button type="button" onClick={onClose} data-close-pane=""
              style={{ ...BTN.text, color: T.ink2, minHeight: 44, margin: "-12px 0", padding: "0 0 0 12px" }}>
              Close <Glyph name="cross" size={11} color={T.ink3}/>
            </button>
          </span>
        )}
      </div>
      <h1 style={{ ...DISPLAY, fontSize: 38, color: T.ink, margin: "0 0 10px", overflowWrap: "anywhere" }}>{title}</h1>
      {/* Only while read only: with changes on, what that means is consent copy, in the Sharing sheet. */}
      {edits !== "on" && <p data-lead="" style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, margin: 0 }}>{lead}</p>}
      {edits === "unavailable" && onChanged && (
        <div data-plan-retry="">
          <button type="button" onClick={onPlanRetry} aria-disabled={planRetrying}
            style={{ ...BTN.text, padding: "12px 0", lineHeight: "20px" }}>
            {planRetrying ? "One moment" : "Try again"}
          </button>
          <div role="status" aria-live="polite" style={statusLine}>{planRetryFailed ? NOT_LATEST : ""}</div>
        </div>
      )}

      <ClientSummary weeks={weeks}
        name={name} run={runState} unsent={unsent} onRunSession={onRunSession}/>

      {/* 2. The tabs: depth, one view at a time */}
      <TabStrip label={`${self ? "Your" : name ? `${name}'s` : "Their"} training`} idBase={idBase} tabs={tabs} selected={tab}
        onSelect={setPicked} style={{ marginTop: 28 }}/>

      {plan && (
        <TabPanel idBase={idBase} tabKey="plan" selected={tab === "plan"}>
          <PlanSection plan={plan} name={name} onChange={onChange} onFaceId={onFaceId} onChanged={onChanged}
            tips={tips} onTip={notesOn ? (lift) => setNoteSheet({ kind: TIP_KIND, target: lift, title: `Form tip · ${lift}` }) : undefined}
            notesOff={notesOff}/>
        </TabPanel>
      )}

      {hasSent && (
        <TabPanel idBase={idBase} tabKey="sent" selected={tab === "sent"}>
          {plan ? (
            <>
              <YourChanges changes={planChanges} lifts={planLifts} name={name} budget={planBudget}
                onChange={onChange} onFaceId={onFaceId} onChanged={onChanged}/>
              <SessionsYouRan ran={sentSessions} name={name} budget={planBudget.sessions} todayIso={todayIso}
                unsent={unsent} onChange={onChange} onFaceId={onFaceId} onChanged={onChanged}/>
            </>
          ) : (
            <div data-section="ran">
              <SessionsYouRan ran={ranRows} name={name} budget={ran?.budget} todayIso={todayIso}
                unsent={unsent} onChange={onChange} onFaceId={onFaceId} onChanged={onChanged}/>
            </div>
          )}
        </TabPanel>
      )}

      <TabPanel idBase={idBase} tabKey="lifts" selected={tab === "lifts"}>
        {/* Main lifts: the 12-month line, the bests and the ledger, one open at a time */}
        <div style={/** @type {any} */ ({ ...tabTop, "--lift-rows": Math.max(1, lifts.length) })} data-section="lifts" className="forge-cv-lifts">
          {lifts.length === 0 && (
            <div style={{ fontSize: 13, color: T.ink2 }}>No main-lift sessions in the last 12 months.</div>
          )}
          {lifts.map((lift, i) => (
            <LiftBlock key={lift} lift={lift} i={i} line={line[lift] || []} points={all[lift] || []} from={from} todayIso={todayIso}
              ledger={ledgers[lift] || []} open={shownLift === lift} onOpen={() => setOpenLift(lift)}/>
          ))}
        </div>
      </TabPanel>

      <TabPanel idBase={idBase} tabKey="sessions" selected={tab === "sessions"}>
        {/* Wide: the week's shape on the left, the sessions beside it. */}
        <div className="forge-cv-split">
        <div className="forge-cv-aside">
        {/* Breather: never a reason */}
        {resting && (
          <div style={tabTop} data-section="breather">
            <div style={{ fontSize: 13, color: T.ink2, marginBottom: 4 }}>On a breather</div>
            <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.5 }}>Paused for now. {self ? "Your" : "Their"} numbers are holding.</div>
          </div>
        )}

        {/* Rhythm: up to 24 weeks, from their first session, in eucalyptus.
            Eight weeks or fewer is the summary row already above the tabs. */}
        {weeks.length > 8 && (
          <div style={tabTop} data-section="rhythm">
            <div style={kicker}>Rhythm, last <Nums text={String(weeks.length)}/> weeks</div>
            <ol className="forge-wide-rhythm" aria-label="Weekly sessions against plan, oldest first">
              {weeks.map((w, i) => <RhythmCell key={w.mondayIso} week={w} i={i}/>)}
            </ol>
          </div>
        )}

        {/* Under minimum: only when flagged */}
        {under.length > 0 && (
          <div style={section} data-section="under">
            <div style={kicker}>Under minimum</div>
            <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.5 }}>
              <span style={{ color: T.under }}>{under.slice(0, 3).join(", ")}</span>: under minimum, last <Nums text="2"/> weeks
            </div>
          </div>
        )}

        </div>

        {/* Sessions: newest first */}
        <div style={section} data-section="sessions" className="forge-cv-main">
          <div style={kicker}>Sessions</div>
          <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "0 0 4px" }}>
            Sessions from the last <Nums text="24"/> weeks; main lifts over <Nums text="12"/> months.
          </p>
          {warmAt.size > 0 && (
            <p data-since-look="" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "0 0 4px" }}>
              <Nums text={`${warmAt.size} session${warmAt.size === 1 ? "" : "s"}`}/> since you last looked
            </p>
          )}
          {newestFirst.length === 0 && (
            <div style={{ fontSize: 13, color: T.ink2 }}>No sessions in the last 24 weeks.</div>
          )}
          {notesOff && (
            <p data-notes-off="" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "0 0 4px" }}>{name || "They"} {name ? "has" : "have"} notes off.</p>
          )}
          <div className="forge-cv-sessions">
            {newestFirst.slice(0, shown).map((s) => s.allSkipped ? <SkippedDayRow key={s.id} date={s.date}/> : (
              <SessionRow key={s.id} session={s} warm={warmAt.get(s.id) ?? null} note={sessionNotes.get(s.id) ?? null}
                onNote={notesOn ? () => setNoteSheet({ kind: NOTE_KIND, target: s.id, title: `Note · ${isoDayLabel(s.date)}${s.scheduledLetter ? ` · ${s.scheduledLetter}` : ""}` }) : undefined}/>
            ))}
          </div>
          {newestFirst.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="forge-press forge-tint" aria-label="Show earlier sessions"
              style={{ ...BTN.quiet, width: "100%", marginTop: 12 }}>
              Show earlier
            </button>
          )}
        </div>
        </div>
      </TabPanel>

      {/* 3. Foot: a client's sharing, behind one row; your own export as a link */}
      {!self && (
        <div style={{ marginTop: 40, borderTop: `1px solid ${T.rule}` }}>
          <button type="button" onClick={() => setSharing(true)} aria-haspopup="dialog" className="forge-press forge-tint" data-sharing-row=""
            style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 52, padding: "12px 0", background: "none", border: "none", borderBottom: `1px solid ${T.ruleFaint}`, cursor: "pointer", textAlign: "left", fontFamily: T.text, fontSize: 14, color: T.ink }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              {since ? <>Sharing since <Nums text={msDayMonth(since)}/></> : "Sharing"} · {changesWord}
            </span>
            <Glyph name="arrowRight" size={13} color={T.ink3}/>
          </button>
        </div>
      )}
      {self && exportRef && onExport && (
        <div data-export="" style={{ marginTop: 32 }}>
          <button type="button" onClick={onDownload} aria-disabled={exporting}
            style={{ ...BTN.text, padding: "12px 0", lineHeight: "20px" }}>
            Download CSV <Glyph name="arrowRight" size={11}/>
          </button>
          <div role="status" aria-live="polite" style={statusLine}>{exportFailed ? EXPORT_FAILED : ""}</div>
        </div>
      )}

      {noteSheet && onNote && (
        <NoteSheet key={`${noteSheet.kind}:${noteSheet.target}`} kind={noteSheet.kind} target={noteSheet.target} title={noteSheet.title}
          current={(noteSheet.kind === TIP_KIND ? tips : sessionNotes).get(noteSheet.target) ?? null}
          name={name} budget={notes?.budget ?? null} onNote={onNote} onFaceId={onFaceId} onChanged={onChanged}
          onClose={() => setNoteSheet(null)}/>
      )}

      {sharing && !self && (
        <div onKeyDown={onKeyDown} onClick={closeSharing} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="trainer-sharing-title" tabIndex={-1}
            onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={sheetStyle}>
            {confirming ? (
              <>
                <div id="trainer-sharing-title" style={{ fontSize: 18, fontWeight: 500, color: T.ink, lineHeight: 1.3, marginBottom: 10 }}>
                  {name ? `Stop seeing ${name}'s training?` : "Stop seeing their training?"}
                </div>
                <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: "0 0 22px" }}>
                  They'll see you ended it. To see it again, they'd approve a new code.
                </p>
                <button type="button" onClick={onStop} aria-disabled={removing}
                  style={{ ...BTN.commit, opacity: removing ? 0.6 : 1 }}>
                  {removing ? "One moment" : "Stop"}
                </button>
                <div role="status" aria-live="polite" style={{ fontSize: 12, color: T.ink2, marginTop: 8, minHeight: 16, textAlign: "center" }}>
                  {stopFailed ? "Couldn't stop that just now. Try again." : ""}
                </div>
                <button type="button" onClick={closeSharing} style={{ ...BTN.text, width: "100%", justifyContent: "center", padding: 12, marginTop: 4 }}>
                  Keep
                </button>
              </>
            ) : (
              <>
                <div id="trainer-sharing-title" style={{ fontSize: 18, fontWeight: 500, color: T.ink, lineHeight: 1.3, marginBottom: 10 }}>Sharing</div>
                <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: 0 }}>
                  {since ? <>Sharing since <Nums text={msDayMonth(since)}/></> : null}
                  {since && looked ? " · " : null}
                  {looked ? <>You last looked <Nums text={looked}/></> : null}
                </p>
                {edits === "on" && (
                  <p data-sharing-lead="" style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: "4px 0 0" }}>{leadLine("on", name)}</p>
                )}
                <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: "4px 0 0" }}>
                  {edits === "on" || edits === "unavailable" ? "" : "Read only. "}{sentenceName} can stop sharing any time.
                </p>
                {exportRef && onExport && (
                  <div data-export="" style={{ marginTop: 12 }}>
                    <button type="button" onClick={onDownload} aria-disabled={exporting}
                      style={{ ...BTN.text, minHeight: 44, padding: "12px 0", lineHeight: "20px" }}>
                      Download CSV <Glyph name="arrowRight" size={11}/>
                    </button>
                    <div role="status" aria-live="polite" style={statusLine}>{exportFailed ? EXPORT_FAILED : ""}</div>
                  </div>
                )}
                <button type="button" onClick={() => { setStopFailed(false); setConfirming(true); }} style={{ ...BTN.quiet, width: "100%", marginTop: 20 }}>
                  {name ? `Stop seeing ${name}'s training` : "Stop seeing their training"}
                </button>
                <button type="button" onClick={closeSharing} style={{ ...BTN.text, width: "100%", justifyContent: "center", padding: 12, marginTop: 4 }}>
                  Done
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The rhythm from the week of the client's first record on: weeks before
 * anything was logged aren't missed weeks, so they aren't drawn as 0/3.
 * The 12-month tops count, so a client with older history keeps all 24.
 * @param {any[]} weeks  oldest first, { mondayIso, ... }
 * @param {any[]} records  sessions and tops, each with a date
 */
export function rhythmSince(weeks, records) {
  const dates = records.map((r) => r?.date).filter((d) => typeof d === "string" && d).sort();
  if (!dates.length) return weeks;
  const first = dates[0];
  return weeks.filter((w) => addDaysIso(w.mondayIso, 6) >= first);
}

// One week. Filled in eucalyptus by the share of the plan done (adherence
// isn't effort, so it stays off the heat ramp); a
// week a breather took entirely reads as rest. The words are printed, so the
// colour carries nothing on its own. It fills from the baseline as the grid
// arrives, oldest first, RHYTHM_STEP ms apart (.forge-rhythm-fill).
function RhythmCell({ week, i = 0 }) {
  const text = rhythmCellText(week);
  const paused = week.planned === 0 && week.plannedResting > 0;
  const due = week.partial ? week.plannedSoFar : week.planned;
  const ratio = due > 0 ? Math.min(1, week.done / due) : week.done > 0 ? 1 : 0;
  const step = paused || ratio === 0 ? null : ratio >= 1 ? 3 : ratio >= 0.5 ? 2 : 1;
  // "so far" and "part paused" don't fit a narrow cell at 12px: they live
  // in the screen-reader line, and the cell shows the figure alone. A paused
  // week's only mark is its word, at 11px with no side padding (about 35px);
  // the grids' columns keep every cell at least 37px (app/globals.css).
  const [figure, note] = paused ? ["", "paused"]
    : week.partial ? [`${week.done}/${week.plannedSoFar}`, ""]
    : [`${week.done}/${week.planned}`, ""];
  return (
    <li data-week={week.mondayIso} className="forge-rhythm-fill"
      style={{
        animationDelay: `${i * RHYTHM_STEP}ms`, position: "relative", boxSizing: "border-box", minWidth: 0, padding: paused ? "8px 0" : "8px 2px", borderRadius: T.rMark,
        textAlign: "center", lineHeight: 1.2,
        background: paused ? "transparent" : step ? T.tint[step] : "transparent",
        border: `1px solid ${step ? "transparent" : T.rule}`,
        color: step ? `var(--on-tint-${step})` : T.ink2,
      }}>
      <span style={SR_ONLY}>Week of {isoDayMonth(week.mondayIso)}: {text}</span>
      <span aria-hidden="true" style={{ display: "block" }}>
        {figure && <span style={{ display: "block", fontFamily: T.measured, fontSize: 12 }}>{figure}</span>}
        {/* Breaks between words only: "paused" never splits. */}
        {note && <span style={{ display: "block", fontSize: 11, marginTop: figure ? 2 : 0 }}>{note}</span>}
      </span>
    </li>
  );
}

// ── The summary: the client at a glance, then the one commit ───────────────

/**
 * The glance's parts, from the roster signal: "2 of 3 this week" and "last
 * trained yesterday". Paused reads "Paused" and the last session only. None
 * without a signal. The rhythm reads off the eight cells under the name.
 * @param {any} signal
 * @returns {string[]}
 */
export function glanceParts(signal) {
  if (!signal || typeof signal !== "object") return [];
  const d = signal.lastTrainedDaysAgo;
  const last = d == null ? "no sessions in the last year"
    : d === 0 ? "trained today"
    : d === 1 ? "last trained yesterday"
    : `last trained ${d} days ago`;
  if (signal.paused) return ["Paused", last];
  const parts = [];
  if (signal.weekPlanned > 0) parts.push(`${signal.weekDone} of ${signal.weekPlanned} this week`);
  parts.push(last);
  return parts;
}

/**
 * The pane's kicker for a client: the glance as one line, "2 of 3 this week ·
 * last trained yesterday", its first letter capitalised. Null without a signal.
 * @param {any} signal
 */
export function kickerText(signal) {
  const text = glanceParts(signal).join(" · ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : null;
}

/** @type {import("react").CSSProperties} */
const summaryRow = { marginTop: 14 };
/** The commit stays a button's width beside the wide pane. */
const RUN_MAX = 440;

/**
 * Under the name: the latest eight weeks, then the pane's one commit, which
 * shows only when a session can run. The roster signal is the kicker; what
 * is waiting is the Sent tab's count; each lift's trend lives on Lifts, and
 * how each session felt and under minimum on Sessions.
 */
function ClientSummary({ weeks, name, run, unsent, onRunSession }) {
  const recent = weeks.slice(-8);
  const [choosing, setChoosing] = useState(false);
  const canContinue = !!onRunSession && !!unsent;
  const runLabel = (letter) => `Run ${sessionName(letter)}${name ? ` with ${name}` : ""}`;

  return (
    <div data-summary="">
      {recent.length > 0 && (
        <ol data-summary-rhythm="" className="forge-summary-rhythm" aria-label={`Weekly sessions against plan, the latest ${recent.length === 1 ? "week" : `${recent.length} weeks`}, oldest first`}
          style={{ ...summaryRow, display: "grid", gap: 4, listStyle: "none", padding: 0, marginBottom: 0 }}>
          {recent.map((w, i) => <RhythmCell key={w.mondayIso} week={w} i={i}/>)}
        </ol>
      )}

      {canContinue ? (
        <div data-run="" style={{ marginTop: 20 }}>
          {/* The draft on this device opens as it is: its own letter. */}
          <button type="button" onClick={() => onRunSession?.(unsent.letter)}
            className="forge-press forge-lift" {...pressLiftHandlers} style={{ ...BTN.commit, maxWidth: RUN_MAX }}>
            Continue
          </button>
        </div>
      ) : run && (
        <div data-run="" style={{ marginTop: 20 }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px 16px" }}>
            <button type="button" onClick={() => { if (!run.full) onRunSession?.(run.next); }} disabled={run.full}
              className="forge-press forge-lift" {...pressLiftHandlers}
              style={{ ...BTN.commit, flex: "1 1 220px", width: "auto", minWidth: 0, maxWidth: RUN_MAX, padding: "0 16px", lineHeight: 1.2, opacity: run.full ? 0.6 : 1, cursor: run.full ? "default" : "pointer" }}>
              {runLabel(run.next)}
            </button>
            {!run.full && (
              <button type="button" onClick={() => setChoosing(true)} aria-haspopup="dialog"
                style={{ ...BTN.text, color: T.ink2, minHeight: 44, flexShrink: 0 }}>
                Different session
              </button>
            )}
          </div>
          {run.full && (
            <div style={{ fontSize: 12, color: T.ink2, lineHeight: 1.5, marginTop: 6 }}>
              <Nums text={`${run.used} of ${run.of} sessions this week`}/>
              {run.freeAt ? <> · <Nums text={`more from ${msDayLabel(run.freeAt)}`}/></> : null}
            </div>
          )}
        </div>
      )}

      {choosing && run && !run.full && (
        <LetterSheet next={run.next} name={name} runLabel={runLabel}
          onRun={(letter) => { setChoosing(false); onRunSession?.(letter); }} onClose={() => setChoosing(false)}/>
      )}
    </div>
  );
}

/** The letter choice: the next in their rotation first, any of the three to run. */
function LetterSheet({ next, name, runLabel, onRun, onClose }) {
  const { containerRef, onKeyDown } = useInlineModalA11y(true, onClose);
  const [pick, setPick] = useState(/** @type {"A" | "B" | "C"} */ (next));
  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="trainer-letter-title" tabIndex={-1}
        onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={sheetStyle}>
        <div id="trainer-letter-title" style={{ fontSize: 18, fontWeight: 500, color: T.ink, lineHeight: 1.3, marginBottom: 6 }}>A different session</div>
        <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.5, margin: "0 0 14px" }}>{sessionName(next)} is next for {name || "them"}.</p>
        <div role="radiogroup" aria-label="Session to run" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 20 }}>
          {LETTERS.map((l) => (
            <button key={l} type="button" role="radio" aria-checked={pick === l} onClick={() => setPick(l)} style={{ ...BTN.chip(pick === l), minHeight: 44 }}>
              {sessionName(l)}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => onRun(pick)} style={{ ...BTN.commit, padding: "0 16px" }}>{runLabel(pick)}</button>
        <button type="button" onClick={onClose} style={{ ...BTN.text, width: "100%", justifyContent: "center", padding: 12, marginTop: 4 }}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * Whether the e1RM a Lifts row shows is a new best: the newest point of the
 * 12 months, above every one before it (cooked days count, as the bests do),
 * the one shown, and from the last 7 days of todayIso.
 * @param {Array<{ date: string, est1RM: number }>} points
 * @param {{ date: string, est1RM: number } | undefined} shown
 * @param {string | undefined} todayIso
 */
export function isNewBest(points, shown, todayIso) {
  const last = points[points.length - 1];
  if (!last || !shown || !todayIso || points.length < 2) return false;
  if (shown.date !== last.date || shown.est1RM !== last.est1RM) return false;
  if (bestOf(points) !== last) return false;
  return last.date >= addDaysIso(todayIso, -7) && last.date <= todayIso;
}

// One main lift: a row with a sparkline that opens its chart, one open at a
// time as in the Lab, at every width. Its ledger sits under the bests.
function LiftBlock({ lift, i = 0, line, points, from, todayIso, ledger, open, onOpen }) {
  const best = bestOf(points);
  const last = points[points.length - 1];
  const recent = from ? points.filter((p) => p.date >= from).length : points.length;
  const latest = (line.length ? line : points)[(line.length ? line : points).length - 1];
  // Noticed, not cheered: the e1RM shown is its 12-month best, from the last 7 days.
  const newBest = isNewBest(points, latest, todayIso);
  return (
    <div data-lift={lift} data-open={open ? "" : undefined} className="forge-cv-lift" style={{ borderTop: `1px solid ${T.ruleFaint}`, padding: "4px 0" }}>
      <button type="button" className="forge-press forge-tint" onClick={onOpen} aria-expanded={open}
        style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 44, padding: "6px 0", background: "none", border: "none", cursor: "pointer", fontFamily: T.text, textAlign: "left", color: T.ink }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: open ? 500 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{lift}</span>
        <InkSpark values={points.slice(-8).map((p) => p.est1RM)} delay={i * 40}/>
        {latest && <span style={{ fontFamily: T.measured, fontSize: 15, flexShrink: 0 }}>{latest.est1RM}<span style={{ fontFamily: T.text, fontSize: 11, color: T.ink2 }}> kg</span>{newBest && <span data-best="" style={{ fontFamily: T.text, fontSize: 12, color: T.ink2 }}> best</span>}</span>}
      </button>
      {/* Hidden, not unmounted: a closed lift's ledger keeps its place. */}
      <div data-lift-detail="" hidden={!open} style={{ padding: "6px 0 10px" }}>
        <LineChart series={line} best={newBest}/>
        <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, marginTop: 10 }}>
          {best && (
            <div>Best in 12 months: <Nums text={`${best.est1RM} kg e1RM · ${best.topSet.weight} × ${best.topSet.reps} · ${isoDayMonth(best.date)}`}/></div>
          )}
          {last && <div>Last top set: <Nums text={`${last.topSet.weight} × ${last.topSet.reps}`}/></div>}
          <div><Nums text={`${recent} session${recent === 1 ? "" : "s"} in the last 24 weeks`}/></div>
        </div>
        <LiftLedger lift={lift} rows={ledger} from={from}/>
      </div>
    </div>
  );
}

// ── The export ──────────────────────────────────────────────────────────────

const EXPORT_FAILED = "Couldn't download just now.";
/** How long the saved file's object URL lives: long enough for a slow browser to start the save. */
const REVOKE_AFTER_MS = 10_000;

/**
 * The file name the route sent (Content-Disposition), when it is a plain
 * .csv name; otherwise null.
 * @param {string | null} header
 */
export function exportNameFrom(header) {
  const m = typeof header === "string" ? header.match(/filename="([^"]*)"/i) : null;
  return m && /^[A-Za-z0-9._-]{1,120}\.csv$/.test(m[1]) ? m[1] : null;
}

/**
 * POST the export through the parent and save what comes back as a file.
 * True when the file was handed to the browser; any failure is false, and
 * the server's words are never read.
 * @param {(body: { ref: string, today: string }) => Promise<Response | null | undefined>} onExport
 * @param {string} ref
 * @param {string} fallbackRef  what the fallback name may use in place of a handle: "me" or nothing, never a grant ref
 * @param {string | null} name
 */
async function downloadCsv(onExport, ref, fallbackRef, name) {
  const today = todayLocalIso();
  try {
    const res = await onExport({ ref, today });
    if (!res || !res.ok) return false;
    const blob = await res.blob();
    const file = exportNameFrom(res.headers.get("Content-Disposition")) ?? exportFilename(name, fallbackRef, today);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
    return true;
  } catch {
    return false;
  }
}

/** Ledger sessions shown before "Show earlier". */
const LEDGER_PAGE = 10;

/** The trainer's change on a session: "You, 3 Oct" (the day it was sent). */
export function changeByText(c) {
  const day = c?.at != null ? msDayMonth(c.at) : "";
  return day ? `You, ${day}` : "You";
}

/** The same, with what it set: "Your change, 105 kg, sent 3 Oct". */
function changeDetailText(c) {
  const what = c.after == null ? "" : c.kind === "weight" ? `, ${c.after} kg` : `, ${ledgerRepsText(c.after)}`;
  const day = c.at != null ? msDayMonth(c.at) : "";
  return `Your change${what}${day ? `, sent ${day}` : ""}`;
}

/** @type {import("react").CSSProperties} */
const cell = { padding: "6px 6px 6px 0", textAlign: "left", verticalAlign: "top", fontWeight: 400 };
/** @type {import("react").CSSProperties} */
const headCell = { ...cell, fontSize: 12, color: T.ink2, borderBottom: `1px solid ${T.rule}`, whiteSpace: "nowrap" };

/**
 * One main lift's ledger, newest first (lib/trainer-ledger.js): top sets or
 * every set. Under 640 a compact row per session (date · best set · volume)
 * that opens to its sets, every row open under All sets; from 640 a table.
 * Both are rendered and the tier classes pick one, as the lift rows do.
 * A set the view carries no kg for shows its reps alone.
 */
function LiftLedger({ lift, rows, from }) {
  const [mode, setMode] = useState(/** @type {"top" | "all"} */ ("top"));
  // Rows tapped away from the mode's default: closed under Top sets, open under All sets.
  const [flipped, setFlipped] = useState(() => /** @type {Set<string>} */ (new Set()));
  const [shown, setShown] = useState(LEDGER_PAGE);
  const page = rows.slice(0, shown);
  const firstTop = page.findIndex((r) => r.tier === "top");
  const recent = rows.some((r) => r.tier === "session");
  const prescribed = rows.some((r) => r.prescribed != null);
  const anyChange = rows.some((r) => r.changes.length > 0);
  const pick = (m) => { setMode(m); setFlipped(new Set()); };
  const flip = (key) => setFlipped((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const olderText = from ? `Before ${isoDayMonth(from)}: top sets only.` : "Older: top sets only.";
  const cols = 3 + (mode === "all" ? 2 : 0) + (prescribed ? 1 : 0) + (anyChange ? 1 : 0) + 1;

  return (
    <div data-ledger={lift} style={{ marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <div style={{ flex: 1, fontSize: 13, color: T.ink2 }}>Ledger</div>
        <div role="group" aria-label={`${lift} ledger sets`} style={{ display: "flex", gap: 6 }}>
          <button type="button" aria-pressed={mode === "top"} aria-label={`Top sets for ${lift}`} onClick={() => pick("top")} className="forge-press forge-tint" style={BTN.chip(mode === "top")}>Top sets</button>
          <button type="button" aria-pressed={mode === "all"} aria-label={`All sets for ${lift}`} onClick={() => pick("all")} className="forge-press forge-tint" style={BTN.chip(mode === "all")}>All sets</button>
        </div>
      </div>
      {!recent && (
        <div data-ledger-empty="" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginBottom: 8 }}>Nothing logged for this lift in the last 24 weeks.</div>
      )}

      {/* Under 640: a compact row per session. */}
      <div className="forge-wide-n-only" data-ledger-narrow="">
        {page.map((r, i) => {
          const open = (mode === "all") !== flipped.has(r.key);
          const summary = [isoDayMonth(r.date), ledgerSetText(r.best), r.tier === "top" ? "top set only" : ledgerVolumeText(r.volume)]
            .filter(Boolean).join(" · ");
          return (
            <Fragment key={r.key}>
              {i === firstTop && <div data-ledger-older="" style={{ fontSize: 12, color: T.ink2, padding: "10px 0 4px" }}><Nums text={olderText}/></div>}
              <div data-ledger-row={r.key} data-tier={r.tier} style={{ borderTop: `1px solid ${T.ruleFaint}` }}>
                <button type="button" aria-expanded={open} onClick={() => flip(r.key)} className="forge-press forge-tint"
                  style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", minHeight: 44, padding: "8px 0", background: "none", border: "none", cursor: "pointer", fontFamily: T.text, fontSize: 14, color: T.ink, textAlign: "left" }}>
                  <span style={{ flex: 1, minWidth: 0 }}><Nums text={summary}/></span>
                  {ledgerMarkText(r) && <span data-ledger-mark="" style={{ fontSize: 12, color: T.ink2, flexShrink: 0 }}>{ledgerMarkText(r)}</span>}
                  {r.changes.length > 0 && <span style={{ fontSize: 12, color: T.ink2, flexShrink: 0 }}>Your change</span>}
                  <Glyph name={open ? "chevronUp" : "chevronDown"} size={11} color={T.ink3}/>
                </button>
                {open && (
                  <div data-ledger-sets="" style={{ padding: "0 0 10px" }}>
                    {r.prescribed != null && (
                      <div style={{ fontSize: 12, color: T.ink2, marginBottom: 2 }}><Nums text={`Prescribed ${ledgerRepsText(r.prescribed)}`}/></div>
                    )}
                    {r.sets.map((s) => (
                      <div key={s.n} data-ledger-set={s.n} style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6 }}>
                        <Nums text={`Set ${s.n} · ${ledgerSetText(s)}`}/>
                        {s.top && <span style={{ color: T.ink }}> · Top</span>}
                      </div>
                    ))}
                    {r.changes.map((c, k) => (
                      <div key={k} data-ledger-change="" style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}><Nums text={changeDetailText(c)}/></div>
                    ))}
                  </div>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>

      {/* From 640: the table. */}
      <div className="forge-wide-mw-only" data-ledger-wide="" style={{ overflowX: "auto" }}>
        {page.length > 0 && (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, color: T.ink2 }}>
            <caption style={SR_ONLY}>{lift}, {mode === "top" ? "top sets" : "every set"}, newest first</caption>
            <thead>
              <tr>
                <th scope="col" style={headCell}>Date</th>
                {mode === "all" && <th scope="col" style={headCell}>Set</th>}
                {prescribed && <th scope="col" style={headCell}>Prescribed</th>}
                <th scope="col" style={headCell}>Reps</th>
                <th scope="col" style={headCell}>kg</th>
                {mode === "all" && <th scope="col" style={headCell}><span style={SR_ONLY}>Top set</span></th>}
                <th scope="col" style={headCell}>Volume</th>
                {anyChange && <th scope="col" style={headCell}>Change</th>}
              </tr>
            </thead>
            {page.map((r, i) => {
              const sets = ledgerSetsShown(r, mode);
              return (
                <Fragment key={r.key}>
                  {i === firstTop && (
                    <tbody data-ledger-older="">
                      <tr><td colSpan={cols} style={{ ...cell, fontSize: 12, color: T.ink2, paddingTop: 12 }}><Nums text={olderText}/></td></tr>
                    </tbody>
                  )}
                  <tbody data-ledger-row={r.key} data-tier={r.tier}>
                    {sets.map((s, j) => (
                      <tr key={s.n} data-ledger-set={s.n} style={{ borderTop: j === 0 ? `1px solid ${T.ruleFaint}` : "none" }}>
                        {j === 0 && (
                          <th scope="rowgroup" rowSpan={sets.length} style={{ ...cell, color: T.ink, whiteSpace: "nowrap" }}>
                            <Nums text={isoDayMonth(r.date)}/>
                            {ledgerMarkText(r) && <div data-ledger-mark="" style={{ fontSize: 12, color: T.ink2 }}>{ledgerMarkText(r)}</div>}
                          </th>
                        )}
                        {mode === "all" && <td style={{ ...cell, fontFamily: T.measured }}>{s.n}</td>}
                        {prescribed && <td style={{ ...cell, fontFamily: T.measured }}>{j === 0 && r.prescribed != null ? ledgerReps(r.prescribed) : ""}</td>}
                        <td style={{ ...cell, fontFamily: T.measured, color: T.ink }}>{ledgerReps(s.reps) || "–"}</td>
                        <td style={{ ...cell, fontFamily: T.measured, color: T.ink }}>{ledgerKg(s) || "–"}</td>
                        {mode === "all" && <td style={{ ...cell, fontSize: 12, color: T.ink }}>{s.top ? "Top" : ""}</td>}
                        {j === 0 && (
                          <td rowSpan={sets.length} style={{ ...cell, whiteSpace: r.volume?.kg != null ? "nowrap" : "normal" }}>
                            {r.tier === "top" ? <span style={{ fontSize: 12, color: T.ink2 }}>top set only</span> : <Nums text={ledgerVolumeText(r.volume)}/>}
                          </td>
                        )}
                        {anyChange && j === 0 && (
                          <td rowSpan={sets.length} style={{ ...cell, fontSize: 12 }}>
                            {/* One line per day sent: a weight and reps sent together read once. */}
                            {[...new Set(r.changes.map(changeByText))].map((t) => <div key={t} data-ledger-change=""><Nums text={t}/></div>)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </Fragment>
              );
            })}
          </table>
        )}
      </div>

      {rows.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + LEDGER_PAGE)} className="forge-press forge-tint" aria-label={`Show earlier ${lift} sessions`}
          style={{ ...BTN.quiet, width: "100%", marginTop: 10 }}>
          Show earlier
        </button>
      )}
    </div>
  );
}

/**
 * The live note per target, newest first wins (the server keeps one live).
 * @param {any[]} rows
 * @param {string} kind
 * @returns {Map<string, any>}
 */
function byTarget(rows, kind) {
  const out = new Map();
  for (const n of rows) {
    if (n?.kind !== kind || typeof n.target !== "string" || typeof n.text !== "string") continue;
    const prev = out.get(n.target);
    if (!prev || (Number(n.at) || 0) > (Number(prev.at) || 0)) out.set(n.target, n);
  }
  return out;
}

/** "Got it" after a note the client answered, else nothing. */
export function reactionWords(n) {
  return n && Object.hasOwn(REACTION_WORDS, n.reaction) ? REACTION_WORDS[n.reaction] : null;
}

/** A note as the trainer's pane shows it, in one line: your words, then their answer. */
function NoteLine({ label, note }) {
  const answer = reactionWords(note);
  return (
    <span data-note-line="" style={{ display: "block", fontSize: 13, color: T.ink2, lineHeight: 1.5, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
      {label}: {note.text}{answer ? ` · ${answer}` : ""}
    </span>
  );
}

/** "1 set skipped", "3 sets skipped". */
export const skippedWords = (n) => `${n} ${n === 1 ? "set" : "sets"} skipped`;

/** A day the client started a session and skipped every set: no record, so no sets and no note. */
function SkippedDayRow({ date }) {
  return (
    <div data-skipped-day={date} style={{ borderTop: `1px solid ${T.ruleFaint}`, padding: "12px 0" }}>
      <div style={{ fontSize: 15, fontWeight: 500, color: T.ink }}><Nums text={isoDayLabel(date)}/></div>
      <div style={{ fontSize: 13, color: T.ink2, marginTop: 2 }}>Started, all skipped</div>
    </div>
  );
}

function SessionRow({ session, warm = null, note = null, onNote }) {
  const head = [isoDayLabel(session.date), session.scheduledLetter, BAND[session.readiness] || "Readiness not logged"]
    .filter(Boolean).join(" · ");
  // Sets the client skipped (lib/trainer-view.js): beside the lift's logged
  // sets, or on a row of its own when none of its sets were done.
  // Summed by lift: the view carries no block, and a lift can sit in two.
  const skipped = new Map();
  for (const k of session.skips || []) skipped.set(k.name, (skipped.get(k.name) ?? 0) + k.sets);
  const rows = [];
  for (const b of session.blocks || []) {
    for (const ex of b?.exercises || []) {
      const parts = setsParts(ex);
      if (!parts) continue;
      rows.push({ name: ex.name || "Exercise", ...parts, efforts: setEfforts(ex), skipped: skipped.get(ex.name) ?? null });
      skipped.delete(ex.name);
    }
  }
  for (const [name, sets] of skipped) rows.push({ name, work: null, feel: null, efforts: null, skipped: sets });
  return (
    <div data-session={session.date} style={{ borderTop: `1px solid ${T.ruleFaint}`, padding: "12px 0" }}>
      <div style={{ fontSize: 15, fontWeight: 500, color: T.ink }}><Nums text={head}/></div>
      {session.travel === true && <div style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>Travel session</div>}
      {/* A trainer logged it with them: the flag only, never who. */}
      {session.coached === true && <div data-coached="" style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>Coached</div>}
      {rows.map((r, i) => (
        // Load and reps lead at reading size; effort follows, quieter.
        <div key={i} style={{ marginTop: 8, lineHeight: 1.45 }}>
          <div style={{ fontSize: 14, color: T.ink2 }}>{r.name}</div>
          {r.work && (
            <div style={{ fontSize: 15, color: T.ink }}>
              <Nums text={r.work}/>
              {/* Effort words and their marks move to the next line together; a run too long for the pane wraps inside. */}
              {r.feel && (
                <span style={{ display: "inline-block", maxWidth: "100%", fontSize: 13, color: T.ink2, marginLeft: 8 }}>
                  <Nums text={r.feel}/>
                  {r.efforts && <EffortTicks efforts={r.efforts} warm={warm}/>}
                </span>
              )}
            </div>
          )}
          {r.skipped && <div data-skipped="" style={{ fontSize: 13, color: T.ink2 }}><Nums text={skippedWords(r.skipped)}/></div>}
        </div>
      ))}
      {note && <NoteLine label="Your note" note={note}/>}
      {onNote && (
        <button type="button" onClick={onNote} aria-haspopup="dialog" data-note-open=""
          style={{ ...BTN.text, color: T.ink2, fontSize: 13, minHeight: 44, padding: 0, marginBottom: -10 }}>
          {note ? "Edit note" : "Leave a note"}
        </button>
      )}
    </div>
  );
}

// ── The plan: what a trainer may change, when the client has changes on ─────
//
// Nothing here writes on its own. Changes are drafted on this device, checked
// by POST /api/trainer/change as a dry run (the validator the client's app
// re-runs), and sent only from the review sheet once that check passes. The
// client's app applies a sent change on its next open; they see it and can
// undo it.

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
/** Changes shown before "Show earlier", in sets. */
const SETS_PAGE = 5;

/** A change set's id: minted when the review opens, so a double tap sends one set. */
export function mintSetId() {
  const bytes = new Uint8Array(26);
  globalThis.crypto.getRandomValues(bytes);
  return `hws_${Array.from(bytes, (b) => B32[b & 31]).join("")}`;
}

/** "Mon 12 Oct" from epoch ms, in the viewer's own calendar. @param {number} ms */
function msDayLabel(ms) {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? isoDayLabel(localDateStr(d)) : "";
}

/** The leading count of a rep value: 8, "8", "8/leg", "45s" → 8. */
function repCount(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const m = typeof v === "string" ? v.match(/^\s*(\d+)/) : null;
  return m ? parseInt(m[1], 10) : null;
}

const isTimed = (name) => timedTargetFor(name) !== null;
const perLeg = (v) => typeof v === "string" && /\/leg$/.test(v);

/** Reps as words: "5 reps", "8 reps a leg", "45 s". */
function repsWords(v, timed) {
  const n = repCount(v);
  if (n === null) return "";
  if (timed) return `${n} s`;
  return perLeg(v) ? `${n} reps a leg` : `${n} rep${n === 1 ? "" : "s"}`;
}

/** Reps after a weight: "× 5", "× 8/leg", "× 45 s". */
function repsAfterKg(v, timed) {
  const n = repCount(v);
  if (n === null) return "";
  return timed ? ` × ${n} s` : perLeg(v) ? ` × ${n}/leg` : ` × ${n}`;
}

/**
 * A trainer's change waiting on a lift, in its row's words: "yours 105
 * (waiting)", "yours 105 × 6 (waiting)" or "yours 8 reps (waiting)". Null
 * with neither a weight nor reps.
 * @param {{ w?: number | null, reps?: any } | null | undefined} p
 * @param {boolean} timed
 */
function yoursText(p, timed) {
  if (!p || (p.w == null && p.reps == null)) return null;
  const yours = p.w != null ? `${p.w}${p.reps != null ? repsAfterKg(p.reps, timed) : ""}` : repsWords(p.reps, timed);
  return `yours ${yours} (waiting)`;
}

/**
 * A lift's plan row in two parts: what the plan says ("last 100 × 5 · next
 * 102.5 × 5") and the trainer's change waiting on it ("yours 105 (waiting)"),
 * or null.
 * @param {any} lift  a plan lift
 */
export function liftLineParts(lift) {
  const timed = isTimed(lift.name);
  const parts = [];
  const a = lift.anchor;
  if (!a) parts.push("not lifted yet");
  else if (a.kg != null) parts.push(`last ${a.kg}${repsAfterKg(a.reps, timed)}`);
  else if (a.reps != null) parts.push(`last ${repsWords(a.reps, timed)}`);
  parts.push(lift.w != null ? `next ${lift.w}${repsAfterKg(lift.reps, timed)}` : `next ${repsWords(lift.reps, timed)}`);
  return { base: parts.join(" · "), yours: yoursText(lift.pending, timed) };
}

/**
 * A lift's plan row: "last 100 × 5 · next 102.5 × 5 · yours 105 (waiting)".
 * @param {any} lift  a plan lift
 */
export function liftLine(lift) {
  const { base, yours } = liftLineParts(lift);
  return yours ? `${base} · ${yours}` : base;
}

/**
 * A lift never lifted: the route and their app take up to the same public
 * number (bounds.max: the larger of the category's cold-start cap and the
 * template). A cap of 0 means nothing is taken. With no cap known (an older
 * view), the route's check at review decides. The sheet and a refusal say
 * the same. An assisted lift's kg is help.
 * @param {number | null | undefined} cap
 * @param {boolean} [assisted]
 */
export function noHistoryText(cap, assisted = false) {
  if (cap != null && cap <= 0) return "Not lifted yet. Their app sets the first weight.";
  return cap != null
    ? `Not lifted yet. Up to ${cap} kg${assisted ? " of help" : ""} for a first weight.`
    : "Not lifted yet. Review checks a first weight.";
}

/**
 * The pace presets for a lift's weight, as [label, kg] pairs, all inside the
 * bounds: Hold (the last top set), Step (their app's next), Jump and Ease.
 * Loaded: Jump is the top of the range, Ease the engine's 5% drop. Assisted
 * (the kg is help): Jump is two rungs less help, Ease one rung more.
 * Empty without bounds or a last top set.
 * @param {{ anchorKg: number | null, w: number | null, bounds: { min: number, max: number } | null, lt: string | null | undefined }} opts
 * @returns {Array<[string, number]>}
 */
export function pacePresets({ anchorKg, w, bounds, lt }) {
  if (!bounds || anchorKg == null) return [];
  const clamp = (v) => Math.min(bounds.max, Math.max(bounds.min, v));
  /** @type {Array<[string, number]>} */
  const out = [["Hold", clamp(anchorKg)]];
  if (w != null) out.push(["Step", clamp(w)]);
  if (lt === "assisted_bodyweight") {
    out.push(["Jump", clamp(nextRung(nextRung(anchorKg, lt, -1), lt, -1))]);
    out.push(["Ease", clamp(nextRung(anchorKg, lt, +1))]);
  } else {
    if (bounds.max != null) out.push(["Jump", bounds.max]);
    out.push(["Ease", clamp(snapToImplement(anchorKg * 0.95, lt))]);
  }
  return out;
}

/**
 * What the trainer can do here, by the view's edits status (view.edits): on
 * (the plan came), off (the client turned changes off), fresh (shared before
 * changes existed: a fresh approval is needed), unavailable (changes are on,
 * but their plan couldn't be read just now). No status (an older answer)
 * reads as off.
 * @param {string | null | undefined} edits
 * @param {string | null} name  the client's name
 */
export function leadLine(edits, name) {
  switch (edits) {
    case "on": return "You can change their plan. They see every change and can undo it.";
    case "unavailable": return "Couldn't load their plan just now. Try again in a moment.";
    case "fresh": return `Read only. ${name ? `${name} needs` : "They need"} to approve a fresh code before you can change their plan.`;
    default: return `Read only. ${name || "They"} can let you change their plan in Profile.`;
  }
}

/**
 * Why the validator refused a change, in the pane's words. Never the server's
 * text. An assisted lift's kg is help: less help is the harder way, so its
 * step limits are the least help (bounds.min), not the most.
 */
export function refusalText(code, { lift = null, until = null, bounds = null, assisted = false } = {}) {
  const who = lift || "That lift";
  switch (code) {
    case "not_in_programme": return `${who} isn't in their programme now.`;
    case "bodyweight": return `${who} is bodyweight. Change its reps instead.`;
    case "timed": return `${who} is timed. Change its seconds instead.`;
    case "not_by_load": return `${who} doesn't move by weight. Change its reps instead.`;
    case "reps_only": return `${who}'s last top set has no weight to show here. Change their reps instead.`;
    case "range": return `Pick a weight up to ${MAX_KG} kg.`;
    case "off_grid": return "Pick a weight on their kit's steps.";
    case "deload": return until ? `After their deload ends, about ${isoDayMonth(until)}.` : "After their deload ends.";
    case "recovery": return `After their next ${lift || "session"} session.`;
    case "per_change":
      if (assisted) return bounds?.min != null ? `Not below ${bounds.min} kg of help in one change from their last top set.` : "Too big a step from their last top set.";
      return bounds?.max != null ? `Up to ${bounds.max} kg in one change from their last top set.` : "Too big a step from their last top set.";
    case "per_week":
      if (assisted) {
        return bounds?.min != null
          ? `Not below ${bounds.min} kg of help this week.`
          : `Up to ${Math.round(WEEK_JUMP_FRACTION * 100)}% less help a week than their top set of a week ago, or one step when that set can't be shown here.`;
      }
      return bounds?.max != null
        ? `Up to ${bounds.max} kg this week.`
        : `Up to ${Math.round(WEEK_JUMP_FRACTION * 100)}% a week over their top set of a week ago, or one step when that set can't be shown here.`;
    case "floor": return bounds?.min != null ? `Not below ${bounds.min} kg, their deload weight.` : "Not below their deload weight.";
    case "no_history": return noHistoryText(bounds?.max, assisted);
    case "timed_range": return `${TIMED_SECONDS.min} to ${TIMED_SECONDS.max} seconds, in steps of ${TIMED_SECONDS.step}.`;
    case "reps_range": return `${REP_LIMITS.min} to ${REP_LIMITS.max} reps.`;
    case "not_main":
    case "not_option": return "That isn't an option for this main lift.";
    case "not_yet":
    case "from_range": return "Dated changes aren't open yet.";
    default: return "That change isn't allowed.";
  }
}

/** A warning the validator raised: shown, never blocking. */
export function warningText(code) {
  switch (code) {
    case "big_drop": return `More than ${Math.round((1 - BIG_DROP_FRACTION) * 100)}% under their last top set.`;
    case "off_programme_reps": return "Outside the programme's usual reps for this lift.";
    case "below_rep_band": return `Under ${EFFECTIVE_REP_BAND.min} reps: heavier work than the programme's band.`;
    case "double_progression": return "Raises weight and reps together.";
    case "band": return "This lift would take some muscles outside their weekly range, so their accessories get rebalanced when it lands.";
    case "under_mev": return "Some muscles would sit under minimum.";
    case "over_mrv": return "Some muscles would sit over their maximum.";
    default: return null;
  }
}

const NOT_APPLIED = {
  superseded: "They trained before it arrived",
  already_there: "They were already there",
  deload: "Arrived during their deload",
  replaced: "Replaced by a newer change",
  limits: "Past the limits when it arrived",
  stopped: "Stopped before it arrived",
};

/** A change's status, in the trainer's words (lib/trainer-change.js changeStatus). A data line: parts join with a middle dot, no full stop. */
export function trainerStatusText(c, name) {
  if (c?.kind === SESSION_KIND) return sessionStatusText(c, name);
  switch (c.status) {
    case "waiting": return c.from ? `From ${isoDayLabel(c.from)}` : `Waiting for ${name ? `${name}'s` : "their"} app`;
    case "in_force": return "In their plan";
    case "trained_yours": return `Done at your number${c.date ? ` · ${isoDayMonth(c.date)}` : ""}${c.cooked ? " · cooked day" : ""}`;
    case "changed_since": return "They changed it since";
    case "undone": return `Undone by ${name || "them"}`;
    case "withdrawn": return "Withdrawn";
    default: return NOT_APPLIED[c.reason] || "Didn't arrive";
  }
}

/** Taking a change back: before it lands, or while it is in force (never a week once landed). */
const withdrawable = (c) => c.status === "waiting" || (c.status === "in_force" && c.kind !== "week");
/**
 * The rows a withdraw by set id reaches on the route (lib/trainer-changes-store.js
 * dbWithdrawChanges): not undone, and not landed, or landed and not a week.
 * That includes rows they trained at or changed since, so "Withdraw all"
 * shows only when every one of these is withdrawable.
 */
const reachedBySet = (c) => c.status === "waiting" || (c.status === "not_applied" && c.reason === "stopped")
  || (["in_force", "trained_yours", "changed_since"].includes(c.status) && c.kind !== "week");

/** One sent change: "Barbell Back Squat · 105 kg, was 102.5". */
export function changeLine(c) {
  const timed = c.kind === "reps" && isTimed(c.target);
  if (c.kind === "weight") return `${c.target} · ${c.after} kg${c.before != null ? `, was ${c.before}` : ""}`;
  if (c.kind === "reps") return `${c.target} · ${repsWords(c.after, timed)}${c.before != null ? `, was ${repCount(c.before)}` : ""}`;
  if (c.kind === "mainLift") return `Main lift · ${c.after}${c.before ? `, was ${c.before}` : ""}`;
  return c.from ? `Week from ${isoDayLabel(c.from)}` : "Week";
}

// ── Sessions the trainer ran ────────────────────────────────────────────────

const LETTERS = /** @type {const} */ (["A", "B", "C"]);
/** "Strength A" from "A"; any other letter reads as a session. @param {unknown} letter */
const sessionName = (letter) => SESSIONS[LETTERS.indexOf(/** @type {any} */ (letter))]?.name ?? "A session";

/** "16:40", "16:40 tomorrow" or "16:40 Mon 12 Oct", on the viewer's own clock. */
function keepsAtText(ms, nowMs) {
  const d = new Date(ms);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = localDateStr(d);
  const today = localDateStr(new Date(nowMs));
  if (day === today) return time;
  return day === addDaysIso(today, 1) ? `${time} tomorrow` : `${time} ${msDayLabel(ms)}`;
}

/**
 * A session the trainer sent, in the trainer's words, by its status
 * (lib/trainer-change.js sessionStatus). seen: on their phone, kept five
 * hours after it arrived (c.delivered) unless they say otherwise; once
 * sharing or changes stopped since, it waits for them to decide and is never
 * kept on its own.
 * @param {any} c  a plan change of kind "session"
 * @param {string | null} name  the client's name
 * @param {number} [nowMs]  the viewer's now, for when it will be kept
 */
export function sessionStatusText(c, name, nowMs = 0) {
  const whose = name ? `${name}'s` : "their";
  const They = name || "They";
  switch (c?.status) {
    case "waiting": return `Sent · waiting for ${whose} phone`;
    case "seen": {
      if (c.reason === "stopped") return `On ${whose} phone · it waits for ${name || "them"} to decide`;
      const keepsAt = typeof c.delivered === "string" ? Date.parse(c.delivered) + AUTO_KEEP_MS : NaN;
      if (!Number.isFinite(keepsAt)) return `On ${whose} phone · kept after five hours unless they say otherwise`;
      // Past the five hours, their app keeps it the next time it opens.
      if (keepsAt <= nowMs) return `On ${whose} phone · kept when ${whose} app next opens`;
      return `On ${whose} phone · kept at ${keepsAtText(keepsAt, nowMs)} unless they say otherwise`;
    }
    case "kept": return name ? `Kept by ${name}` : "Kept";
    case "auto_kept": return "Kept after five hours";
    case "discarded": return `${They} didn't keep it`;
    case "superseded": return `${They} logged ${sessionName(c.after?.letter)} themselves`;
    case "withdrawn": return "Withdrawn";
    default: return c?.reason === "stopped" ? "Stopped before it arrived" : "Didn't arrive";
  }
}

/**
 * One sent session: "Strength A, yesterday · 26 sets". The day is the
 * record's own, in words for the viewer's today, so it never says today for
 * a day that isn't.
 * @param {any} c  a plan change of kind "session" (after: { letter, date, exercises, sets })
 * @param {string | null | undefined} todayIso
 */
export function sessionRunLine(c, todayIso) {
  const v = c?.after && typeof c.after === "object" ? c.after : {};
  const date = v.date ?? c?.from ?? c?.date ?? null;
  const day = date ? sessionDayWords(date, todayIso) : null;
  const sets = Number.isFinite(v.sets) ? `${v.sets} set${v.sets === 1 ? "" : "s"}` : null;
  return [`${sessionName(v.letter)}${day ? `, ${day}` : ""}`, sets].filter(Boolean).join(" · ");
}

/** A drafted or previewed change, before → after. */
function previewLine(op, timed) {
  if (op.kind === "weight") return `${op.target} · ${op.before != null ? `${op.before} → ` : ""}${op.after} kg`;
  if (op.kind === "reps") return `${op.target} · ${op.before != null ? `${repCount(op.before)} → ` : ""}${repsWords(op.after, timed)}`;
  if (op.kind === "mainLift") return `Main lift · ${op.before ? `${op.before} → ` : ""}${op.after}`;
  return "Week";
}

/** The ops a set of drafts sends, main lifts first, then weights, then reps. */
export function draftOps(drafts) {
  return [
    ...Object.entries(drafts.m).map(([canonical, choice]) => ({ kind: "mainLift", canonical, choice, from: null })),
    ...Object.entries(drafts.w).map(([lift, kg]) => ({ kind: "weight", lift, kg, from: null })),
    ...Object.entries(drafts.r).map(([lift, reps]) => ({ kind: "reps", lift, reps, from: null })),
  ];
}

/** What the pane showed for each target: sent back so the route can tell if it moved since. */
export function draftBasis(plan, ops) {
  const lifts = {};
  const mains = {};
  for (const op of ops) {
    if (op.kind === "mainLift") {
      const m = plan.mains.find((x) => x.canonical === op.canonical);
      if (m) mains[op.canonical] = m.basis;
    } else {
      const l = plan.lifts.find((x) => x.name === op.lift);
      if (l) lifts[op.lift] = l.basis;
    }
  }
  return { lifts, mains, week: {} };
}

const EMPTY_DRAFTS = Object.freeze({ w: {}, r: {}, m: {} });
const draftCount = (d) => Object.keys(d.w).length + Object.keys(d.r).length + Object.keys(d.m).length;

/** @type {import("react").CSSProperties} */
const sheetStyle = {
  padding: "26px 24px calc(24px + env(safe-area-inset-bottom))", width: "100%", boxSizing: "border-box",
  animation: `slideUp 260ms ${T.ease}`, maxHeight: "90vh", overflowY: "auto", outline: "none",
};
/** @type {import("react").CSSProperties} */
const subKicker = { fontSize: 12, color: T.ink2, margin: "16px 0 4px" };
/** @type {import("react").CSSProperties} */
const statusLine = { fontSize: 13, color: T.ink2, lineHeight: 1.5, minHeight: 0 };
const NOT_LATEST = "Couldn't get their latest just now. Try again.";

/**
 * The Plan tab: the tray, the rows by session, and their sheets. What was
 * sent lists on the Sent tab. Every request goes through onChange
 * (POST /api/trainer/change, the parent adds the grant and the date).
 * @param {{
 *   plan: any, name: string | null,
 *   onChange?: (body: any) => Promise<{ status: number, body: any }>,
 *   onFaceId?: () => Promise<boolean>,
 *   onChanged?: () => Promise<unknown> | unknown,
 *   tips?: Map<string, any>, onTip?: (lift: string) => void, notesOff?: boolean,
 * }} props
 * tips: the trainer's live form tip per lift; onTip opens the tip sheet for a
 * lift (absent while the client has notes off, which notesOff says).
 */
function PlanSection({ plan, name, onChange, onFaceId, onChanged, tips = new Map(), onTip, notesOff = false }) {
  const lifts = useMemo(() => (Array.isArray(plan?.lifts) ? plan.lifts : []), [plan]);
  const mains = useMemo(() => (Array.isArray(plan?.mains) ? plan.mains : []), [plan]);
  const budget = plan?.budget || { used: 0, of: 10, freeAt: null };
  const outOfSends = budget.used >= budget.of;
  const mainFor = (liftName) => mains.find((m) => m.choice === liftName && Array.isArray(m.options) && m.options.length > 1) || null;

  const [drafts, setDrafts] = useState(EMPTY_DRAFTS);
  const [sheet, setSheet] = useState(/** @type {string | null} */ (null));
  const [reviewing, setReviewing] = useState(false);
  const [status, setStatus] = useState("");
  const count = draftCount(drafts);
  const ops = useMemo(() => draftOps(drafts), [drafts]);
  const sheetLift = sheet ? lifts.find((l) => l.name === sheet) || null : null;

  // The lift sheet's answer: a value equal to what's in the plan drops its draft.
  const saveLift = (lift, { kg, reps, choice }) => {
    const main = mainFor(lift.name);
    const next = { w: { ...drafts.w }, r: { ...drafts.r }, m: { ...drafts.m } };
    delete next.w[lift.name]; delete next.r[lift.name];
    if (main) delete next.m[main.canonical];
    if (main && choice && choice !== main.choice) {
      next.m[main.canonical] = choice;
    } else {
      if (kg != null && kg !== lift.w) next.w[lift.name] = kg;
      if (reps != null && reps !== repCount(lift.reps)) next.r[lift.name] = reps;
    }
    if (draftCount(next) > MAX_OPS) { setStatus(`Up to ${MAX_OPS} changes in one send. Send these first.`); return false; }
    setDrafts(next);
    const n = draftCount(next);
    setStatus(n ? `${n} change${n === 1 ? "" : "s"} to review` : "");
    return true;
  };

  const dropOps = (indices) => {
    const next = { w: { ...drafts.w }, r: { ...drafts.r }, m: { ...drafts.m } };
    for (const i of indices) {
      const op = /** @type {any} */ (ops[i]);
      if (!op) continue;
      if (op.kind === "weight") delete next.w[op.lift];
      else if (op.kind === "reps") delete next.r[op.lift];
      else if (op.kind === "mainLift") delete next.m[op.canonical];
    }
    setDrafts(next);
    setReviewing(false);
    setStatus(`Left out ${indices.length} change${indices.length === 1 ? "" : "s"}. Review again when ready.`);
  };

  // What was just sent, against the plan it was drafted on: its rows read
  // "yours … (waiting)" at once, and the reloaded plan says the same.
  const [landing, setLanding] = useState(/** @type {{ plan: any, w: Record<string, number>, r: Record<string, number> } | null} */ (null));
  const landed = landing && landing.plan === plan ? landing : null;

  // A reload that fails is said after the sent line, unless another line replaced it.
  const onSent = async () => {
    const sent = `Sent to ${name || "them"}.`;
    // A second send before the reload lands joins the first: same plan, both batches wait.
    setLanding((prev) => (prev && prev.plan === plan
      ? { plan, w: { ...prev.w, ...drafts.w }, r: { ...prev.r, ...drafts.r } }
      : { plan, w: { ...drafts.w }, r: { ...drafts.r } }));
    setDrafts(EMPTY_DRAFTS);
    setReviewing(false);
    setStatus(sent);
    const ok = await onChanged?.();
    if (ok === false) setStatus((s) => (s === sent ? `${sent} ${NOT_LATEST}` : s));
  };

  // The line follows the reload: false from onChanged means it didn't load.
  const onRefresh = async () => {
    setReviewing(false);
    setStatus("Getting their latest.");
    const ok = await onChanged?.();
    setStatus(ok === false ? NOT_LATEST : "Showing their latest.");
  };

  // The sessions opened past their main lifts.
  const [opened, setOpened] = useState(() => /** @type {Set<string>} */ (new Set()));
  const toggle = (key) => setOpened((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const isMain = (liftName) => mains.some((m) => m.choice === liftName);

  const bySession = useMemo(() => {
    /** @type {Map<string, any[]>} */
    const out = new Map();
    for (const l of lifts) {
      const k = l.session || "";
      out.set(k, [...(out.get(k) || []), l]);
    }
    return [...out];
  }, [lifts]);

  return (
    <div style={tabTop} data-section="plan">
      {/* The tray shows once a change is drafted: nothing to review, nothing to show. */}
      {count > 0 && (
        <div data-tray="" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <button type="button" onClick={() => { setStatus(""); setReviewing(true); }} disabled={outOfSends}
            className="forge-press forge-tint" style={{ ...BTN.quiet, opacity: outOfSends ? 0.6 : 1, cursor: outOfSends ? "default" : "pointer" }}>
            <Nums text={`${count} change${count === 1 ? "" : "s"} · Review`}/>
          </button>
          <button type="button" onClick={() => { setDrafts(EMPTY_DRAFTS); setStatus("Cleared."); }} style={{ ...BTN.text, minHeight: 44, padding: "0 4px" }}>
            Clear
          </button>
        </div>
      )}
      <div role="status" aria-live="polite" style={{ ...statusLine, marginTop: 8 }}>{status}</div>
      {plan?.deload?.active && (
        <p data-deload="" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "8px 0 0" }}>
          On a deload{plan.deload.until ? <> until about <Nums text={isoDayMonth(plan.deload.until)}/></> : null}. Weights can change once it ends.
        </p>
      )}
      {/* The sessions in one column at every width, as the other tabs run. */}
      <div>
        {bySession.map(([letter, rows]) => {
          // Each session opens to its main lifts, and any lift with a change
          // waiting or drafted; the rest sit behind one tap, in their order.
          const key = letter || "-";
          const kept = (l) => isMain(l.name) || !!l.pending || tips.has(l.name) || draftsTouch(drafts, l.name, mainFor(l.name))
            || (!!landed && (Object.hasOwn(landed.w, l.name) || Object.hasOwn(landed.r, l.name)));
          const more = rows.filter((l) => !kept(l)).length;
          const open = opened.has(key);
          return (
            <div key={key} data-plan-session={letter || undefined}>
              <div style={subKicker}>{letter ? `Session ${letter}` : "Other lifts"}</div>
              {rows.map((l) => (
                <div key={l.name} hidden={!open && !kept(l)} data-plan-rest={kept(l) ? undefined : ""}>
                  <PlanRow lift={l} main={mainFor(l.name)} drafts={drafts} landed={landed} tip={tips.get(l.name) ?? null} onOpen={() => setSheet(l.name)}/>
                </div>
              ))}
              {more > 0 && (
                <button type="button" onClick={() => toggle(key)} aria-expanded={open} data-plan-more=""
                  style={{ ...BTN.text, color: T.ink2, minHeight: 44, padding: 0, gap: 6, borderTop: `1px solid ${T.ruleFaint}`, width: "100%", justifyContent: "flex-start" }}>
                  <span>{open ? "Fewer lifts" : <Nums text={`${more} more lift${more === 1 ? "" : "s"}`}/>}</span>
                  <Glyph name={open ? "chevronUp" : "chevronDown"} size={11} color={T.ink3}/>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {sheetLift && (
        <LiftSheet key={sheetLift.name} lift={sheetLift} main={mainFor(sheetLift.name)} drafts={drafts}
          onSave={(v) => { if (saveLift(sheetLift, v)) setSheet(null); }} onClose={() => setSheet(null)}
          tip={tips.get(sheetLift.name) ?? null} notesOff={notesOff} name={name}
          onTip={onTip ? () => { const lift = sheetLift.name; setSheet(null); onTip(lift); } : undefined}/>
      )}
      {reviewing && count > 0 && (
        <ReviewSheet name={name} ops={ops} basis={draftBasis({ lifts, mains }, ops)} lifts={lifts} mains={mains} budget={budget}
          onChange={onChange} onFaceId={onFaceId} onSent={onSent} onDrop={dropOps}
          onRefresh={onRefresh}
          onClose={() => setReviewing(false)}/>
      )}
    </div>
  );
}

/** Whether a lift has a drafted change: its weight, its reps, or its main-lift slot. */
function draftsTouch(drafts, liftName, main) {
  return Object.hasOwn(drafts.w, liftName) || Object.hasOwn(drafts.r, liftName) || (!!main && Object.hasOwn(drafts.m, main.canonical));
}

/**
 * One lift's row. Its tail is the draft ("new 105, not sent") or the change
 * waiting ("yours 105 (waiting)"); a send swaps one for the other with a
 * short fade on that span alone (.forge-swap, none under reduced motion), and
 * the sent words lift 1 px and settle (.forge-sent). A change's figures are
 * progress bronze (.forge-tail-change): kg changes are progress.
 */
function PlanRow({ lift, main, drafts, landed = null, tip = null, onOpen }) {
  const timed = isTimed(lift.name);
  const { base, yours } = liftLineParts(lift);
  const sent = landed && (Object.hasOwn(landed.w, lift.name) || Object.hasOwn(landed.r, lift.name))
    ? yoursText({ w: landed.w[lift.name] ?? lift.pending?.w ?? null, reps: landed.r[lift.name] ?? lift.pending?.reps ?? null }, timed) : null;
  const dw = Object.hasOwn(drafts.w, lift.name) ? drafts.w[lift.name] : null;
  const dr = Object.hasOwn(drafts.r, lift.name) ? drafts.r[lift.name] : null;
  const dm = main && Object.hasOwn(drafts.m, main.canonical) ? drafts.m[main.canonical] : null;
  const draft = dm ? `new main lift ${dm}, not sent`
    : dw != null || dr != null ? `new ${dw != null ? `${dw}${dr != null ? repsAfterKg(dr, timed) : ""}` : repsWords(dr, timed)}, not sent`
    : null;
  return (
    <button type="button" onClick={onOpen} className="forge-press forge-tint" data-plan-lift={lift.name}
      style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "10px 0", background: "none", border: "none", borderTop: `1px solid ${T.ruleFaint}`, cursor: "pointer", textAlign: "left", fontFamily: T.text, color: T.ink }}>
      <span style={{ flex: 1, minWidth: 0 }}>
        {/* Centred, not on the baseline: the Tag's mark has no baseline of its own. */}
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ flex: 1, minWidth: 0, fontSize: 15, overflowWrap: "anywhere" }}>{lift.name}</span>
          {main && <Tag color={T.ink2} style={{ flexShrink: 0 }}>Main lift</Tag>}
        </span>
        <span style={{ display: "block", fontSize: 13, color: T.ink2, lineHeight: 1.5, marginTop: 2 }}>
          <Nums text={base}/>
          {draft ? <span key="draft" data-row-tail="draft" style={{ color: T.ink }}> · <Nums text={draft}/></span>
            : (sent || yours) && <span key="yours" data-row-tail="yours" className={sent ? "forge-swap forge-tail-change forge-sent" : "forge-tail-change"}> · <Nums text={sent || yours}/></span>}
        </span>
        {tip && <NoteLine label="Form tip" note={tip}/>}
      </span>
      <Glyph name="arrowRight" size={13} color={T.ink3}/>
    </button>
  );
}

/** − value + over a fixed range. */
function Stepper({ label, unit, children, onDown, onUp, canDown, canUp, disabled = false }) {
  const btn = (on) => ({
    width: 44, height: 44, borderRadius: T.r, border: `1px solid ${T.rule}`, background: "none",
    cursor: on ? "pointer" : "default", opacity: on ? 1 : 0.4, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
  });
  return (
    <div role="group" aria-label={label} style={{ display: "flex", alignItems: "center", gap: 12, opacity: disabled ? 0.5 : 1 }}>
      <button type="button" aria-label={`Less ${label.toLowerCase()}`} onClick={onDown} disabled={disabled || !canDown} style={btn(!disabled && canDown)}>
        <Glyph name="minus" size={14} color={T.ink2}/>
      </button>
      <div style={{ flex: 1, minWidth: 0, textAlign: "center", fontFamily: T.measured, fontSize: 26, color: T.ink }}>
        {children}<span style={{ fontFamily: T.text, fontSize: 13, color: T.ink2 }}> {unit}</span>
      </div>
      <button type="button" aria-label={`More ${label.toLowerCase()}`} onClick={onUp} disabled={disabled || !canUp} style={btn(!disabled && canUp)}>
        <Glyph name="plus" size={14} color={T.ink2}/>
      </button>
    </div>
  );
}

/**
 * One lift: pace presets, a weight stepper over the implement's rungs inside
 * the bounds the validator gives, a reps (or seconds) stepper, and, on a
 * main lift, its options.
 */
function LiftSheet({ lift, main, drafts, onSave, onClose, tip = null, onTip, notesOff = false, name = null }) {
  const { containerRef, onKeyDown } = useInlineModalA11y(true, onClose);
  const timed = isTimed(lift.name);
  const lt = lift.loadType;
  const b = lift.bounds;
  const blocked = lift.blocked;
  const anchorKg = lift.anchor?.kg ?? null;
  const minKg = b ? b.min : 0;
  const maxKg = b ? (b.max ?? MAX_KG) : 0;
  const clampKg = (v) => Math.min(maxKg, Math.max(minKg, v));

  // Not lifted and no next weight: the field starts empty, not at one step.
  const startKg = Object.hasOwn(drafts.w, lift.name) ? drafts.w[lift.name] : (lift.w ?? anchorKg ?? null);
  const [kg, setKg] = useState(/** @type {number | null} */ (startKg));
  const [kgText, setKgText] = useState(startKg == null ? "" : String(startKg));
  // Only a weight or reps the trainer touched (or drafted before) becomes a change.
  const [kgTouched, setKgTouched] = useState(Object.hasOwn(drafts.w, lift.name));
  const setBoth = (v) => { setKg(v); setKgText(String(v)); setKgTouched(true); };
  const commitText = () => {
    const v = parseFloat(kgText.replace(",", "."));
    if (Number.isFinite(v) && v > 0) setBoth(clampKg(snapToImplement(v, lt)));
    else setKgText(kg == null ? "" : String(kg));
  };
  const down = kg == null ? null : nextRung(kg, lt, -1);
  const up = kg == null ? minKg : nextRung(kg, lt, +1);

  const repRange = timed ? TIMED_SECONDS : { ...REP_LIMITS, step: 1 };
  // A plan value outside the drum's range starts at its nearest end, so every step lands inside it.
  const rawReps = Object.hasOwn(drafts.r, lift.name) ? drafts.r[lift.name] : (repCount(lift.reps) ?? repRange.min);
  const startReps = Math.min(repRange.max, Math.max(repRange.min, rawReps));
  const [reps, setRepsRaw] = useState(startReps);
  const [repsTouched, setRepsTouched] = useState(Object.hasOwn(drafts.r, lift.name));
  const setReps = (f) => { setRepsRaw(f); setRepsTouched(true); };
  // Steps land on the grid (fives for seconds), from wherever the plan sits.
  const repsDown = Math.max(repRange.min, Math.ceil(reps / repRange.step) * repRange.step - repRange.step);
  const repsUp = Math.min(repRange.max, Math.floor(reps / repRange.step) * repRange.step + repRange.step);

  const [choice, setChoice] = useState(main ? (drafts.m[main.canonical] ?? main.choice) : null);
  const switching = !!main && choice !== main.choice;
  const weighable = !!b && !blocked;

  // Pace presets (§5): Hold, Step, Jump and Ease (pacePresets). Each chip
  // carries its kg; the last top set is in the line under the name.
  const presets = weighable ? pacePresets({ anchorKg, w: lift.w, bounds: b, lt }) : [];

  // An assisted lift's kg is help, so its limits say so.
  const assisted = lt === "assisted_bodyweight";
  const help = assisted ? " of help" : "";
  const weightLabel = assisted ? "Assistance" : isBodyweightMovement(lt) ? "Added weight" : lt === "per_db" ? "Weight, each dumbbell" : "Weight";
  const blockedText = !blocked ? null
    : blocked.code === "deload" ? (blocked.until ? `After their deload ends, about ${isoDayMonth(blocked.until)}` : "After their deload ends")
    : blocked.code === "recovery" ? `After their next ${lift.name} session`
    : blocked.code === "range" ? `Their last top set is over ${MAX_KG} kg, the most their app takes. Change their reps instead.`
    : noHistoryText(0);
  const noWeight = timed ? "A timed hold, so seconds only." : lt === "bodyweight" ? "Bodyweight, so reps only." : "Reps only for this one.";
  // One range line: "65 to 110 kg". A lift never lifted names its first-weight cap instead.
  const range = !b ? null
    : anchorKg != null ? `${minKg} to ${maxKg} kg${help}`
    : noHistoryText(b.max, assisted);

  const save = () => onSave({
    kg: weighable && !switching && kgTouched ? kg : null,
    reps: !switching && repsTouched ? reps : null,
    choice,
  });

  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="trainer-lift-title" tabIndex={-1}
        onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={sheetStyle}>
        <div id="trainer-lift-title" style={{ fontSize: 18, fontWeight: 500, color: T.ink, lineHeight: 1.3, marginBottom: 4 }}>{lift.name}</div>
        <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginBottom: 18 }}><Nums text={liftLine(lift)}/></div>

        {main && (
          <div style={{ marginBottom: 18 }}>
            <div style={{ fontSize: 13, color: T.ink2, marginBottom: 8 }}>Main lift</div>
            <div role="radiogroup" aria-label="Main lift" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {main.options.map((o) => (
                <button key={o} type="button" role="radio" aria-checked={choice === o} onClick={() => setChoice(o)} style={BTN.chip(choice === o)}>{o}</button>
              ))}
            </div>
            {switching && (
              <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "10px 0 0" }}>
                {choice} takes this slot from their next session. Their app sets its weight as it does for any new lift.
              </p>
            )}
          </div>
        )}

        {!switching && (
          <>
            {b && (
              <div data-weight="" style={{ marginBottom: 18 }}>
                <div style={{ fontSize: 13, color: T.ink2, marginBottom: 8 }}>{weightLabel}</div>
                {blocked ? (
                  <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.5, margin: 0 }}><Nums text={blockedText}/></p>
                ) : (
                  <>
                    {presets.length > 0 && (
                      <div role="group" aria-label="Pace" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                        {presets.map(([label, v]) => (
                          <button key={label} type="button" aria-pressed={kg === v} onClick={() => setBoth(v)} style={BTN.chip(kg === v)}>
                            {label} <span style={{ fontFamily: T.measured }}>{v}</span><span> kg</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <Stepper label={weightLabel} unit="kg" canDown={down != null && down >= minKg} canUp={up <= maxKg}
                      onDown={() => { if (down != null) setBoth(clampKg(down)); }} onUp={() => setBoth(clampKg(up))}>
                      <input aria-label={`${weightLabel} in kg`} inputMode="decimal" value={kgText}
                        onChange={(e) => setKgText(e.target.value)} onBlur={commitText}
                        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                        style={{ width: `${Math.max(5, kgText.length + 1)}ch`, maxWidth: "100%", textAlign: "center", fontFamily: T.measured, fontSize: 26, color: T.ink, background: "transparent", border: "none", borderBottom: `1px solid ${T.rule}`, padding: 0 }}/>
                    </Stepper>
                    <div data-range="" style={{ fontSize: 12, color: T.ink2, lineHeight: 1.5, marginTop: 8 }}><Nums text={range}/></div>
                    {b.warnBelow != null && kg != null && kg < b.warnBelow && (
                      <div style={{ fontSize: 13, color: T.ink2, marginTop: 6 }}>{warningText("big_drop")}</div>
                    )}
                  </>
                )}
              </div>
            )}
            {!b && <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "0 0 12px" }}>{noWeight}</p>}
            <div data-reps="" style={{ marginBottom: 18 }}>
              <div style={{ fontSize: 13, color: T.ink2, marginBottom: 8 }}>{timed ? "Seconds" : perLeg(lift.reps) ? "Reps, each leg" : "Reps"}</div>
              <Stepper label={timed ? "Seconds" : "Reps"} unit={timed ? "s" : "reps"}
                canDown={repsDown < reps} canUp={repsUp > reps}
                onDown={() => setReps(repsDown)} onUp={() => setReps(repsUp)}>
                <span>{reps}</span>
              </Stepper>
            </div>
          </>
        )}

        <button type="button" onClick={save} style={{ ...BTN.quiet, width: "100%" }}>Add to changes</button>
        {/* The form tip: their one quiet line on this lift's card, sent on its own. */}
        {(onTip || notesOff) && (
          <div data-tip="" style={{ marginTop: 14, paddingTop: 10, borderTop: `1px solid ${T.ruleFaint}` }}>
            {tip && <NoteLine label="Form tip" note={tip}/>}
            {onTip ? (
              <button type="button" onClick={onTip} aria-haspopup="dialog" style={{ ...BTN.text, color: T.ink2, minHeight: 44, padding: 0 }}>
                {tip ? "Edit form tip" : "Add a form tip"} <Glyph name="arrowRight" size={11} color={T.ink3}/>
              </button>
            ) : (
              <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, margin: "4px 0 0" }}>{name || "They"} {name ? "has" : "have"} notes off.</p>
            )}
          </div>
        )}
        <button type="button" onClick={onClose} style={{ ...BTN.text, width: "100%", justifyContent: "center", padding: 12, marginTop: 4 }}>Cancel</button>
      </div>
    </div>
  );
}

const NOTE_OFFLINE = "You're offline. Try again when you're back.";

/**
 * One note, written or edited: a form tip on a lift, or a note under a
 * session. Send writes it (a new one takes the place of the last on that
 * target); Remove takes it back. Plain text, 280 characters, no links: the
 * same rule the route applies (cleanNoteText). A 403 needsFaceId holds the
 * step until "Confirm it's you".
 * @param {{
 *   kind: string, target: string, title: string, current: any, name: string | null,
 *   budget: { used?: number, of?: number } | null,
 *   onNote: (body: any) => Promise<{ status: number, body: any }>,
 *   onFaceId?: () => Promise<boolean>, onChanged?: () => Promise<unknown> | unknown, onClose: () => void,
 * }} props
 */
function NoteSheet({ kind, target, title, current, name, budget, onNote, onFaceId, onChanged, onClose }) {
  const [text, setText] = useState(current?.text ?? "");
  const [noteId, setNoteId] = useState(mintSetId);
  // writing · sending · removing · face
  const [phase, setPhase] = useState("writing");
  const [retry, setRetry] = useState(/** @type {"send" | "remove"} */ ("send"));
  const [line, setLine] = useState("");
  const inFlight = useRef(false);
  const busy = phase === "sending" || phase === "removing";
  const close = () => { if (!busy) onClose(); };
  const { containerRef, onKeyDown } = useInlineModalA11y(true, close);
  const who = name || "them";
  const count = [...text].length;
  const used = Number.isFinite(budget?.used) ? Number(budget?.used) : null;
  const of = Number.isFinite(budget?.of) ? Number(budget?.of) : null;

  /** @param {"send" | "remove"} step @param {string} [id] */
  const run = async (step, id = noteId) => {
    if (inFlight.current) return;
    let body;
    if (step === "send") {
      const clean = cleanNoteText(text);
      if ("code" in clean) { setLine(NOTE_REFUSALS[clean.code]); setPhase("writing"); return; }
      body = { note: { id, kind, target, text: clean.text } };
    } else {
      if (!current?.id) return;
      body = { withdraw: current.id };
    }
    inFlight.current = true;
    setLine("");
    setPhase(step === "send" ? "sending" : "removing");
    const r = await onNote(body).catch(() => ({ status: 0, body: {} }));
    inFlight.current = false;
    const b = r.body || {};
    if (r.status === 200) {
      await onChanged?.();
      onClose();
      return;
    }
    setPhase("writing");
    if (r.status === 403 && b.needsFaceId) { setRetry(step); setPhase("face"); return; }
    if (r.status === 409 && (b.taken || b.code === "replay_mismatch")) { setNoteId(mintSetId()); setLine("That didn't send. Try again."); return; }
    setLine(r.status === 0 ? NOTE_OFFLINE
      : r.status === 422 && Object.hasOwn(NOTE_REFUSALS, b.refusal) ? NOTE_REFUSALS[b.refusal]
      : r.status === 403 && b.notesOff ? `${name || "They"} ${name ? "has" : "have"} notes off now.`
      : r.status === 409 && b.stale ? "That's changed since you looked. Close and refresh."
      : r.status === 429 && b.budget ? `That's this week's notes for ${who}.`
      : r.status === 429 ? "Too many tries. Wait a minute, then try again."
      : r.status === 404 ? "Not shared with you now."
      : step === "send" ? "That didn't send. Try again." : "Couldn't remove that just now. Try again.");
  };
  const confirmIt = async () => {
    setLine("");
    const ok = await onFaceId?.();
    if (!ok) { setLine("Face ID didn't go through. Try again."); return; }
    setPhase("writing");
    run(retry);
  };

  const fieldId = useId();
  const helpId = useId();
  const where = kind === TIP_KIND ? "on this lift each session" : "under this session";
  return (
    <div onKeyDown={onKeyDown} onClick={close} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={`${fieldId}-title`} tabIndex={-1}
        onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={sheetStyle}>
        <div id={`${fieldId}-title`} style={{ fontSize: 18, fontWeight: 500, color: T.ink, lineHeight: 1.3, marginBottom: 10, overflowWrap: "anywhere" }}>{title}</div>
        <label htmlFor={fieldId} style={{ display: "block", fontSize: 13, color: T.ink2, marginBottom: 6 }}>
          {kind === TIP_KIND ? "Your tip" : "Your note"}
        </label>
        <textarea id={fieldId} value={text} onChange={(e) => setText(e.target.value)} rows={3} aria-describedby={helpId}
          maxLength={NOTE_MAX_CHARS * 2} disabled={busy}
          style={{ display: "block", width: "100%", boxSizing: "border-box", minHeight: 88, padding: 10, fontFamily: T.text, fontSize: 16, lineHeight: 1.5, color: T.ink, background: "transparent", border: `1px solid ${T.rule}`, borderRadius: T.r, resize: "vertical" }}/>
        <p id={helpId} style={{ fontSize: 12, color: T.ink2, lineHeight: 1.5, margin: "6px 0 0" }}>
          <Nums text={`${count} of ${NOTE_MAX_CHARS}`}/>. Plain text, no links. {name || "They"} {name ? "sees" : "see"} it {where}, and can answer Got it or Thanks.
        </p>
        {used != null && of != null && (
          <p style={{ fontSize: 12, color: T.ink2, margin: "2px 0 0" }}><Nums text={`${used} of ${of} notes this week`}/></p>
        )}
        <div role="status" aria-live="polite" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, minHeight: 0, margin: "10px 0" }}>
          {phase === "face" ? `Confirm it's you to ${retry === "send" ? "send" : "remove"} it.` : line}
        </div>
        {phase === "face" ? (
          <button type="button" onClick={confirmIt} style={BTN.commit}>Confirm it's you</button>
        ) : (
          <button type="button" onClick={() => run("send")} aria-disabled={busy} data-note-send=""
            style={{ ...BTN.commit, opacity: busy ? 0.6 : 1 }}>
            {phase === "sending" ? "One moment" : name ? `Send to ${name}` : "Send"}
          </button>
        )}
        {current?.id && phase !== "face" && (
          <button type="button" onClick={() => run("remove")} aria-disabled={busy} data-note-remove=""
            style={{ ...BTN.quiet, width: "100%", marginTop: 10, opacity: busy ? 0.6 : 1 }}>
            {phase === "removing" ? "One moment" : kind === TIP_KIND ? "Remove tip" : "Remove note"}
          </button>
        )}
        <button type="button" onClick={close} style={{ ...BTN.text, width: "100%", justifyContent: "center", padding: 12, marginTop: 4 }}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * The review: a dry run of the drafted set, before → after with its
 * warnings, then the send. The set id is minted when the sheet opens; the
 * send carries the same id and ops the dry run passed.
 */
function ReviewSheet({ name, ops, basis, lifts, mains, budget, onChange, onFaceId, onSent, onDrop, onRefresh, onClose }) {
  const [setId, setSetId] = useState(mintSetId);
  // checking · ready · refused · stale · face · editsOff · budget · gone · error · sending
  const [phase, setPhase] = useState("checking");
  const [preview, setPreview] = useState(/** @type {any} */ (null));
  const [refusals, setRefusals] = useState(/** @type {any[]} */ ([]));
  const [note, setNote] = useState("");
  const [freeAt, setFreeAt] = useState(/** @type {number | null} */ (null));
  const [retry, setRetry] = useState(/** @type {"check" | "send"} */ ("check"));
  const inFlight = useRef(false);
  const busy = phase === "checking" || phase === "sending";
  const close = () => { if (!busy) onClose(); };
  const { containerRef, onKeyDown } = useInlineModalA11y(true, close);
  const timedOf = (target) => !!lifts.find((l) => l.name === target) && isTimed(target);

  /** The reply to a dry run or a send, as the sheet's phase. */
  const settle = (r, step) => {
    const body = r.body || {};
    if (r.status === 200 && step === "check" && body.preview) { setPreview(body.preview); setPhase("ready"); return; }
    if (r.status === 200 && step === "send" && body.sent) { onSent(body); return; }
    if (r.status === 403 && body.needsFaceId) { setRetry(step); setPhase("face"); return; }
    if (r.status === 403 && body.editsOff) { setPhase("editsOff"); return; }
    if (r.status === 409 && body.stale) { setPhase("stale"); return; }
    if (r.status === 409 && body.taken) { setSetId(mintSetId()); setNote("That didn't send. Try again."); setPhase("ready"); return; }
    if (r.status === 422 && Array.isArray(body.refusals)) { setRefusals(body.refusals); setPhase("refused"); return; }
    if (r.status === 429 && body.budget) { setFreeAt(typeof body.budget.freeAt === "number" ? body.budget.freeAt : null); setPhase("budget"); return; }
    if (r.status === 404) { setPhase("gone"); return; }
    setNote(r.status === 0 ? "You're offline. Try again when you're back."
      : r.status === 429 ? "Too many tries. Wait a minute, then try again."
      : step === "send" ? "That didn't send. Try again." : "Couldn't check that just now. Try again.");
    setPhase(step === "send" && preview ? "ready" : "error");
  };

  const run = async (step, id = setId) => {
    if (inFlight.current || !onChange) return;
    inFlight.current = true;
    const body = { set: { id, ops }, basis, ...(step === "check" ? { dryRun: true } : {}) };
    const r = await onChange(body).catch(() => ({ status: 0, body: {} }));
    inFlight.current = false;
    settle(r, step);
  };
  const check = () => { setNote(""); setPhase("checking"); run("check"); };
  const send = () => { if (phase !== "ready") return; setNote(""); setPhase("sending"); run("send"); };
  const confirmIt = async () => {
    setNote("");
    const ok = await onFaceId?.();
    if (!ok) { setNote("Face ID didn't go through. Try again."); return; }
    if (retry === "send") { setPhase("sending"); run("send"); } else check();
  };

  // The dry run starts when the sheet opens.
  const onOpen = useEffectEvent(() => { run("check"); });
  useEffect(() => { onOpen(); }, []);

  const refusedAt = new Map(refusals.filter((x) => Number.isInteger(x.i)).map((x) => [x.i, x]));
  const setLevel = refusals.some((x) => !Number.isInteger(x.i));
  // Until the dry run answers, the lines come from the pane's own numbers.
  const local = ops.map((op, i) => {
    if (op.kind === "mainLift") {
      const m = mains.find((x) => x.canonical === op.canonical);
      return { i, kind: op.kind, target: op.canonical, before: m?.choice ?? op.canonical, after: op.choice, warnings: [] };
    }
    const lift = lifts.find((l) => l.name === op.lift);
    const before = op.kind === "weight" ? lift?.w ?? null : lift?.reps ?? null;
    return { i, kind: op.kind, target: op.lift, before, after: op.kind === "weight" ? op.kg : op.reps, warnings: [] };
  });
  const rows = phase === "ready" || phase === "sending" ? (preview?.ops || []) : local;
  /** @type {Record<string, string>} */
  const PHASE_TEXT = {
    checking: "Checking against their limits",
    sending: "Sending",
    refused: setLevel ? "That set couldn't be checked. Keep editing and try again." : "Some of these are outside their limits.",
    stale: "They've trained or changed it since you looked. Refresh to see their latest.",
    face: `Confirm it's you to ${retry === "send" ? "send" : "check"} changes.`,
    editsOff: `Changes are off for ${name || "them"} now. Ask them to turn changes on in Profile.`,
    budget: `That's this week's changes for ${name || "them"}.${freeAt ? ` More from ${msDayLabel(freeAt)}.` : ""}`,
    gone: "Not shared with you now.",
  };
  const phaseText = PHASE_TEXT[phase] ?? "";

  return (
    <div onKeyDown={onKeyDown} onClick={close} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="trainer-review-title" tabIndex={-1}
        onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={sheetStyle}>
        <div id="trainer-review-title" style={{ fontSize: 18, fontWeight: 500, color: T.ink, lineHeight: 1.3, marginBottom: 14 }}>
          {name ? `Change ${name}'s plan?` : "Change their plan?"}
        </div>
        <ul aria-label="Changes" style={{ listStyle: "none", margin: "0 0 14px", padding: 0 }}>
          {rows.map((op, k) => {
            const i = op.i ?? k;
            const refused = phase === "refused" ? refusedAt.get(i) : null;
            const lift = lifts.find((l) => l.name === op.target);
            // A change of theirs still waiting on this lift: this one takes its place, so say which.
            const waitingNow = op.kind === "weight" ? lift?.pending?.w ?? null : op.kind === "reps" ? lift?.pending?.reps ?? null : null;
            const replaces = waitingNow == null ? null : op.kind === "weight" ? `${waitingNow} waiting, replaced` : `${repsWords(waitingNow, timedOf(op.target))} waiting, replaced`;
            return (
              <li key={`${op.kind}:${op.target}`} data-op={i} style={{ padding: "8px 0", borderTop: `1px solid ${T.ruleFaint}` }}>
                <div style={{ fontSize: 14, color: T.ink }}><Nums text={previewLine(op, timedOf(op.target))}/></div>
                {replaces && <div data-replaces="" style={{ fontSize: 13, color: T.ink2, marginTop: 2 }}><Nums text={replaces}/></div>}
                {/* Under minimum is volume data, in the steel of its flag; every other warning is a note. */}
                {(op.warnings || []).filter((w) => warningText(w)).map((w) => (
                  <div key={w} style={{ fontSize: 13, color: w === "under_mev" ? T.under : T.ink2, marginTop: 2 }}>{warningText(w)}</div>
                ))}
                {refused && (
                  <div data-refused="" style={{ fontSize: 13, color: T.ink2, marginTop: 2 }}>
                    <Nums text={refusalText(refused.code, { lift: op.target, until: refused.until ?? null, bounds: lift?.bounds ?? null, assisted: lift?.loadType === "assisted_bodyweight" })}/>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.55, margin: "0 0 6px" }}>They'll see each change and can undo it.</p>
        <p style={{ fontSize: 12, color: T.ink2, margin: "0 0 18px" }}><Nums text={`${budget.used} of ${budget.of} changes this week`}/></p>

        <div role="status" aria-live="polite" style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginBottom: 12, minHeight: 0 }}>
          {note && (phase === "ready" || phase === "error" || phase === "face") ? note : phase === "budget" ? <Nums text={phaseText}/> : phaseText}
        </div>

        {phase === "face" && <button type="button" onClick={confirmIt} style={BTN.commit}>Confirm it's you</button>}
        {phase === "stale" && <button type="button" onClick={onRefresh} style={{ ...BTN.quiet, width: "100%" }}>Refresh</button>}
        {phase === "refused" && !setLevel && (
          <button type="button" onClick={() => onDrop([...refusedAt.keys()])} style={{ ...BTN.quiet, width: "100%" }}>Leave those out</button>
        )}
        {phase === "error" && <button type="button" onClick={check} style={{ ...BTN.quiet, width: "100%" }}>Check again</button>}
        {(phase === "ready" || phase === "sending" || phase === "checking") && (
          <button type="button" onClick={send} aria-disabled={phase !== "ready"} data-send=""
            style={{ ...BTN.commit, opacity: phase === "ready" ? 1 : 0.6, cursor: phase === "ready" ? "pointer" : "default" }}>
            {phase === "sending" ? "One moment" : name ? `Send to ${name}` : "Send"}
          </button>
        )}
        <button type="button" onClick={close} style={{ ...BTN.text, width: "100%", justifyContent: "center", padding: 12, marginTop: 4 }}>Keep editing</button>
      </div>
    </div>
  );
}

/**
 * Taking back a change or a session through onChange ({ withdraw: id }). A
 * 403 needsFaceId holds the withdraw until "Confirm it's you"; a reply that
 * withdrew nothing says so and reloads. `words` are the caller's: done(ctx)
 * for what was taken back, nothing, and editsOff.
 * @param {{
 *   onChange?: (body: any) => Promise<{ status: number, body: any }>,
 *   onFaceId?: () => Promise<boolean>,
 *   onChanged?: () => Promise<unknown> | unknown,
 *   words: { done: (ctx: any) => string, nothing: string, editsOff: string },
 * }} opts
 */
function useWithdraw({ onChange, onFaceId, onChanged, words }) {
  const [busy, setBusy] = useState(/** @type {string | null} */ (null));
  // A withdraw waiting on Face ID: what it takes back, and the caller's context for its words.
  const [face, setFace] = useState(/** @type {{ x: string, ctx: any } | null} */ (null));
  const [msg, setMsg] = useState("");
  /** @param {string} x @param {any} [ctx] */
  const withdraw = async (x, ctx) => {
    if (busy || !onChange) return;
    setBusy(x); setMsg(""); setFace(null);
    const r = await onChange({ withdraw: x }).catch(() => ({ status: 0, body: {} }));
    setBusy(null);
    if (r.status === 200) {
      // Nothing matched: it was undone already, or has moved past taking back.
      const said = Array.isArray(r.body?.withdrawn) && r.body.withdrawn.length === 0 ? words.nothing : words.done(ctx);
      setMsg(said);
      const ok = await onChanged?.();
      // A reload that fails is said after the line, unless another line replaced it.
      if (ok === false) setMsg((m) => (m === said ? `${said} ${NOT_LATEST}` : m));
    } else if (r.status === 403 && r.body?.needsFaceId) {
      setFace({ x, ctx });
    } else if (r.status === 403 && r.body?.editsOff) {
      setMsg(words.editsOff);
    } else {
      setMsg(r.status === 0 ? "You're offline. Try again when you're back." : "Couldn't withdraw that just now. Try again.");
    }
  };
  const confirmIt = async () => {
    if (!face) return;
    const ok = await onFaceId?.();
    if (!ok) { setMsg("Face ID didn't go through. Try again."); return; }
    withdraw(face.x, face.ctx);
  };
  return { busy, face, msg, withdraw, confirmIt };
}

/**
 * The trainer's own changes, grouped by set, newest first, with their
 * status and Withdraw where a change can still be taken back.
 */
function YourChanges({ changes, lifts, name, budget, onChange, onFaceId, onChanged }) {
  const [shown, setShown] = useState(SETS_PAGE);
  const { busy, face, msg, withdraw, confirmIt } = useWithdraw({
    onChange, onFaceId, onChanged,
    words: {
      done: (inForce) => (inForce ? `Withdrawn. ${name ? `${name}'s` : "Their"} app puts it back next time it opens.` : `Withdrawn. It won't reach ${name || "them"}.`),
      nothing: "Nothing to withdraw. It's already undone, or it can't be taken back now.",
      editsOff: `Changes are off for ${name || "them"} now. Anything not landed won't land.`,
    },
  });

  const sets = useMemo(() => {
    /** @type {Map<string, any[]>} */
    const by = new Map();
    for (const c of changes) {
      const k = c.set || c.id;
      by.set(k, [...(by.get(k) || []), c]);
    }
    return [...by].map(([id, rows]) => ({ id, rows, at: Math.max(...rows.map((r) => r.at || 0)) })).sort((a, b) => b.at - a.at);
  }, [changes]);

  // The latest reps change per lift: rep adoption may have moved them since.
  const settled = (c) => {
    if (c.kind !== "reps" || c.status !== "trained_yours") return null;
    const latest = changes.filter((x) => x.kind === "reps" && x.target === c.target).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    if (latest?.id !== c.id) return null;
    const now = lifts.find((l) => l.name === c.target)?.reps;
    return now != null && repCount(now) !== repCount(c.after) ? repCount(now) : null;
  };

  return (
    <div data-section="changes" style={{ marginTop: 24 }}>
      <div style={{ ...kicker, marginBottom: 4 }}>Your changes</div>
      <div style={{ fontSize: 12, color: T.ink2, marginBottom: 8 }}>
        <Nums text={`${budget.used} of ${budget.of} changes this week`}/>
        {budget.used >= budget.of && budget.freeAt ? <> · <Nums text={`more from ${msDayLabel(budget.freeAt)}`}/></> : null}
      </div>
      {sets.length === 0 && <div style={{ fontSize: 13, color: T.ink2 }}>Nothing sent yet.</div>}
      {sets.slice(0, shown).map((s) => {
        const open = s.rows.filter(withdrawable);
        const all = open.length > 1 && s.rows.filter(reachedBySet).every(withdrawable);
        return (
          <div key={s.id} data-set={s.id} style={{ borderTop: `1px solid ${T.ruleFaint}`, padding: "10px 0" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <div style={{ flex: 1, fontSize: 13, color: T.ink2 }}>{s.at ? <Nums text={`Sent ${msDayMonth(s.at)}`}/> : "Sent"}</div>
              {all && (
                <button type="button" onClick={() => withdraw(s.id, open.some((c) => c.status === "in_force"))} aria-disabled={!!busy} className="forge-press forge-tint" style={BTN.small}>Withdraw all</button>
              )}
            </div>
            {s.rows.map((c) => {
              const adopted = settled(c);
              return (
                <div key={c.id} data-change={c.id} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "4px 0" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: T.ink, overflowWrap: "anywhere" }}><Nums text={changeLine(c)}/></div>
                    <div style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>
                      <Nums text={trainerStatusText(c, name)}/>
                      {adopted != null ? <> · <Nums text={`They've since settled on ${adopted}`}/></> : null}
                    </div>
                    {(c.warnings || []).map((w) => warningText(w)).filter(Boolean).map((t) => (
                      <div key={t} style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>{t}</div>
                    ))}
                  </div>
                  {withdrawable(c) && (
                    <button type="button" onClick={() => withdraw(c.id, c.status === "in_force")} aria-disabled={!!busy} className="forge-press forge-tint" style={BTN.small}>
                      {busy === c.id ? "One moment" : "Withdraw"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      {sets.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + SETS_PAGE)} className="forge-press forge-tint" aria-label="Show earlier changes" style={{ ...BTN.quiet, width: "100%", marginTop: 8 }}>
          Show earlier
        </button>
      )}
      <div role="status" aria-live="polite" style={{ ...statusLine, marginTop: 8 }}>
        {face ? "Confirm it's you to withdraw a change." : msg}
      </div>
      {face && (
        <button type="button" onClick={confirmIt} className="forge-press forge-tint" style={{ ...BTN.quiet, marginTop: 8 }}>Confirm it's you</button>
      )}
    </div>
  );
}

/**
 * The letter next in their rotation, counting sessions sent and not yet
 * decided, so a phone left in a locker doesn't get the same letter twice.
 * @param {any[]} ran  the plan's session rows
 * @param {any[]} sessions  their history
 * @returns {"A" | "B" | "C"}
 */
export function nextLetter(ran, sessions) {
  const pending = ran.filter((c) => c?.status === "waiting" || c?.status === "seen")
    .map((c) => ({ id: String(c.id ?? ""), date: c.after?.date, scheduledLetter: c.after?.letter }));
  return LETTERS[nextStrengthIdx([...sessions, ...pending])] ?? "A";
}

/**
 * Sessions the trainer ran with this client: the week's count against its
 * own cap and each one sent, newest first, with what became of it.
 * Withdraw shows only before it reaches their phone; after that the
 * decision is theirs. A session run on this device and not sent yet
 * (unsent) lists first. Running one is the summary's commit.
 * @param {{
 *   ran: any[], name: string | null, unsent?: { letter: "A" | "B" | "C", date: string | null, sets: number } | null,
 *   budget: { used?: number, of?: number, freeAt?: number | null } | null | undefined,
 *   todayIso: string | undefined,
 *   onChange?: (body: any) => Promise<{ status: number, body: any }>,
 *   onFaceId?: () => Promise<boolean>,
 *   onChanged?: () => Promise<unknown> | unknown,
 * }} props
 */
function SessionsYouRan({ ran, name, budget, todayIso, unsent = null, onChange, onFaceId, onChanged }) {
  const used = Number.isFinite(budget?.used) ? Number(budget?.used) : 0;
  const of = Number.isFinite(budget?.of) ? Number(budget?.of) : SESSIONS_PER_WEEK;
  const full = used >= of;
  const [shown, setShown] = useState(SETS_PAGE);
  // The viewer's now, for when a session on their phone will be kept: a
  // minute's tick, so a pane left open moves on past the five hours.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const rows = useMemo(() => [...ran].sort((a, b) => (b.at || 0) - (a.at || 0)), [ran]);
  const { busy, face, msg, withdraw, confirmIt } = useWithdraw({
    onChange, onFaceId, onChanged,
    words: {
      done: () => `Withdrawn. It won't reach ${name || "them"}.`,
      nothing: `Nothing to withdraw. It's already withdrawn, or on ${name ? `${name}'s` : "their"} phone now.`,
      editsOff: `Changes are off for ${name || "them"} now, so it won't reach them.`,
    },
  });

  return (
    <div data-section="coach" style={{ marginTop: 24 }}>
      <div style={{ ...kicker, marginBottom: 4 }}>Sessions you ran</div>
      <div data-session-budget="" style={{ fontSize: 12, color: T.ink2, marginBottom: 8 }}>
        <Nums text={`${used} of ${of} this week`}/>
        {full && budget?.freeAt ? <> · <Nums text={`more from ${msDayLabel(budget.freeAt)}`}/></> : null}
      </div>

      {unsent && (
        <div data-unsent="" style={{ padding: "8px 0", borderTop: `1px solid ${T.ruleFaint}` }}>
          <div style={{ fontSize: 14, color: T.ink, overflowWrap: "anywhere" }}>
            <Nums text={sessionRunLine({ after: { letter: unsent.letter, date: unsent.date, sets: unsent.sets } }, todayIso)}/>
          </div>
          <div style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>Not sent yet · on this device</div>
        </div>
      )}
      {rows.length === 0 && !unsent && <div style={{ fontSize: 13, color: T.ink2 }}>None sent yet.</div>}
      {rows.slice(0, shown).map((c) => (
        <div key={c.id} data-ran={c.id} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "8px 0", borderTop: `1px solid ${T.ruleFaint}` }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, color: T.ink, overflowWrap: "anywhere" }}><Nums text={sessionRunLine(c, todayIso)}/></div>
            <div style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}><Nums text={sessionStatusText(c, name, nowMs)}/></div>
          </div>
          {/* Only before it reaches their phone: once there, keeping it is theirs (the route agrees). */}
          {c.status === "waiting" && (
            <button type="button" onClick={() => withdraw(c.id)} aria-disabled={!!busy} className="forge-press forge-tint" style={BTN.small}>
              {busy === c.id ? "One moment" : "Withdraw"}
            </button>
          )}
        </div>
      ))}
      {rows.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + SETS_PAGE)} className="forge-press forge-tint" aria-label="Show earlier sessions you ran" style={{ ...BTN.quiet, width: "100%", marginTop: 8 }}>
          Show earlier
        </button>
      )}
      <div role="status" aria-live="polite" style={{ ...statusLine, marginTop: 8 }}>
        {face ? "Confirm it's you to withdraw a session." : msg}
      </div>
      {face && (
        <button type="button" onClick={confirmIt} className="forge-press forge-tint" style={{ ...BTN.quiet, marginTop: 8 }}>Confirm it&apos;s you</button>
      )}
    </div>
  );
}
