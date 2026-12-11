// components/LiftCharts.jsx — the e1RM line chart and the ink sparkline.
// Presentational only: each takes a series and knows nothing about whose
// it is. Moved from PerformanceLab so another read-only view can draw the
// same marks; the Lab imports them from here.

import { useId } from "react";
import { T } from "@/lib/tokens";
import { isoDayMonth } from "@/lib/dates";

// ─── Ink sparkline — §13.1's data mark: 1.5px ink, no fill, no axes ──────────
// Estimates are shown to the half kilo: Epley gives no tenth worth printing.
const half = (n) => Math.round(n * 2) / 2;

// Given a `delay`, it draws in as its list arrives (.hw-spark), the delay
// staggering a list's rows. Without one it is still: the Lab keeps its own
// one-beat arrival (lib/lab-arrival).
export function InkSpark({ values, width = 44, height = 12, stroke = 1.5, color = "var(--ink-2)", dot = false, delay = undefined }) {
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return <span style={{width}} aria-hidden="true"/>;
  const max = Math.max(...v), min = Math.min(...v);
  const range = max - min || 1;
  const d = v.map((x, i) =>
    `${i===0?"M":"L"} ${(i * (width / (v.length - 1))).toFixed(1)} ${(height - 2 - (height - 4) * ((x - min) / range)).toFixed(1)}`
  ).join(" ");
  const lastY = height - 2 - (height - 4) * ((v[v.length - 1] - min) / range);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{overflow:"visible",flexShrink:0}} aria-hidden="true">
      <path className={delay != null ? "hw-spark" : undefined} pathLength={delay != null ? 1 : undefined} style={delay != null ? { animationDelay: `${delay}ms` } : undefined} d={d} fill="none" stroke={color} strokeWidth={stroke} strokeLinejoin="round" strokeLinecap="round"/>
      {dot && <circle cx={width} cy={lastY.toFixed(1)} r="1.9" fill={color}/>}
    </svg>
  );
}

