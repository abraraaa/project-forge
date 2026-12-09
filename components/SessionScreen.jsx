"use client";

// components/SessionScreen.jsx
// ─────────────────────────────────────────────────────────────────────────────
// The strength-session flow — Sand & Ember: ReadinessScreen → SessionScreen →
// DoneScreen, plus the session-only satellites (SessionOverviewSheet,
// RecentHistorySheet, RpeTrack, VideoEmbed, SwapOverlay, DrumEditOverlay).
// All state and mutations stay in the host and arrive via props — this
// module renders the flow, it does not own it.
//
// This screen is where the thermal thesis earns its keep: effort is a DRAG
// on a continuous track (one thumb, no aim, heat under the finger), the
// commit button inherits the bloomed colour over 900ms, logged sets carry
// heat marks that encode magnitude in colour AND height with the number
// always printed, and the rest ring breathes. iOS Safari has no Vibration
// API — this motion spec IS the tactility.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { T, DISPLAY, heatForRpe, onHeatForRpe, heatMarkHeight, heatMark, rpeValue } from "@/lib/tokens";
import { Fade, MonoNums, DeloadWord, hitArea } from "@/components/ui";
import Glyph from "@/components/Glyph";
import { useModalA11y, haptic } from "@/lib/a11y";
import { pressLiftHandlers } from "@/lib/press-lift";
import { savedKgFor } from "@/lib/session-kg";
import { daysBetween, mondayIndex } from "@/lib/dates";
import { useTodayIso } from "@/lib/use-today-iso";
import ScrollDrum, { SplitWeightDrum } from "@/components/ScrollDrum";
import { recommendedReps, repTone } from "@/lib/rep-band";
import { WEEK, swapOptionsFor } from "@/lib/programme";
import { SyncStatus } from "@/lib/storage";
import { recentForExercise, sessionSummaryLine, newBestsIn } from "@/lib/analytics";
import BestSet from "@/components/BestSet";
import { isCountedSet } from "@/lib/counted-set";
import { loggedOnBlock } from "@/lib/session-progress";
import { getLoadType, swapLoadType, weightStepForLoadType, parseTimedReps, WEIGHT_CAPTIONS, nextRung, acceptsAddedWeight, isBodyweightMovement, acceptsOptionalWeight, usesOptionalChrome, addedLoadFor, loggedAddedKg, loggedKgFor, ADDED_LOAD_MAX_KG, plannedRpe } from "@/lib/lift-translations";
import { getTempo, decodeTempo } from "@/lib/exercise-tempo";
import { resolveVid } from "@/lib/exercise-videos";


// RIR, in plain words — always printed beside the track (redundancy law:
// the words carry the meaning; the heat is the pleasure layer).
function rirText(rpe) {
  const rir = Math.round((10 - rpe) * 2) / 2;
  if (rir <= 0) return "Nothing left";
  if (rir === 0.5) return "Half a rep in reserve";
  if (rir === 1) return "1 rep in reserve";
  return `${rir % 1 === 0 ? rir : rir} in reserve`;
}

const linkBtn = {
  background: "none", border: "none", padding: 0, cursor: "pointer",
  fontFamily: T.text, fontSize: 13, color: T.ink2,
  display: "inline-flex", alignItems: "center", gap: 5,
};

// The rest's closing stretch, in seconds: the ring's border turns to ink.
export const REST_LAST_SECONDS = 10;

// A 44px hit area around a small control, its pixels where they were: the
// negative margin gives back the height the minimum adds.
const HIT_44 = { minHeight: 44, minWidth: 44, marginTop: -14, marginBottom: -14 };

// Skip's hit area: quiet to look at, generous to hit. 48px tall and wider
// than its words, its pixels where they were (the negative margins give the
// room back). It reaches up into the open ground under the header more than
// down, so the exercise name and Swap below keep every pixel of theirs.
const HIT_SKIP = { minHeight: 48, minWidth: 96, marginTop: -22, marginBottom: -10, marginRight: -12, padding: "12px 12px 0 20px" };
// Undo after a skip: the same generous target, beside the line it undoes.
const HIT_UNDO = { minHeight: 44, minWidth: 64, marginTop: -14, marginBottom: -14, marginRight: -12, padding: "0 12px 0 16px", justifyContent: "flex-end" };

// ─── RPE track ───────────────────────────────────────────────────────────────
// Drag, not chips. Continuous 6–10 in 0.5 steps. The channel is a bare
// 10px bed (square ends, heat-0 ground, hairline ticks at 7/8/9) inside a
// 44px touch zone; the fill is SOLID in the current bloom stop and stops
// at the thumb — no full-track gradient, no border. Thumb is a 2px ink
// bar; the value prints in mono above (EffortPanel owns that row).
function RpeTrack({ rpe, onChange }) {
  const trackRef = useRef(null);
  const pct = ((rpe - 6) / 4) * 100;

  const setFromClientX = useCallback((clientX) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    const frac = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const next = Math.round((6 + frac * 4) * 2) / 2;
    onChange((prev) => {
      if (next !== prev) haptic.toggle();
      return next;
    });
  }, [onChange]);

  const dragging = useRef(false);
  const onDown = (e) => { dragging.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); setFromClientX(e.clientX); };
  const onMove = (e) => { if (dragging.current) setFromClientX(e.clientX); };
  const onUp   = () => { dragging.current = false; };

  return (
    <div>
      <div
        ref={trackRef}
        role="slider" aria-label="Effort, RPE 6 to 10" tabIndex={0}
        aria-valuemin={6} aria-valuemax={10} aria-valuenow={rpe}
        aria-valuetext={`RPE ${rpe} — ${rirText(rpe)}`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft")  { e.preventDefault(); onChange((p) => Math.max(6, p - 0.5)); }
          if (e.key === "ArrowRight") { e.preventDefault(); onChange((p) => Math.min(10, p + 0.5)); }
        }}
        style={{
          position: "relative", height: 44, display: "flex", alignItems: "center",
          touchAction: "none", cursor: "ew-resize",
        }}
      >
        {/* The 10px visual channel inside the 44px touch zone. */}
        <div style={{ position: "relative", width: "100%", height: 10, background: T.heat[0] }}>
          {/* Hairline ticks at 7 / 8 / 9, standing proud of the channel. */}
          {[25, 50, 75].map(x => (
            <div key={x} style={{position:"absolute",left:`${x}%`,top:-2,height:14,width:1,background:T.rule}}/>
          ))}
          {/* Solid fill in the current bloom stop, stopping at the thumb. */}
          <div style={{
            position: "absolute", left: 0, top: 0, bottom: 0,
            width: `${pct}%`, background: heatForRpe(rpe),
            transition: `width 380ms ${T.ease}, background 900ms ease`,
          }}/>
          {/* Thumb — a 2px ink bar. */}
          <div style={{
            position: "absolute", top: -4, height: 18, width: 2,
            background: T.ink, left: `${pct}%`, transform: "translateX(-50%)",
            transition: `left 380ms ${T.ease}`,
          }}/>
        </div>
      </div>
      <div style={{display:"flex",justifyContent:"space-between",fontFamily:T.measured,fontSize:11,color:T.ink3}}>
        <span>6</span><span>7</span><span>8</span><span>9</span><span>10</span>
      </div>
    </div>
  );
}

// ─── Effort panel — the commit moment ────────────────────────────────────────
// Appears when a set needs rating. The big value blooms along the ramp
// (900ms colour travel, never a switch); the commit button warms to match,
// its ink reading the per-stop alias for its bloom stop (§13). It opens at the
// slot's planned target (plannedRpe).
function EffortPanel({ label = "How hard was that?", onCommit, target = 8 }) {
  const [rpe, setRpe] = useState(target);
  return (
    <div style={{margin:"14px 20px 0",animation:`fadeSlide 240ms ${T.ease}`}}>
      <div style={{fontSize:13,color:T.ink2,marginBottom:10}}>{label}</div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:2}}>
        <div style={{fontSize:14,color:T.ink}}><MonoNums>{rirText(rpe)}</MonoNums></div>
        {/* The numeral stays ink: light stops 0–1 fall under 3:1 on sand as
            text. The heat lives in the track fill under the thumb and the
            Log button below, where the effort is being measured. */}
        <div style={{fontFamily:T.measured,fontSize:24,lineHeight:1,color:T.ink}}>
          {rpe % 1 === 0 ? rpe : rpe.toFixed(1)}
        </div>
      </div>
      <RpeTrack rpe={rpe} onChange={setRpe}/>
      <button
        className="forge-press"
        onClick={() => { haptic.commit(); onCommit(rpe); }}
        style={{
          marginTop:14,width:"100%",height:56,border:"none",borderRadius:T.r,cursor:"pointer",
          display:"flex",alignItems:"center",justifyContent:"center",gap:8,
          fontFamily:T.text,fontSize:17,fontWeight:500,
          // Quantized to the bloom stop (§13) — a continuous gradient
          // crosses the ink flip mid-slide and loses the label. The 900ms
          // colour transition IS the bloom between stops.
          background:heatForRpe(rpe),
          color:onHeatForRpe(rpe),
          boxShadow:T.elevStrong,
          transition:`background 900ms ease, color 900ms ease, transform 380ms ${T.ease}`,
        }}>
        Log at <span style={{fontFamily:T.measured}}>{rpe % 1 === 0 ? rpe : rpe.toFixed(1)}</span>
      </button>
    </div>
  );
}

