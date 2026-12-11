// app/library/page.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Public exercise library index — the organic-SEO surface (SEO pass item 4).
// Fully static server component: every exercise Forge tracks, grouped by the
// muscle it primarily trains, linking to a per-exercise page rendered from
// the same anatomy data the app's volume audit runs on.
// ─────────────────────────────────────────────────────────────────────────────

import Link from "next/link";
import { libraryByMuscle, LIBRARY } from "@/lib/library";
import { pageMeta } from "@/lib/site";
import { T } from "@/lib/tokens";
import Glyph from "@/components/Glyph";
import ContentFooter from "@/components/ContentFooter";
import LibraryMasthead from "./masthead";

export const metadata = pageMeta({
  title: "Exercise Library",
  description:
    `${LIBRARY.length} exercises with honest per-muscle volume weights — what each movement actually trains, how Heatwayve progresses it, and what to swap it for.`,
  path: "/library",
});

// How much of a set the movement credits in total, drawn: the primary
// muscle's whole set in full eucalyptus, each secondary share after it in
// striped eucalyptus. Wide = a compound that feeds many muscles; short = isolation.
const CREDIT_MAX = 3;
function CreditBar({ entry }) {
  const W = 64;
  const px = (w) => (Math.min(w, CREDIT_MAX) / CREDIT_MAX) * W;
  const sec = entry.secondary.reduce((n, s) => n + s.weight, 0);
  return (
    <span role="img" aria-label={`Credits ${entry.totalCredit} sets across ${1 + entry.secondary.length} muscles`}
      style={{ display: "inline-flex", alignItems: "center", gap: 1, width: W, flexShrink: 0, alignSelf: "center" }}>
      <span style={{ width: px(1), height: 6, background: T.tint[3] }} />
      {/* Secondary: full-strength eucalyptus in fine stripes, so it reads lighter
          than the primary yet each mark keeps 3:1 on the ground. */}
      {sec > 0 && <span style={{ width: px(sec), height: 6, background: "repeating-linear-gradient(90deg, var(--data) 0 2px, transparent 2px 4px)" }} />}
    </span>
  );
}

/** A group's anchor: "Upper Back" → "upper-back". */
function groupId(muscle) {
  return muscle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export default function LibraryIndexPage() {
  const groups = libraryByMuscle();
  return (
    <div style={{ minHeight: "100vh", padding: "max(52px, calc(env(safe-area-inset-top, 0px) + 12px)) 24px 64px", maxWidth: 640, margin: "0 auto" }}>
      <Link href="/" style={{ fontSize: 13, color: T.ink2, fontFamily: T.text, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5, padding: "14px 0", margin: "-14px 0" }}>
        <Glyph name="arrowLeft" size={12} color={T.ink3}/> Home
      </Link>

      {/* Masthead — client island so About's word rides the kicker line
          while its open panel drops in AFTER the support line (§12.2 + the
          v4-review nit: the masthead never displaces). */}
      <LibraryMasthead count={LIBRARY.length} />

      {/* Jump strip: every group one tap away, one line that scrolls
          sideways. Not sticky: no fixed/sticky layer may touch a viewport
          edge (WebKit 301756, see app/layout.jsx). */}
      <nav aria-label="Jump to a muscle" className="lib-jump"
        style={{ margin: "28px -24px 0", padding: "0 24px", borderBottom: `1px solid ${T.rule}`, overflowX: "auto", whiteSpace: "nowrap", scrollbarWidth: "none" }}>
        {groups.map(({ muscle }, i) => (
          <a key={muscle} href={`#${groupId(muscle)}`}
            style={{ display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 10px", marginLeft: i === 0 ? -10 : 0, fontSize: 14, color: T.ink2, textDecoration: "none", fontFamily: T.text }}>
            {muscle}
          </a>
        ))}
      </nav>

      {groups.map(({ muscle, exercises }) => (
        <section key={muscle} id={groupId(muscle)} style={{ marginTop: 40, scrollMarginTop: "calc(16px + env(safe-area-inset-top, 0px))" }}>
          <h2 style={{ fontSize: 13, fontWeight: 400, color: T.ink2, margin: "0 0 4px", paddingBottom: 6, borderBottom: `1px solid ${T.rule}` }}>
            {muscle} · <span style={{ fontFamily: T.measured }}>{exercises.length}</span>
          </h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {exercises.map((e) => (
              <li key={e.slug} style={{ borderBottom: `1px solid ${T.ruleFaint}` }}>
                <Link
                  href={`/library/${e.slug}`}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, padding: "13px 0", textDecoration: "none" }}
                >
                  <span style={{ fontSize: 16, fontWeight: 400, color: T.ink, fontFamily: T.text }}>
                    {e.name}
                    {e.inProgramme && <span style={{ fontSize: 12, color: T.ink2 }}> · in the programme</span>}
                  </span>
                  <CreditBar entry={e} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <p style={{ marginTop: 48, fontSize: 13, color: T.ink2, fontFamily: T.text, lineHeight: 1.6 }}>
        Reading about it is the easy part. <Link href="/" style={{ color: T.ink, textDecoration: "underline", textUnderlineOffset: 3 }}>Open Heatwayve</Link> and
        get coached on the tempo, the load and the volume — every set, every week,
        against a programme that adjusts to what you actually lifted.
      </p>
      <ContentFooter />
    </div>
  );
}