// ─── Line chart (1RM trend) ──────────────────────────────────────────────────
// Hand-rolled SVG. The stroke is the progress hue, deepening along its own
// length; it draws in, then its points land. Points are progress too — only
// a cooked session (an effort fact) prints in heat. The gradient spans the
// plot in user space: on the default bounding box a perfectly level series
// (zero-height box) drew no line at all.
// baseIso: the date the printed gain counts from. The first point on or
// after it is the base, so a caller showing a windowed gain elsewhere can
// make the chart agree with it; the header names the window either way.
// `best`: the latest point is a fresh 12-month best. Once the line has drawn,
// that point gives one out-breath ring (.hw-best-breath): noticed, not cheered.
export function LineChart({ series, baseIso = null, best = false }) {
  // Gradient ids are per instance: the trainer view draws several charts at once.
  const uid = useId();
  const trendId = `hwTrend${uid}`, areaId = `hwArea${uid}`;
  const W = 320, H = 108, PAD_X = 12, PAD_Y = 18;
  if (!series || series.length === 0) {
    return <div style={{padding:"24px 0", fontSize:13, color:T.ink2, textAlign:"center"}}>Nothing to chart yet</div>;
  }
  // Single data point: show the number, no line.
  if (series.length === 1) {
    const p = series[0];
    return (
      <div style={{textAlign:"center", padding:"18px 0"}}>
        <div style={{fontFamily:T.measured, fontSize:48, fontWeight:300, letterSpacing:"-0.04em", color:T.ink, lineHeight:1}}>{half(p.est1RM)}<span style={{fontSize:18, color:T.ink2, marginLeft:4}}>kg</span></div>
        <div style={{fontSize:12, color:T.ink2, marginTop:8}}>{isoDayMonth(p.date)} · top set <span style={{fontFamily:T.measured}}>{p.topSet.weight}</span> kg × <span style={{fontFamily:T.measured}}>{p.topSet.reps}</span></div>
        <div style={{fontSize:12, color:T.ink2, marginTop:6}}>Log another session to see the trend</div>
      </div>
    );
  }

  const values = series.map(p => p.est1RM);
  const minV = Math.min(...values), maxV = Math.max(...values);
  const rangeV = maxV - minV || 1;
  const yMin = minV - rangeV * 0.2;
  const yMax = maxV + rangeV * 0.2;

  const xAt = (i) => PAD_X + (W - 2*PAD_X) * (i / (series.length - 1));
  const yAt = (v) => PAD_Y + (H - 2*PAD_Y) * (1 - (v - yMin) / (yMax - yMin));

  const pathD = series.map((p, i) => `${i===0 ? "M" : "L"} ${xAt(i)} ${yAt(p.est1RM)}`).join(" ");
  const areaD = `${pathD} L ${xAt(series.length-1)} ${H-PAD_Y} L ${xAt(0)} ${H-PAD_Y} Z`;

  const latest  = series[series.length-1];
  const first   = series[0];
  const base    = (baseIso && series.find((p) => p.date >= baseIso)) || first;
  const delta   = half(latest.est1RM - base.est1RM);
  const pctDelta= base.est1RM > 0 ? (delta / base.est1RM) * 100 : 0;

  return (
    <div>
      <div style={{display:"flex", alignItems:"baseline", justifyContent:"space-between", marginBottom:10}}>
        <div>
          <span style={{fontFamily:T.measured, fontSize:30, fontWeight:300, letterSpacing:"-0.03em", color:T.ink}}>{half(latest.est1RM)}</span>
          <span style={{fontSize:13, color:T.ink2, marginLeft:4}}>kg</span>
        </div>
        <div style={{fontFamily:T.measured, fontSize:12, color:T.ink2}}>
          {delta >= 0 ? "+" : ""}{delta.toFixed(1)} kg · {pctDelta >= 0 ? "+" : ""}{pctDelta.toFixed(1)}%
          <span style={{fontFamily:T.text, marginLeft:6}}>since {isoDayMonth(base.date)}</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%", height:"auto", display:"block"}}>
        <defs>
          <linearGradient id={trendId} gradientUnits="userSpaceOnUse" x1={PAD_X} y1="0" x2={W - PAD_X} y2="0">
            <stop offset="0" stopColor="var(--progress-1)"/>
            <stop offset="1" stopColor="var(--progress)"/>
          </linearGradient>
          <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--progress)" stopOpacity="0.12"/>
            <stop offset="1" stopColor="var(--progress)" stopOpacity="0"/>
          </linearGradient>
        </defs>
        <path className="hw-wash" d={areaD} fill={`url(#${areaId})`} />
        <path className="hw-draw" pathLength={1} d={pathD} stroke={`url(#${trendId})`} strokeWidth="1.8" fill="none" strokeLinejoin="round" strokeLinecap="round"/>
        {series.map((p, i) => (
          <circle key={i} className="hw-pop" style={{animationDelay:`${150 + Math.round(950 * i / (series.length - 1))}ms`}}
            cx={xAt(i)} cy={yAt(p.est1RM)} r={i === series.length-1 ? 4 : 2.6}
            fill={p.cooked ? "var(--heat-4)" : "var(--progress)"}
            stroke="var(--ground)" strokeWidth="1.4"/>
        ))}
        {best && (
          <circle className="hw-best-breath" data-best-breath="" aria-hidden="true"
            cx={xAt(series.length - 1)} cy={yAt(latest.est1RM)} r={4}
            fill="none" stroke="var(--progress)" strokeWidth="1.2"/>
        )}
      </svg>
      <div style={{display:"flex", justifyContent:"space-between", marginTop:6, fontFamily:T.measured, fontSize:10, color:T.ink3}}>
        <span>{isoDayMonth(first.date)}</span>
        <span>{isoDayMonth(latest.date)}</span>
      </div>
    </div>
  );
}
