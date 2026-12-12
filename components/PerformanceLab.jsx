"use client";

// components/PerformanceLab.jsx — Sand & Ember.
// The Lab is dense but loosened: muscles grouped by training day rather
// than ruled into a spreadsheet; every row carries sparkline + band bar +
// number (the redundancy law — colour, form, and the printed figure all
// agree); the recommendation is the Lab's one card (surface, elev) and
// leads the page. Measured data sits on the ground between hairlines —
// no other cards, no glass.

import { useMemo, useState, useEffect } from "react";
import {
  mainLiftTrend, liftBests, weeklyVolumeByMuscle,
  sessionCount, detectPlateaus,
} from "@/lib/analytics";
import { auditHistoryVolume, AUDIT_MUSCLE_ORDER, VOLUME_TARGETS } from "@/lib/volume-audit";
import Glyph from "@/components/Glyph";
import BestSet from "@/components/BestSet";
import { InkSpark, LineChart } from "@/components/LiftCharts";
import { T, DISPLAY, HATCH } from "@/lib/tokens";
import { SO_FAR, splitWeekSoFar, weekSoFarDelta } from "@/lib/chart-style";
import { addDaysIso, daysBetween, isoDayMonth, parseLocalDate } from "@/lib/dates";
import { haptic } from "@/lib/a11y";
import GlossarySheet, { GlossaryTrigger } from "@/components/GlossarySheet";
import { renderShareCard, shareCanvas } from "@/lib/share-card";
import { W, P } from "@/lib/storage";
import { makeDayContext, weeklyStrength } from "@/lib/day-state";
import { useTodayIso } from "@/lib/use-today-iso";
import { coachConnected, copyCoachContext } from "@/lib/coach-share";
import { arrivalDue, markArrived } from "@/lib/lab-arrival";
import { prefersReducedMotion } from "@/components/ui";

// Training-day grouping for the volume list — the Lab reads like the week
// trains: push, pull, legs, trunk. (Display grouping only; the audit
// engine stays granular and judges every muscle alone.)
const DAY_GROUPS = [
  { label: "Push", muscles: ["Chest", "Front Delts", "Side Delts", "Triceps"] },
  { label: "Pull", muscles: ["Lats", "Upper Back", "Rear Delts", "Traps", "Biceps", "Forearms", "Erectors"] },
  { label: "Legs", muscles: ["Quads", "Glutes", "Hamstrings", "Calves"] },
  { label: "Trunk", muscles: ["Core"] },
];

// Band status → colour. Volume is planned work, not effort felt, so it
// stays off the heat ramp: a warm neutral, deepest in the productive band
// (MEV to MAV), a step lighter when high (MAV to MRV). Under-MEV keeps steel (the under-dosed outsider); beyond-MRV is
// hatched, never just darker.
const STRIPE = `repeating-linear-gradient(90deg, ${T.tint[3]} 0 2px, transparent 2px 4px)`;
const BAND_COLOUR = {
  under_mev:  T.under,
  productive: `color-mix(in oklab, ${T.ink2} 62%, transparent)`,
  high:       `color-mix(in oklab, ${T.ink3} 45%, transparent)`,
  over_mrv:   `color-mix(in oklab, ${T.ink2} 62%, transparent)`,
  untargeted: `color-mix(in oklab, ${T.ink3} 30%, transparent)`,
};
const BAND_LABEL = {
  under_mev:  "under MEV",
  productive: "productive",
  high:       "high, near MRV",
  over_mrv:   "over MRV",
  untargeted: "untargeted",
};

const linkBtn = {
  background: "none", border: "none", padding: 0, cursor: "pointer",
  fontFamily: T.text, fontSize: 13, color: T.ink2,
  display: "inline-flex", alignItems: "center", gap: 5,
};

// A 44px hit area around a small control, its pixels where they were: the
// negative margin gives back the height the minimum adds.
const HIT_44 = { minHeight: 44, minWidth: 44, marginTop: -14, marginBottom: -14 };

const EMPTY = [];

// Glance figures print to the half: an Epley estimate or a credited set
// count has no tenth worth reading. Exact credit stays in the terrain.
const half = (n) => Math.round(n * 2) / 2;
// One spelling for a muscle everywhere on the page: "Rear delt", "Upper back".
const muscleLabel = (m) => m.replace(" Delts", " delt").replace("Upper Back", "Upper back");

// Section head: a plain title, one line on what it means, and the data on
// the right. Acronyms stay in the glossary and the terrain.
function SectionHead({ title, line, meta = null, trailing = null }) {
  return (
    <div style={{paddingBottom:8,borderBottom:`1px solid ${T.rule}`}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:12}}>
        <span style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:15,color:T.ink}}>{title}{trailing}</span>
        {meta && <span style={{fontSize:12,color:T.ink2,flexShrink:0}}>{meta}</span>}
      </div>
      <div style={{fontSize:13,color:T.ink2,lineHeight:1.45,marginTop:2}}>{line}</div>
    </div>
  );
}

// Cooked on a third or more of the last four weeks' sessions: said once,
// in words. Readiness keeps its heat on the session screen, where it
// previews effort; here a bar of it painted every ordinary day as alarm.
function cookedLately(history, todayIso) {
  if (!todayIso) return false;
  const from = addDaysIso(parseLocalDate(todayIso), -28);
  const recent = (history || []).filter((r) => r?.date >= from && r?.date <= todayIso);
  if (recent.length < 3) return false;
  return recent.filter((r) => r.readiness === "cooked").length * 3 >= recent.length;
}

