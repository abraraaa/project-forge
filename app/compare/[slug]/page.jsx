// app/compare/[slug]/page.jsx
// Heatwayve against one other app. The words live in lib/compare/<slug>.js;
// this file only lays them out, in the same column as the content pages.

import Link from "next/link";
import { notFound } from "next/navigation";
import { COMPARISONS, getComparison, COMPARE_AUTHOR, factsLine } from "@/lib/compare";
import { linkParts } from "@/lib/overload-copy";
import { canonicalUrl, pageMeta, faqPageJsonLd, compareArticleJsonLd, compareModified, reviewedLabel } from "@/lib/site";
import { T, DISPLAY, READ } from "@/lib/tokens";
import Glyph from "@/components/Glyph";
import ContentFooter from "@/components/ContentFooter";

export const dynamicParams = false;

export function generateStaticParams() {
  return COMPARISONS.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const c = getComparison(slug);
  if (!c) return {};
  return pageMeta({
    title: c.title,
    description: c.description,
    socialTitle: c.socialTitle,
    socialDescription: c.socialDescription,
    path: `/compare/${c.slug}`,
    type: "article",
    published: c.published,
    modified: compareModified(c.slug) ?? undefined,
  });
}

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

export default async function ComparePage({ params }) {
  const { slug } = await params;
  const c = getComparison(slug);
  if (!c) notFound();

  const url = canonicalUrl(`/compare/${c.slug}`);
  const modified = compareModified(c.slug);
  const others = COMPARISONS.filter((o) => o.slug !== c.slug);

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Heatwayve", item: "https://heatwayve.app/" },
      { "@type": "ListItem", position: 2, name: c.socialTitle, item: url },
    ],
  };
  const articleLd = compareArticleJsonLd({
    headline: c.title, description: c.description, url,
    published: c.published, modified, author: COMPARE_AUTHOR,
    citations: c.sources.filter((s) => s.url).map((s) => ({ cite: s.name, url: s.url })),
  });
  const faqLd = faqPageJsonLd(url, c.faqs);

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
          {c.eyebrow} · {COMPARE_AUTHOR}{modified ? ` · Last reviewed ${reviewedLabel(modified)}` : ""}
        </div>
        <h1 style={{ ...DISPLAY, fontSize: 38, color: T.ink, margin: 0 }}>{c.h1}</h1>
        <p style={{ fontSize: 13, color: T.ink2, marginTop: 12, marginBottom: 0, lineHeight: 1.6 }}>{factsLine(c)}</p>
        {c.intro.map((p, i) => (
          <p key={i} style={{ fontSize: 16, color: T.ink2, marginTop: 14, marginBottom: 0, lineHeight: 1.6 }}><Rich text={p} /></p>
        ))}
      </div>

      <section style={{ marginTop: 36 }}>
        <h2 style={H2}>Side by side</h2>
        <div style={{ overflowX: "auto" }}>
          <table className="cmp-wide" style={{ borderCollapse: "collapse", width: "100%", fontSize: 14 }}>
            <thead>
              <tr>
                <th style={{ ...CELL, borderBottom: `1px solid ${T.rule}` }}></th>
                {["Heatwayve", c.competitor].map((h) => (
                  <th key={h} scope="col" style={{ ...CELL, textAlign: "left", color: T.ink, fontWeight: 500, fontSize: 13, borderBottom: `1px solid ${T.rule}` }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {c.table.rows.map(([label, a, b]) => (
                <tr key={label}>
                  <th scope="row" style={{ ...CELL, textAlign: "left", color: T.ink, fontWeight: 400, fontSize: 13 }}>{label}</th>
                  <td style={{ ...CELL, color: T.ink2 }}>{a}</td>
                  <td style={{ ...CELL, color: T.ink2 }}>{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Under 600px the label takes its own line, so the two products keep
              half the width each instead of a third. Same rows, CSS picks one. */}
          <table className="cmp-narrow" style={{ borderCollapse: "collapse", width: "100%", fontSize: 14, tableLayout: "fixed" }}>
            <thead>
              <tr>
                {["Heatwayve", c.competitor].map((h) => (
                  <th key={h} scope="col" style={{ ...CELL, textAlign: "left", color: T.ink, fontWeight: 500, fontSize: 13, borderBottom: `1px solid ${T.rule}` }}>{h}</th>
                ))}
              </tr>
            </thead>
            {c.table.rows.map(([label, a, b]) => (
              <tbody key={label}>
                <tr>
                  <th scope="colgroup" colSpan={2} style={{ ...CELL, borderBottom: "none", paddingBottom: 2, textAlign: "left", color: T.ink, fontWeight: 500, fontSize: 13 }}>{label}</th>
                </tr>
                <tr>
                  <td style={{ ...CELL, color: T.ink2 }}>{a}</td>
                  <td style={{ ...CELL, color: T.ink2 }}>{b}</td>
                </tr>
              </tbody>
            ))}
          </table>
        </div>
      </section>

      {c.sections.map((sec) => (
        <section key={sec.id} id={sec.id} style={{ marginTop: 36 }}>
          <h2 style={H2}>{sec.heading}</h2>
          {sec.blocks.map((b, i) => {
            if (typeof b === "string") return <p key={i} style={P}><Rich text={b} /></p>;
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
        {c.faqs.map((f) => (
          <div key={f.q} style={{ marginBottom: 22 }}>
            <h3 style={{ fontFamily: T.text, fontWeight: 500, fontSize: 17, color: T.ink, margin: "0 0 5px" }}>{f.q}</h3>
            <p style={{ fontSize: READ, color: T.ink2, lineHeight: 1.65, margin: 0 }}>{f.a}</p>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 36 }}>
        <h2 style={H2}>Where these facts come from</h2>
        {c.sources.map((s) => (
          <div key={s.name} style={{ marginBottom: 16 }}>
            <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, margin: 0 }}>
              {s.url ? <a href={s.url} rel="noopener" style={LINK}>{s.name}</a> : s.name}
            </p>
            <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, margin: "5px 0 0" }}><Rich text={s.note} /></p>
          </div>
        ))}
      </section>

      {others.length > 0 && (
        <p style={{ marginTop: 36, fontSize: 13, color: T.ink2, lineHeight: 1.6 }}>
          Also compared:{" "}
          {others.map((o, i) => (
            <span key={o.slug}>{i > 0 ? " · " : null}<Link href={`/compare/${o.slug}`} style={LINK}>{o.socialTitle}</Link></span>
          ))}
        </p>
      )}

      <p style={{ marginTop: 28, fontSize: 14, color: T.ink2, lineHeight: 1.6 }}>
        {c.closing}{" "}
        <Link href="/" style={LINK}>Open the app</Link>.
      </p>
      <ContentFooter />
    </div>
  );
}
