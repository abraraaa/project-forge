// app/library/[slug]/page.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Per-exercise page — fully static (generateStaticParams over the whole
// catalogue, dynamicParams off). The content IS the app's own data: the
// weighted muscle contributions the volume audit computes with, the
// progression category the engine steps by, and the swap alternatives the
// session screen offers. Rendered from lib/library.js so page and app can
// never disagree.
// ─────────────────────────────────────────────────────────────────────────────

import Link from "next/link";
import { notFound } from "next/navigation";
import { LIBRARY, getExercise, exerciseDescription, muscleSlug, getMuscleBySlug } from "@/lib/library";
import { getTempo, decodeTempo, TEMPO_SOURCES } from "@/lib/exercise-tempo";
import { pageMeta } from "@/lib/site";
import { T, DISPLAY } from "@/lib/tokens";
import Glyph from "@/components/Glyph";
import { MonoNums } from "@/components/ui";
import ContentFooter from "@/components/ContentFooter";
import LibraryVideo from "@/components/LibraryVideo";

export const dynamicParams = false;

export function generateStaticParams() {
  return LIBRARY.map((e) => ({ slug: e.slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const entry = getExercise(slug);
  if (!entry) return {};
  return pageMeta({
    // "muscles worked" is the phrase people actually type, and the longest
    // exercise name plus the "| Heatwayve" template has to stay under 70.
    title: `${entry.name} — muscles worked`,
    description: exerciseDescription(entry),
    path: `/library/${entry.slug}`,
  });
}

const LINK = { color: T.ink, textDecoration: "underline", textUnderlineOffset: 3 };

function MuscleRef({ name, lead = false }) {
  const label = name.toLowerCase();
  const slug = muscleSlug(name);
  const style = { ...LINK, fontWeight: lead ? 500 : 400 };
  if (!getMuscleBySlug(slug)) {
    return lead ? <span style={{ color: T.ink, fontWeight: 500 }}>{label}</span> : label;
  }
  return <Link href={`/anatomy/${slug}`} style={style}>{label}</Link>;
}

// Contribution bar — weight is 0..1 of a full set's volume.
function MuscleBar({ muscle, weight, primary = false }) {
  // Contribution is a magnitude → it rides the thermal ramp: a full set's
  // worth of stimulus runs hot, fractional contributions cool. Height and
  // the printed number carry the value too (redundancy law).
  const heat = weight >= 0.95 ? T.heat[3] : weight >= 0.5 ? T.heat[2] : weight >= 0.25 ? T.heat[1] : T.heat[0];
  const slug = muscleSlug(muscle);
  const href = getMuscleBySlug(slug) ? `/anatomy/${slug}` : null;
  const nameStyle = {
    fontSize: 13,
    fontWeight: primary ? 500 : 400,
    color: primary ? T.ink : T.ink2,
    textDecoration: href ? "underline" : "none",
    // A quiet hairline: the bars are a list of links, not prose.
    textDecorationColor: T.rule,
    textDecorationThickness: "1px",
    textUnderlineOffset: 3,
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "130px 1fr 44px", alignItems: "center", gap: 12, minHeight: 45, borderBottom: `1px solid ${T.ruleFaint}` }}>
      {href
        ? <Link href={href} style={{ ...nameStyle, alignSelf: "stretch", display: "flex", alignItems: "center" }}>{muscle}</Link>
        : <span style={nameStyle}>{muscle}</span>}
      <span style={{ height: primary ? 8 : 6, background: T.well, overflow: "hidden", display: "block" }} aria-hidden="true">
        <span style={{ display: "block", height: "100%", width: `${weight * 100}%`, background: heat }} />
      </span>
      <span style={{ fontSize: 12, color: T.ink2, fontFamily: T.measured, textAlign: "right" }}>
        {weight.toFixed(weight === 1 ? 0 : 2).replace(/^0/, "")}
      </span>
    </div>
  );
}

// Tempo prescription — data from lib/exercise-tempo.js (externally sourced,
// reviewed, honestly labelled). Isometric holds have tempo:null and render
// the hold guidance instead of fake digits.
function TempoSection({ name }) {
  const t = getTempo(name);
  if (!t) return null;
  const segments = t.tempo ? decodeTempo(t.tempo) : null;
  return (
    <section style={{ marginTop: 36 }}>
      <h2 style={{ fontSize: 13, fontWeight: 400, color: T.ink2, margin: "0 0 10px" }}>
        Tempo
      </h2>
      {segments ? (
        <div style={{ display: "flex", gap: 18, alignItems: "baseline" }}>
          {segments.map((seg, i) => (
            <div key={i}>
              <span style={{ fontFamily: T.measured, fontSize: 32, fontWeight: 300, letterSpacing: "-0.03em", color: seg.n === "X" ? T.heat[3] : T.ink }}>{seg.n}</span>
              <span style={{ display: "block", fontSize: 11, color: T.ink2, marginTop: 2 }}>{seg.label}</span>
            </div>
          ))}
        </div>
      ) : (
        <p style={{ fontSize: 15, color: T.ink, margin: 0 }}>
          Hold, don&rsquo;t count reps.
        </p>
      )}
      <p style={{ fontSize: 13, color: T.ink2, marginTop: 12, lineHeight: 1.6 }}>{t.principle}</p>
      {t.note && <p style={{ fontSize: 13, color: T.ink2, marginTop: 8, lineHeight: 1.6 }}>{t.note}</p>}
      {/* The evidence, in full and reachable. This used to print the first
          sentence of each citation — authors only, no title, no journal, no
          year, and no way to check it. A claim you can't follow is decoration;
          the whole reason this repo is public is that the science can be
          checked, and the same holds for the pages built from it. */}
      <div style={{ marginTop: 12 }}>
        <p style={{ fontSize: 12, color: T.ink2, lineHeight: 1.6, margin: 0 }}>
          {t.evidence === "derived"
            ? "Tempo chosen for control. Rep speed makes little difference to growth or strength."
            : t.evidence === "none"
            ? "Holds are set by time and bracing, not rep tempo."
            : "Measured directly for this movement."}
        </p>
        <ul style={{ listStyle: "none", padding: 0, margin: "6px 0 0" }}>
          {t.sources.map((s) => {
            const src = TEMPO_SOURCES[s];
            if (!src) return null;
            return (
              <li key={s} style={{ fontSize: 12, color: T.ink2, lineHeight: 1.6, marginTop: 5 }}>
                {src.url ? (
                  <a href={src.url} target="_blank" rel="noopener noreferrer"
                    style={{ color: T.ink2, textDecoration: "underline", textUnderlineOffset: "2px", textDecorationColor: T.rule }}>
                    {src.cite} <Glyph name="arrowUpRight" size={10} color={T.ink3}/>
                  </a>
                ) : src.cite}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

export default async function ExercisePage({ params }) {
  const { slug } = await params;
  const entry = getExercise(slug);
  if (!entry) notFound();

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Exercise Library", item: "https://heatwayve.app/library" },
      { "@type": "ListItem", position: 2, name: entry.name, item: `https://heatwayve.app/library/${entry.slug}` },
    ],
  };

  // The page's own entity, not just its position in a breadcrumb. Retrieval
  // systems read the page as prose; this states the same facts as data, so
  // "what muscles does a hip thrust actually train" can be answered from the
  // structure rather than inferred from the paragraph. Only claims what the
  // page genuinely holds: the muscles, the category, and the tempo where the
  // dataset has one — no invented ratings or durations.
  const tempo = getTempo(entry.name);
  const exerciseLd = {
    "@context": "https://schema.org",
    "@type": "ExercisePlan",
    name: entry.name,
    url: `https://heatwayve.app/library/${entry.slug}`,
    description: exerciseDescription(entry),
    exerciseType: entry.categoryLabel,
    isPartOf: { "@type": "WebPage", "@id": "https://heatwayve.app/library" },
    // Primary first, then every secondary — the same weighted set the volume
    // audit computes with, named plainly.
    about: [entry.primary, ...entry.secondary.map((s) => s.muscle)]
      .map((m) => ({ "@type": "Thing", name: m })),
    ...(tempo?.tempo ? { additionalProperty: {
      "@type": "PropertyValue", name: "Tempo", value: tempo.tempo,
      description: tempo.note || undefined,
    } } : {}),
    // The sources as data, not just as links in the prose. ExercisePlan is a
    // CreativeWork, so `citation` is the correct property — it lets a
    // retrieval system see that the claim on this page is sourced, and to
    // what, without parsing the footnote.
    // A source with no URL (the isometric placeholder) is a stated
    // principle, not a paper: it stays in the prose, out of the data.
    ...(tempo?.sources?.some((s) => TEMPO_SOURCES[s]?.url) ? {
      citation: tempo.sources.map((s) => TEMPO_SOURCES[s]).filter((src) => src && src.url).map((src) => ({
        "@type": "ScholarlyArticle",
        name: src.cite,
        ...(src.url ? { url: src.url } : {}),
      })),
    } : {}),
  };

  return (
    <div style={{ minHeight: "100vh", padding: "max(52px, calc(env(safe-area-inset-top, 0px) + 12px)) 24px 64px", maxWidth: 640, margin: "0 auto" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(exerciseLd) }} />

      <Link href="/library" style={{ fontSize: 13, color: T.ink2, fontFamily: T.text, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5, padding: "14px 0", margin: "-14px 0" }}>
        <Glyph name="arrowLeft" size={12} color={T.ink3}/> The library
      </Link>

      <div style={{ marginTop: 32 }}>
        <div style={{ fontSize: 13, color: T.ink2, marginBottom: 8 }}>
          {entry.categoryLabel}
        </div>
        <h1 style={{ ...DISPLAY, fontSize: 38, color: T.ink, margin: 0 }}>{entry.name}</h1>
        <p style={{ fontSize: 15, color: T.ink2, marginTop: 12, lineHeight: 1.6 }}>
          Trains <MuscleRef name={entry.primary} lead /> first
          {entry.secondary.length > 0
            ? <>, with real work landing on {entry.secondary.slice(0, 3).map((s, i) => (
                <span key={s.muscle}>{i > 0 ? ", " : ""}<MuscleRef name={s.muscle} /></span>
              ))}{entry.secondary.length > 3 ? " and more" : ""}.</>
            : " — focused, direct, nothing hidden in the movement."}
        </p>
      </div>

      <section style={{ marginTop: 36 }}>
        <h2 style={{ fontSize: 13, fontWeight: 400, color: T.ink2, margin: "0 0 6px" }}>
          Muscle contribution per set
        </h2>
        <MuscleBar muscle={entry.primary} weight={1} primary />
        {entry.secondary.map((s) => (
          <MuscleBar key={s.muscle} muscle={s.muscle} weight={s.weight} />
        ))}
        <p style={{ fontSize: 13, color: T.ink2, marginTop: 12, lineHeight: 1.6 }}>
          These are the weights Heatwayve&rsquo;s volume audit actually computes with — deliberately
          conservative, so compounds don&rsquo;t masquerade as full coverage. A <span style={{ fontFamily: T.measured }}>0.5</span> means a set
          counts as half a set for that muscle. Isolation adds direct sets where compounds credit only a share.
          How many of those sets a week each muscle wants is on the{" "}
          <Link href="/volume-landmarks" style={LINK}>volume landmarks</Link>.
        </p>
      </section>

      {/* After the muscles, before the tempo: "what it trains" leads into
          "watch it done". Client component so the YouTube iframe exists only
          after a tap — the page stays static and third-party-free. */}
      {entry.vid && (
        <section style={{ marginTop: 36 }}>
          <LibraryVideo vid={entry.vid} name={entry.name} />
        </section>
      )}

      <TempoSection name={entry.name} />

      <section style={{ marginTop: 36 }}>
        <h2 style={{ fontSize: 13, fontWeight: 400, color: T.ink2, margin: "0 0 6px" }}>
          How Heatwayve progresses it
        </h2>
        <p style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, margin: 0 }}><MonoNums>{entry.progression}</MonoNums></p>
        <p style={{ fontSize: 13, color: T.ink2, marginTop: 12, lineHeight: 1.6 }}>
          Why the weight waits for reps in reserve, and not for failure:{" "}
          <Link href="/progressive-overload" style={LINK}>progressive overload</Link>.
        </p>
      </section>

      {entry.swaps.length > 0 && (
        <section style={{ marginTop: 36 }}>
          <h2 style={{ fontSize: 13, fontWeight: 400, color: T.ink2, margin: "0 0 6px" }}>
            Swap it for
          </h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {entry.swaps.map((s) => (
              <li key={s.name} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, borderBottom: `1px solid ${T.ruleFaint}` }}>
                {s.slug ? (
                  <Link href={`/library/${s.slug}`} style={{ display: "block", flex: 1, padding: "13px 0", fontSize: 15, fontWeight: 400, color: T.ink, fontFamily: T.text, textDecoration: "none" }}>
                    {s.name}
                  </Link>
                ) : (
                  <span style={{ flex: 1, padding: "11px 0", fontSize: 15, fontWeight: 400, color: T.ink, fontFamily: T.text }}>{s.name}</span>
                )}
                <span style={{ fontSize: 12, color: T.ink2, fontFamily: T.text, flexShrink: 0 }}>{s.equipment}</span>
              </li>
            ))}
          </ul>
          <p style={{ fontSize: 13, color: T.ink2, marginTop: 12, lineHeight: 1.6 }}>
            Same movement pattern, same progression continuity — these are the alternatives the
            app offers mid-session when a rack is taken or equipment isn&rsquo;t there.
          </p>
        </section>
      )}

      <p style={{ marginTop: 48, fontSize: 13, color: T.ink2, fontFamily: T.text, lineHeight: 1.6 }}>
        Knowing the numbers is one thing; hitting them for fifty weeks is another.{" "}
        <Link href="/" style={{ color: T.ink, textDecoration: "underline", textUnderlineOffset: 3 }}>Open Heatwayve</Link> — it
        prescribes the weight, holds you to the tempo, and runs this arithmetic on
        every set you log so the week actually adds up.
      </p>
      <ContentFooter />
    </div>
  );
}