// ─── Main export ──────────────────────────────────────────────────────────────
export default function PerformanceLab({ history, onBack, resting = false, breaks = EMPTY }) {
  const trends  = useMemo(() => mainLiftTrend(history),   [history]);
  const bests   = useMemo(() => liftBests(history),       [history]);
  const todayIso = useTodayIso();
  // Each week against the schedule in force that week, breathers excluded.
  // No Days store: the Lab is history-only for strength (a session not yet
  // synced into history isn't counted here).
  const rhythmWeeks = useMemo(() => weeklyStrength(
    makeDayContext({ todayIso, history, breaks, weekFor: W.getEffectiveOn }), { weeks: 8 },
  ), [history, breaks, todayIso]);
  const cooked    = useMemo(() => cookedLately(history, todayIso), [history, todayIso]);
  const counts    = useMemo(() => sessionCount(history),       [history]);
  const plateaus  = useMemo(() => detectPlateaus(history),     [history]);
  const volumeAudit  = useMemo(() => auditHistoryVolume(history, { weeks: 2 }), [history]);
  const volumeTrend  = useMemo(() => weeklyVolumeByMuscle(history, { weeks: 8 }), [history]);
  const mainLifts = Object.keys(trends);
  // Drill-down tier (§07): the row is the glance; tapping unfolds the
  // full trend chart beneath it. One open at a time.
  const [expandedLift, setExpandedLift] = useState(null);
  const [talk, setTalk] = useState(null);
  const onTalk = async () => {
    if (coachConnected()) return; // opens the connected AI once OAuth lands
    setTalk(await copyCoachContext(P.getActive()));
  };

  // Glossary sheet — opened by ⓘ triggers throughout the lab.
  const [glossaryAnchor, setGlossaryAnchor] = useState(null);
  const openGlossary = (anchor) => setGlossaryAnchor(anchor ?? "");
  const closeGlossary = () => setGlossaryAnchor(null);

  const isEmpty = counts.total === 0;
  // One beat on arrival, only when there is something new to arrive.
  const [arrive] = useState(() => arrivalDue((history || []).length));
  useEffect(() => { if (arrive) markArrived((history || []).length); }, [arrive, history]);

  // Headline stats + the guidance line, derived from the audit. Honest:
  // states what is, promises nothing the engine won't do.
  const underMuscles = volumeAudit && !volumeAudit.away
    ? AUDIT_MUSCLE_ORDER.filter(m => volumeAudit.perMuscle[m]?.status === "under_mev")
    : [];
  const guidance = isEmpty
    ? "Go train. The numbers follow."
    : volumeAudit?.away
    ? "A lighter stretch. That's part of training."
    : cooked
    ? "You've walked in cooked for a third of your sessions lately. Sleep and food move these numbers too."
    : underMuscles.length === 0
    ? "Every muscle is in its productive band. Keep going."
    : underMuscles.length === 1
    ? `${muscleLabel(underMuscles[0])} is under minimum. A set or two next week moves it.`
    : `${underMuscles.length} muscles are under minimum. ${underMuscles.slice(0,2).map(muscleLabel).join(" and ")} first.`;

  return (
    <div style={{minHeight:"100vh", maxWidth:430, margin:"0 auto", paddingBottom:48, position:"relative", overflow:"clip"}}>

      {/* Top clearance is self-sufficient: max() guarantees the back nav
          clears the translucent status bar in the installed PWA. */}
      <div style={{padding:"max(52px, calc(env(safe-area-inset-top, 0px) + 12px)) 24px 0", display:"flex", alignItems:"center", justifyContent:"space-between"}}>
        <button onClick={onBack} style={{...linkBtn,...HIT_44,color:T.ink2}}><Glyph name="arrowLeft" size={12} color={T.ink3}/> Home</button>
        {!isEmpty && (
          <span style={{fontSize:12,color:T.ink2,textAlign:"right"}}>
            <span style={{fontFamily:T.measured}}>{counts.last7}</span> this week · <span style={{fontFamily:T.measured}}>{counts.total}</span> logged
            {/* Sessions a trainer logged with them and they kept. */}
            {counts.coached > 0 && <> · <span style={{fontFamily:T.measured}}>{counts.coached}</span> with your trainer</>}
          </span>
        )}
      </div>

      <div style={{padding:"28px 24px 0"}}>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
          <span style={{fontSize:13, color:T.ink2}}>Past <span style={{fontFamily:T.measured,fontSize:12}}>28</span> days</span>
          <GlossaryTrigger onOpen={openGlossary} label="Open glossary"/>
        </div>
        {/* The masthead void, earned: the display title only ever fills the
            left half, so the travel marker lives there rather than annotating
            every row it touched (boss ruling, 2026-08-12). Baseline-aligned
            with the title, echoing the "N logged" count directly above it. */}
        <div style={{display:"flex",alignItems:"flex-end",justifyContent:"space-between",gap:12}}>
          <h1 className="home-headline" style={{...DISPLAY, fontSize:45, color:T.ink, margin:0, transformOrigin:"left top"}}>
            The lab
          </h1>
          {!isEmpty && counts.travel > 0 && (
            <div style={{flexShrink:0,textAlign:"right",paddingBottom:7}}>
              <div style={{display:"flex",alignItems:"center",justifyContent:"flex-end",gap:5,fontSize:13,color:T.ink2}}>
                <Glyph name="plane" size={13} color={T.ink3}/>
                <span><span style={{fontFamily:T.measured}}>{counts.travel}</span> of <span style={{fontFamily:T.measured}}>{counts.total}</span> away</span>
              </div>
              {/* Both halves, because only stating one is the misleading half:
                  travel volume IS counted, travel load is NOT evidence. */}
              <div style={{fontSize:11,color:T.ink2,lineHeight:1.45,marginTop:3}}>
                Sets counted.<br/>Weights held.
              </div>
            </div>
          )}
        </div>
        {!isEmpty && <StrengthHero trends={trends} arrive={arrive}/>}
        <div style={{fontSize:15, color:T.ink2, marginTop:10, lineHeight:1.45, maxWidth:"32ch"}}>
          {guidance}
        </div>
        {/* Talk it through: the connected AI when there is one; until then,
            the same snapshot the coaching page copies. */}
        {!isEmpty && (
          <button type="button" onClick={onTalk} style={{...linkBtn,...HIT_44,color:T.ink,marginTop:0}}>
            {talk === "ok" ? "Copied — paste it into your AI" : talk === "fail" ? "Couldn't reach the clipboard" : "Talk it through"}
            {talk === null && <Glyph name="arrowRight" size={11} color={T.ink3}/>}
          </button>
        )}
      </div>

      {/* Breather banner — only when a break is DECLARED (resting). */}
      {resting && !isEmpty && (
        <div style={{margin:"18px 24px 0"}}>
          <div style={{fontSize:13,color:T.ink2,marginBottom:4}}>On a breather</div>
          <div style={{fontSize:14,color:T.ink2,lineHeight:1.5}}>
            Your numbers are holding. Come back when it feels right.
          </div>
        </div>
      )}

      {isEmpty && <EmptyState />}

      {!isEmpty && (
        <>
          {/* Recommendation — the one thing to do, so it leads the Lab
              rather than waiting under fifteen muscle rows. */}
          {!volumeAudit?.away && counts.total >= 4 && (
            <div className="lab-card" style={{margin:"20px 24px 0",borderRadius:T.r,padding:"12px 16px",background:T.surface,boxShadow:T.elev}}>
              <div style={{fontSize:12,color:T.ink2,marginBottom:5}}>Next week</div>
              <span style={{fontSize:15,color:T.ink,lineHeight:1.45}}>
                {plateaus.length > 0
                  ? <>Your {plateaus[0].lift} has held at <span style={{fontFamily:T.measured}}>{plateaus[0].weight}</span> kg for <span style={{fontFamily:T.measured}}>{plateaus[0].sessions}</span> sessions. A deload or a rep-range shift breaks the pattern.</>
                  : underMuscles.length > 0
                  /* The masthead already names the shortfall. This says HOW.
                     Weekly sets are the growth dose; how they are spread
                     matters little once the total is equal (ACSM 2026, cited
                     on /volume-landmarks). */
                  ? <>Add the {muscleLabel(underMuscles[0]).toLowerCase()} work to days you already train. Weekly sets are what count.</>
                  : <>Volume is landing where it grows. The programme holds.</>}
              </span>
            </div>
          )}

          {/* §13.5 — the Lab is a journal, not one chart: strength first
              (the e1RM numbers are the headline), the rhythm she controls
              second, the volume diagnostics that explain both last. */}
          <div className="lab-card" style={{margin:"24px 24px 0"}}>
            <SectionHead title="Strength" line="What your top sets say you could lift once."
              meta={<>vs <span style={{fontFamily:T.measured}}>28</span> days ago</>}/>
            {mainLifts.length === 0 && (
              <div style={{paddingTop:14,fontSize:13,color:T.ink2,lineHeight:1.5}}>
                No main-lift top sets yet. Your next main lift starts the trend.
              </div>
            )}
            {mainLifts.map(lift => (
              <StrengthRow key={lift} lift={lift} series={trends[lift] || []}
                best={bests[lift]?.loadType === "assisted_bodyweight" ? undefined : bests[lift]} todayIso={todayIso}
                expanded={expandedLift === lift}
                onToggle={() => setExpandedLift(expandedLift === lift ? null : lift)}/>
            ))}
          </div>

          {/* §13.5 consistency — planned sessions as hairline squares,
              completed filled with the day key; adherence as texture. */}
          <div className="lab-card" style={{margin:"28px 24px 0"}}>
            <ConsistencyCells weeks={rhythmWeeks} arrive={arrive}/>
          </div>

          {/* Volume ledger — muscles grouped by training day, dense rows. */}
          <div className="lab-card">
            <VolumeLandscape trend={volumeTrend} audit={volumeAudit} totalSessions={counts.total} openGlossary={openGlossary} arrive={arrive} />
          </div>

        </>
      )}

      {glossaryAnchor !== null && (
        <GlossarySheet anchorTerm={glossaryAnchor || null} onCancel={closeGlossary}/>
      )}

      {!isEmpty && <ScrollCue />}
    </div>
  );
}

