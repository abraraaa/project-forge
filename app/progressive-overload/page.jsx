// app/progressive-overload/page.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Effort, not failure: why adding to repeatable work beats emptying sets, and
// how the engine reads effort. Same shape and discipline as /volume-landmarks.
// The words live in lib/overload-copy.js so /llms-full.txt prints the same
// page; its volume numbers come from VOLUME_TARGETS.
// ─────────────────────────────────────────────────────────────────────────────

import Link from "next/link";
import {
  OVERLOAD_TITLE, OVERLOAD_DESCRIPTION, OVERLOAD_SOCIAL_TITLE, OVERLOAD_SOCIAL_DESCRIPTION,
  OVERLOAD_EYEBROW, OVERLOAD_AUTHOR, OVERLOAD_H1, OVERLOAD_INTRO, OVERLOAD_SECTIONS, OVERLOAD_TABLE,
  OVERLOAD_FAQS, OVERLOAD_SOURCES, OVERLOAD_CLOSING, OVERLOAD_PUBLISHED, linkParts,
} from "@/lib/overload-copy";
import {
  canonicalUrl, pageMeta, faqPageJsonLd, overloadArticleJsonLd, reviewedLabel, OVERLOAD_MODIFIED,
} from "@/lib/site";
import { T, DISPLAY, READ } from "@/lib/tokens";
import Glyph from "@/components/Glyph";
import ContentFooter from "@/components/ContentFooter";

const PATH = "/progressive-overload";
const URL = canonicalUrl(PATH);

export const metadata = pageMeta({
  title: OVERLOAD_TITLE,
  description: OVERLOAD_DESCRIPTION,
  socialTitle: OVERLOAD_SOCIAL_TITLE,
  socialDescription: OVERLOAD_SOCIAL_DESCRIPTION,
  path: PATH,
  type: "article",
  published: OVERLOAD_PUBLISHED,
  modified: OVERLOAD_MODIFIED ?? undefined,
});

const LINK = { color: T.ink, textDecoration: "underline", textUnderlineOffset: 3 };
const H2 = { fontSize: 13, fontWeight: 400, color: T.ink2, margin: "0 0 12px", paddingBottom: 6, borderBottom: `1px solid ${T.rule}` };
const P = { fontSize: READ, color: T.ink2, lineHeight: 1.65, margin: "0 0 12px" };
const CELL = { padding: "9px 12px 9px 0", verticalAlign: "top", borderBottom: `1px solid ${T.ruleFaint}`, lineHeight: 1.5 };

/** @param {{ text: string }} props */
function Rich({ text }) {
  return linkParts(text).map((part, i) =>
    "href" in part
      ? <Link key={i} href={part.href} style={LINK}>{part.text}</Link>
      : <span key={i}>{part.text}</span>);
}

function ComparisonTable() {
  return (
    <div style={{ overflowX: "auto", marginBottom: 12 }}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 14 }}>
        <thead>
          <tr>
            <th style={{ ...CELL, textAlign: "left", color: T.ink2, fontWeight: 400, fontSize: 12, borderBottom: `1px solid ${T.rule}` }}></th>
            {OVERLOAD_TABLE.columns.map((c) => (
              <th key={c} scope="col" style={{ ...CELL, textAlign: "left", color: T.ink, fontWeight: 500, fontSize: 13, borderBottom: `1px solid ${T.rule}` }}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {OVERLOAD_TABLE.rows.map(([label, a, b]) => (
            <tr key={label}>
              <th scope="row" style={{ ...CELL, textAlign: "left", color: T.ink, fontWeight: 400, fontSize: 13 }}>{label}</th>
              <td style={{ ...CELL, color: T.ink2 }}>{a}</td>
              <td style={{ ...CELL, color: T.ink2 }}>{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ProgressiveOverloadPage() {
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Heatwayve", item: "https://heatwayve.app/" },
      { "@type": "ListItem", position: 2, name: "Progressive overload", item: URL },
    ],
  };
  const articleLd = overloadArticleJsonLd({
    headline: OVERLOAD_TITLE,
    description: OVERLOAD_DESCRIPTION,
    url: URL,
    published: OVERLOAD_PUBLISHED,
    modified: OVERLOAD_MODIFIED,
    author: OVERLOAD_AUTHOR,
    citations: OVERLOAD_SOURCES,
  });
  const faqLd = faqPageJsonLd(URL, OVERLOAD_FAQS);

  return (
    <div style={{ padding: "52px 24px 64px", maxWidth: 640, margin: "0 auto" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(articleLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }} />

      <Link href="/" style={{ fontSize: 13, color: T.ink2, fontFamily: T.text, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5, padding: "14px 0", margin: "-14px 0" }}>
        <Glyph name="arrowLeft" size={12} color={T.ink3} /> Heatwayve
      </Link>

      <div style={{ marginTop: 32 }}>
        <div style={{ fontSize: 13, color: T.ink2, marginBottom: 8 }}>
          {OVERLOAD_EYEBROW} · {OVERLOAD_AUTHOR}{OVERLOAD_MODIFIED ? ` · Last reviewed ${reviewedLabel(OVERLOAD_MODIFIED)}` : ""}
        </div>
        <h1 style={{ ...DISPLAY, fontSize: 38, color: T.ink, margin: 0 }}>{OVERLOAD_H1}</h1>
        {OVERLOAD_INTRO.map((p, i) => (
          <p key={i} style={{ fontSize: 16, color: T.ink2, marginTop: 14, marginBottom: 0, lineHeight: 1.6 }}>{p}</p>
        ))}
      </div>

      {OVERLOAD_SECTIONS.map((sec) => (
        <section key={sec.id} id={sec.id} style={{ marginTop: 36 }}>
          <h2 style={H2}>{sec.heading}</h2>
          {sec.blocks.map((b, i) => {
            if (typeof b === "string") return <p key={i} style={P}><Rich text={b} /></p>;
            if ("table" in b) return <ComparisonTable key={i} />;
            return (
              <div key={i} style={{ margin: "4px 0 14px" }}>
                {b.lead && <p style={{ ...P, color: T.ink, margin: "0 0 6px" }}>{b.lead}</p>}
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {b.items.map((it, j) => (
                    <li key={j} style={{ fontSize: READ, color: T.ink2, lineHeight: 1.65, marginBottom: 6 }}><Rich text={it} /></li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      ))}

      <section style={{ marginTop: 36 }}>
        <h2 style={{ ...H2, margin: "0 0 14px" }}>Questions</h2>
        {OVERLOAD_FAQS.map((f) => (
          <div key={f.q} style={{ marginBottom: 22 }}>
            <h3 style={{ fontFamily: T.text, fontWeight: 500, fontSize: 17, color: T.ink, margin: "0 0 5px" }}>{f.q}</h3>
            <p style={{ fontSize: READ, color: T.ink2, lineHeight: 1.65, margin: 0 }}>{f.a}</p>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 36 }}>
        <h2 style={H2}>Where this comes from</h2>
        {OVERLOAD_SOURCES.map((src) => (
          <div key={src.cite} style={{ marginBottom: 16 }}>
            <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, margin: 0 }}>
              {src.url ? <a href={src.url} rel="noopener" style={LINK}>{src.cite}</a> : src.cite}
            </p>
            <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, margin: "5px 0 0" }}>{src.note}</p>
          </div>
        ))}
      </section>

      <p style={{ marginTop: 44, fontSize: 14, color: T.ink2, lineHeight: 1.6 }}>
        {OVERLOAD_CLOSING}{" "}
        <Link href="/" style={LINK}>Open the app</Link>.
      </p>
      <ContentFooter />
    </div>
  );
}
