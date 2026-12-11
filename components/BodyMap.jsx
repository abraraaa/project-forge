// components/BodyMap.jsx: front and back figure, each muscle a link to its
// page. One even tint: the map is a way in, not a chart. The pressed muscle
// deepens (forge-press) so the finger knows what it chose.
import Link from "next/link";
import { T } from "@/lib/tokens";
import { muscleSlug } from "@/lib/library";
import { BODY, FRONT, BACK } from "@/lib/body-figure";

function Figure({ body, map, x0, label }) {
  return (
    <figure style={{ margin: 0, flex: 1, minWidth: 0 }}>
      <svg viewBox={`${x0 + 10} 0 120 300`} style={{ width: "100%", height: "auto", display: "block" }} role="group" aria-label={label}>
        <path d={body} fill="var(--well)"/>
        {Object.entries(map).map(([m, paths]) => (
          <Link key={m} href={`/anatomy/${muscleSlug(m)}`} aria-label={m} className="forge-body-muscle">
            {paths.map((d, i) => <path key={i} d={d}/>)}
          </Link>
        ))}
      </svg>
      <figcaption style={{ textAlign: "center", fontSize: 12, color: T.ink2, marginTop: 6 }}>{label}</figcaption>
    </figure>
  );
}

export default function BodyMap() {
  return (
    <div style={{ display: "flex", gap: 20, margin: "30px 8px 0" }}>
      <Figure body={BODY.front} map={FRONT} x0={0} label="Front"/>
      <Figure body={BODY.back} map={BACK} x0={140} label="Back"/>
    </div>
  );
}
