"use client";

// components/HomeScreen.jsx
// ─────────────────────────────────────────────────────────────────────────────
// The home screen — Sand & Ember. Pure presentation + local UI state: every
// mutation and navigation goes through props (onBegin, onMarkDayDone,
// onProfile, …) — the block contains no storage primitives, so ForgeApp
// keeps sole ownership of app-state writes. The one network read is the
// notices poll (GET /api/sync/notices), held in memory only.
//
// Surface grammar on this screen: the day is the noun that matters (Bodoni,
// 46px), its identity carries the day key as a hairline under the name and
// as ticks on the week strip. Numbers sit on the ground between hairlines
// (readiness/stats row, tonnage wave, session list). Only documents (the
// prompt cards) and commit actions (Begin) get surfaces.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useMemo, useRef } from "react";
import { T, DISPLAY, heatForRpe, heatMarkHeight, heatMark, rpeValue } from "@/lib/tokens";
import { mondayIndex, addDaysIso, daysBetween, todayLocalIso, parseLocalDate } from "@/lib/dates";
import { isStrengthRecord } from "@/lib/day-state";
import { Fade, Card, Tag, MonoNums, DeloadWord, hitArea } from "@/components/ui";
import Glyph from "@/components/Glyph";
import ConsentLine from "@/components/ConsentLine";
import { TrainerSessionCard } from "@/components/TrainerSessionSheet";
import { homeNoteText } from "@/lib/trainer-notes";
import { useModalA11y } from "@/lib/a11y";
import { DAY_CONFIG, DAY_NAMES, bonusForDay, ROTATION_AUTO, ROTATION_OPTIONAL, SESSIONS, applyFocusToSession, applyRotationToSession, applyMainLiftsToSession } from "@/lib/programme";
import { deloadCardCopy, deloadDayOf, liveDeload, repTargetRepairs } from "@/lib/progression";
import { planStartWeight, isWorkingWeight, scheduledPlan, deloadSessionSets } from "@/lib/programme-resolve";
import { getLoadType, parseTimedReps, usesOptionalChrome, acceptsOptionalWeight, loggedKgFor, plannedRpe } from "@/lib/lift-translations";
import { formatTonnage, weeklyTonnage, recentForExercise } from "@/lib/analytics";
import { SO_FAR, splitWeekSoFar } from "@/lib/chart-style";
import { fetchWithTimeout } from "@/lib/net";
import { resetConfigFor } from "@/lib/profile-actions";
import { useTodayAnchor } from "@/lib/use-today-iso";
import { tickLandsOn, spendTickLand } from "@/lib/tick-land";

