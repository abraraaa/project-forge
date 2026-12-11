// app/volume-landmarks/band-figure.jsx
// The three numbers as one picture: a muscle's week of sets on a rail, the
// productive window (MEV to MAV) in eucalyptus (muscle credit), MAV to MRV in
// stripes of it (still counts, buys less), under MEV in steel, past
// MRV hatched. Static and server-rendered; the values come from the same
// table the audit uses, so the figure can't drift from it.
import { VOLUME_TARGETS } from "@/lib/volume-audit";
import { T, HATCH } from "@/lib/tokens";

export default function BandFigure({ muscle = "Chest" }) {
  const t = VOLUME_TARGETS[muscle];
  if (!t) return null;
  const max = Math.ceil(t.mrv * 1.3);
  const pct = (n) => `${((n / max) * 100).toFixed(2)}%`;
  const tick = (label, n) => (
    <div key={label} style={{ position: "absolute", left: pct(n), top: 0, bottom: 0, transform: "translateX(-0.5px)" }}>
      <div style={{ position: "absolute", top: 22, height: 26, width: 1, background: T.ink, opacity: 0.45 }} />
      <div style={{ position: "absolute", top: 0, transform: "translateX(-50%)", fontSize: 12, color: T.ink, whiteSpace: "nowrap" }}>{label}</div>
      <div style={{ position: "absolute", top: 52, transform: "translateX(-50%)", fontFamily: T.measured, fontSize: 12, color: T.ink2 }}>{n}</div>
    </div>
  );
  return (
    <figure style={{ margin: "32px 0 0" }}
      aria-label={`${muscle}: MEV ${t.mev}, MAV ${t.mav}, MRV ${t.mrv} weighted sets per week`}>
      <div aria-hidden="true" style={{ position: "relative", height: 72 }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 28, height: 14, background: T.well }} />
        <div style={{ position: "absolute", left: 0, width: pct(t.mev), top: 28, height: 14, background: T.under }} />
        <div style={{ position: "absolute", left: pct(t.mev), width: `calc(${pct(t.mav)} - ${pct(t.mev)})`, top: 28, height: 14, background: T.tint[3] }} />
        <div style={{ position: "absolute", left: pct(t.mav), width: `calc(${pct(t.mrv)} - ${pct(t.mav)})`, top: 28, height: 14, background: `repeating-linear-gradient(90deg, ${T.tint[3]} 0 2px, transparent 2px 4px)` }} />
        <div style={{ position: "absolute", left: pct(t.mrv), right: 0, top: 28, height: 14, backgroundColor: T.heatOver, backgroundImage: HATCH.auto, opacity: 0.6 }} />
        {tick("MEV", t.mev)}{tick("MAV", t.mav)}{tick("MRV", t.mrv)}
      </div>
      <figcaption style={{ marginTop: 6, fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>
        {muscle}, weighted sets per week. Under MEV still builds, just more slowly. Past MRV mostly buys fatigue.
      </figcaption>
    </figure>
  );
}