// ─── Session overview sheet ──────────────────────────────────────────────────
// Mid-session escape hatch: list every block, show which is current / done /
// not started, and let the user jump to any of them. Auto-flow is unchanged
// for users who don't open this surface.
export function SessionOverviewSheet({ session, currentBlockIdx, draftLog, onJumpToBlock, onCancel }) {
  const { containerRef, onKeyDown } = useModalA11y(onCancel);
  const titleId = "session-overview-title";

  const blockState = session.blocks.map((b, i) => {
    // Logged or skipped, as the host counts a block (lib/session-progress.js).
    const pairs = loggedOnBlock(draftLog, b.id);
    const total = b.sets || 0;
    let state = "upcoming";
    if (i === currentBlockIdx) state = "current";
    else if (pairs >= total && total > 0) state = "done";
    else if (pairs > 0) state = "partial";
    const exNames = [b.ex?.name, b.exA?.name, b.exB?.name].filter(Boolean);
    return { i, b, pairs, total, state, exNames };
  });

  // Where you are in the session is progress → the progress hue. Done/partial
  // print their state; nothing relies on colour.
  const stateStyle = {
    current:  { mark: T.progress, label: "Current" },
    done:     { mark: T.ink2,            label: "Done" },
    partial:  { mark: T.ink3,            label: "Partial" },
    upcoming: { mark: T.rule,            label: "Up next" },
  };

  return (
    <div onKeyDown={onKeyDown} onClick={onCancel} className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:300,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()}
        className="forge-sheet-ground forge-vellum" style={{padding:"26px 24px 32px",width:"100%",animation:`slideUp 280ms ${T.ease}`,maxHeight:"90vh",display:"flex",flexDirection:"column",outline:"none"}}>
        <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>
          Session overview
        </div>
        <div id={titleId} style={{...DISPLAY,fontSize:28,color:T.ink,marginBottom:6}}>
          {session.name}
        </div>
        <p style={{fontSize:13,color:T.ink2,marginBottom:16,lineHeight:1.5}}>
          Train in any order — this is for when the gym dictates.
        </p>

        <div style={{flex:1,overflowY:"auto",marginRight:-8,paddingRight:8}}>
          {blockState.map(({ i, b, pairs, total, state, exNames }) => {
            const s = stateStyle[state];
            return (
              <button key={b.id} onClick={() => onJumpToBlock(i)}
                disabled={state === "current"}
                aria-current={state === "current" ? "step" : undefined}
                style={{
                  display:"block",width:"100%",textAlign:"left",
                  padding:"12px 14px",marginBottom:8,
                  background:T.surface,
                  border:"none",boxShadow:T.elev,borderRadius:T.r,
                  cursor: state === "current" ? "default" : "pointer",
                  opacity: state === "upcoming" ? 0.92 : 1,
                  fontFamily:T.text,
                }}>
                <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:5}}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:8}}>
                    <span aria-hidden="true" style={{width:16,height:4,background:s.mark,display:"inline-block"}}/>
                    <span style={{fontSize:12,fontWeight:500,color:T.ink2}}>{s.label}</span>
                  </span>
                  <span style={{fontSize:12,color:T.ink2}}>
                    <span style={{fontFamily:T.measured}}>{pairs}/{total}</span> {b.type === "superset" || b.type === "finisher" ? "rounds" : "sets"}
                  </span>
                </div>
                <div style={{fontSize:12,color:T.ink2,marginBottom:2}}>
                  {b.label}
                </div>
                <div style={{fontSize:15,fontWeight:500,color:T.ink,lineHeight:1.3}}>
                  {exNames.join(" + ") || "—"}
                </div>
              </button>
            );
          })}
        </div>

        <button onClick={onCancel}
          style={{marginTop:10,flexShrink:0,padding:"12px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontSize:13,color:T.ink2,fontFamily:T.text}}>
          Back to current set
        </button>
      </div>
    </div>
  );
}