// Human-readable "X ago" — tuned for < 12h windows (draft expiry cutoff).
function formatAgo(ms) {
  if (!ms || ms < 0) return "just now";
  const s = Math.floor(ms / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr ago`;
  return "a while ago";
}

// The planned proximity-to-failure per row (plannedRpe) is a prescription,
// not a measurement, so its mark is an outline in ink: height + the printed
// number carry it. Heat fills only marks for effort actually logged.
function PlanMark({ rpe }) {
  return <span aria-hidden="true" style={{width:24,height:heatMarkHeight(rpe),border:`1.5px solid ${T.ink3}`,boxSizing:"border-box",borderRadius:T.rMark,flexShrink:0,alignSelf:"center"}}/>;
}

// Effort logged on a lift's top set, oldest to newest: filled heat marks,
// the one place Home shows measured effort. Takes { date, rpe } with rpe
// already a number (rpeValue), since older records store effort labels.
// No number prints beside these, so the label carries the values for a
// screen reader and the rim (heatMark) keeps light stops 0–1 visible.
function EffortMarks({ recent }) {
  const shown = [...recent].reverse();
  const said = shown.map((r) => (r.rpe % 1 === 0 ? r.rpe : r.rpe.toFixed(1))).join(", ");
  return (
    <span role="img" aria-label={`Effort, oldest to newest: ${said}`} style={{display:"inline-flex",alignItems:"flex-end",gap:4,height:16}}>
      {shown.map((r,i)=>(
        <span key={r.date+i} style={{width:14,height:heatMarkHeight(r.rpe),...heatMark(r.rpe),borderRadius:T.rMark}}/>
      ))}
    </span>
  );
}

// A row's numbers as the session will open them: the live rep target, and
// the weight the session plans (W, else the planned start). `working` says
// the weight is the lifter's own, not a start. Pure bodyweight lifts carry
// no weight; added and assisted kg say which they are.
function rowPlan(ex, { reps, weights, bodyweight, anchors }) {
  const loadType = getLoadType(ex);
  const target = reps[ex.name] ?? ex.reps;
  const timed = parseTimedReps(ex.reps);
  const kg = loadType === "bodyweight" ? null : planStartWeight(ex, { working: weights, bodyweight, anchors });
  return {
    reps: timed ? `${typeof target === "number" ? target : timed.seconds}s` : target,
    kg: typeof kg === "number" && kg > 0 ? kg : null,
    working: isWorkingWeight(weights[ex.name]),
    prefix: usesOptionalChrome(loadType) ? "bodyweight + " : "",
    unit: loadType === "assisted_bodyweight" ? "kg assist" : "kg",
  };
}

// Stable identity, so React calls it on mount only (an inline arrow would
// re-focus on every render).
const focusOnMount = (el) => { el?.focus(); };

// Two rotation configs hold the same pick in every slot.
function samePicks(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k]?.name === b[k]?.name);
}

// Notices poll floor: at most one GET per minute, however often the app
// comes back to the foreground.
const NOTICE_FLOOR_MS = 60_000;

// Whether anything is new for this profile: true only on a 200 whose dots
// carry at least one key. 401, any other status, offline or a bad body all
// read as "nothing to show" (absence of evidence, not "all clear").
async function fetchNoticeLit(profile) {
  try {
    // today: this device's date, which the clients window reads on.
    const res = await fetchWithTimeout(`/api/sync/notices?profile=${encodeURIComponent(profile)}&today=${todayLocalIso()}`, { cache: "no-store" });
    if (res.status !== 200) return false;
    const body = await res.json();
    return !!body?.dots && typeof body.dots === "object" && Object.keys(body.dots).length > 0;
  } catch { return false; }
}

// Shared quiet text-button style (links, dismissals).
const linkBtn = {
  background: "none", border: "none", padding: 0, cursor: "pointer",
  fontFamily: T.text, fontSize: 13, color: T.ink2,
  display: "inline-flex", alignItems: "center", gap: 5,
};

// Days since the last strength session that make today a return.
const RETURN_GAP_DAYS = 10;

export default
function HomeScreen({rhythm,profileName,userWeek,strengthDaySessions,onEditWeek,onBegin,onProfile,weekDone={},dayStates=[],onMarkDayDone,bonusDone={},onMarkBonusDone,programmeBlock,weeksOnBlock,onRotate,onResetProgramme,userFocus="Forged",onEditFocus,mainLifts={},onPerformance,onLockerRoom,historyCount=0,history=[],recoveryNudge=null,onDismissRecovery,syncState="idle",pendingDraft=null,onResumeDraft,onDiscardDraft,showBwCard=false,onOpenBwEdit,onDismissBwCard,deloadOffer=null,onAcceptDeload,onDismissDeload,untickedDays=[],onOpenRetroPicker,retroToast=null,onDismissRetroToast,pnStage="hidden",pnBusy=false,pnError=null,pnSuccessToast=false,onPnRegister,onPnSnooze,onPnDismissToast,tonnageMilestone=null,tonnageTotalKg=0,onDismissTonnageMilestone,resting=false,absenceNudge=null,onOpenBreather,onDismissAbsenceNudge,trainerSessions=[],onOpenTrainerSession,trainerNote=null,onOpenTrainerNote,workingWeights={},workingReps={},liftStates={},muscleAnchors={},bodyweight=null,activeDeload=null}){
  // Two-tap reset confirmation: first tap arms, second tap commits, 5s timeout disarms.
  const [resetArmed, setResetArmed] = useState(false);
  const resetTimerRef = useRef(null);
  // The chip opens the card rather than registering: consent is only
  // claimed from a surface that shows the ConsentLine.
  const [pnChipOpen, setPnChipOpen] = useState(false);
  const pnShowCard = pnStage === "card" || (pnStage === "chip" && pnChipOpen);
  // The link offers a reset only when one would change the week. A reset
  // re-plans the template when it breaks a band under the chosen main lifts
  // (Strong with Romanian Deadlift), seeded, so a block already holding that
  // re-plan is where a reset lands, not drift.
  const rotationConfig = programmeBlock?.config || {};
  const blockNumber = programmeBlock?.number;
  const rotated = Object.keys(rotationConfig).length > 0;
  // Solved when the main thread is idle: the first sight of a seed is a full
  // solve, tens of milliseconds on a phone, so the link settles a moment
  // late rather than holding up Home's first paint. Later seeds hit the
  // cache. The answer is kept with its key, so a stale week never decides.
  const resetKey = rotated ? JSON.stringify([blockNumber, userFocus, mainLifts]) : null;
  const [resetSolve, setResetSolve] = useState(null);
  useEffect(() => {
    if (!resetKey) return undefined;
    const run = () => {
      const config = resetConfigFor({ number: blockNumber, focus: userFocus, mainLifts });
      setResetSolve((prev) => (prev && prev.key === resetKey && prev.config === config ? prev : { key: resetKey, config }));
    };
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(run);
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(run, 0);
    return () => clearTimeout(id);
  }, [resetKey, blockNumber, userFocus, mainLifts]);
  const resetConfig = resetSolve && resetSolve.key === resetKey ? resetSolve.config : undefined;
  const hasRotationDrift = rotated && resetConfig !== undefined && !samePicks(rotationConfig, resetConfig);
  const handleResetTap = () => {
    if (!resetArmed) {
      setResetArmed(true);
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => setResetArmed(false), 5000);
      return;
    }
    clearTimeout(resetTimerRef.current);
    setResetArmed(false);
    onResetProgramme?.();
  };
  useEffect(() => () => clearTimeout(resetTimerRef.current), []);

  // Rotation choice modal — at ROTATION_AUTO weeks the rotate prompt
  // becomes a fork: refresh exercises within the current focus, or change
  // focus (which itself re-rotates). Pre-AUTO weeks, tap → straight rotate.
  const [rotateChoiceOpen, setRotateChoiceOpen] = useState(false);
  const offerRotationChoice = weeksOnBlock >= ROTATION_AUTO;
  const handleRotateTap = () => {
    if (offerRotationChoice && onEditFocus) {
      setRotateChoiceOpen(true);
    } else {
      onRotate?.();
    }
  };

  // One anchor for "now" so render stays pure (no clock read mid-render) and
  // the day-of-week / viewed-date maths derive from a single consistent point.
  // It moves only when the CALENDAR DAY changes (useTodayAnchor), so same-day
  // events keep it and renders stay stable. nowMs stays for the trainer
  // card's time of day.
  const { todayIso, nowMs } = useTodayAnchor();
  const todayIdx = mondayIndex(new Date(nowMs)); // 0=Mon..6=Sun, the WEEK convention
  // Back from today's session: its tick fills in its day key once.
  const [tickLands] = useState(() => tickLandsOn(todayIso));
  useEffect(() => { if (tickLands) spendTickLand(); }, [tickLands]);

  // Notices: polled on mount and whenever the app returns to the foreground,
  // at most once per NOTICE_FLOOR_MS per profile. Memory only. The result is
  // tagged with its profile so a switch never shows another profile's dot,
  // and only the latest request may answer (a slow older one can't overwrite
  // it). Not cancelled on effect cleanup: the floor would otherwise swallow
  // the re-run's ask and the dot would never land.
  const [notice, setNotice] = useState({ profile: null, lit: false });
  const noticeAtRef = useRef({ profile: null, at: 0, seq: 0 });
  useEffect(() => {
    if (!profileName) return;
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setNotice({ profile: profileName, lit: false });
        return;
      }
      const last = noticeAtRef.current;
      const now = Date.now();
      if (last.profile === profileName && now - last.at < NOTICE_FLOOR_MS) return;
      const seq = last.seq + 1;
      noticeAtRef.current = { profile: profileName, at: now, seq };
      fetchNoticeLit(profileName).then((lit) => {
        if (noticeAtRef.current.seq === seq) setNotice({ profile: profileName, lit });
      });
    };
    poll();
    document.addEventListener("visibilitychange", poll);
    return () => document.removeEventListener("visibilitychange", poll);
  }, [profileName]);
  const noticeLit = !!profileName && notice.profile === profileName && notice.lit;

  const [viewIdx, setViewIdx] = useState(todayIdx);

  const viewDay        = userWeek[viewIdx];
  const cfg            = DAY_CONFIG[viewDay.type] || DAY_CONFIG.rest;
  const dayKey         = T.dayKey[viewDay.type] || T.dayKey.rest;
  const isViewingToday = viewIdx === todayIdx;

  // Optional cardio-day bonus for the VIEWED day. bonusForDay returns null for
  // ineligible day types, so this is the only guard needed. Local date string
  // (not toISOString — avoids the UTC day-shift).
  const viewDateStr = addDaysIso(new Date(nowMs), viewIdx - todayIdx);
  const dayBonus   = bonusForDay(viewDateStr, viewDay.type);

  // Resolve which session to preview for the viewed day (null for non-strength days)
  const viewSessionIdx = strengthDaySessions[viewIdx];
  const rawViewSession = viewSessionIdx !== undefined ? SESSIONS[viewSessionIdx] : null;
  // Chain rotation → focus so the home preview shows the user's actual
  // accessories (not the template defaults).
  const rotatedViewSession = rawViewSession ? applyRotationToSession(rawViewSession, programmeBlock?.config) : null;
  // Same order as SessionHost: durable main-lift choice, then focus.
  const viewSession    = rotatedViewSession
    ? applyFocusToSession(applyMainLiftsToSession(rotatedViewSession, mainLifts), userFocus, programmeBlock?.config, mainLifts)
    : null;
  // The prescription the session will open with: R, with any target it
  // would repair read the way it repairs it (SessionHost prescribedReps).
  const liveReps = viewSession
    ? { ...workingReps, ...repTargetRepairs({ reps: workingReps, lifts: liftStates, sessions: [viewSession] }) }
    : workingReps;
  // The deload calendar's weight and reps in place of W and R, as the
  // session's card shows them on the day in view (scheduledPlan).
  const due = scheduledPlan({ weights: workingWeights, reps: liveReps, trainingState: { lifts: liftStates, mesocycle: { activeDeload } }, history, todayIso: viewDateStr });
  const plan = { reps: due.reps, weights: due.weights, bodyweight, anchors: muscleAnchors };
  // The set counts the session will open with (deloadSessionSets).
  const shownSession = deloadSessionSets(viewSession, due.sets);
  // The main lifts share the card; the rest of the session lists under Begin.
  const mainBlocks = shownSession?.blocks.filter(b => b.type === "main" && b.ex) ?? [];
  // The session view's own tag, for the day in view; null outside a deload.
  const deloadNow = liveDeload(activeDeload, history);
  // Windowed on the day in view, as liveDeload reads that day.
  const deloadDay = deloadDayOf(activeDeload, viewDateStr);

  // Guidance line under the display name. Strength days lead with the
  // session's own noun; non-strength days keep their modality detail.
  const blockTenureCopy = weeksOnBlock >= 1
    ? `${weeksOnBlock} week${weeksOnBlock === 1 ? "" : "s"} in`
    : "fresh block";
  // Masthead support is exactly ONE sentence (§11.3); focus + block tenure
  // live in the rotation footer, not the masthead.
  // A missed strength day made up later in the week says so instead of
  // prescribing a session that's already been answered for.
  const viewCoveredBy = dayStates[viewIdx]?.status === "covered" ? dayStates[viewIdx].coveredBy : null;
  // Coming back: today's strength day after RETURN_GAP_DAYS or more since
  // the last strength session says how long it has been.
  const lastStrength = history.reduce((m, r) => (r?.date && r.date < todayIso && isStrengthRecord(r) && (!m || r.date > m) ? r.date : m), null);
  const returnGap = lastStrength ? daysBetween(lastStrength, todayIso) : null;
  const welcomeBack = viewIdx === todayIdx && returnGap !== null && returnGap >= RETURN_GAP_DAYS && !weekDone[viewIdx];
  const subText = viewCoveredBy
    ? `Made up on ${DAY_NAMES[mondayIndex(viewCoveredBy)].slice(0, 3)}.`
    : viewSession ? `${viewSession.subtitle}.${welcomeBack ? ` First one in ${returnGap} days.` : ""}` : cfg.sub;

  // Negative diff = earlier this week, positive = later this week
  const diffDays = viewIdx - todayIdx;

  const dayLabel = diffDays === 0
    ? "Today"
    : diffDays === 1
    ? "Tomorrow"
    : diffDays === -1
    ? "Yesterday"
    : DAY_NAMES[viewIdx];

  // Actual date of the viewed day (from the mount-time anchor above)
  // By calendar day, not 24 h steps: a clock-change day is 23 or 25 hours.
  const viewDate = parseLocalDate(addDaysIso(todayIso, diffDays)) ?? new Date(nowMs);

  // Six-week tonnage wave — the week's work as a line that heats as it
  // climbs. Hidden until any week has logged work (first-run: no fake data).
  const wave = useMemo(() => weeklyTonnage(history, 6), [history]);
  const waveMax = Math.max(...wave.map(w => w.kg), 1);
  const hasWave = wave.some(w => w.kg > 0);
  // The current week is the week so far: off the line (lib/chart-style.js).
  const waveSplit = splitWeekSoFar(wave.map(w => w.kg));
  const waveX = (i) => (i*(342/(wave.length-1))).toFixed(1);
  const waveY = (kg) => (27 - 24*(kg/waveMax)).toFixed(1);

  return (
    <div style={{minHeight:"100vh",paddingBottom:48,position:"relative",overflow:"clip"}}>

      {/* Header — date on the left, identity on the right. Quiet. The name
          is the way into Profile, so it carries a "Profile" kicker — the same
          small-over-line stack as the date and rhythm opposite. A long name
          ellipsises; the kicker and the date column never wrap for it. */}
      <Fade d={0}>
        <div style={{padding:"52px 24px 0",display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:16}}>
          <div style={{flex:"0 0 auto",maxWidth:"70%"}}>
            <div style={{fontSize:13,color:T.ink2}}>
              <MonoNums>{new Date(nowMs).toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric"})}</MonoNums>
            </div>
            <StreakLine rhythm={rhythm} resting={resting}/>
          </div>
          <button onClick={onProfile} aria-label={`Profile, ${profileName}${noticeLit ? ", something new" : ""}${syncState === "error" || syncState === "held" ? ", not synced" : syncState === "waiting" ? ", waiting to sync" : ""}`} style={{...linkBtn,display:"flex",flexDirection:"column",alignItems:"flex-start",justifyContent:"center",gap:3,textAlign:"left",...hitArea(34, 57),minWidth:0,marginLeft:0,marginRight:0}}>
            {/* The notice dot rides the kicker, never the name line: solid
                ink, still, so it can't be read as sync (name line) or heat.
                Out of flow, 5px after the word, so lighting it moves nothing. */}
            <span style={{fontSize:12,whiteSpace:"nowrap",position:"relative"}}>
              Profile
              {noticeLit && <span aria-hidden="true" style={{position:"absolute",left:"calc(100% + 5px)",top:"50%",marginTop:-3,width:6,height:6,borderRadius:"50%",background:T.ink}}/>}
            </span>
            <span style={{display:"flex",alignItems:"center",gap:6,maxWidth:"100%",fontWeight:500}}>
              <span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{profileName}</span>
              {syncState === "pulling" || syncState === "pushing" ? (
                <span style={{width:6,height:6,flexShrink:0,borderRadius:"50%",background:T.ink3,animation:"pulse 1s ease-in-out infinite"}}/>
              ) : syncState === "error" || syncState === "held" || syncState === "waiting" ? (
                <span style={{width:6,height:6,flexShrink:0,borderRadius:"50%",background:T.under}}/>
              ) : null}
              <Glyph name="arrowRight" size={12} style={{flexShrink:0}}/>
            </span>
          </button>
        </div>
      </Fade>

      {/* Week strip — tappable. Day-type keys colour the tick under each
          day (keys on session identifiers only — this is exactly that).
          Done days fill their tick solid with a printed ✓; the viewed day
          carries an ink underline; today's label is full ink. */}
      <Fade d={60}>
        <div style={{padding:"26px 24px 0",display:"flex",gap:6}}>
          {userWeek.map((d,i)=>{
            const status    = dayStates[i]?.status;
            // Inside a breather the day reads as rest, whatever was planned.
            const isResting = status === "resting";
            const key       = isResting ? T.dayKey.rest : T.dayKey[d.type] || T.dayKey.rest;
            const isToday   = i === todayIdx;
            const isView    = i === viewIdx;
            const isDone    = !!weekDone[i];
            // Made up later in the week: a muted tick, not a solid one.
            const isCovered = !isDone && status === "covered";
            const inDeload  = deloadDayOf(deloadNow, addDaysIso(new Date(nowMs), i - todayIdx)) !== null;
            return (
              <button key={i} onClick={()=>setViewIdx(i)} className="forge-press"
                aria-label={`${DAY_NAMES[i]}${isToday ? " (today)" : ""}${isDone ? ", done" : isCovered ? ", made up" : isResting ? ", resting" : ""}${inDeload ? ", deload" : ""}`}
                aria-current={isView ? "date" : undefined}
                style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:7,cursor:"pointer",background:"none",border:"none",padding:"6px 0 4px"}}>
                {/* Weekday glyph carries the day; the key tick below
                    carries the type — no room for two words per cell. */}
                <span style={{
                  fontSize:12,fontWeight:isToday||isView?600:400,
                  color:isToday?T.ink:T.ink2,
                  transition:`color 200ms ${T.ease}`,lineHeight:1,
                }}>{DAY_NAMES[i].slice(0,3).toLowerCase()}</span>
                <span style={{position:"relative",width:18,height:9,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
                  <span data-lands={isDone&&isToday&&tickLands||undefined} className={isDone&&isToday&&tickLands?"hw-tick-land":undefined} style={{
                    width:18,height:isDone?5:3,
                    background:key,
                    opacity:isDone?1:isToday||isView?0.9:0.45,
                    transition:`all 200ms ${T.ease}`,
                  }}/>
                  {(isDone || isCovered) && (
                    <span style={{position:"absolute",top:-11,lineHeight:1}}><Glyph name="check" size={9} color={isDone ? key : T.ink3}/></span>
                  )}
                </span>
                <span style={{width:18,height:1,background:isView?T.ink:"transparent",transition:`background 200ms ${T.ease}`}}/>
              </button>
            );
          })}
        </div>
        {onEditWeek && (
          <div style={{display:"flex",justifyContent:"center",marginTop:6}}>
            {/* 44px tall, grown downward only so it never covers the day buttons. */}
            <button onClick={onEditWeek} style={{...linkBtn,fontSize:12,padding:"4px 8px 25px",marginBottom:-21}}>
              Edit week <Glyph name="arrowRight" size={11}/>
            </button>
          </div>
        )}
      </Fade>

      {/* Day headline — the noun that matters, in the display voice.
          className="home-headline" hooks the scroll-timeline compression in
          globals.css. The day key runs as a hairline under the name. */}
      {/* opaque: this block is the page's largest paint. A fade from zero
          disqualifies it as an LCP candidate in Chromium, and ships the
          headline invisible until hydration. It still rises. */}
      <Fade d={100} opaque>
        <div className="home-headline" style={{padding:"26px 24px 0",transformOrigin:"left top"}}>
          <div style={{display:"flex",alignItems:"baseline",gap:10,marginBottom:8}}>
            <span style={{fontSize:13,color:T.ink2}}>
              {dayLabel}
              {deloadDay && <> · <DeloadWord keyColour={dayKey}/>, day <span style={{fontFamily:T.measured}}>{deloadDay.day}</span> of <span style={{fontFamily:T.measured}}>{deloadDay.of}</span></>}
            </span>
            {!isViewingToday && (
              <span style={{fontSize:12,color:T.ink2}}>
                <MonoNums>{viewDate.toLocaleDateString("en-GB",{day:"numeric",month:"short"})}</MonoNums>
              </span>
            )}
          </div>
          <h1 style={{...DISPLAY,fontSize:46,color:T.ink,margin:0}}>
            {DAY_NAMES[viewIdx]}
          </h1>
          <div aria-hidden="true" style={{width:40,height:3,background:dayKey,marginTop:10,transition:`background 300ms ${T.ease}`}}/>
          {subText && (
            <div style={{fontSize:16,color:T.ink2,marginTop:11,lineHeight:1.45,maxWidth:"32ch"}}>
              <MonoNums>{subText}</MonoNums>
            </div>
          )}
        </div>
      </Fade>

      {/* Decisions sit under the masthead, above Begin. */}
      {/* Pick up where you left off — an interrupted session from within the
          last 12 hours. Top priority if it exists. */}
      {pendingDraft && (
        <Fade d={160}>
          <Card style={{margin:"20px 24px 0",padding:"16px 18px 18px"}}>
            <div style={{fontSize:13,color:T.ink2,marginBottom:6}}>Unfinished session</div>
            <div style={{fontSize:17,fontWeight:500,color:T.ink,lineHeight:1.3}}>
              Pick up where you left off.
            </div>
            <div style={{fontSize:13,color:T.ink2,marginTop:6,lineHeight:1.5}}>
              <span style={{fontFamily:T.measured}}>{pendingDraft.setCount}</span> {pendingDraft.setCount === 1 ? "set" : "sets"} logged · {formatAgo(pendingDraft.ageMs)}
            </div>
            <div style={{display:"flex",gap:8,marginTop:14}}>
              <button className="forge-press" onClick={onResumeDraft}
                style={{flex:1,height:48,background:T.ground,border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:15,fontWeight:500,color:T.ink,display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
                Resume <Glyph name="arrowRight" size={12}/>
              </button>
              <button className="forge-press" onClick={onDiscardDraft}
                style={{height:48,padding:"0 16px",background:T.ground,border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:13,fontWeight:500,color:T.ink2}}>
                Discard
              </button>
            </div>
          </Card>
        </Fade>
      )}

      {/* Deload offer card. Surfaces only when signals warrant. Acknowledgement
          voice — an offer, never an alarm. */}
      {deloadOffer && (() => {
        const copy = deloadCardCopy(deloadOffer);
        if (!copy) return null;
        return (
          <Fade d={170}>
            <Card style={{margin:"20px 24px 0",padding:"18px 20px"}}>
              <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>{copy.kicker}</div>
              <div style={{fontSize:17,fontWeight:500,color:T.ink,lineHeight:1.3,marginBottom:8}}>
                {copy.headline}
              </div>
              <div style={{fontSize:13,color:T.ink2,lineHeight:1.55,marginBottom:16}}>
                {copy.body}
              </div>
              <div style={{display:"flex",gap:10}}>
                <button className="forge-press" onClick={onAcceptDeload}
                  style={{flex:1,height:46,background:T.ground,border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:14,fontWeight:500,color:T.ink,display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
                  Run the deload <Glyph name="arrowRight" size={12}/>
                </button>
                <button className="forge-press" onClick={onDismissDeload}
                  style={{flexShrink:0,height:46,padding:"0 16px",background:T.ground,border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:13,color:T.ink2}}>
                  Not yet
                </button>
              </div>
            </Card>
          </Fade>
        );
      })()}

      {/* Strength day — the main lift as the day's one card (what you are
          about to lift, and how the last ones felt), Begin straight under
          it, then the session stats + the rest of the list on the ground. */}
      {cfg.canBegin && viewSession && (
        <>
          <Fade d={160}>
            {mainBlocks.length > 0 && (
              <Card style={{margin:"22px 24px 0",padding:"16px 18px 14px",background:T.surfaceHi,boxShadow:"none"}}>
                <div style={{fontSize:13,color:T.ink2,marginBottom:4}}>{mainBlocks.length > 1 ? "Main lifts" : "Main lift"}</div>
                <div style={mainBlocks.length > 1 ? {display:"grid",gridTemplateColumns:"1fr 1fr",columnGap:16} : undefined}>
                {mainBlocks.map((mb, i) => {
                  const ex = mb.ex;
                  const p = rowPlan(ex, plan);
                  const rpe = plannedRpe("main", ex.name);
                  // A travel session is body-loaded, so it is never this lift's
                  // last time (as the session's own last-time cell reads it).
                  const mainRecent = recentForExercise(history, ex.name, 3, { travel: false });
                  const efforts = mainRecent
                    .map(r => ({ date: r.date, rpe: rpeValue(r.topSet?.rpe) ?? rpeValue(r.effort) }))
                    .filter(r => r.rpe != null);
                  const last = mainRecent[0];
                  const lastW = loggedKgFor(last?.topSet ?? null, acceptsOptionalWeight(getLoadType(ex)));
                  const lastRpe = last ? (rpeValue(last.topSet?.rpe) ?? rpeValue(last.effort)) : null;
                  const lastLine = last?.topSet
                    ? `${lastW != null ? `${lastW} kg` : "—"} × ${last.topSet.reps ?? "—"}${lastRpe != null ? ` @ ${lastRpe%1===0?lastRpe:lastRpe.toFixed(1)}` : ""}`
                    : null;
                  const pair = mainBlocks.length > 1;
                  const load = p.kg != null
                    ? <>{(!p.working || p.prefix) && <span style={{fontSize:14,color:T.ink2,marginRight:2}}>{[!p.working && "from", p.prefix.trimEnd()].filter(Boolean).join(" ")}</span>}<span style={{fontFamily:T.measured,fontSize:pair ? 32 : 40,letterSpacing:"-0.04em",color:T.ink,lineHeight:1}}>{p.kg}</span><span style={{fontSize:14,color:T.ink2}}>{p.unit}</span></>
                    : <span style={{fontSize:17,color:T.ink}}>Bodyweight</span>;
                  const prescription = <span style={{fontSize:pair ? 13 : 15,color:T.ink2}}><MonoNums>{`${mb.sets} × ${p.reps}`}</MonoNums> · rpe <span style={{fontFamily:T.measured}}>{rpe}</span></span>;
                  // Two mains sit side by side as equals, one column each,
                  // so the card keeps its height and Begin stays in view.
                  if (pair) return (
                    <div key={mb.id} style={{display:"flex",flexDirection:"column",minWidth:0,...(i > 0 ? {borderLeft:`1px solid ${T.rule}`,paddingLeft:16} : null)}}>
                      <div style={{fontSize:16,fontWeight:500,color:T.ink,lineHeight:1.25,minHeight:40}}>{ex.name}</div>
                      <div style={{display:"flex",alignItems:"baseline",gap:4,marginTop:6}}>{load}</div>
                      <div style={{marginTop:6}}>{prescription}</div>
                      <div style={{marginTop:"auto",paddingTop:10,fontSize:12,color:T.ink2,display:"flex",flexDirection:"column",alignItems:"flex-start",gap:6}}>
                        {lastLine
                          ? <span style={{color:T.ink,whiteSpace:"nowrap"}}>Last <MonoNums>{lastLine}</MonoNums></span>
                          : <span>First time</span>}
                        {efforts.length > 0 && <EffortMarks recent={efforts}/>}
                      </div>
                    </div>
                  );
                  return (
                    <div key={mb.id}>
                      <div style={{fontSize:19,fontWeight:500,color:T.ink,lineHeight:1.25}}>{ex.name}</div>
                      <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",gap:12,marginTop:8}}>
                        <div style={{display:"flex",alignItems:"baseline",gap:5}}>{load}</div>
                        {prescription}
                      </div>
                      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,marginTop:12,paddingTop:10,borderTop:`1px solid ${T.ruleFaint}`,fontSize:13,color:T.ink2}}>
                        {lastLine
                          ? <span>Last time <span style={{color:T.ink}}><MonoNums>{lastLine}</MonoNums></span></span>
                          : <span>First time on this lift</span>}
                        {efforts.length > 0 && <EffortMarks recent={efforts}/>}
                      </div>
                    </div>
                  );
                })}
                </div>
              </Card>
            )}
            {isViewingToday && weekDone[todayIdx] ? (
              <div style={{margin:"14px 24px 0",padding:"14px 0",borderTop:`1px solid ${T.rule}`,borderBottom:`1px solid ${T.rule}`,display:"flex",alignItems:"center",gap:12}}>
                <span aria-hidden="true" style={{width:24,height:heatMarkHeight(8),background:heatForRpe(8),borderRadius:T.rMark,flexShrink:0}}/>
                <span style={{fontSize:15,color:T.ink2}}>Session complete. You&rsquo;ll feel that tomorrow.</span>
              </div>
            ) : isViewingToday ? (
              <button className="forge-press" onClick={onBegin} style={{
                margin:"16px 24px 0",width:"calc(100% - 48px)",
                height:56,background:T.commit,border:"none",
                borderRadius:T.r,cursor:"pointer",
                display:"flex",alignItems:"center",justifyContent:"center",
                fontFamily:T.text,fontSize:17,fontWeight:500,color:T.commitInk,
                boxShadow:T.elevStrong,
              }}>
                Begin
              </button>
            ) : (
              <div style={{
                margin:"14px 24px 0",padding:"13px 0",
                borderTop:`1px solid ${T.rule}`,borderBottom:`1px solid ${T.rule}`,
                display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,
              }}>
                <span style={{fontSize:14,color:T.ink2}}>
                  {diffDays > 0 ? "Upcoming" : "Past session"}
                </span>
                <Tag color={dayKey}>{viewDate.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"})}</Tag>
              </div>
            )}
          </Fade>
          <Fade d={220}>
            {(()=>{
              // Every paired block counts: a finisher is a superset too.
              const supersets = viewSession.blocks.filter(b=>b.exA&&b.exB).length;
              return (
                <div style={{margin:"20px 0 0",borderTop:`1px solid ${T.rule}`,borderBottom:`1px solid ${T.rule}`,display:"flex"}}>
                  {[[String(viewSession.blocks.length),"blocks"],["~65","minutes"],[String(supersets),"supersets"]].map(([v,l],i)=>(
                    <div key={l} style={{flex:1,padding:i===0?"13px 0 13px 24px":i===2?"13px 24px 13px 18px":"13px 0 13px 18px",borderLeft:i>0?`1px solid ${T.rule}`:"none"}}>
                      <div style={{fontFamily:T.measured,fontSize:26,color:T.ink,letterSpacing:"-0.04em",lineHeight:1}}>{v}</div>
                      <div style={{fontSize:12,color:T.ink2,marginTop:3}}>{l}</div>
                    </div>
                  ))}
                </div>
              );
            })()}
            {/* What the rows' rpe asks, until three sessions are logged. */}
            {historyCount < 3 && (
              <div style={{margin:"10px 24px 0",fontSize:13,color:T.ink2,lineHeight:1.45}}>
                rpe 8 means about two reps left in the tank.
              </div>
            )}
            {/* Session list — every row prints what the session will open
                with (a superset reads its A lift), the heat mark encodes the
                planned proximity to failure in colour AND height, and the
                number is always printed. */}
            <div style={{padding:"2px 24px 0"}}>
              {shownSession.blocks.filter(b => !mainBlocks.includes(b)).map((b)=>{
                const rpe   = plannedRpe(b.type, b.type==="main" ? b.ex?.name : (b.exA||b.ex)?.name);
                const name  = b.type==="main" || (b.ex && !b.exA)
                  ? b.ex.name
                  : `${(b.exA||b.ex).name} ↔ ${(b.exB||b.ex).name}`;
                const p     = rowPlan(b.type==="main" ? b.ex : (b.exA||b.exB||b.ex), plan);
                return (
                  <div key={b.id} style={{display:"flex",alignItems:"center",gap:13,padding:"11px 0",borderBottom:`1px solid ${T.ruleFaint}`}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:16,color:T.ink,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{name}</div>
                      <div style={{fontSize:13,color:T.ink2,marginTop:2}}>
                        <MonoNums>{`${b.sets} × ${p.reps}`}</MonoNums>
                        {p.kg != null && <> {p.working ? "at" : "from"} {p.prefix}<span style={{fontFamily:T.measured}}>{p.kg}</span> {p.unit}</>}
                      </div>
                    </div>
                    <PlanMark rpe={rpe}/>
                    <span style={{width:42,textAlign:"right",fontSize:13,color:T.ink2,flexShrink:0}}>rpe <span style={{fontFamily:T.measured}}>{rpe}</span></span>
                  </div>
                );
              })}
            </div>
          </Fade>
        </>
      )}

      {/* Non-strength day — notes on the ground, mark complete as commit */}
      {!cfg.canBegin && cfg.tips && (
        <Fade d={160}>
          <div style={{margin:"20px 24px 0"}}>
            <div style={{fontSize:13,color:T.ink2,paddingBottom:8,borderBottom:`1px solid ${T.rule}`}}>
              {viewDay.type==="rest" ? "Recovery notes" : "Session notes"}
            </div>
            {cfg.tips.map((tip,i)=>(
              <div key={i} style={{padding:"10px 0",borderBottom:i<cfg.tips.length-1?`1px solid ${T.ruleFaint}`:`1px solid ${T.rule}`,fontSize:14,color:T.ink2,lineHeight:1.5}}>
                {tip}
              </div>
            ))}
          </div>
        </Fade>
      )}
      {!cfg.canBegin && isViewingToday && (
        <Fade d={220}>
          {weekDone[todayIdx] ? (
            <div style={{margin:"14px 24px 0",padding:"14px 0",display:"flex",alignItems:"center",gap:10}}>
              <Glyph name="check" size={14} color={dayKey}/>
              <span style={{fontSize:15,color:T.ink2}}>Done. Rhythm kept.</span>
            </div>
          ) : (
            <button className="forge-press" onClick={()=>onMarkDayDone(viewDateStr)} style={{
              margin:"16px 24px 0",width:"calc(100% - 48px)",
              height:56,background:T.commit,border:"none",
              borderRadius:T.r,cursor:"pointer",
              display:"flex",alignItems:"center",justifyContent:"space-between",
              padding:"0 20px",boxShadow:T.elevStrong,
              fontFamily:T.text,fontSize:17,fontWeight:500,color:T.commitInk,
            }}>
              Mark complete
              <Glyph name="check" size={15}/>
            </button>
          )}
        </Fade>
      )}

      {/* Today's bonus — optional capacity finisher on cardio/HIIT days only. */}
      {dayBonus && isViewingToday && (
        <Fade d={260}>
          <Card style={{margin:"16px 24px 0",padding:"16px 18px 18px"}}>
            <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",marginBottom:8}}>
              <div style={{fontSize:13,color:T.ink2}}>Today&rsquo;s bonus, optional</div>
              <div style={{fontSize:12,color:T.ink2}}>~<span style={{fontFamily:T.measured}}>5</span> min</div>
            </div>
            <div style={{fontSize:17,fontWeight:500,color:T.ink,lineHeight:1.25,marginBottom:4}}>
              {dayBonus.name}
            </div>
            <div style={{fontSize:13,color:T.ink2,lineHeight:1.5,marginBottom:dayBonus.vid?8:14}}>
              <MonoNums>{dayBonus.detail}</MonoNums>
            </div>
            {dayBonus.vid && (
              <a href={`https://www.youtube.com/watch?v=${dayBonus.vid}`} target="_blank" rel="noopener noreferrer"
                style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:13,color:T.ink2,textDecoration:"none",marginBottom:14}}>
                Watch demo <Glyph name="arrowRight" size={11}/>
              </a>
            )}
            {bonusDone[todayIdx] ? (
              <div style={{display:"flex",alignItems:"center",gap:10}}>
                <Glyph name="check" size={13} color={dayKey}/>
                <span style={{fontSize:14,color:T.ink2}}>Bonus banked. Animal.</span>
              </div>
            ) : (
              <button className="forge-press" onClick={()=>onMarkBonusDone(viewDateStr)} aria-label="Mark bonus complete" style={{
                width:"100%",height:46,background:T.ground,
                border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",
                display:"flex",alignItems:"center",justifyContent:"space-between",padding:"0 16px",
                fontFamily:T.text,fontSize:14,fontWeight:500,color:T.ink,
              }}>
                Mark bonus done
                <Glyph name="plus" size={13} color={T.ink2}/>
              </button>
            )}
          </Card>
        </Fade>
      )}

      {/* Tonnage wave — the week's work, six weeks deep. Work moved, not
          effort felt, so it is drawn in ink. First-run: hidden until real
          work exists (never simulated data). */}
      {hasWave && (
        <Fade d={240}>
          <div style={{margin:"22px 0 0",padding:"12px 24px 12px",borderTop:`1px solid ${T.rule}`,borderBottom:`1px solid ${T.rule}`}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:8}}>
              <span style={{fontSize:13,color:T.ink2}}>Tonnage, six weeks</span>
              <span data-so-far-label="" style={{fontSize:12,color:T.ink2}}><span style={{fontFamily:T.measured,color:T.ink}}>{formatTonnage(waveSplit.soFar ?? 0)}</span> {SO_FAR.label}</span>
            </div>
            <svg width="100%" height="30" viewBox="0 0 342 30" preserveAspectRatio="none" style={{display:"block",overflow:"visible"}} aria-hidden="true">
              <path
                d={waveSplit.done.map((kg,i)=>`${i===0?"M":"L"} ${waveX(i)} ${waveY(kg)}`).join(" ")}
                fill="none" stroke="var(--ink-2)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                strokeDasharray="400" style={{animation:`hwDraw 1.1s ${T.ease} both`}}/>
              <circle cx={waveX(waveSplit.done.length-1)} cy={waveY(waveSplit.done[waveSplit.done.length-1])} r="3.2" fill="var(--ink)"/>
              <circle data-so-far="" cx={waveX(waveSplit.done.length)} cy={waveY(waveSplit.soFar ?? 0)} r="3.2" fill={T.ink3} opacity={SO_FAR.opacity}/>
            </svg>
          </div>
        </Fade>
      )}

      {/* BW re-prompt card — surfaces when bodyweight is stale (>14 days or never set) */}
      {showBwCard && (
        <Fade d={180}>
          <Card style={{margin:"20px 24px 0",padding:"16px 18px",cursor:"pointer"}}>
            <div onClick={onOpenBwEdit} style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
              <div style={{flex:1}}>
                <div style={{fontSize:13,color:T.ink2,marginBottom:5}}>Bodyweight</div>
                <div style={{fontSize:16,fontWeight:500,color:T.ink,lineHeight:1.35,marginBottom:4}}>
                  How much do you weigh today?
                </div>
                <div style={{fontSize:13,color:T.ink2,lineHeight:1.5}}>
                  Tap to update — keeps loaded pull-ups and dips honest.
                </div>
              </div>
              <button onClick={(e)=>{e.stopPropagation();onDismissBwCard();}} aria-label="Dismiss"
                style={{...linkBtn,flexShrink:0,padding:"4px 8px",...hitArea(20, 28)}}><Glyph name="cross" size={12}/></button>
            </div>
          </Card>
        </Fade>
      )}

      {/* A session the trainer ran with them, waiting for Keep or Not mine.
          One card at a time, oldest first (ForgeApp orders them). */}
      {trainerSessions.length > 0 && onOpenTrainerSession && (
        <TrainerSessionCard card={trainerSessions[0]} more={trainerSessions.length - 1}
          todayIso={todayIso} nowMs={nowMs} onReview={onOpenTrainerSession}/>
      )}

      {/* A session note from their trainer, once: one quiet line that goes to
          it (the trainer screen's Notes). Seen, it goes. */}
      {trainerNote && onOpenTrainerNote && (
        <Fade d={170}>
          <button type="button" data-trainer-note="" className="forge-press" onClick={() => onOpenTrainerNote(trainerNote.id)}
            style={{ display: "flex", alignItems: "center", gap: 8, width: "calc(100% - 48px)", minHeight: 44, margin: "12px 24px 0", padding: "0 2px", background: "none", border: "none", cursor: "pointer", textAlign: "left", fontFamily: T.text, fontSize: 14, color: T.ink2 }}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{homeNoteText(trainerNote.by)}</span>
            <Glyph name="arrowRight" size={12} color={T.ink3}/>
          </button>
        </Fade>
      )}

      {/* Lifetime-tonnage milestone — surfaces ONCE per crossed threshold.
          Tap-anywhere dismisses. A small ceremony beat — display face earns
          its 500 weight here. */}
      {tonnageMilestone && (
        <Fade d={200}>
          <button className="forge-press" onClick={onDismissTonnageMilestone}
            aria-label={`Milestone: ${formatTonnage(tonnageMilestone)} moved — tap to dismiss`}
            style={{display:"block",width:"calc(100% - 48px)",margin:"20px 24px 0",padding:"18px 20px",background:T.surface,border:"none",borderRadius:T.r,boxShadow:T.elev,textAlign:"left",cursor:"pointer",fontFamily:T.text}}>
            <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>
              Milestone: <span style={{fontFamily:T.measured}}>{formatTonnage(tonnageMilestone)}</span>
            </div>
            <div style={{fontFamily:T.measured,fontWeight:300,fontSize:34,letterSpacing:"-0.04em",color:T.ink,lineHeight:1}}>
              {formatTonnage(tonnageTotalKg)}<span style={{fontSize:15,color:T.ink2,letterSpacing:0}}> moved</span>
            </div>
            <div style={{fontSize:13,color:T.ink2,marginTop:9,lineHeight:1.5}}>
              Since you started with Heatwayve. The bar remembers.
            </div>
          </button>
        </Fade>
      )}

      {/* Honest recovery nudge — surfaces when the last 2 sessions were cooked. */}
      {recoveryNudge && (
        <Fade d={180}>
          <Card style={{margin:"20px 24px 0",padding:"16px 18px"}}>
            <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
              <div style={{flex:1}}>
                <div style={{fontSize:13,color:T.ink2,marginBottom:6}}>A gentle nudge</div>
                <div style={{fontSize:14,color:T.ink,lineHeight:1.5}}>
                  {recoveryNudge.message}
                </div>
              </div>
              <button onClick={onDismissRecovery} aria-label="Dismiss"
                style={{...linkBtn,flexShrink:0,padding:"4px 8px",...hitArea(20, 28)}}><Glyph name="cross" size={12}/></button>
            </div>
          </Card>
        </Fade>
      )}

      {/* Absence nudge — the welcome, not "you're quitting". */}
      {absenceNudge && onOpenBreather && (
        <Fade d={185}>
          <Card style={{margin:"20px 24px 0",padding:"16px 18px"}}>
            <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
              <div style={{flex:1}}>
                <div style={{fontSize:13,color:T.ink2,marginBottom:6}}>No drama</div>
                <p style={{fontSize:14,color:T.ink,lineHeight:1.55,margin:0}}>
                  <span style={{fontFamily:T.measured}}>{absenceNudge.days}</span> days off. Here for a session, or need a breather? No wrong answer.
                </p>
              </div>
              <button onClick={onDismissAbsenceNudge} aria-label="Dismiss"
                style={{...linkBtn,flexShrink:0,padding:"4px 8px",...hitArea(20, 28)}}><Glyph name="cross" size={12}/></button>
            </div>
            <button className="forge-press" onClick={onOpenBreather}
              style={{marginTop:12,height:42,padding:"0 16px",background:T.ground,border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:14,fontWeight:500,color:T.ink}}>
              Take a breather
            </button>
          </Card>
        </Fade>
      )}

      {/* Retrospective logging link — calm inline utility. */}
      {untickedDays.length > 0 && onOpenRetroPicker && (
        <Fade d={190}>
          <div style={{margin:"18px 24px 0",display:"flex",justifyContent:"center"}}>
            <button onClick={onOpenRetroPicker} style={{...linkBtn,padding:"6px 4px",...hitArea(28, 121)}}>
              Anything missed? <Glyph name="arrowRight" size={11}/>
            </button>
          </div>
        </Fade>
      )}

      {/* Passkey nudge — chip phase (days 0-3). */}
      {pnStage === "chip" && !pnChipOpen && (
        <Fade d={195}>
          <div style={{margin:"14px 24px 0",display:"flex",justifyContent:"center",alignItems:"center",gap:8}}>
            <button onClick={() => setPnChipOpen(true)} disabled={pnBusy}
              style={{...linkBtn,padding:"6px 4px",cursor:pnBusy?"default":"pointer",opacity:pnBusy?0.6:1}}>
              {pnBusy ? "Setting up…" : <>Secure your name across devices <Glyph name="arrowRight" size={11}/></>}
            </button>
            {!pnBusy && (
              <button onClick={onPnSnooze} aria-label="Dismiss for a week"
                style={{...linkBtn,padding:"4px 6px"}}><Glyph name="cross" size={10}/></button>
            )}
          </div>
          {pnError && (
            <div style={{margin:"8px 24px 0",padding:"8px 14px",fontSize:12,color:T.under,textAlign:"center"}}>
              {pnError}
            </div>
          )}
        </Fade>
      )}

      {/* Passkey nudge — card phase (days 4+, or opened from the chip).
          Consequence made explicit. */}
      {pnShowCard && (
        <Fade d={pnChipOpen ? 0 : 200}>
          <Card style={{margin:"20px 24px 0",padding:"16px 18px"}}>
            {/* Focus moves in when the chip (which had it) unmounts. */}
            <div tabIndex={-1} ref={pnChipOpen ? focusOnMount : undefined} style={{outline:"none"}}>
              <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:10,marginBottom:12}}>
                <div style={{flex:1}}>
                  <div style={{fontSize:13,color:T.ink2,marginBottom:6}}>Secure across devices</div>
                  <div style={{fontSize:16,fontWeight:500,color:T.ink,lineHeight:1.35,marginBottom:6}}>
                    Add a passkey
                  </div>
                  <p style={{fontSize:13,color:T.ink2,lineHeight:1.55,margin:0}}>
                    Without one, your data lives only on this device. Face ID, Touch ID, or your device PIN — takes a second.
                  </p>
                </div>
                <button onClick={onPnSnooze} aria-label="Dismiss"
                  style={{...linkBtn,flexShrink:0,padding:"4px 8px",...hitArea(20, 28)}}><Glyph name="cross" size={12}/></button>
              </div>
              <button onClick={onPnRegister} disabled={pnBusy} aria-describedby="consent-home"
                style={{width:"100%",height:46,background:T.ground,border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:pnBusy?"default":"pointer",fontFamily:T.text,fontSize:14,fontWeight:500,color:T.ink,display:"flex",alignItems:"center",justifyContent:"center",gap:6,opacity:pnBusy?0.6:1}}>
                {pnBusy ? "Setting up…" : <>Set up passkey <Glyph name="arrowRight" size={12}/></>}
              </button>
              <ConsentLine id="consent-home" style={{ marginTop: 10 }} />
              {pnError && (
                <div style={{marginTop:10,fontSize:12,color:T.under}}>
                  {pnError}
                </div>
              )}
            </div>
          </Card>
        </Fade>
      )}

      {/* Passkey success toast — vellum, 3s auto-dismiss. */}
      {pnSuccessToast && (
        <Toast onClick={onPnDismissToast}>
          Passkey added. Your name&rsquo;s secure now.
        </Toast>
      )}

      {/* Retro completion toast — vellum, 3s auto-dismiss. */}
      {retroToast && (
        <Toast onClick={onDismissRetroToast}>
          Logged {retroToast.sessionName} for {retroToast.date}
        </Toast>
      )}

      {/* Rotation nudge — surfaces at ROTATION_OPTIONAL weeks on a block */}
      {weeksOnBlock >= ROTATION_OPTIONAL && (
        <Fade d={200}>
          <Card style={{margin:"20px 24px 0",padding:"16px 18px"}}>
            <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
              <div style={{flex:1}}>
                <div style={{fontSize:13,color:T.ink2,marginBottom:4}}>
                  Block <span style={{fontFamily:T.measured}}>{programmeBlock?.number}</span> · <span style={{fontFamily:T.measured}}>{weeksOnBlock}</span> weeks
                </div>
                <div style={{fontSize:16,fontWeight:500,color:T.ink,lineHeight:1.3,marginBottom:4}}>
                  Time to rotate accessories
                </div>
                <div style={{fontSize:13,color:T.ink2,lineHeight:1.5}}>
                  {offerRotationChoice
                    ? "You've earned a re-think. Refresh exercises, or change your focus altogether."
                    : "New exercises for variety, same muscle targets."}
                </div>
              </div>
              <button className="forge-press forge-tint" onClick={handleRotateTap} style={{flexShrink:0,marginTop:2,height:42,padding:"0 14px",background:T.ground,border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:14,fontWeight:500,color:T.ink,display:"inline-flex",alignItems:"center",gap:6}}>
                {offerRotationChoice ? "Choose" : "Rotate"} <Glyph name="arrowRight" size={12}/>
              </button>
            </div>
          </Card>
        </Fade>
      )}

      {/* Performance Lab + Locker Room — quiet doors, rows on the ground. */}
      <Fade d={260}>
        <div style={{margin:"24px 24px 0",borderTop:`1px solid ${T.rule}`}}>
          <button className="forge-press forge-tint" onClick={onPerformance}
            style={{display:"flex",width:"100%",alignItems:"center",gap:12,padding:"14px 0",background:"none",border:"none",borderBottom:`1px solid ${T.ruleFaint}`,cursor:"pointer",textAlign:"left",fontFamily:T.text}}>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:16,fontWeight:500,color:T.ink,marginBottom:2}}>Performance lab</div>
              <div style={{fontSize:13,color:T.ink2,lineHeight:1.45}}>
                {historyCount === 0
                  ? "Complete a session to light it up"
                  : <><span style={{fontFamily:T.measured}}>{historyCount}</span> session{historyCount===1?"":"s"}, volume against the bands and 1RM trends</>}
              </div>
            </div>
            <Glyph name="arrowRight" size={14} color={T.ink3} style={{flexShrink:0}}/>
          </button>

          <button className="forge-press forge-tint" onClick={onLockerRoom}
            style={{display:"flex",width:"100%",alignItems:"center",gap:12,padding:"14px 0",background:"none",border:"none",borderBottom:`1px solid ${T.rule}`,cursor:"pointer",textAlign:"left",fontFamily:T.text}}>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:16,fontWeight:500,color:T.ink,marginBottom:2}}>Locker room</div>
              <div style={{fontSize:13,color:T.ink2,lineHeight:1.45}}>Weigh in, shoot the change. Yours alone.</div>
            </div>
            <Glyph name="arrowRight" size={14} color={T.ink3} style={{flexShrink:0}}/>
          </button>
        </div>
      </Fade>

      {/* Reset accessories — quiet escape hatch for over-rotated users.
          Two-tap confirm inline, no modal, 5s auto-disarm. */}
      {hasRotationDrift && (
        <div style={{margin:"16px 24px 0",textAlign:"center"}}>
          <button
            onClick={handleResetTap}
            style={{...linkBtn,fontSize:12,padding:"6px 10px",color:resetArmed?T.under:T.ink2,textDecoration:"underline",textUnderlineOffset:3}}>
            {resetArmed ? "Tap again to reset accessories to defaults" : "Reset accessories to defaults"}
          </button>
        </div>
      )}

      {rotateChoiceOpen && (
        <RotationChoiceModal
          weeksOnBlock={weeksOnBlock}
          currentFocus={userFocus}
          onRefresh={() => { setRotateChoiceOpen(false); onRotate?.(); }}
          onChangeFocus={() => { setRotateChoiceOpen(false); onEditFocus?.(); }}
          onCancel={() => setRotateChoiceOpen(false)}
        />
      )}
    </div>
  );
}