// ─── Scroll cue ───────────────────────────────────────────────────────────────
// The explicit "there's more" signal. Fixed at the fold but PAINT-FREE
// (no background), so the Safari chrome sampler ignores it. Fades on
// scroll via the CSS scroll() timeline.
function ScrollCue() {
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const update = () => setOverflows(document.documentElement.scrollHeight > window.innerHeight + 24);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  if (!overflows) return null;
  return (
    <div aria-hidden="true" className="lab-scroll-cue-wrap" style={{
      position: "fixed", left: "50%", bottom: "calc(env(safe-area-inset-bottom, 0px) + 22px)",
      transform: "translateX(-50%)", pointerEvents: "none", zIndex: 20,
      opacity: 0.72,
    }}>
      <svg className="lab-scroll-cue" width="26" height="15" viewBox="0 0 26 15" fill="none">
        <path d="M2 2.5 L13 12 L24 2.5" stroke={T.ink3} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </div>
  );
}

// ─── Empty state — the first-run promise, in the system's own grammar ────────
// Audit §10.7: the empty Lab shows the SHAPE of the finished Lab from day
// one — per-muscle glance rails, grouped by training day, with real
// MEV/MRV landmarks and a hatched continuation drawn in pencil (ink), not
// heat. Nothing simulated: the landmarks are the programme's own targets,
// the counts are honestly zero, the hatch says "this is a sketch".
const INK_HATCH = "repeating-linear-gradient(45deg, var(--ink-3) 0 2px, transparent 2px 6px)";
function EmptyState() {
  const groups = DAY_GROUPS.map(g => ({
    label: g.label,
    rows: g.muscles.filter(m => VOLUME_TARGETS[m]),
  })).filter(g => g.rows.length > 0);
  return (
    <div style={{margin:"32px 0 0"}}>
      <div style={{padding:"0 24px"}}>
        {/* Section header within the page — never the page title (§11.3);
            "The lab" above stays the room. */}
        <div style={{fontSize:13,color:T.ink2,paddingBottom:6,borderBottom:`1px solid ${T.rule}`,marginBottom:10}}>
          Week one
        </div>
        <p style={{fontSize:13, color:T.ink2, lineHeight:1.6, maxWidth:"36ch"}}>
          This is the shape of your Lab. Your first session starts filling
          it in: solid ink for work done, MEV and MRV ticks marking each
          muscle&rsquo;s productive band. The hatch is where it&rsquo;s going.
        </p>
      </div>
      {groups.map(g => (
        <div key={g.label}>
          <div style={{padding:"14px 24px 5px",fontSize:12,color:T.ink2}}>{g.label}</div>
          <div style={{padding:"0 24px"}}>
            {g.rows.map(m => {
              const t = VOLUME_TARGETS[m];
              const barMax = t.mrv * 1.28;
              const displayName = m.replace(" Delts", " delt").replace("Upper Back", "Upper back");
              return (
                <div key={m} style={{display:"flex",alignItems:"center",gap:10,padding:"7px 0",borderTop:`1px solid ${T.ruleFaint}`}}
                  aria-label={`${displayName}: no sets yet — MEV ${t.mev}, MRV ${t.mrv}`}>
                  <span style={{width:82,fontSize:15,color:T.ink2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{displayName}</span>
                  <div style={{flex:1,position:"relative",height:8,background:T.well}} aria-hidden="true">
                    <div style={{position:"absolute",left:0,top:0,height:8,width:`${(t.mev / barMax) * 100}%`,backgroundImage:INK_HATCH}}/>
                    <div style={{position:"absolute",left:`${(t.mev / barMax) * 100}%`,top:-3,width:1,height:14,background:T.ink,opacity:0.3}}/>
                    <div style={{position:"absolute",left:`${(t.mrv / barMax) * 100}%`,top:-3,width:1,height:14,background:T.ink,opacity:0.3}}/>
                  </div>
                  <span style={{width:26,textAlign:"right",fontFamily:T.measured,fontSize:13,color:T.ink3}}>0</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <div style={{margin:"14px 24px 0",fontSize:12,color:T.ink2,lineHeight:1.5}}>
        Hatched to each muscle&rsquo;s minimum effective volume · ticks at MEV and MRV · real landmarks, no simulated data.
      </div>
    </div>
  );
}

// ─── Strength rows — one per main lift on the volume-row template ────────────
// lift · e1RM sparkline · mono current · delta vs 28 days. The old
// one-chart-with-selector died here (§13.5: nothing gets its own card);
// the share card survives per row.
function StrengthRow({ lift, series, best = null, todayIso, expanded = false, onToggle }) {
  const cur = series[series.length - 1];
  if (!cur) return null;
  const cutIso = addDaysIso(new Date(), -28);
  const base = series.find((p) => p.date >= cutIso) || series[0];
  const delta = half(cur.est1RM - base.est1RM);
  const deltaStr = delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : "level";
  // A best inside the block earns its mark at the glance, not only in the drill-down.
  const ago = best?.date && todayIso ? daysBetween(best.date, todayIso) : null;
  const freshBest = ago != null && ago >= 0 && ago < 28;
  return (
    <div className="lab-card" style={{borderTop:`1px solid ${T.ruleFaint}`}}>
    <div role="button" tabIndex={0} onClick={onToggle}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle?.(); } }}
      className="forge-press forge-tint"
      style={{display:"flex",alignItems:"center",gap:10,padding:"13px 0",cursor:"pointer"}}
      aria-expanded={expanded}
      aria-label={`${lift}: estimated 1RM ${half(cur.est1RM)} kg, ${deltaStr === "level" ? "level" : `${deltaStr} kg`} vs 28 days ago${freshBest ? ", a best this block" : ""}. ${expanded ? "Hide" : "Show"} full trend`}>
      <span style={{flex:1,minWidth:0,fontSize:15,color:T.ink,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{lift}</span>
      <InkSpark values={series.slice(-8).map(p => p.est1RM)} color={T.progress} dot/>
      <span style={{fontFamily:T.measured,fontSize:15,color:T.ink,flexShrink:0}}>{half(cur.est1RM)}<span style={{fontFamily:T.text,fontSize:11,color:T.ink2}}> kg</span></span>
      <span style={{width:58,textAlign:"right",fontSize:11,color:delta > 0 ? T.progress : T.ink2,flexShrink:0}}>
        {freshBest && <span data-testid="row-best" aria-hidden="true" style={{display:"inline-block",width:5,height:5,borderRadius:"50%",background:T.progress,marginRight:5,verticalAlign:"middle"}}/>}
        {delta !== 0 ? <><span style={{fontFamily:T.measured}}>{deltaStr}</span> kg</> : "level"}
      </span>
    </div>
    {/* §07's second tier — surface: detail fades in on engagement,
        progressive disclosure over resizing. */}
    {expanded && (
      <div style={{padding:"4px 0 14px",animation:`fadeSlide 240ms ${T.ease}`}}>
        {/* The same out-breath as the trainer's chart: only when the line ends on that best. */}
        <LineChart series={series} baseIso={cutIso} best={freshBest && series[series.length - 1]?.date === best.date}/>
        {best && <BestLine best={best} todayIso={todayIso}/>}
        {/* Share lives with the trend it shares, so the row keeps its width
            for the lift's name. */}
        <div style={{display:"flex",justifyContent:"flex-end",marginTop:6}}>
          <button
            onClick={async ()=>{
              const canvas = await renderShareCard({ lift, series });
              await shareCanvas(canvas, `heatwayve-${lift.toLowerCase().replace(/[^a-z0-9]+/g,"-")}-1rm.png`);
            }}
            style={{...linkBtn,...HIT_44,justifyContent:"flex-end",color:T.ink2,fontSize:12}}
            aria-label={`Share ${lift} trend`}>
            Share trend <Glyph name="arrowRight" size={11} color={T.ink3}/>
          </button>
        </div>
      </div>
    )}
    </div>
  );
}

// ─── Personal best — one quiet line under the trend ──────────────────────────
// The chart tells the recent story; this line keeps the all-time best in
// view (liftBests reads all history, not the trend window). Stated, not
// celebrated: a best inside the last four weeks just says so. An assisted
// lift's best has no line yet: its wording is not settled.
const bestDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
function BestLine({ best, todayIso }) {
  const d = parseLocalDate(best.date);
  const year = best.date.slice(0, 4);
  const when = d ? (todayIso && todayIso.slice(0, 4) === year ? bestDay.format(d) : `${bestDay.format(d)} ${year}`) : best.date;
  const ago = todayIso ? daysBetween(best.date, todayIso) : null;
  const recent = ago != null && ago >= 0 && ago < 28;
  return (
    <div data-testid="lift-best" style={{marginTop:8,fontSize:12,color:T.ink2,lineHeight:1.45}}>
      Best: <BestSet best={best}/> · {when}{recent ? " · this block" : ""}
    </div>
  );
}

// For tests: a pure bodyweight lift never earns a strength row (no e1RM),
// so the line's reps-only form is reachable only directly.
export const __test__ = { BestLine };

// ─── Consistency — the last 8 weeks as day cells (§13.5) ─────────────────────
// Planned sessions are hairline squares; completed ones fill with the
// strength day key at the mark radius. Each week has its own count (the
// schedule in force then). This week's days still to come are faint, not
// missed; strength days a breather took out read as rest cells. The
// headline counts only what was due so far.
function ConsistencyCells({ weeks, arrive = false }) {
  if (!weeks || weeks.length === 0) return null;
  const due = (w) => (w.partial ? w.plannedSoFar : w.planned);
  const done = weeks.reduce((n, w) => n + Math.min(w.done, due(w)), 0);
  const planned = weeks.reduce((n, w) => n + due(w), 0);
  const current = weeks.find((w) => w.partial);
  const ahead = current ? current.planned - current.plannedSoFar : 0;
  const rested = weeks.reduce((n, w) => n + w.plannedResting, 0);
  const summary = `${done} of ${planned} planned sessions completed across ${weeks.length} weeks`
    + (ahead > 0 ? `, ${ahead} still to come this week` : "")
    + (rested > 0 ? `, ${rested} set aside for a breather` : "");
  return (
    <div>
      <SectionHead title="Rhythm" line="The days you set aside, and the days you showed up."
        meta={<><span style={{fontFamily:T.measured}}>{done}</span> of <span style={{fontFamily:T.measured}}>{planned}</span> planned</>}/>
      {/* One column per week, never wrapping: a week that spills onto a
          second line reads as a different week. Cells shrink (square, via
          aspect-ratio) for a long week so they stay inside its column. */}
      <div style={{display:"grid",gridTemplateColumns:`repeat(${weeks.length}, minmax(0, 1fr))`,columnGap:6,paddingTop:12}} aria-label={summary}>
        {weeks.map((w, wi) => {
          const filled = Math.min(w.done, w.planned);
          // A finished week with every planned session kept is underlined.
          const kept = !w.partial && w.planned > 0 && w.done >= w.planned;
          const cell = w.planned + w.plannedResting > 3 ? 7 : 10;
          return (
            <div key={w.mondayIso} data-week={w.mondayIso} data-kept={kept ? "" : undefined}
              data-current={w.partial ? "" : undefined}
              style={{display:"flex",alignItems:"flex-start",gap:cell === 7 ? 2 : 3,minWidth:0,paddingBottom:4,borderBottom:`1px solid ${kept ? T.ink : "transparent"}`,
                ...(w.partial ? { outline:`1px dashed ${T.rule}`, outlineOffset:3 } : null)}}>
              {Array.from({ length: w.planned }, (_, i) => {
                const isDone = i < filled;
                // Past what was due so far (partial week): still to come.
                const isAhead = !isDone && w.partial && i >= w.plannedSoFar;
                return (
                  <span key={i} aria-hidden="true" data-cell={isDone ? "done" : isAhead ? "ahead" : "missed"}
                    className={arrive && isDone ? "lab-fill" : undefined} style={{
                    ...(arrive && isDone ? { animationDelay: `${300 + wi * 60 + i * 20}ms` } : null),
                    width:cell,minWidth:0,aspectRatio:"1 / 1",borderRadius:T.rMark,flexShrink:1,
                    background: isDone ? T.tint[3] : "transparent",
                    boxShadow: isDone ? "none" : `inset 0 0 0 1px ${T.rule}`,
                    opacity: isAhead ? 0.45 : 1,
                  }}/>
                );
              })}
              {Array.from({ length: w.plannedResting }, (_, i) => (
                <span key={`r${i}`} aria-hidden="true" data-cell="resting" style={{
                  width:cell,minWidth:0,aspectRatio:"1 / 1",borderRadius:T.rMark,flexShrink:1,
                  background: T.dayKey.rest, opacity:0.25,
                }}/>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Volume landscape — rows grouped by training day ─────────────────────────
function VolumeLandscape({ trend, audit, totalSessions = 0, openGlossary, arrive = false }) {
  // Drill-down tier (§07), same idiom as the strength rows: the row is the
  // glance, tapping unfolds the eight-week terrain beneath it. One open at
  // a time — the list stays a list.
  const [expandedMuscle, setExpandedMuscle] = useState(null);
  const toggleMuscle = (m) => setExpandedMuscle((cur) => (cur === m ? null : m));
  const weekStarts = trend?.weeks || [];

  // New user — not enough logged history anywhere yet. Encourage logging
  // rather than render a wall of "under MEV" alarms for someone starting.
  if (!audit || totalSessions < 4) {
    return (
      <div style={{margin:"20px 24px 0",fontSize:13, color:T.ink2, lineHeight:1.5}}>
        A few more sessions and every muscle takes its place on these
        rails, held against its own productive band.
      </div>
    );
  }

  const rowFor = (muscle) => {
    const a = audit.perMuscle[muscle] || { sets: 0, target: null, status: "untargeted" };
    const series = trend?.byMuscle?.[muscle] || [];
    return { muscle, sets: a.sets, target: a.target, status: a.status, series };
  };

  // "Away" — the user HAS history but the recent window is empty. The
  // sparklines stay (eight weeks of story is context, not shame); the
  // judgement is suspended.
  if (audit.away) {
    const historical = AUDIT_MUSCLE_ORDER.map(rowFor)
      .filter(r => r.series.some(v => v > 0))
      .sort((a, b) => b.series.reduce((s, v) => s + v, 0) - a.series.reduce((s, v) => s + v, 0));
    // The away beat lives ONCE, in the masthead support line — a callout
    // here repeated it and spent six lines saying so (boss report,
    // 2026-08-04). The muted rows carry the eight-week state on their own.
    // The columns still introduce themselves: the away branch skipped the
    // section kicker entirely, so "0 of 8" met the user unexplained.
    return (
      <div style={{margin:"18px 24px 0"}}>
        <div style={{marginBottom:4}}>
          <SectionHead title="The dose" line="Resting for now. The line is your last eight weeks."
            trailing={<GlossaryTrigger anchorTerm="volume-landmarks" onOpen={openGlossary} label="Explain MEV / MAV / MRV"/>}/>
        </div>
        {historical.map(row => (
          <MuscleRow key={row.muscle} {...row} muted weeks={weekStarts}
            expanded={expandedMuscle === row.muscle}
            onToggle={() => toggleMuscle(row.muscle)}/>
        ))}
      </div>
    );
  }

  // Union: everything with a landmark (missed muscles surface as
  // under-MEV) plus anything trained without one.
  const extra = Object.keys(trend?.byMuscle || {}).filter(m => !AUDIT_MUSCLE_ORDER.includes(m));
  const placed = new Set();
  const groups = DAY_GROUPS.map(g => ({
    label: g.label,
    rows: g.muscles.filter(m => AUDIT_MUSCLE_ORDER.includes(m) || extra.includes(m))
      .map(m => { placed.add(m); return rowFor(m); })
      .filter(r => r.target || r.sets > 0 || r.series.some(v => v > 0)),
  })).filter(g => g.rows.length > 0);
  const leftovers = [...AUDIT_MUSCLE_ORDER, ...extra]
    .filter(m => !placed.has(m)).map(rowFor)
    .filter(r => r.target || r.sets > 0 || r.series.some(v => v > 0));
  if (leftovers.length) groups.push({ label: "Other", rows: leftovers });

  const census = { judged: 0, inBand: 0, weeks: audit.weeksAnalysed };
  for (const g of groups) for (const r of g.rows) {
    if (r.status && r.status !== "untargeted") census.judged++;
    if (r.status === "productive" || r.status === "high") census.inBand++;
  }
  return <DoseField groups={groups} weeks={weekStarts} openGlossary={openGlossary} census={census} arrive={arrive}/>;
}

// One muscle: name · 6-week micro-wave · band bar (with MEV/MRV ticks and
// hatched overflow) · the number. Colour never carries alone — height,
// position and the printed figure agree with it.
function MuscleRow({ muscle, sets, target, status, series, weeks, muted = false, expanded = false, onToggle }) {
  const colour = muted ? T.ink3 : (BAND_COLOUR[status] || T.ink3);
  const label = muted ? "resting" : (BAND_LABEL[status] || "");
  const displayName = muscleLabel(muscle);

  // Band bar scale: 0 → ~1.28×MRV so the MRV tick sits ~78% along and a
  // just-over ramp still fits. No landmark → plain proportional bar.
  const barMax = target ? Math.max(target.mrv * 1.28, sets * 1.05, 1) : Math.max(sets * 1.3, 1);
  const fillPct = Math.min(100, (sets / barMax) * 100);
  const mrvPct = target ? (target.mrv / barMax) * 100 : null;
  const mevPct = target ? (target.mev / barMax) * 100 : null;
  const over = target && sets > target.mrv;
  const solidPct = over ? mrvPct : fillPct;

  // 6-week micro-wave from the 8-week series.
  const wave = (series || []).slice(-6);
  const wMax = Math.max(...wave, 1);
  // The current week is the week so far: off the line (lib/chart-style.js).
  const { done: waveDone, soFar } = splitWeekSoFar(wave);
  const waveXAt = (i) => (i * (38 / Math.max(wave.length - 1, 1))).toFixed(1);
  const waveYAt = (v) => (11 - 9 * (v / wMax)).toFixed(1);
  const waveD = waveDone.length > 1
    ? waveDone.map((v, i) => `${i===0?"M":"L"} ${waveXAt(i)} ${waveYAt(v)}`).join(" ")
    : null;

  // Week-over-week trend for the right column (§13.1: "+2 vs last wk"),
  // never a drop while the week runs.
  const wkDelta = weekSoFarDelta(series);
  const behindSoFar = wkDelta === null && Array.isArray(series) && series.length >= 2;
  const emptyWithTarget = sets === 0 && target;

  return (
    // Two lines, seven facts, same height the old row spent on three
    // (§13.1). lab-card = the scroll-driven arrival; per-row is finer
    // grained than the old per-card glide.
    <div className="lab-card" style={{borderTop:`1px solid ${T.ruleFaint}`}}>
    <div role="button" tabIndex={0} onClick={onToggle}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle?.(); } }}
      className="forge-press forge-tint"
      style={{padding:"8px 0",cursor:"pointer"}}
      aria-expanded={expanded}
      aria-label={`${displayName}: ${sets} sets per week${target ? `, ${label}, MEV ${target.mev}, MRV ${target.mrv}` : ""}${wkDelta != null ? `, ${wkDelta >= 0 ? "up" : "down"} ${Math.abs(wkDelta)} versus last week` : ""}. ${expanded ? "Hide" : "Show"} the eight-week terrain`}>
      {/* Line one: name · sparkline (ink, no fill, no axes) · mono count.
          Empty rows tell the programme (§13.6): the target, not a zero. */}
      <div style={{display:"flex",alignItems:"center",gap:10}}>
        <span style={{flex:1,minWidth:0,fontSize:15,color:muted?T.ink2:T.ink,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{displayName}</span>
        <svg width="44" height="13" viewBox="0 0 44 13" style={{overflow:"visible",flexShrink:0}} aria-hidden="true">
          {waveD && <path d={waveD} fill="none" stroke={muted?T.ink3:"var(--ink-2)"} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round"/>}
          {waveDone.length > 0 && <circle cx={waveXAt(waveDone.length - 1)} cy={waveYAt(waveDone[waveDone.length - 1])} r="1.7" fill={muted?T.ink3:"var(--ink-2)"}/>}
          {soFar !== null && <circle data-so-far="" cx="38" cy={waveYAt(soFar)} r="1.7" fill={T.ink3} opacity={SO_FAR.opacity}/>}
        </svg>
        <span style={{minWidth:40,textAlign:"right",fontSize:13,color:T.ink,flexShrink:0}}>
          {emptyWithTarget
            ? <><span style={{fontFamily:T.measured,color:T.ink2}}>0</span><span style={{fontSize:11,color:T.ink2}}> of </span><span style={{fontFamily:T.measured,color:T.ink2}}>{target.mev}</span></>
            : <span style={{fontFamily:T.measured}}>{sets}</span>}
        </span>
      </div>
      {/* Line two: the band rail as built · the trend, in words. */}
      <div style={{display:"flex",alignItems:"center",gap:10,marginTop:6}}>
        <div style={{flex:1,position:"relative",height:8,background:T.well}} aria-hidden="true">
          {mevPct != null && <div style={{position:"absolute",left:`${mevPct}%`,top:-3,width:1,height:14,background:T.ink,opacity:0.3}}/>}
          {mrvPct != null && <div style={{position:"absolute",left:`${mrvPct}%`,top:-3,width:1,height:14,background:T.ink,opacity:0.3}}/>}
          <div style={{position:"absolute",left:0,top:0,height:8,width:`${solidPct}%`,background:colour}}/>
          {over && (
            <div style={{position:"absolute",left:`${mrvPct}%`,top:0,height:8,width:`${fillPct - mrvPct}%`,backgroundColor:T.heatOver,backgroundImage:HATCH.auto}}/>
          )}
        </div>
        <span style={{minWidth:78,textAlign:"right",fontSize:11,color:T.ink2,flexShrink:0}} aria-hidden="true">
          {muted ? "" :
            behindSoFar ? SO_FAR.label :
            wkDelta == null ? "" :
            wkDelta === 0 ? "level vs last wk" :
            <><span style={{fontFamily:T.measured,color:wkDelta>0?T.ink2:T.ink3}}>{wkDelta>0?`+${wkDelta}`:wkDelta}</span> vs last wk</>}
        </span>
      </div>
    </div>
    {/* §07's second tier — the row prints this week against the landmark;
        the terrain prints every week against the whole band structure. */}
    {expanded && (
      <div style={{padding:"2px 0 14px",animation:`fadeSlide 240ms ${T.ease}`}}>
        <BandTerrain muscle={displayName} series={series} target={target} weeks={weeks} muted={muted}/>
      </div>
    )}
    </div>
  );
}

// ─── Band terrain — the muscle row's drill-down ──────────────────────────────
// Eight weeks of set counts laid over the landmark bands themselves, so the
// question the row can only answer for this week ("is this enough?") gets
// answered for the whole stretch: where the line sat, and in which band.
// Bands are the ground, the line is the story, and every landmark prints its
// number — colour never carries alone (§13).
function BandTerrain({ muscle, series, target, weeks, muted = false }) {
  const W = 320, H = 104, PAD_L = 10, PAD_R = 42, PAD_T = 10, PAD_B = 16;
  const v = (series || []).map((n) => Number(n) || 0);
  if (v.length < 2) {
    return (
      <div style={{fontSize:12,color:T.ink2,lineHeight:1.5}}>
        Two weeks of history and the terrain draws itself.
      </div>
    );
  }

  // Zero is a real floor for set counts — never crop it. The ceiling is
  // whichever is taller: the landmark roof or the biggest week logged.
  const top = Math.max(target ? target.mrv : 0, ...v, 1) * 1.12;
  const yAt = (n) => PAD_T + (H - PAD_T - PAD_B) * (1 - Math.min(n, top) / top);
  const xAt = (i) => PAD_L + (W - PAD_L - PAD_R) * (i / (v.length - 1));
  // Band divs are positioned in % of the container, which the SVG sizes —
  // so a viewBox y maps straight to a percentage without a second scale.
  const pct = (y) => `${((y / H) * 100).toFixed(2)}%`;
  /** @returns {import("react").CSSProperties} */
  const band = (lo, hi, colour, opacity, hatched = false) => ({
    position: "absolute", left: 0, right: 0,
    top: pct(yAt(hi)), height: pct(yAt(lo) - yAt(hi)),
    backgroundColor: colour, opacity,
    ...(hatched ? { backgroundImage: HATCH.auto } : null),
  });

  const pathD = v.map((n, i) => `${i===0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(n).toFixed(1)}`).join(" ");
  const lineInk = muted ? "var(--ink-3)" : "var(--ink)";

  // The header carries data, not a label (§13.2): how many of these weeks
  // actually landed in the productive band, and the average that built it.
  const judged = target ? v.filter((n) => n >= target.mev && n <= target.mrv).length : 0;
  const avg = Math.round((v.reduce((s, n) => s + n, 0) / v.length) * 10) / 10;
  // Label rows keep 10 units apart: on a narrow band MAV and MRV printed
  // over each other. MRV holds its line; MAV, then MEV, step down if crowded.
  const labelY = {};
  if (target) {
    labelY.MRV = yAt(target.mrv) + 3;
    labelY.MAV = Math.max(yAt(target.mav) + 3, labelY.MRV + 10);
    labelY.MEV = Math.max(yAt(target.mev) + 3, labelY.MAV + 10);
  }
  const tick = (label, n) => (
    <g key={label}>
      <line x1={PAD_L} y1={yAt(n)} x2={W - PAD_R} y2={yAt(n)}
        stroke="var(--ink)" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="2 3"/>
      <text x={W - 4} y={labelY[label] ?? yAt(n) + 3} textAnchor="end" fontSize="9"
        fill="var(--ink-3)" fontFamily="var(--font-spline), monospace">{label} {n}</text>
    </g>
  );

  const first = weeks?.[weeks.length - v.length];
  const last  = weeks?.[weeks.length - 1];
  const fmt = (iso) => (iso ? isoDayMonth(iso) : "");

  return (
    <div aria-label={`${muscle}, last ${v.length} weeks: ${v.join(", ")} sets${target ? `. MEV ${target.mev}, MAV ${target.mav}, MRV ${target.mrv}. ${judged} of ${v.length} weeks in band` : ", no landmark"}. Average ${avg} sets per week`}>
      <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",marginBottom:6,fontSize:11,color:T.ink2}}>
        <span>
          {target
            ? <><span style={{fontFamily:T.measured}}>{judged}</span> of <span style={{fontFamily:T.measured}}>{v.length}</span> weeks in band</>
            : "No landmark for this one — tracked, not programmed"}
        </span>
        <span><span style={{fontFamily:T.measured}}>{avg}</span> avg</span>
      </div>
      <div style={{position:"relative"}}>
        {/* Bands, bottom-up: below MEV is the steel floor; MEV→MAV is the
            productive target (deepest); MAV→MRV still grows, a step lighter; past MRV is hatched, never just hotter. */}
        {target && (
          <div aria-hidden="true">
            {target.mev > 0 && <div style={band(0, target.mev, T.under, 0.16)}/>}
            <div style={band(target.mev, target.mav, T.tint[3], 0.45)}/>
            <div style={band(target.mav, target.mrv, T.tint[2], 0.7)}/>
            {top > target.mrv && <div style={band(target.mrv, top, T.heatOver, 0.30, true)}/>}
          </div>
        )}
        <svg viewBox={`0 0 ${W} ${H}`} style={{position:"relative",width:"100%",height:"auto",display:"block"}} aria-hidden="true">
          {target && (
            <>
              {target.mev > 0 && tick("MEV", target.mev)}
              {tick("MAV", target.mav)}
              {tick("MRV", target.mrv)}
            </>
          )}
          <path d={pathD} fill="none" stroke={lineInk} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round"/>
          {v.map((n, i) => (
            <circle key={i} cx={xAt(i)} cy={yAt(n)} r={i === v.length - 1 ? 3.2 : 2}
              fill={lineInk} stroke="var(--ground)" strokeWidth="1.4"/>
          ))}
        </svg>
      </div>
      {/* The label gutter is a viewBox measure, so it has to be expressed as
          a share of the width — the SVG scales, a px padding wouldn't. */}
      <div style={{display:"flex",justifyContent:"space-between",marginTop:4,paddingRight:`${((PAD_R / W) * 100).toFixed(1)}%`,fontFamily:T.measured,fontSize:10,color:T.ink3}} aria-hidden="true">
        <span>{fmt(first)}</span>
        <span>{fmt(last)}</span>
      </div>
    </div>
  );
}


// ─── Strength masthead — what you lifted, first ─────────────────────────────
// The lift that moved most over 28 days (by share of its own estimate),
// drawn full width in the progress hue. Nothing moved: said plainly, in ink.
const SHORT = { "Barbell Back Squat": "squat", "Barbell Bench Press": "bench", "Hex Bar Deadlift": "deadlift",
  "Barbell Overhead Press": "overhead press", "Power Clean": "power clean" };
// Counts up to the gain on arrival, in half-kilo steps; reduced motion and
// later visits print the figure at once.
function useCountUp(target, run, ms = 900) {
  const [v, setV] = useState(() => (run && !prefersReducedMotion() ? 0 : target));
  useEffect(() => {
    if (!run || prefersReducedMotion()) return undefined;
    let raf = 0;
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setV(half(target * eased));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, run, ms]);
  return v;
}

function StrengthHero({ trends, arrive = false }) {
  const cutIso = addDaysIso(new Date(), -28);
  let pick = null;
  for (const [lift, series] of Object.entries(trends || {})) {
    const cur = series[series.length - 1];
    if (!cur || series.length < 2) continue;
    const base = series.find((p) => p.date >= cutIso) || series[0];
    const gain = half(cur.est1RM - base.est1RM);
    const share = base.est1RM > 0 ? gain / base.est1RM : 0;
    if (!pick || share > pick.share) pick = { lift, series, gain, share, base };
  }
  const up = !!pick && pick.gain > 0;
  const shown = useCountUp(pick ? pick.gain : 0, arrive && up);
  if (!pick) return null;
  const name = SHORT[pick.lift] || pick.lift.toLowerCase();
  const pts = pick.series.slice(-10);
  const W = 342, H = 64, P = 4;
  const vals = pts.map((p) => p.est1RM);
  const min = Math.min(...vals), max = Math.max(...vals), r = max - min || 1;
  const x = (i) => P + (W - 2 * P) * (i / Math.max(pts.length - 1, 1));
  const y = (v) => P + (H - 2 * P) * (1 - (v - min) / r);
  const d = pts.map((p, i) => `${i ? "L" : "M"} ${x(i).toFixed(1)} ${y(p.est1RM).toFixed(1)}`).join(" ");
  return (
    <div style={{marginTop:18}} aria-label={up ? `Your ${name} is up ${pick.gain} kg in four weeks` : "Strength holding steady"}>
      <div style={{display:"flex",alignItems:"baseline",gap:10}}>
        <span style={{fontFamily:T.measured,fontSize:44,fontWeight:300,letterSpacing:"-0.04em",lineHeight:1,color:up?T.progress:T.ink}}>
          {up ? `+${shown}` : "level"}
        </span>
        {up && <span style={{fontSize:15,color:T.ink2}}>kg on your {name}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height:"auto",display:"block",marginTop:10,overflow:"visible"}} aria-hidden="true">
        <defs>
          <linearGradient id="heroLine" gradientUnits="userSpaceOnUse" x1={P} y1="0" x2={W-P} y2="0">
            <stop offset="0" stopColor={up ? "var(--progress-1)" : "var(--ink-3)"}/>
            <stop offset="1" stopColor={up ? "var(--progress)" : "var(--ink-2)"}/>
          </linearGradient>
        </defs>
        <path className={arrive ? "hw-draw" : undefined} pathLength={1} d={d} fill="none" stroke="url(#heroLine)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
        <circle className={arrive ? "hw-pop" : undefined} style={arrive ? {animationDelay:"1150ms"} : undefined} cx={x(pts.length-1)} cy={y(vals[vals.length-1])} r="4.5" fill={up?"var(--progress)":"var(--ink-2)"} stroke="var(--ground)" strokeWidth="1.6"/>
      </svg>
      <div style={{fontSize:13,color:T.ink2,marginTop:8}}>
        {up ? <>Four weeks ago it was <span style={{fontFamily:T.measured}}>{half(pick.base.est1RM)}</span> kg. You can feel that under the bar.</>
            : "Holding steady. Strength is built in the weeks that look flat."}
      </div>
    </div>
  );
}

// ─── The dose — every muscle in one field ────────────────────────────────────
// Two columns under Push / Pull / Legs / Trunk. Each cell: name, this week's
// sets, a band bar in eucalyptus (muscle credit), steel under MEV, hatched
// past MRV. Tap a cell and its terrain opens across both columns.
function DoseField({ groups, weeks, openGlossary, census, arrive = false }) {
  let n = 0;
  const [open, setOpen] = useState(null);
  return (
    <div style={{margin:"22px 24px 0"}}>
      <SectionHead title="The dose" line={<>Sets a week for each muscle over your last <span style={{fontFamily:T.measured}}>{census.weeks}</span> full weeks, against what grows it.</>}
        meta={<><span style={{fontFamily:T.measured}}>{census.inBand}</span> of <span style={{fontFamily:T.measured}}>{census.judged}</span> in band</>}
        trailing={<GlossaryTrigger anchorTerm="volume-landmarks" onOpen={openGlossary} label="Explain MEV / MAV / MRV"/>}/>
      {groups.map((g) => {
        const rows = [];
        for (let i = 0; i < g.rows.length; i += 2) rows.push(g.rows.slice(i, i + 2));
        return (
          <div key={g.label} style={{marginTop:12}}>
            <div style={{fontSize:12,color:T.ink2,marginBottom:2}}>{g.label}</div>
            {rows.map((pair) => (
              <div key={pair[0].muscle}>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",columnGap:18}}>
                  {pair.map((r) => <DoseCell key={r.muscle} {...r} rise={arrive ? 500 + 40 * n++ : null} open={open === r.muscle} onToggle={() => setOpen(open === r.muscle ? null : r.muscle)}/>)}
                </div>
                {pair.some((r) => r.muscle === open) && (() => {
                  const r = pair.find((x) => x.muscle === open);
                  return (
                    <div style={{padding:"8px 0 14px",animation:`fadeSlide 240ms ${T.ease}`}}>
                      <BandTerrain muscle={muscleLabel(r.muscle)} series={r.series} target={r.target} weeks={weeks}/>
                    </div>
                  );
                })()}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function DoseCell({ muscle, sets, target, status, open, onToggle, rise = null }) {
  const barMax = target ? Math.max(target.mrv * 1.15, sets * 1.05, 1) : Math.max(sets * 1.3, 1);
  const fill = Math.min(100, (sets / barMax) * 100);
  const mev = target ? (target.mev / barMax) * 100 : null;
  const mrv = target ? (target.mrv / barMax) * 100 : null;
  const over = target && sets > target.mrv;
  const mav = target ? (target.mav / barMax) * 100 : null;
  const colour = status === "under_mev" ? T.under : status === "untargeted" ? T.tint[1] : T.tint[3];
  // Past MAV a set still counts but buys less: that stretch is drawn in
  // stripes of the same eucalyptus, so the mark keeps its contrast.
  const pastMav = mav != null && sets > target.mav;
  const solid = over ? mrv : fill;
  return (
    <div role="button" tabIndex={0} onClick={onToggle} aria-expanded={open}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}
      className="forge-press forge-tint lab-card"
      aria-label={`${muscleLabel(muscle)}: ${sets} sets per week${target ? `, MEV ${target.mev}, MRV ${target.mrv}` : ""}. ${open ? "Hide" : "Show"} the eight-week terrain`}
      style={{minHeight:44,padding:"8px 0",cursor:"pointer",borderTop:`1px solid ${T.ruleFaint}`}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline"}}>
        <span style={{fontSize:14,color:T.ink}}>{muscleLabel(muscle)}</span>
        <span style={{fontFamily:T.measured,fontSize:13,color:status==="under_mev"?T.under:T.ink}}>{sets}</span>
      </div>
      <div style={{position:"relative",height:6,marginTop:6,background:T.well}} aria-hidden="true">
        <div className={rise != null ? "dose-rise" : undefined} style={{position:"absolute",left:0,top:0,height:6,width:`${pastMav ? mav : solid}%`,background:colour,...(rise != null ? { animationDelay: `${rise}ms` } : null)}}/>
        {pastMav && <div className={rise != null ? "dose-rise" : undefined} style={{position:"absolute",left:`${mav}%`,top:0,height:6,width:`${solid - mav}%`,background:STRIPE,...(rise != null ? { animationDelay: `${rise}ms` } : null)}}/>}
        {over && <div style={{position:"absolute",left:`${mrv}%`,top:0,height:6,width:`${fill - mrv}%`,backgroundColor:T.heatOver,backgroundImage:HATCH.auto}}/>}
        {mev != null && <div style={{position:"absolute",left:`${mev}%`,top:-2,width:1,height:10,background:T.ink,opacity:0.35}}/>}
        {mrv != null && <div style={{position:"absolute",left:`${mrv}%`,top:-2,width:1,height:10,background:T.ink,opacity:0.35}}/>}
      </div>
    </div>
  );
}