// ─── Recent-history sanity-check sheet ──────────────────────────────────────
// Shows the last N performances of the active exercise. Read-only; renders
// only when there's at least one prior entry.
function RecentHistorySheet({ exerciseName, recent, optionalWeight, onCancel }) {
  const { containerRef, onKeyDown } = useModalA11y(onCancel);
  const titleId = "recent-history-title";
  // As state, so a sheet left open past midnight counts from the new day.
  const todayIso = useTodayIso();

  const fmt = (dateStr) => {
    if (!dateStr) return "";
    const diff = daysBetween(dateStr, todayIso);
    if (diff === null) return dateStr;
    if (diff <= 0) return "today";
    if (diff === 1) return "yesterday";
    if (diff < 7)   return `${diff} days ago`;
    if (diff < 14)  return "1 week ago";
    if (diff < 28)  return `${Math.floor(diff/7)} weeks ago`;
    const months = Math.floor(diff / 30);
    if (months === 1) return "1 month ago";
    return `${months} months ago`;
  };

  return (
    <div onKeyDown={onKeyDown} onClick={onCancel}
      className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:300,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()}
        className="forge-sheet-ground forge-vellum" style={{padding:"26px 24px 32px",width:"100%",animation:`slideUp 280ms ${T.ease}`,maxHeight:"85vh",display:"flex",flexDirection:"column",outline:"none"}}>
        <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>
          Recent history
        </div>
        <div id={titleId} style={{...DISPLAY,fontSize:28,color:T.ink,marginBottom:14}}>
          {exerciseName}
        </div>

        <div style={{flex:1,overflowY:"auto",marginRight:-8,paddingRight:8}}>
          {recent.map((r, i) => {
            const w  = loggedKgFor(r.topSet, optionalWeight);
            const reps = r.topSet?.reps;
            const summary = r.allEqual
              ? `${r.sets.length}×${reps ?? "?"}${w == null ? "" : ` @ ${w} kg`}`
              : `top: ${w ?? "?"}${w == null ? "" : " kg"} × ${reps ?? "?"}`;
            const rpe = rpeValue(r.effort);
            return (
              <div key={r.date + "_" + i}
                style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"12px 0",borderBottom:i<recent.length-1?`1px solid ${T.ruleFaint}`:"none"}}>
                <div style={{display:"flex",flexDirection:"column",gap:3}}>
                  <span style={{fontSize:12,color:T.ink2}}>{fmt(r.date)}</span>
                  <span style={{fontFamily:T.measured,fontSize:15,color:T.ink}}>{summary}</span>
                </div>
                {r.effort != null && rpe != null && (
                  <span aria-label={`Effort: ${typeof r.effort === "number" ? `RPE ${rpe}` : r.effort}`} style={{display:"inline-flex",alignItems:"center",gap:8}}>
                    <span style={{fontSize:12,color:T.ink2,fontFamily:typeof r.effort === "number"?T.measured:T.text}}>{typeof r.effort === "number" ? (rpe % 1 === 0 ? rpe : rpe.toFixed(1)) : r.effort}</span>
                    <span aria-hidden="true" style={{width:24,height:heatMarkHeight(rpe),background:heatForRpe(rpe),borderRadius:T.rMark,display:"inline-block"}}/>
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <button onClick={onCancel}
          style={{marginTop:14,flexShrink:0,padding:"12px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontSize:13,color:T.ink2,fontFamily:T.text}}>
          Close
        </button>
      </div>
    </div>
  );
}

export function ReadinessScreen({readiness,setReadiness,reason,setReason,onStart,planDay=null,onHome=null,travel=false,setTravel=null}){
  // Readiness rides the same one-dimensional intensity scale as everything
  // else — fresh sits at the cool end, cooked at the hot end. Colour +
  // mark height + the word: the redundancy law, again.
  const opts=[
    {id:"fresh", rpe:6, label:"Fresh", sub:"Full programme, and a shot at more on your main lift."},
    {id:"normal",rpe:8, label:"Normal",sub:"The work, as written."},
    {id:"cooked",rpe:10,label:"Cooked",sub:"Lighter weights, same session. Nothing today moves your numbers."},
  ];
  // Short, enum-only reasons. Fed into the session record so patterns can
  // surface. Only shown when readiness is "cooked".
  const reasons = [
    {id:"slept_badly", label:"Slept badly"},
    {id:"stressed",    label:"Stressed"},
    {id:"recovering",  label:"Still recovering"},
    {id:"sore",        label:"Sore"},
    {id:"other",       label:"Something else"},
  ];
  return (
    <div style={{maxWidth:430,margin:"0 auto",padding:"52px 24px 48px"}}>
      <Fade d={0}>
        {onHome && (
          <button onClick={onHome} style={{...linkBtn,fontSize:13,color:T.ink2,display:"inline-flex",alignItems:"center",gap:6,...hitArea(16, 51),marginLeft:0,marginRight:0,marginBottom:22-14}}>
            <Glyph name="arrowLeft" size={12} color={T.ink3}/> Home
          </button>
        )}
        <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>Session{planDay ? <> · {planDay}</> : null}</div>
        <h1 style={{...DISPLAY,fontSize:38,color:T.ink,marginBottom:10}}>
          Readiness
        </h1>
        <p style={{fontSize:14,color:T.ink2,marginBottom:36,lineHeight:1.6}}>How are you feeling? We&rsquo;ll shape the session around you.</p>
      </Fade>
      {/* §12.3 — selection IS the card. Options are rows between hairlines
          on the ground; only the chosen row lifts to surface (12px, whisper
          shadow, swatch at full strength). One card per screen, and the
          card is the choice you made. */}
      <div style={{display:"flex",flexDirection:"column",borderTop:`1px solid ${T.rule}`}}>
        {opts.map((o,i)=>{
          const sel = readiness===o.id;
          return (
            <Fade key={o.id} d={80+i*50}>
              <button className="forge-press" onClick={()=>{ haptic.toggle(); setReadiness(o.id); if (o.id !== "cooked") setReason(null); }}
                aria-pressed={sel}
                style={{textAlign:"left",
                  padding:sel?"17px 16px":"17px 2px",
                  margin:sel?"0 -14px":0,width:sel?"calc(100% + 28px)":"100%",
                  borderRadius:sel?T.r:0,cursor:"pointer",
                  background:sel?T.surface:"transparent",
                  border:"none",
                  borderBottom:sel?"1px solid transparent":`1px solid ${T.rule}`,
                  boxShadow:sel?T.elev:"none",
                  display:"flex",alignItems:"center",justifyContent:"space-between",gap:14,
                  fontFamily:T.text,transition:`background 200ms ${T.ease}, box-shadow 0s`}}>
                <div style={{display:"flex",alignItems:"center",gap:14}}>
                  <span aria-hidden="true" style={{width:24,height:heatMarkHeight(o.rpe),background:heatForRpe(o.rpe),borderRadius:T.rMark,opacity:sel?1:0.5,transition:`opacity 200ms ${T.ease}`,flexShrink:0}}/>
                  <div>
                    <div style={{fontSize:17,fontWeight:500,color:T.ink}}>{o.label}</div>
                    <div style={{fontSize:13,color:T.ink2,marginTop:2}}><MonoNums>{o.sub}</MonoNums></div>
                  </div>
                </div>
                {/* The check exists only on the chosen row — absence is the
                    affordance, same logic as the disabled commit. */}
                {sel && <Glyph name="check" size={13} color={T.ink}/>}
              </button>
            </Fade>
          );
        })}
      </div>

      {/* Optional "why?" — only surfaces when the user picked Cooked. */}
      {readiness === "cooked" && (
        <Fade d={0}>
          <div style={{marginTop:26}}>
            <div style={{fontSize:13,color:T.ink2,marginBottom:10,display:"flex",alignItems:"baseline",justifyContent:"space-between"}}>
              <span>What&rsquo;s going on?</span>
              <span style={{fontSize:12,color:T.ink2}}>optional</span>
            </div>
            <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
              {reasons.map(r => {
                const sel = reason === r.id;
                return (
                  <button key={r.id} className="forge-press" onClick={()=>{haptic.toggle();setReason(sel ? null : r.id);}}
                    aria-pressed={sel}
                    style={{padding:"9px 14px",borderRadius:T.rSm,cursor:"pointer",
                      background:sel?T.surface:"transparent",
                      border:`1px solid ${sel?"transparent":T.rule}`,
                      boxShadow:sel?T.elev:"none",
                      fontSize:13,fontFamily:T.text,fontWeight:sel?500:400,color:sel?T.ink:T.ink2,
                      transition:`background 180ms ${T.ease}`}}>
                    {r.label}
                  </button>
                );
              })}
            </div>
          </div>
        </Fade>
      )}

      {/* Travel mode — the second question the check-in asks, because it is
          the other thing that reshapes the session. STICKY: a trip lasts
          days, so it stays on until turned off. Same row grammar as the
          readiness options above (§12.3 — selection is the card). */}
      {setTravel && (
        <Fade d={240}>
          <div style={{marginTop:26,borderTop:`1px solid ${T.rule}`}}>
            <button className="forge-press" onClick={()=>{ haptic.toggle(); setTravel(!travel); }}
              aria-pressed={travel}
              style={{textAlign:"left",
                padding:travel?"17px 16px":"17px 2px",
                margin:travel?"0 -14px":0,width:travel?"calc(100% + 28px)":"100%",
                borderRadius:travel?T.r:0,cursor:"pointer",
                background:travel?T.surface:"transparent",
                border:"none",
                borderBottom:travel?"1px solid transparent":`1px solid ${T.rule}`,
                boxShadow:travel?T.elev:"none",
                display:"flex",alignItems:"center",justifyContent:"space-between",gap:14,
                fontFamily:T.text,transition:`background 200ms ${T.ease}, box-shadow 0s`}}>
              <div style={{display:"flex",alignItems:"center",gap:14}}>
                <span aria-hidden="true" style={{width:24,display:"flex",justifyContent:"center",flexShrink:0}}>
                  <Glyph name="plane" size={17} color={travel?T.commit:T.ink3}/>
                </span>
                <div>
                  <div style={{fontSize:17,fontWeight:500,color:T.ink}}>Travel mode</div>
                  <div style={{fontSize:13,color:T.ink2,marginTop:2}}>
                    {travel
                      ? "Same session, bodyweight. On until you turn it off."
                      : "No gym? Train with the room you're in."}
                  </div>
                </div>
              </div>
              {travel && <Glyph name="check" size={13} color={T.ink}/>}
            </button>
          </div>
        </Fade>
      )}

      <Fade d={280}>
        {/* Disabled keeps its shape: ground + hairline + tertiary ink. The
            commit ink arrives when a readiness is chosen; Start stays black,
            never heat, because nothing has been measured yet. */}
        <button className={readiness?"forge-press":undefined} onClick={readiness?onStart:undefined}
          style={{marginTop:28,width:"100%",height:56,
            background:readiness?T.commit:"transparent",
            border:`1px solid ${readiness?"transparent":T.rule}`,borderRadius:T.r,
            cursor:readiness?"pointer":"default",
            fontFamily:T.text,fontSize:17,fontWeight:500,
            color:readiness?T.commitInk:T.ink3,
            boxShadow:readiness?T.elevStrong:"none",
            transition:`background 900ms ease, color 900ms ease, border-color 300ms ${T.ease}`,
            display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>
          Start session <Glyph name="arrowRight" size={13}/>
        </button>
      </Fade>
    </div>
  );
}

// ─── Rest progress line ──────────────────────────────────────────────────────
// Thin strip under the rest row that drains in sync with remaining seconds.
function RestProgressLine({ active, remain, total }) {
  if (!active || !total || total <= 0) return null;
  const pct = Math.max(0, Math.min(1, remain / total)) * 100;
  return (
    <div style={{marginTop:8,height:1,width:"100%",background:T.rule,overflow:"hidden"}}>
      <div style={{height:"100%",width:`${pct}%`,background:T.ink3,transition:"width 1000ms linear"}}/>
    </div>
  );
}

// m:ss for a rest length in seconds: 90 reads 1:30, not 2:00.
const clock = (s) => `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`;

// One side of a superset round in figures: "22 kg × 10", "+10 kg × 8" for
// load added to a bodyweight lift, "−20 kg × 8" for an assist (as the card's
// "− kg"), or the reps alone when no load rides on it. A target that carries
// its own unit ("8/leg", "20s") prints as it is.
function roundFigures(ex, kg, reps) {
  const timed = parseTimedReps(ex?.reps);
  const r = timed ? `${typeof reps === "number" ? reps : timed.seconds}s` : (reps ?? "—");
  if (kg == null) return typeof r === "number" ? `${r} reps` : String(r);
  const lt = getLoadType(ex);
  const sign = usesOptionalChrome(lt) ? "+" : lt === "assisted_bodyweight" ? "−" : "";
  return `${sign}${kg} kg × ${r}`;
}

// ─── Round recap ─────────────────────────────────────────────────────────────
// While a superset round is rated, the screen shows that round, not the next
// set's card: both sides as they will be saved, each opening the drum so a
// number can be put right before it is.
function RoundRecap({ round, of, label, sides, skipped = [], onEdit, onUndo }) {
  return (
    <div style={{padding:"18px 20px 0"}}>
      <div style={{fontSize:13,color:T.ink2,marginBottom:10}}>
        Round <span style={{fontFamily:T.measured}}>{round}</span> of <span style={{fontFamily:T.measured}}>{of}</span> · {label}
      </div>
      <div style={{borderTop:`1px solid ${T.rule}`}}>
        {sides.map((s) => (
          <button key={s.side} onClick={() => onEdit(s.target)}
            style={{width:"100%",display:"flex",alignItems:"baseline",justifyContent:"space-between",gap:12,
              padding:"14px 0",background:"none",border:"none",borderBottom:`1px solid ${T.rule}`,
              cursor:"pointer",textAlign:"left",fontFamily:T.text}}>
            <span style={{display:"flex",alignItems:"baseline",gap:10,minWidth:0}}>
              <span style={{fontSize:12,color:T.ink2,flexShrink:0}}>{s.side}</span>
              <span style={{fontSize:17,fontWeight:500,color:T.ink,lineHeight:1.25}}>{s.name}</span>
            </span>
            <span style={{fontSize:15,color:T.ink,flexShrink:0}}><MonoNums>{s.figures}</MonoNums></span>
          </button>
        ))}
        {/* A side skipped this round: named, unmeasured, and one tap from back. */}
        {skipped.map((s) => (
          <div key={s.side} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,padding:"14px 0",borderBottom:`1px solid ${T.rule}`}}>
            <span style={{display:"flex",alignItems:"baseline",gap:10,minWidth:0}}>
              <span style={{fontSize:12,color:T.ink2,flexShrink:0}}>{s.side}</span>
              <span style={{fontSize:17,fontWeight:500,color:T.ink3,lineHeight:1.25}}>{s.name}</span>
            </span>
            <span style={{display:"flex",alignItems:"center",flexShrink:0}}>
              <span style={{fontSize:13,color:T.ink3}}>Skipped</span>
              {onUndo&&(
                <button onClick={()=>{haptic.tap();onUndo(s.side);}} aria-label={`Undo skip, ${s.name}`}
                  style={{...linkBtn,...HIT_UNDO,fontSize:13,color:T.ink,fontWeight:500}}>
                  Undo
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Session ──────────────────────────────────────────────────────────────────
export function SessionScreen({session,block,blockIdx,totalBlocks,setNum,phase,isSS,blockSets,nextExName=null,onNext,backTo=null,onJumpToBlock,activeEx,resolvedExA,resolvedExB,resolvedEx,swapKey,onSwap,showVid,setShowVid,getW,getR,editTarget,setEditTarget,planWeights={},setPlanWeights,planReps={},setPlanReps,prescribedReps={},coachLine=null,travel=false,history=[],loggedSets=[],loggedFor=null,awaitRpe,ssRoundDone,restActive,restRemain,setRestActive,setRestRemain,onCommit,onLog,onSkip,roundSkips=[],blockSkipped=false,canUndoSkip=false,onUndoSkip,onUndoRoundSkip,onQuit,onShowOverview,bodyweight,addedLoads={},setAddedLoad,canReach=false,reachStep=2.5,reachArmed=false,onTakeReach,onDeclineReach,deloadDay=null,deloadBase=null,maxSets=null}){
  const [swapEx,setSwapEx]=useState(null);
  const partnerEx=isSS?(phase==="A"?resolvedExB:resolvedExA):null;
  const vidEx    =isSS?(phase==="A"?resolvedExA:resolvedExB):resolvedEx;
  const progress =((blockIdx+(setNum-1)/block.sets)/totalBlocks)*100;
  // setNum runs one past the prescribed count on a finished block. The host's
  // count includes a reach's bonus set, so that set is logged, not forked past.
  const setsDue = blockSets ?? block.sets;
  const blockDone = setNum > setsDue;
  // The block's final prescribed set, not yet logged.
  const lastSet = !blockDone && setNum === setsDue && setsDue > 1;
  // Adding a set is deliberate. Keyed so it resets on any block/set change.
  const [addKey,setAddKey]=useState(null);
  const thisKey=`${block.id}|${setNum}`;
  if(addKey&&addKey!==thisKey) setAddKey(null);
  const adding=addKey===thisKey;
  // A finished block forks: add another set, or move on. Nothing auto-advances.
  const fork=blockDone&&!adding;
  // maxSets (a coached session's ten): no more sets offered once a lift holds that many.
  const canAdd=maxSets==null||Math.max(setNum-1,loggedSets.length)<maxSets;
  // Last block only: an earlier block left short turns the fork back towards
  // it (host's backTo), with finishing still one tap away.
  const guard=fork&&!!backTo;
  // Either fork choice unmounts the button just pressed; hand focus to the
  // Log button that replaces it rather than dropping it to the body.
  const focusLogRef=useRef(false);
  const logBtnRef=(el)=>{ if(el&&focusLogRef.current){ focusLogRef.current=false; el.focus(); } };
  // Display face fence: never below 28px. Long names wrap rather than
  // shrinking under the fence. Capped at 32 so the working number leads.
  const nameFz   =Math.min(32,Math.max(28,340/(activeEx?.name?.length||10)));
  const typeLabel={main:"Main lift",superset:"Superset",finisher:"Finisher",single:"Accessory"}[block.type];
  const currentW =getW(activeEx);
  const [historyOpen,setHistoryOpen]=useState(false);
  // Tempo discovery — a quiet chip beside the muscle tag, expanding to the
  // decoded prescription. Digits are measured values → mono.
  const [tempoOpen,setTempoOpen]=useState(false);
  const tempoEntry=useMemo(()=>getTempo(activeEx?.name),[activeEx?.name]);
  // The effort panel opens at the slot's planned target (plannedRpe).
  const effortStart=plannedRpe(block?.type,activeEx?.name);
  const [tempoFor,setTempoFor]=useState(activeEx?.name);
  if(tempoFor!==activeEx?.name){ setTempoFor(activeEx?.name); setTempoOpen(false); }
  const tempoPhrase=tempoEntry?.tempo
    ? decodeTempo(tempoEntry.tempo).filter(seg=>seg.n!=="0").map(seg=>seg.n==="X"?seg.label:`${seg.n}s ${seg.label}`).join(" · ")
    : null;
  // A travel slot is bodyweight in a hotel room: no "last time" for the gym
  // lift of the same name, nor the reverse.
  const recent = useMemo(
    () => recentForExercise(history, activeEx?.name, 3, { travel: !!travel }),
    [history, activeEx?.name, travel]
  );
  // A main lift's best, said once, where it happened: today's sets on this
  // lift beat every earlier one (the Done recap's newBestsIn, read early).
  const todayIso=useTodayIso();
  const liveBest=useMemo(()=>{
    // Only this lift's own sets: after a swap the ledger can still hold the old one's.
    if(block.type!=="main"||travel||!activeEx?.name||(loggedFor!=null&&loggedFor!==activeEx.name)||!loggedSets.some(isCountedSet)) return null;
    const rec={date:todayIso,blocks:[{type:"main",exercises:[{name:activeEx.name,loadType:getLoadType(activeEx),sets:loggedSets}]}]};
    return newBestsIn(history,rec)[activeEx.name]??null;
  },[block.type,travel,activeEx,loggedSets,loggedFor,history,todayIso]);
  // The rest ring's out-breath: rest that runs out (not one tapped away)
  // ends on one slow exhale instead of stopping mid-breath, and Log answers
  // it (hw-ready): a 1 px rise and a brief softening in tone, settling back
  // to the commit black. Tone only, never a hue: commits stay black.
  const [exhale,setExhale]=useState(false);
  const [wasResting,setWasResting]=useState(restActive);
  if(wasResting!==restActive){
    setWasResting(restActive);
    setExhale(!restActive&&restRemain===0);
  }
  // A superset rests between rounds, so the ring sits with A; B follows A
  // without a break.
  const showRestHint=!isSS||phase==="A";
  const restMins =Math.floor(restRemain/60),restSecs=restRemain%60;
  const restStr  =`${restMins}:${String(restSecs).padStart(2,"0")}`;
  const blocking =awaitRpe||ssRoundDone;

  // Load type handling for bodyweight movements
  const loadType = getLoadType(activeEx);
  // Shared with DrumEditOverlay so the two cannot derive it differently.
  const showWeightPicker = acceptsAddedWeight(loadType);
  const weightLabel = loadType === "assisted_bodyweight" ? "− kg" : "kg";
  // Loaded bodyweight reads as bodyweight too: its added load is optional.
  const loadTypeSubtitle = usesOptionalChrome(loadType) ? "Bodyweight"
                         : loadType === "assisted_bodyweight" ? "Band assist"
                         : null;
  const weightCaption = WEIGHT_CAPTIONS[loadType] || null;
  const weightStep = weightStepForLoadType(loadType);
  // Pure bodyweight: added load is optional and lives in its own store.
  const optionalWeight = acceptsOptionalWeight(loadType);
  // Pure AND loaded bodyweight present added load as optional. Only the
  // source differs: pure reads its own store, loaded reads W (0 = none).
  const optionalChrome = usesOptionalChrome(loadType);
  const addedKg = optionalWeight ? addedLoadFor(addedLoads, activeEx?.name)
    : optionalChrome ? (typeof currentW === "number" && currentW > 0 ? currentW : null)
    : null;
  // timed like the reps cell: a hold ("20s") must open the drum in seconds.
  const openAddedLoad = () => { if(activeEx?.name) setEditTarget({exName:activeEx.name,currentKg:addedKg,currentReps:getR(activeEx),loadType,timed:!!parseTimedReps(activeEx?.reps)}); };

  // Stepper — the most-touched surface: one-tap plate maths in the lift's
  // real-world increment, drum for bigger jumps (tap the number).
  const nudgeWeight = (dir) => {
    if (!activeEx?.name || currentW == null) return;
    haptic.toggle();
    // Move to the next RUNG on the implement's grid, not current + step.
    // Adding a step walks an off-grid weight along forever (18.75 -> 19.75);
    // taking the next rung lands clean on the first press (18.75 -> 19).
    const next = nextRung(currentW, loadType, dir);
    // Today's weight only; the prescription moves with the engine.
    setPlanWeights(p => ({...p, [activeEx.name]: next}));
  };

  // Last performance of this exercise (for the "this set, last week" cell
  // and the delta line under the weight).
  const last = recent[0] || null;
  const lastW = loggedKgFor(last?.topSet ?? null, optionalWeight);
  const delta = (lastW != null && currentW != null) ? Math.round((currentW - lastW) * 100) / 100 : null;
  const deloadShare = deloadDay && loadType !== "assisted_bodyweight" && Number.isFinite(deloadBase) && deloadBase > 0 && currentW != null
    ? Math.round((currentW / deloadBase) * 100) : null;
  const lastRpe = rpeValue(last?.topSet?.rpe) ?? rpeValue(last?.effort);

  // Rating a superset round: the round just done stands where the next set's
  // card would, so the rating reads against what it rates.
  const rating = isSS && !!ssRoundDone;
  const roundSide = (side, ex) => {
    const lt = getLoadType(ex);
    // The kg exactly as the set will be saved (savedKgFor, shared with the
    // host); a bodyweight-family lift with none shows its reps alone.
    const saved = savedKgFor(ex, { addedLoads, planWeight: getW });
    const kg = isBodyweightMovement(lt) && !(typeof saved === "number" && saved > 0) ? null : saved;
    const reps = getR(ex);
    return { side, name: ex?.name, figures: roundFigures(ex, kg, reps),
      target: { exName: ex?.name, currentKg: kg, currentReps: reps, loadType: lt, timed: !!parseTimedReps(ex?.reps) } };
  };
  // During A, B is one line: what follows, at the figures its rating row
  // will show.
  const partnerFigures = isSS && partnerEx ? roundSide("B", partnerEx).figures : null;

  return (
    /* Three-zone column: identity (top) — numbers (upper-middle) — actions
       (pinned to the thumb, bottom). Height: .forge-fill — the shell owns
       all viewport and safe-area accounting. */
    <div className="forge-fill" style={{maxWidth:430,margin:"0 auto",position:"relative",overflowX:"clip",display:"flex",flexDirection:"column",paddingBottom:"calc(16px + env(safe-area-inset-bottom,0px))",width:"100%"}}>
      {/* Session progress — an identifier, so the day key (oxide) may
          colour it. Inset hairline, no glow. */}
      <div style={{margin:"10px 20px 0",height:2,background:T.rule,overflow:"hidden",position:"relative"}}>
        <div style={{height:"100%",width:`${progress}%`,background:T.progress,transition:`width 600ms ${T.ease}`}}/>
      </div>
      <div style={{padding:"14px 20px 0",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <button onClick={onQuit} style={{...linkBtn,...HIT_44,fontSize:13,color:T.ink2}}><Glyph name="arrowLeft" size={12} color={T.ink3}/> Quit</button>
        <button onClick={onShowOverview} aria-label="Open session overview"
          style={{background:"none",border:"none",padding:0,cursor:"pointer",textAlign:"right",display:"flex",flexDirection:"column",alignItems:"flex-end",justifyContent:"center",fontFamily:T.text,...HIT_44}}>
          <div style={{fontSize:13,fontWeight:500,color:T.ink2,display:"flex",alignItems:"center",gap:6}}>
            {session.name}
            <Glyph name="chevronDown" size={10} style={{opacity:0.7}}/>
          </div>
        </button>
      </div>

      {rating ? (
        <RoundRecap round={setNum} of={setsDue} label={block.label}
          sides={[roundSide("A", resolvedExA), roundSide("B", resolvedExB)].filter((s) => s.name && !roundSkips.includes(s.side))}
          skipped={[["A", resolvedExA], ["B", resolvedExB]].filter(([side, ex]) => ex?.name && roundSkips.includes(side)).map(([side, ex]) => ({ side, name: ex.name }))}
          onUndo={onUndoRoundSkip}
          onEdit={setEditTarget}/>
      ) : <>
      <div style={{padding:"18px 20px 0"}}>
        {/* Kicker — the room's live state: set count + slot. Never a sentence. */}
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,marginBottom:12}}>
        <div style={{fontSize:13,color:T.ink2,minWidth:0}}>
          {blockDone
            ? <>All <span style={{fontFamily:T.measured}}>{setsDue}</span> {isSS?"rounds":"sets"} {blockSkipped?"done":"logged"} · {block.label}</>
            : lastSet
            ? <>{isSS?"Last round":"Last set"} · {block.label}{isSS?` ${phase}`:""}</>
            : <>{isSS?"Round":"Set"} <span style={{fontFamily:T.measured}}>{setNum}</span> of <span style={{fontFamily:T.measured}}>{setsDue}</span> · {block.label}{isSS?` ${phase}`:""}</>}
          {deloadDay && <> · <DeloadWord keyColour={T.dayKey.strength}/>{deloadDay.day ? <> day <span style={{fontFamily:T.measured}}>{deloadDay.day}</span> of <span style={{fontFamily:T.measured}}>{deloadDay.of}</span></> : null}</>}
        </div>
        {/* Skip — one set (a superset: one side, this round) at a time, so
            letting a set go is easy and wiping a block never is. Up here with
            the set it skips: far from Log, so a thumb reaching for the commit
            never lands on it, and clear of the home indicator. Quiet text,
            never the commit's black, never heat: nothing is measured. A full
            44px target, drawn no taller than the kicker. */}
        {!blockDone&&!blocking&&onSkip&&(
          <button onClick={()=>{haptic.tap();onSkip();}}
            aria-label={isSS?`Skip ${activeEx?.name} this round`:`Skip set ${setNum}`}
            data-skip=""
            style={{...linkBtn,...HIT_SKIP,flexShrink:0,justifyContent:"flex-end",fontSize:13,color:T.ink2}}>
            {isSS?`Skip ${phase} this round`:"Skip set"}
          </button>
        )}
        </div>
        <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
          <div onClick={resolveVid(activeEx?.name, activeEx?.vid) ? ()=>setShowVid(true) : undefined}
            style={{cursor:resolveVid(activeEx?.name, activeEx?.vid)?"pointer":"default",flex:1,userSelect:"none"}}>
            <h1 style={{...DISPLAY,fontSize:nameFz,color:T.ink,margin:0}}>{activeEx?.name}</h1>
            <div style={{display:"flex",alignItems:"center",gap:12,marginTop:9,flexWrap:"wrap"}}>
              {resolveVid(activeEx?.name, activeEx?.vid) && (
                <span style={{fontSize:13,color:T.ink2,fontWeight:500,display:"inline-flex",alignItems:"center",gap:5}}>Watch demo <Glyph name="arrowRight" size={11}/></span>
              )}
              <span style={{fontSize:13,color:T.ink2}}>{activeEx?.muscle}</span>
              {tempoEntry?.tempo && (
                <button
                  onClick={(e)=>{e.stopPropagation();setTempoOpen(o=>!o);}}
                  aria-expanded={tempoOpen}
                  aria-label={`Tempo ${tempoEntry.tempo} — tap to ${tempoOpen?"hide":"explain"}`}
                  style={{...linkBtn,fontFamily:T.measured,fontSize:12,color:tempoOpen?T.ink:T.ink2,transition:`color 180ms ${T.ease}`,...hitArea(15, 50)}}
                >
                  {tempoEntry.tempo}
                </button>
              )}
            </div>
          </div>
          <button
            onClick={()=>setSwapEx({block,phase})}
            style={{marginTop:4,flexShrink:0,background:T.surface,border:"none",boxShadow:T.elev,borderRadius:T.r,padding:"9px 12px",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:3,fontFamily:T.text}}
          >
            <Glyph name="swap" size={16} color={T.ink}/>
            <span style={{fontSize:11,fontWeight:500,color:T.ink2}}>Swap</span>
          </button>
        </div>
        {loadTypeSubtitle && (
          <div style={{fontSize:13,color:T.ink2,marginTop:10}}>
            {loadTypeSubtitle}
          </div>
        )}
        {/* Travel line — what this slot is standing in for, and what to find
            in the room. Without it the session silently becomes a different
            workout, and the user meets the kit requirement halfway through
            set one. */}
        {activeEx?.travel && (activeEx?.travelFrom || activeEx?.kit) && (
          <div style={{fontSize:13,color:T.ink2,marginTop:8,display:"flex",alignItems:"baseline",gap:7}}>
            <Glyph name="plane" size={12} color={T.ink3}/>
            <span>
              {activeEx.travelFrom ? <>Standing in for {activeEx.travelFrom}</> : "Travel"}
              {activeEx.kit && <> · {activeEx.kit}</>}
            </span>
          </div>
        )}
        {tempoEntry?.tempo && tempoOpen && (
          <Fade>
            <div style={{marginTop:12,padding:"10px 0",borderTop:`1px solid ${T.rule}`,borderBottom:`1px solid ${T.rule}`}}>
              <div style={{fontSize:13,fontWeight:500,color:T.ink}}>{tempoPhrase}</div>
              <div style={{fontSize:13,color:T.ink2,marginTop:5,lineHeight:1.5}}>{tempoEntry.principle}</div>
            </div>
          </Fade>
        )}
      </div>

      {/* Capped spacer — numbers hold the upper-middle. */}
      <div style={{flex:1,minHeight:12,maxHeight:72}}/>

      {/* The working number — mono, light weight, huge. Tap for the drum,
          steppers for plate maths. */}
      <div style={{display:"flex",alignItems:"flex-end",justifyContent:"space-between",padding:"0 20px"}}>
        <div>
          {showWeightPicker && !optionalChrome && currentW!==null ? (
            <>
              <div style={{display:"flex",alignItems:"baseline",gap:8,cursor:"pointer",userSelect:"none"}}
                onClick={()=>{ if(activeEx?.name) setEditTarget({exName:activeEx.name,currentKg:currentW,currentReps:getR(activeEx),loadType}); }}>
                <span style={{fontFamily:T.measured,fontWeight:300,fontSize:72,lineHeight:0.82,letterSpacing:"-0.055em",color:T.ink}}>{currentW}</span>
                <span style={{fontSize:15,color:T.ink2}}>{weightLabel}</span>
              </div>
              {weightCaption && (
                <div style={{fontSize:12,color:T.ink2,marginTop:8}}>{weightCaption}</div>
              )}
              {deloadShare !== null ? (
                /* A deload day states the plan, not a fall from last time. */
                <div style={{fontSize:13,color:T.ink2,marginTop:weightCaption?4:9}}>
                  <span style={{fontFamily:T.measured}}>{deloadShare}%</span> of <span style={{fontFamily:T.measured}}>{deloadBase}</span> kg
                </div>
              ) : delta != null && delta !== 0 && (
                <div style={{fontSize:13,color:T.ink2,marginTop:weightCaption?4:9}}>
                  {loadType === "assisted_bodyweight" ? (
                    /* The kg is help: less of it is progress. A gain takes bronze,
                       a step back steel; the words carry the direction too. */
                    <><span style={{fontFamily:T.measured,color:delta<0?T.progress:T.under}}>{Math.abs(delta)}</span> kg {delta<0?"less":"more"} help than last time</>
                  ) : (
                    <><span style={{fontFamily:T.measured,color:delta>0?T.progress:T.under}}>{delta>0?"+":""}{delta}</span> on last time</>
                  )}
                </div>
              )}
            </>
          ) : optionalChrome ? (
            /* Pure or loaded bodyweight: the body is the load. Added weight (a vest, a
               plate) is optional, so it is offered quietly — never the big
               number or steppers that mark lifts where weight is inherent.
               One button in both states, at the same child index, so React
               keeps its DOM node and the drum hands focus back to it. */
            <>
              {addedKg == null && (
                <div style={{fontSize:15,color:T.ink2}}>
                  Bodyweight{bodyweight ? <> &middot; <span style={{fontFamily:T.measured}}>{bodyweight}</span> kg</> : ""}
                </div>
              )}
              <button onClick={openAddedLoad}
                aria-label={addedKg != null ? `Bodyweight + ${addedKg} kg — tap to edit added weight` : "+ kg, optional — tap to add weight"}
                style={addedKg != null
                  ? {background:"none",border:"none",padding:0,cursor:"pointer",textAlign:"left",fontFamily:T.text,fontSize:15,color:T.ink2}
                  : {marginTop:10,padding:"6px 11px",background:"none",border:`1px dashed ${T.ink3}`,borderRadius:T.rSm,
                    cursor:"pointer",fontSize:13,color:T.ink2,fontFamily:T.text}}>
                {addedKg != null
                  ? <>Bodyweight + <span style={{fontFamily:T.measured}}>{addedKg}</span> kg</>
                  : "+ kg, optional"}
              </button>
            </>
          ) : isBodyweightMovement(loadType) ? (
            /* Assisted: bodyweight is the answer here, not a blank. */
            <>
              <div style={{fontSize:15,color:T.ink2}}>
                Bodyweight{bodyweight ? <> &middot; <span style={{fontFamily:T.measured}}>{bodyweight}</span> kg</> : ""}
              </div>
              <button
                onClick={()=>{ if(activeEx?.name) setEditTarget({exName:activeEx.name,currentKg:null,currentReps:getR(activeEx),loadType}); }}
                style={{marginTop:10,padding:"7px 12px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,
                  cursor:"pointer",fontSize:13,color:T.ink2,fontFamily:T.text}}>
                Set assistance
              </button>
            </>
          ) : showWeightPicker ? (
            /* A LOADED lift whose weight we don't know yet — a swap to
               something never trained, with no anchor history to cold-start
               from. It is not bodyweight and must never say so: this branch
               used to fall through to the "Bodyweight" line below, which is
               how a swapped-in Arnold Press announced itself as a bodyweight
               movement (boss report, 2026-08-13). Offer the drum instead. */
            <div style={{cursor:"pointer",userSelect:"none"}}
              onClick={()=>{ if(activeEx?.name) setEditTarget({exName:activeEx.name,currentKg:null,currentReps:getR(activeEx),loadType}); }}>
              <div style={{display:"flex",alignItems:"baseline",gap:8}}>
                <span style={{fontFamily:T.measured,fontWeight:300,fontSize:72,lineHeight:0.82,letterSpacing:"-0.055em",color:T.ink3}}>&mdash;</span>
                <span style={{fontSize:15,color:T.ink2}}>{weightLabel}</span>
              </div>
              <div style={{fontSize:13,color:T.ink2,marginTop:8}}>New lift &mdash; set your weight</div>
            </div>
          ) : (
            <div style={{fontSize:15,color:T.ink2}}>Bodyweight{bodyweight ? <> · <span style={{fontFamily:T.measured}}>{bodyweight}</span> kg</> : ""}</div>
          )}
        </div>
        {showWeightPicker && !optionalChrome && currentW!==null && (
          <div style={{display:"flex",flexDirection:"column",gap:8,paddingBottom:4}}>
            <button aria-label={`Add ${weightStep} kg`} onClick={()=>nudgeWeight(1)} className="forge-press"
              style={{width:46,height:46,background:T.surface,border:"none",borderRadius:T.r,display:"flex",alignItems:"center",justifyContent:"center",boxShadow:T.elev,cursor:"pointer"}}><Glyph name="plus" size={16} color={T.ink2}/></button>
            <button aria-label={`Remove ${weightStep} kg`} onClick={()=>nudgeWeight(-1)} className="forge-press"
              style={{width:46,height:46,background:T.surface,border:"none",borderRadius:T.r,display:"flex",alignItems:"center",justifyContent:"center",boxShadow:T.elev,cursor:"pointer"}}><Glyph name="minus" size={16} color={T.ink2}/></button>
          </div>
        )}
      </div>

      {/* Target + last-time, on the ground between hairlines. The last-time
          value carries the heat of its logged effort. */}
      <div style={{margin:"18px 0 0",borderTop:`1px solid ${T.rule}`,borderBottom:`1px solid ${T.rule}`,display:"flex"}}>
        {(() => {
          const timed = parseTimedReps(activeEx?.reps);
          const displayVal = getR(activeEx);
          return (
            <div style={{flex:1,padding:"12px 0 12px 20px",cursor:"pointer",userSelect:"none"}}
              onClick={()=>{ if(activeEx?.name) setEditTarget({exName:activeEx.name,currentKg:showWeightPicker?currentW:null,currentReps:displayVal,loadType,timed:!!timed}); }}>
              <div style={{fontFamily:T.measured,fontSize:22,color:T.ink}}>{timed ? `${typeof displayVal === "number" ? displayVal : timed.seconds}s` : displayVal}</div>
              <div style={{fontSize:12,color:T.ink2,marginTop:3}}>{timed ? "hold" : "reps"}</div>
            </div>
          );
        })()}
        {/* The door to recent history sits ON the cell it expands. It used to
            be a "Recent →" link at the very bottom of the column, where it was
            below the fold on device and needed a scroll to reach — and
            scrolling to reach it then mispositioned the sheet it opened. */}
        <div role={recent.length > 0 ? "button" : undefined}
          tabIndex={recent.length > 0 ? 0 : undefined}
          onClick={recent.length > 0 ? () => setHistoryOpen(true) : undefined}
          onKeyDown={recent.length > 0 ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setHistoryOpen(true); } } : undefined}
          aria-label={recent.length > 0 ? `Recent history for ${activeEx?.name}` : undefined}
          style={{flex:2,padding:"12px 20px 12px 18px",borderLeft:`1px solid ${T.rule}`,cursor:recent.length>0?"pointer":undefined}}>
          {/* Figures in ink; the mark beside them carries the logged effort's
              heat, as on a ledger row. */}
          <div style={{fontFamily:T.measured,fontSize:22,color:last?.topSet?T.ink:T.ink3,display:"flex",alignItems:"center",gap:10}}>
            <span>{last?.topSet ? `${lastW ?? "—"} × ${last.topSet.reps ?? "—"}${lastRpe!=null?` @ ${lastRpe%1===0?lastRpe:lastRpe.toFixed(1)}`:""}` : "—"}</span>
            {last?.topSet && lastRpe!=null && <span aria-hidden="true" style={{width:24,height:heatMarkHeight(lastRpe),...heatMark(lastRpe),borderRadius:T.rMark,flexShrink:0}}/>}
          </div>
          <div style={{fontSize:12,color:T.ink2,marginTop:3,display:"flex",alignItems:"center",gap:5}}>
            this lift, last time
            {recent.length > 0 && <Glyph name="arrowRight" size={10} color={T.ink3}/>}
          </div>
        </div>
      </div>

      {/* How the engine read this lift last time, when it has something to
          say: one quiet line, gone once the block is done. */}
      {coachLine&&!blockDone&&(
        <div style={{padding:"12px 20px 0",fontSize:13,color:T.ink2,lineHeight:1.45}}>{coachLine}</div>
      )}

      {/* Per-set progress ticks — pulled up under the weight block so the
          middle carries the session's state, not empty ground. Day-key
          coloured: a session identifier, not measured data. */}
      {/* A finished block seals: the gaps close and the ticks run together
          into one bar. */}
      <div data-sealed={blockDone||undefined} className="hw-seal" style={{padding:"14px 20px 0",display:"flex",gap:blockDone?0:6}}>
        {/* The last set's tick shows the day key faintly before it is logged. */}
        {Array.from({length:block.sets}).map((_,i)=>(
          <div key={i} data-tick={i} style={{flex:1,height:3,background:i<setNum-1||(lastSet&&i===setNum-1)?T.progress:T.rule,
            opacity:lastSet&&i===setNum-1?0.45:1,transition:`background 300ms ${T.ease}`}}/>
        ))}
      </div>
      {liveBest&&(
        <Fade>
          <div style={{padding:"8px 20px 0",fontSize:12,color:T.ink2}}>Best: <BestSet best={liveBest}/></div>
        </Fade>
      )}
      </>}

      {/* The session ledger (§12.4) — the middle belongs to logged sets
          accruing as hairline rows, newest on top: 40 kg × 3 at 8.5, digits
          mono, words in the text face, heat mark riding each row. Set one
          simply shows empty ground. */}
      {loggedSets.length > 0 && (
        /* The shrink point. Does not grow — the spacers still do the pushing
           when content is short — but it can go below its content height and
           scroll, so a long ledger compresses here rather than ejecting the
           action zone. */
        <div style={{margin:"0 20px",minHeight:0,overflowY:"auto"}}>
          {loggedSets.map((s, i) => {
            const rpe = rpeValue(s.rpe);
            return { s, rpe, n: i + 1 };
          }).reverse().map(({ s, rpe, n }, idx) => (
            <div key={n} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"11px 0",borderBottom:`1px solid ${T.ruleFaint}`,animation:idx===0?`hwSettle 480ms ${T.ease} both`:undefined}}>
              <span style={{fontSize:13,color:T.ink2}}>{isSS?"Round":"Set"} <span style={{fontFamily:T.measured}}>{n}</span></span>
              {s.skipped ? (
                /* Nothing was lifted, so nothing is measured: no figures, no heat. */
                <span style={{display:"flex",alignItems:"center"}}>
                  <span style={{fontSize:13,color:T.ink3}}>Skipped</span>
                  {/* A mis-tap costs nothing: the newest skip can come back. */}
                  {idx===0&&canUndoSkip&&onUndoSkip&&(
                    <button onClick={()=>{haptic.tap();onUndoSkip();}} aria-label={`Undo skip, ${isSS?"round":"set"} ${n}`}
                      style={{...linkBtn,...HIT_UNDO,fontSize:13,color:T.ink,fontWeight:500}}>
                      Undo
                    </button>
                  )}
                </span>
              ) : (
              <span style={{display:"flex",alignItems:"center",gap:12}}>
                <span style={{fontSize:13,color:T.ink}}>
                  {s.weight!=null && <><span style={{fontFamily:T.measured,fontSize:14}}>{s.weight}</span> kg <span style={{fontFamily:T.measured,fontSize:14}}>×</span> </>}
                  <span style={{fontFamily:T.measured,fontSize:14}}>{s.reps ?? "—"}</span>
                  {rpe!=null && <> at <span style={{fontFamily:T.measured,fontSize:14}}>{rpe%1===0?rpe:rpe.toFixed(1)}</span></>}
                </span>
                {/* The newest row's mark arrives from heat-0 over the bloom. */}
                {rpe!=null && <span aria-hidden="true" className={idx===0?"hw-heat-arrive":undefined}
                  style={/** @type {any} */ ({width:24,height:heatMarkHeight(rpe),...heatMark(rpe),borderRadius:T.rMark,"--heat-to":heatForRpe(rpe),"--t-bloom":T.tBloom})}/>}
              </span>
              )}
            </div>
          ))}
        </div>
      )}

      <div style={{flex:1,minHeight:12}}/>

      {/* Effort — the commit moment. Drag the track; the button warms. */}
      {awaitRpe&&<EffortPanel onCommit={onCommit} target={effortStart}/>}
      {ssRoundDone&&<EffortPanel onCommit={onCommit} target={effortStart} label="How hard was that round?"/>}

      {!blocking&&(
        <>
          {/* The partner reads before the action it explains. Nothing during
              B: the counter and the button already say it. */}
          {isSS&&!fork&&phase==="B"&&roundSkips.includes("A")&&partnerEx&&(
            <div style={{margin:"14px 20px 0",fontSize:13,color:T.ink2,display:"flex",alignItems:"center",justifyContent:"space-between",gap:12}}>
              <span>{partnerEx.name} skipped this round</span>
              {onUndoRoundSkip&&(
                <button onClick={()=>{haptic.tap();onUndoRoundSkip("A");}} aria-label={`Undo skip, ${partnerEx.name}`}
                  style={{...linkBtn,...HIT_UNDO,flexShrink:0,fontSize:13,color:T.ink,fontWeight:500}}>
                  Undo
                </button>
              )}
            </div>
          )}
          {isSS&&!fork&&phase==="A"&&partnerEx&&(
            <div style={{margin:"14px 20px 0",fontSize:13,color:T.ink2}}>
              Then {partnerEx.name} · <MonoNums>{partnerFigures}</MonoNums>, no rest
            </div>
          )}
          {/* Rest ring + Log — the thumb zone. The ring breathes while
              resting (±3.5%, 5.4s — felt, not seen); tap it to start/skip. */}
          {/* The reach — offered ONCE, on the last set of the headline lift,
              only on a day the user called fresh. Two doors, both optional;
              declining costs nothing and never asks again. Sits above the
              commit button, not below it: below the primary CTA the eye has
              already left, and a nudge nobody reads is worse than none. */}
          {canReach && !reachArmed && (
            <Fade>
              <div style={{margin:"14px 20px 0",paddingTop:12,borderTop:`1px solid ${T.rule}`}}>
                <div style={{fontSize:13,color:T.ink2}}>Last set, and you came in fresh.</div>
                <div style={{display:"flex",gap:8,marginTop:9,flexWrap:"wrap"}}>
                  <button className="forge-press" onClick={()=>{haptic.tap();onTakeReach?.("heavier");}}
                    style={{flex:"1 1 auto",minHeight:42,padding:"0 14px",background:"transparent",
                      border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",
                      fontFamily:T.text,fontSize:14,color:T.ink}}>
                    Take it up <MonoNums>{`+${reachStep}`}</MonoNums> kg
                  </button>
                  <button className="forge-press" onClick={()=>{haptic.tap();onTakeReach?.("bonus");}}
                    style={{flex:"1 1 auto",minHeight:42,padding:"0 14px",background:"transparent",
                      border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",
                      fontFamily:T.text,fontSize:14,color:T.ink}}>
                    One more set
                  </button>
                  <button onClick={()=>{haptic.tap();onDeclineReach?.();}}
                    style={{flexShrink:0,minHeight:42,padding:"0 10px",background:"none",border:"none",
                      cursor:"pointer",fontFamily:T.text,fontSize:13,color:T.ink2}}>
                    Not today
                  </button>
                </div>
                {/* The promise that makes it safe to say yes — and it is a
                    promise the engine actually keeps (lib/progression.js). */}
                <div style={{fontSize:12,color:T.ink2,marginTop:9,lineHeight:1.45}}>
                  Miss it and nothing is lost — a reach never counts against you.
                </div>
              </div>
            </Fade>
          )}
          {reachArmed && (
            <div style={{margin:"14px 20px 0",fontSize:13,color:T.ink2}}>
              Reaching. Nothing to lose.
            </div>
          )}
          {/* Guarded fork: two full buttons fit 390px, three don't, so adding
              a set steps back to a quiet text control above the row. */}
          {guard&&canAdd&&(
            <div style={{margin:"12px 20px 0",display:"flex",justifyContent:"flex-end"}}>
              <button onClick={()=>{haptic.tap();focusLogRef.current=true;setAddKey(thisKey);}}
                style={{...linkBtn,minHeight:36,padding:"0 4px",color:T.ink2}}>
                Add another set
              </button>
            </div>
          )}
          <div style={{margin:"12px 20px 0",display:"flex",gap:12,alignItems:"center"}}>
            {/* The rest ring stays through the fork: rest still runs while
                the next block is chosen. */}
            {showRestHint&&(
              <button
                onClick={()=>{if(restActive){setRestActive(false);setRestRemain(block.rest);}else{setRestRemain(block.rest);setRestActive(true);}}}
                aria-label={restActive?`Resting, ${restStr} left — tap to skip`:"Start rest timer"}
                className={restActive?"hw-rest-ring hw-breathe":exhale?"hw-rest-ring hw-exhale":"hw-rest-ring"}
                onAnimationEnd={(e)=>{if(e.animationName==="hwExhale") setExhale(false);}}
                style={{width:58,height:58,flexShrink:0,borderRadius:"50%",
                  // The last ten seconds step the border from the day key to ink.
                  border:`1px solid ${restActive?(restRemain<=REST_LAST_SECONDS?T.ink:T.progress):T.rule}`,
                  background:"transparent",cursor:"pointer",
                  display:"flex",alignItems:"center",justifyContent:"center",
                  fontFamily:T.measured,fontSize:18,color:restActive?T.ink:T.ink2,
                  transition:`border-color 300ms ${T.ease}, color 300ms ${T.ease}`}}>
                {restActive?restStr:clock(block.rest)}
              </button>
            )}
            {guard?(
              <>
                <button className="forge-press" onClick={()=>{haptic.tap();onNext?.();}}
                  style={{flex:"0 0 auto",height:56,padding:"0 16px",background:"transparent",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",
                    display:"flex",alignItems:"center",justifyContent:"center",whiteSpace:"nowrap",
                    fontFamily:T.text,fontSize:15,fontWeight:500,color:T.ink2}}>
                  Finish anyway
                </button>
                <button className="forge-press forge-lift" {...pressLiftHandlers} onClick={()=>{haptic.tap();focusLogRef.current=true;onJumpToBlock?.(backTo.idx);}}
                  style={{flex:1,minWidth:0,height:56,padding:"0 14px",background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",
                    display:"flex",alignItems:"center",justifyContent:"center",textAlign:"center",lineHeight:1.2,
                    fontFamily:T.text,fontSize:16,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong}}>
                  {`Back to ${backTo.name}`}
                </button>
              </>
            ):fork?(
              <>
                {canAdd&&<button className="forge-press" onClick={()=>{haptic.tap();focusLogRef.current=true;setAddKey(thisKey);}}
                  style={{flex:"0 0 auto",height:56,padding:"0 16px",background:"transparent",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",
                    display:"flex",alignItems:"center",justifyContent:"center",whiteSpace:"nowrap",
                    fontFamily:T.text,fontSize:15,fontWeight:500,color:T.ink2}}>
                  Add another set
                </button>}
                <button className="forge-press forge-lift" {...pressLiftHandlers} onClick={()=>{haptic.tap();focusLogRef.current=true;onNext?.();}}
                  style={{flex:1,minWidth:0,height:56,padding:"0 14px",background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",
                    display:"flex",alignItems:"center",justifyContent:"center",textAlign:"center",lineHeight:1.2,
                    fontFamily:T.text,fontSize:16,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong}}>
                  {nextExName?`Next: ${nextExName}`:"Finish session"}
                </button>
              </>
            ):(
              <button ref={logBtnRef} className={exhale?"forge-press forge-lift hw-ready":"forge-press forge-lift"} {...pressLiftHandlers} onClick={()=>{haptic.tap();onLog();}}
                style={{flex:1,height:56,background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",
                  display:"flex",alignItems:"center",justifyContent:"center",
                  fontFamily:T.text,fontSize:17,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong}}>
                {isSS?(phase==="A"?"Log A — into B":"Log B — round done"):(blockDone?`Log set ${setNum}`:"Log set")}
              </button>
            )}
          </div>
          {showRestHint&&restActive&&(
            <div style={{padding:"0 20px"}}>
              <RestProgressLine active={restActive} remain={restRemain} total={block.rest} />
            </div>
          )}
          {/* Ramp sets logged as working sets read as misses to the engine.
              Main lifts only, until the block's first set is in. */}
          {block.type==="main"&&!fork&&loggedSets.length===0&&(
            <div style={{margin:"14px 20px 0",fontSize:13,color:T.ink2}}>
              Log working sets only. Warm-ups don't count.
            </div>
          )}
        </>
      )}
      {editTarget&&<DrumEditOverlay target={editTarget} planWeights={planWeights} setPlanWeights={setPlanWeights} planReps={planReps} setPlanReps={setPlanReps} prescribedReps={prescribedReps} addedLoads={addedLoads} setAddedLoad={setAddedLoad} block={block} onClose={()=>setEditTarget(null)}/>}
      {swapEx&&<SwapOverlay activeEx={activeEx} session={session} swapKey={swapKey} onSwap={onSwap} onClose={()=>setSwapEx(null)}/>}
      {showVid&&vidEx&&(
        <div onClick={()=>setShowVid(false)} className="forge-scrim forge-scrim-video" style={{overscrollBehavior:"contain",zIndex:200,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
          <div onClick={e=>e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={{padding:24,width:"100%",animation:`slideUp 280ms ${T.ease}`}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:16}}>
              <div>
                <div style={{...DISPLAY,fontSize:28,color:T.ink}}>{vidEx.name}</div>
                <div style={{fontSize:13,color:T.ink2,marginTop:5}}>{vidEx.muscle}</div>
              </div>
              <button onClick={()=>setShowVid(false)} aria-label="Close video" style={{background:T.surface,border:"none",boxShadow:T.elev,borderRadius:T.rSm,padding:"8px 10px",cursor:"pointer"}}><Glyph name="cross" size={12} color={T.ink2}/></button>
            </div>
            <VideoEmbed vid={resolveVid(vidEx.name, vidEx.vid)} name={vidEx.name}/>
          </div>
        </div>
      )}
      {historyOpen && (
        <RecentHistorySheet
          exerciseName={activeEx?.name}
          recent={recent}
          optionalWeight={optionalWeight}
          onCancel={()=>setHistoryOpen(false)}
        />
      )}
    </div>
  );
}


// ─── Video Embed ───────────────────────────────────────────────────────────────
// Handles embedding disabled / private videos gracefully.
function VideoEmbed({vid,name}){
  const [failed,setFailed]=useState(false);
  if(!vid||failed){
    return(
      <div style={{width:"100%",aspectRatio:"16/9",background:T.surface,borderRadius:T.r,boxShadow:T.elev,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:10}}>
        <span style={{fontSize:13,color:T.ink2}}>
          {!vid?"No demo video linked yet":"Video unavailable here"}
        </span>
        <a
          href={vid
            ? `https://www.youtube.com/watch?v=${vid}`
            : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} form`)}`}
          target="_blank" rel="noopener noreferrer"
          style={{fontSize:13,color:T.ink,fontWeight:500,textDecoration:"none"}}>
          {vid?"Watch on YouTube":"Search YouTube"} <Glyph name="arrowUpRight" size={11}/>
        </a>
      </div>
    );
  }
  return(
    <iframe
      key={vid}
      src={`https://www.youtube-nocookie.com/embed/${vid}?autoplay=0&modestbranding=1&rel=0`}
      style={{width:"100%",aspectRatio:"16/9",border:"none",borderRadius:T.r,background:T.ground,display:"block"}}
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
      allowFullScreen
      onError={()=>setFailed(true)}
    />
  );
}

// ─── Swap Overlay ────────────────────────────────────────────────────────────

function SwapOverlay({activeEx,session,swapKey,onSwap,onClose}){
  // The travel filter that used to live here is retired (2026-08-04). It was
  // per-exercise and per-open, and every main lift's swap list is
  // heavy-equivalents-only, so the anchor of every session answered "no
  // alternatives for the current filter". Travel is a session-level mode now
  // — see lib/travel.js and the readiness check-in.
  const options=swapOptionsFor(activeEx?.name, session, swapKey);

  const applySwap=(option)=>{
    // Inherit reps from the current slot — same movement pattern, same
    // stimulus level. loadType is resolved HERE, at selection: the weight
    // prefill only carries over when the load semantics match.
    const loadType = swapLoadType(option);
    const sameLoadMaths = loadType === getLoadType(activeEx);
    onSwap(swapKey, {
      name:   option.name,
      muscle: option.muscle,
      reps:   activeEx?.reps   ?? 10,
      weight: sameLoadMaths ? (activeEx?.weight ?? null) : null,
      vid:    option.vid ?? null,
      loadType,
    });
    onClose();
  };
  const { containerRef, onKeyDown } = useModalA11y(onClose);
  const titleId = "swap-overlay-title";
  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:300,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={{padding:"24px 24px 36px",width:"100%",animation:`slideUp 260ms ${T.ease}`,outline:"none"}}>
        <div style={{marginBottom:6}}>
          <div style={{fontSize:13,color:T.ink2,marginBottom:6}}>Swap exercise</div>
          <div id={titleId} style={{...DISPLAY,fontSize:28,color:T.ink}}>{activeEx?.name}</div>
        </div>
        {options.length===0&&(
          <div style={{marginTop:14,padding:"20px 0",fontSize:13,color:T.ink2,textAlign:"center"}}>No approved alternatives for this lift</div>
        )}
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          {options.map((o,i)=>(
            <button key={i} onClick={()=>applySwap(o)} style={{padding:"13px 16px",background:T.surface,border:"none",boxShadow:T.elev,borderRadius:T.r,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"space-between",textAlign:"left",fontFamily:T.text}}>
              <span>
                <span style={{fontSize:15,fontWeight:500,color:T.ink,display:"block"}}>{o.name}</span>
                <span style={{fontSize:12,color:T.ink2,marginTop:2,display:"block"}}>{o.muscle}</span>
              </span>
              <span style={{fontSize:12,color:T.ink2,flexShrink:0,marginLeft:12}}>{o.eq}</span>
            </button>
          ))}
        </div>
        <div style={{marginTop:14,fontSize:12,color:T.ink2,textAlign:"center"}}>Tap an exercise to swap for this set</div>
        {/* House pattern: actions live on the bottom row, no corner ✕ */}
        <button onClick={onClose} style={{marginTop:12,width:"100%",padding:"14px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontSize:14,color:T.ink2,fontFamily:T.text}}>Cancel</button>
      </div>
    </div>
  );
}

// ─── Drum Edit ────────────────────────────────────────────────────────────────
// The split drum: integer and decimal wheels scroll independently, decimal
// steps derived per-lift from the equipment increment (leg press: .0 only;
// lateral raise: .0/.25/.5/.75). Depth from tonal falloff + type scale —
// zero blur, no glass cylinder.
// The drum is what you did: it edits today's plan (the host's session layer),
// which the log reads and the next set inherits. It never writes the
// prescription; the dot on the reps wheel marks that.
// The lift the drum edits. A main lift or a single block carries one lift,
// on ex; a superset or finisher carries two.
export function drumExFor(block,exName){
  if(!block.exA&&!block.exB) return block.ex;
  return exName===block.exA?.name?block.exA:block.exB;
}
function DrumEditOverlay({target,planWeights,setPlanWeights,planReps,setPlanReps,prescribedReps={},addedLoads,setAddedLoad,block,onClose}){
  const ex=drumExFor(block,target.exName);
  // Load type, not ex.weight: null means no prescribed load, not unloadable.
  const targetLt=target?.loadType ?? getLoadType(ex);
  const hasWeight=acceptsAddedWeight(targetLt);
  // Pure bodyweight: an optional added load, kept apart from W. Seeds from
  // the user's own added load (0 = none), never from a stale W value.
  const optionalWeight=acceptsOptionalWeight(targetLt);
  // Loaded bodyweight shares the optional wheel but keeps writing W.
  const optionalChrome=usesOptionalChrome(targetLt);
  const initKg = optionalWeight
    ? (addedLoadFor(addedLoads, target.exName) ?? 0)
    : (planWeights[target.exName]??ex?.weight??0);
  const rawReps =planReps[target.exName]??ex?.reps;
  // Timed exercises (prescribed "20s") seed from the parsed seconds.
  const timedSeed = target.timed ? parseTimedReps(ex?.reps)?.seconds : null;
  const initReps = typeof rawReps==="string"
    ? (timedSeed ?? 8)
    : (rawReps ?? timedSeed ?? 8);
  const [kg,setKg]    =useState(initKg);
  const [reps,setReps]=useState(initReps);
  const [repsTouched,setRepsTouched]=useState(false);
  const { containerRef, onKeyDown } = useModalA11y(onClose);
  const titleId = "drum-edit-title";
  // Step size honours real-world implement increments: dumbbells come in
  // whole-kg jumps, barbells take 1.25kg micro-plates, cables move in
  // fixed-stack increments.
  const lt = getLoadType(ex);
  const weightStep = weightStepForLoadType(lt);
  // The prescription gets a dot; only counts past the band's top dim.
  const rec = recommendedReps(prescribedReps[target.exName] ?? ex?.reps);
  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:300,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={{padding:"24px 24px 32px",width:"100%",animation:`slideUp 260ms ${T.ease}`,outline:"none"}}>
        <div style={{marginBottom:18}}>
          <div id={titleId} style={{...DISPLAY,fontSize:28,color:T.ink}}>{target.exName}</div>
          <div style={{fontSize:13,color:T.ink2,marginTop:5}}>Scroll to adjust</div>
        </div>
        <div style={{display:"flex",gap:16,justifyContent:(hasWeight||optionalChrome)?"space-between":"center"}}>
          {hasWeight&&!optionalChrome&&<SplitWeightDrum value={kg} onChange={setKg} step={weightStep} min={0} max={400} label={lt==="per_db"?"kg / db":"kg"}/>}
          {optionalChrome&&<ScrollDrum value={kg} onChange={setKg} step={weightStep} min={0} max={Math.max(ADDED_LOAD_MAX_KG,initKg)} label="+ kg, optional" zeroLabel="none"/>}
          <ScrollDrum value={reps} onChange={(v)=>{setRepsTouched(true);setReps(v);}} step={target.timed?5:1} min={target.timed?5:1} max={target.timed?180:30} integer label={target.timed?"sec":"reps"} unit={target.timed?"sec":undefined} tone={target.timed?null:(v)=>repTone(v,rec)}/>
        </div>
        {/* House pattern: Cancel/Confirm on the bottom row, no corner ✕.
            Drum edits are LOCAL state — Cancel is a true discard. Confirm
            sets today's plan, never the prescription. */}
        <div style={{display:"flex",gap:10,marginTop:24}}>
        <button onClick={onClose} style={{flex:1,padding:"16px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontSize:14,color:T.ink2,fontFamily:T.text}}>Cancel</button>
        <button onClick={()=>{
          if(hasWeight) setPlanWeights(p=>({...p,[target.exName]:kg}));
          // Never W: a pure bodyweight lift's added load is its own store.
          if(optionalWeight && kg!==initKg) setAddedLoad?.(target.exName,kg);
          // An untouched reps wheel on the optional path writes nothing: it
          // seeds 8 from a string target ("15/leg"), so adding a vest must not
          // rewrite the lift's reps. Touched, it writes whatever it reads —
          // 8 included. Loaded lifts keep writing as before.
          if(!optionalWeight || repsTouched) setPlanReps(p=>({...p,[target.exName]:reps}));
          onClose();
        }} style={{flex:2,padding:"16px",background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:16,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong,display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>
          Confirm <Glyph name="arrowRight" size={13}/>
        </button>
        </div>
      </div>
    </div>
  );
}

// ─── Done ──────────────────────────────────────────────────────────────────────
// The done screen is a reward for the person who lingers after "complete" —
// the copy pays the stare, not just the glance. Factual-proud headlines;
// the display face takes its ceremony weight (500) here.
const DONE_HEADLINES = [
  ["Heavy,", "handled."],
  ["The bar", "moved."],
  ["Nothing", "wasted."],
  ["That", "counted."],
  ["Mmm.", "Felt that."],
  ["Gonna feel", "that tomorrow."],
];
// Each type is a pool, picked at random per done-screen so the same "next"
// reads fresh across a block. One charged line paired with one clean/
// specific one per pool.
const NEXT_DAY_MSG = {
  strength: [
    "Strength session next. Come strong.",
    "Strength next. The good kind of heavy.",
    "Strength next. Ready for the squeeze.",
    "Strength next. Grip it and mean it.",
  ],
  zone2: [
    "Zone 2 tomorrow. 60 min, conversational pace.",
    "Zone 2 tomorrow. This is how you learn to last.",
  ],
  cardio: [
    "Moderate cardio tomorrow. 35 min at ~75%.",
    "Cardio tomorrow. Half an hour. Get sweaty.",
  ],
  hiit: [
    "HIIT tomorrow. 8–10 rounds, all out.",
    "HIIT tomorrow. Short, brutal, obscenely satisfying. Over before you hate it.",
  ],
  rest: [
    "Rest day tomorrow. Feed it, sleep on it, come back hungry.",
    "Rest day tomorrow. Do gloriously little.",
  ],
};

export function DoneScreen({session,profileName,workingWeights,sessionStartWeights={},userWeek=WEEK,onHome,deloadCompleted=false,deloadLine=null,returnGapDays=null,record=null,history=[]}){
  // `base` = what the user lifted at SESSION START (snapshotted at
  // readiness). Falls back to the current working weight if no snapshot.
  // A main lift with no counted set in the record was not trained today.
  const nudges = session.blocks.filter(b=>b.type==="main").map(b=>{
    const current = workingWeights[b.ex.name] ?? b.ex.weight;
    const base    = sessionStartWeights[b.ex.name] ?? current;
    const trained = !record || (record.blocks || []).some(rb => (rb.exercises || []).some(e => e.name === b.ex.name && (e.sets || []).some(isCountedSet)));
    return { ex:b.ex.name, base, current, changed: trained && current !== base, trained };
  });
  const summaryLine = sessionSummaryLine(record);
  // A main lift's new best: today's top set beats every earlier one
  // (liftBests over the history before today's record).
  const newBests = useMemo(() => newBestsIn(history, record), [record, history]);

  // Pick a random headline pair, stable for this render
  const [hi] = useState(()=>DONE_HEADLINES[Math.floor(Math.random()*DONE_HEADLINES.length)]);

  // Derive what's next
  const todayIdx= mondayIndex(new Date());
  const nextIdx = (todayIdx+1) % 7;
  const nextType= userWeek[nextIdx]?.type ?? "rest";
  const [nextMsg] = useState(() => {
    const pool = NEXT_DAY_MSG[nextType] ?? [""];
    return pool[Math.floor(Math.random() * pool.length)];
  });

  // Sync status for confirmation line
  const [syncState, setSyncState] = useState(SyncStatus.get());
  useEffect(() => SyncStatus.subscribe(setSyncState), []);

  return (
    <div style={{maxWidth:430,margin:"0 auto",padding:"72px 24px 48px",position:"relative",overflow:"clip"}}>
      <Fade d={0}>
        <div style={{fontSize:13,color:T.ink2,marginBottom:12}}>
          {profileName} · {session.name}
        </div>
        {/* The display face takes nouns only; the headline is a sentence, so
            it speaks in the text face at its heaviest. */}
        <h1 style={{fontFamily:T.text,fontWeight:600,fontSize:38,lineHeight:1.08,letterSpacing:"-0.02em",color:T.ink,marginBottom:14}}>
          {hi[0]}<br/>{hi[1]}
        </h1>
        {summaryLine && (
          <div style={{fontSize:15,color:T.ink,marginBottom:10}}><MonoNums>{summaryLine}</MonoNums></div>
        )}
        <p style={{fontSize:14,color:T.ink2,marginBottom:30,lineHeight:1.6}}>{nextMsg}</p>
      </Fade>
      {nudges.length > 0 && (
        <Fade d={80}>
          <div style={{fontSize:13,color:T.ink2,paddingBottom:8,borderBottom:`1px solid ${T.rule}`}}>Main lifts</div>
        </Fade>
      )}
      {nudges.map((n,i)=>(
        <Fade key={i} d={120+i*60}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,padding:"13px 0",borderBottom:`1px solid ${T.ruleFaint}`}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:14,color:T.ink,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{n.ex}</div>
              <div style={{fontSize:12,color:T.ink2,marginTop:3}}>
                {!n.trained?"Not trained today":n.changed?"Next time, heavier.":"Hold — grind it smooth."}
              </div>
              {newBests[n.ex] && (
                <Fade>
                  <div style={{fontSize:12,color:T.ink2,marginTop:3}}>Best: <BestSet best={newBests[n.ex]}/> · today</div>
                </Fade>
              )}
            </div>
            <div style={{fontFamily:T.measured,fontSize:18,flexShrink:0,color:T.ink}}>
              {n.base}{n.changed&&<span style={{color:n.current>n.base?T.progress:T.under}}> <Glyph name="arrowRight" size={11} color={n.current>n.base?T.progress:T.under}/> {n.current}</span>}<span style={{fontSize:12,color:T.ink3}}> kg</span>
            </div>
          </div>
        </Fade>
      ))}
      {/* One-line acknowledgement when this session crossed the
          auto-completion threshold for an active deload. */}
      {deloadCompleted && (
        <Fade d={240}>
          <div style={{marginTop:24,textAlign:"center",fontSize:14,color:T.ink2}}>
            {deloadLine ?? "Deload complete. Welcome back."}
          </div>
        </Fade>
      )}
      {/* "Back at it" — first strength session after >7 days away. Coming
          back IS the win, no apology owed. */}
      {!deloadCompleted && returnGapDays != null && (
        <Fade d={240}>
          <div style={{marginTop:24,textAlign:"center",fontSize:14,color:T.ink2}}>
            Back at it — first one in <span style={{fontFamily:T.measured}}>{returnGapDays}</span> days. Coming back is what counts.
          </div>
        </Fade>
      )}
      <Fade d={260}>
        <button className="forge-press" onClick={onHome} style={{marginTop:24,width:"100%",height:56,background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:17,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong,display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>
          Home <Glyph name="arrowRight" size={13}/>
        </button>
      </Fade>

      {/* Sync confirmation line */}
      <Fade d={320}>
        <div style={{marginTop:24,textAlign:"center",fontSize:12,color:T.ink2,display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
          {syncState.state === "idle" ? (
            <>
              <span style={{display:"inline-block",width:6,height:6,borderRadius:"50%",background:T.ink2}}/>
              Synced
            </>
          ) : syncState.state === "pulling" || syncState.state === "pushing" ? (
            <>
              <span style={{display:"inline-block",width:6,height:6,borderRadius:"50%",background:T.ink3,animation:"pulse 1s ease-in-out infinite"}}/>
              Syncing…
            </>
          ) : (
            <>
              <span style={{display:"inline-block",width:6,height:6,borderRadius:"50%",background:T.under}}/>
              {syncState.state === "error" ? "Saved on this device, syncs when online"
                : syncState.state === "held" ? "Saved on this device, goes up with the next sync"
                : syncState.state === "waiting" ? "Saved, checks for updates on the next sync"
                : "Saved on this device"}
            </>
          )}
        </div>
      </Fade>
    </div>
  );
}