// ─── Toast — vellum, top-anchored ────────────────────────────────────────────
// The one translucent-sheet material, allowed on toasts. Cast shadow flips
// downward for a top-anchored surface.
function Toast({ onClick, children }) {
  return (
    <div style={{position:"fixed",top:"calc(20px + env(safe-area-inset-top))",left:"50%",transform:"translateX(-50%)",zIndex:300,maxWidth:"calc(100% - 48px)",pointerEvents:"auto"}}>
      <div onClick={onClick} className="forge-vellum"
        style={{borderRadius:T.r,padding:"12px 18px",boxShadow:"0 10px 24px -14px rgba(36,28,25,0.35)",cursor:"pointer",animation:`toastIn 280ms ${T.ease}`,fontSize:13,color:T.ink}}>
        {children}
      </div>
    </div>
  );
}

// ─── Rotation choice modal ─────────────────────────────────────────────────
// Two paths: refresh the accessory picks within the current focus, or
// change focus altogether. Vellum sheet; no press visuals on sheet
// controls (settled sheet grammar).
function RotationChoiceModal({ weeksOnBlock, currentFocus, onRefresh, onChangeFocus, onCancel }) {
  const { containerRef, onKeyDown } = useModalA11y(onCancel);
  const titleId = "rotation-choice-title";
  return (
    <div onKeyDown={onKeyDown} onClick={onCancel} className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:300,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()}
        className="forge-sheet-ground forge-vellum" style={{padding:"26px 24px 32px",width:"100%",animation:`slideUp 280ms ${T.ease}`,maxHeight:"85vh",display:"flex",flexDirection:"column",outline:"none"}}>
        <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>
          <span style={{fontFamily:T.measured}}>{weeksOnBlock}</span> weeks on this block
        </div>
        <div id={titleId} style={{...DISPLAY,fontSize:30,color:T.ink,marginBottom:8}}>
          Rotation
        </div>
        <p style={{fontSize:13,color:T.ink2,marginBottom:18,lineHeight:1.5}}>
          You&apos;re on <strong style={{fontWeight:600}}>{currentFocus}</strong>. Refresh the accessory picks within it, or rethink the whole focus.
        </p>

        <button onClick={onRefresh}
          style={{padding:"15px 16px",background:T.surface,border:"none",boxShadow:T.elev,borderRadius:T.r,cursor:"pointer",textAlign:"left",marginBottom:10,fontFamily:T.text}}>
          <div style={{fontSize:15,fontWeight:500,color:T.ink,marginBottom:4}}>Refresh exercises</div>
          <div style={{fontSize:13,color:T.ink2,lineHeight:1.5}}>New picks within your current focus, for variety. Same muscle targets.</div>
        </button>

        <button onClick={onChangeFocus}
          style={{padding:"15px 16px",background:T.surface,border:"none",boxShadow:T.elev,borderRadius:T.r,cursor:"pointer",textAlign:"left",fontFamily:T.text}}>
          <div style={{fontSize:15,fontWeight:500,color:T.ink,marginBottom:4}}>Change focus</div>
          <div style={{fontSize:13,color:T.ink2,lineHeight:1.5}}>Switch to a different goal (Forged / Strong / Sculpt). Accessories re-rotate with the new bias.</div>
        </button>

        <button onClick={onCancel}
          style={{marginTop:16,padding:"10px",minHeight:44,minWidth:44,background:"none",border:"none",cursor:"pointer",fontSize:13,color:T.ink2,fontFamily:T.text,alignSelf:"center"}}>
          Not now
        </button>
      </div>
    </div>
  );
}

// ─── Streak line ───────────────────────────────────────────────────────────
// The rhythm read, as a quiet line under the date — mono number, plain
// words. Resting shows the state instead of a count that would only tick
// down.
function StreakLine({rhythm, resting=false}){
  if (resting) {
    return (
      <div style={{fontSize:12,color:T.ink2,marginTop:3}}>Resting — on a breather</div>
    );
  }
  const completed = rhythm?.completed || 0;
  // Planned days kept (strength or conditioning) over the calendar window.
  // A brand-new week can honestly expect none yet, so 0 is shown, not a default.
  const expected  = rhythm?.expected  ?? 12;
  const window  = rhythm?.window || 28;
  const over = completed > expected;
  return (
    <div style={{fontSize:12,color:T.ink2,marginTop:3}}>
      <span style={{fontFamily:T.measured,color:T.ink}}>{completed}</span> {completed === 1 ? "session" : "sessions"}, past <span style={{fontFamily:T.measured}}>{window}</span> days{over ? " · strong" : ""}
    </div>
  );
}
