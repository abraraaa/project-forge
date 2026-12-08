// app/why-one-programme/page.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Why Heatwayve keeps one programme and tunes it, rather than offering fifty.
// Same shape and discipline as /progressive-overload. The words live in
// lib/one-programme-copy.js so /llms-full.txt prints the same page.
// ─────────────────────────────────────────────────────────────────────────────

import Link from "next/link";
import {
  ONE_PROGRAMME_TITLE, ONE_PROGRAMME_DESCRIPTION, ONE_PROGRAMME_SOCIAL_TITLE, ONE_PROGRAMME_SOCIAL_DESCRIPTION,
  ONE_PROGRAMME_EYEBROW, ONE_PROGRAMME_AUTHOR, ONE_PROGRAMME_H1, ONE_PROGRAMME_INTRO, ONE_PROGRAMME_SECTIONS,
  ONE_PROGRAMME_FAQ_HEADING, ONE_PROGRAMME_FAQS, ONE_PROGRAMME_SOURCES, ONE_PROGRAMME_PROVENANCE,
  ONE_PROGRAMME_CLOSING, ONE_PROGRAMME_PUBLISHED, richParts, plainText,
} from "@/lib/one-programme-copy";
import {
  canonicalUrl, pageMeta, faqPageJsonLd, overloadArticleJsonLd, reviewedLabel, ONE_PROGRAMME_MODIFIED,
} from "@/lib/site";
import { T, DISPLAY, READ } from "@/lib/tokens";
import Glyph from "@/components/Glyph";
import ContentFooter from "@/components/ContentFooter";

const PATH = "/why-one-programme";
const URL = canonicalUrl(PATH);

export const metadata = pageMeta({
  title: ONE_PROGRAMME_TITLE,
  description: ONE_PROGRAMME_DESCRIPTION,
  socialTitle: ONE_PROGRAMME_SOCIAL_TITLE,
  socialDescription: ONE_PROGRAMME_SOCIAL_DESCRIPTION,
  path: PATH,
  type: "article",
  published: ONE_PROGRAMME_PUBLISHED,
  modified: ONE_PROGRAMME_MODIFIED ?? undefined,
});

const LINK = { color: T.ink, textDecoration: "underline", textUnderlineOffset: 3 };
const H2 = { fontSize: 13, fontWeight: 400, color: T.ink2, margin: "0 0 12px", paddingBottom: 6, borderBottom: `1px solid ${T.rule}` };
const P = { fontSize: READ, color: T.ink2, lineHeight: 1.65, margin: "0 0 12px" };

/** @param {{ text: string }} props */
function Rich({ text }) {
  return richParts(text).map((part, i) =>
    "href" in part ? <Link key={i} href={part.href} style={LINK}>{part.text}</Link>
      : "strong" in part ? <strong key={i} style={{ color: T.ink, fontWeight: 500 }}>{part.text}</strong>
      : <span key={i}>{part.text}</span>);
}

export default function WhyOneProgrammePage() {
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Heatwayve", item: "https://heatwayve.app/" },
      { "@type": "ListItem", position: 2, name: "Why one programme", item: URL },
    ],
  };
  const articleLd = overloadArticleJsonLd({
    headline: ONE_PROGRAMME_TITLE,
    description: ONE_PROGRAMME_DESCRIPTION,
    url: URL,
    published: ONE_PROGRAMME_PUBLISHED,
    modified: ONE_PROGRAMME_MODIFIED,
    author: ONE_PROGRAMME_AUTHOR,
    citations: ONE_PROGRAMME_SOURCES,
  });
  const faqLd = faqPageJsonLd(URL, ONE_PROGRAMME_FAQS.map((f) => ({ q: f.q, a: plainText(f.a) })));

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
          {ONE_PROGRAMME_EYEBROW} · {ONE_PROGRAMME_AUTHOR}{ONE_PROGRAMME_MODIFIED ? ` · Last reviewed ${reviewedLabel(ONE_PROGRAMME_MODIFIED)}` : ""}
        </div>
        <h1 style={{ ...DISPLAY, fontSize: 38, color: T.ink, margin: 0 }}>{ONE_PROGRAMME_H1}</h1>
        {ONE_PROGRAMME_INTRO.map((p, i) => (
          <p key={i} style={{ fontSize: 16, color: T.ink2, marginTop: 14, marginBottom: 0, lineHeight: 1.6 }}>{p}</p>
        ))}
      </div>

      {ONE_PROGRAMME_SECTIONS.map((sec) => (
        <section key={sec.id} id={sec.id} style={{ marginTop: 36 }}>
          <h2 style={H2}>{sec.heading}</h2>
          {sec.blocks.map((b, i) => typeof b === "string"
            ? <p key={i} style={P}><Rich text={b} /></p>
            : (
              <ul key={i} style={{ margin: "4px 0 14px", paddingLeft: 18 }}>
                {b.items.map((it, j) => (
                  <li key={j} style={{ fontSize: READ, color: T.ink2, lineHeight: 1.65, marginBottom: 6 }}><Rich text={it} /></li>
                ))}
              </ul>
            ))}
        </section>
      ))}

      <section style={{ marginTop: 36 }}>
        <h2 style={{ ...H2, margin: "0 0 14px" }}>{ONE_PROGRAMME_FAQ_HEADING}</h2>
        {ONE_PROGRAMME_FAQS.map((f) => (
          <div key={f.q} style={{ marginBottom: 22 }}>
            <h3 style={{ fontFamily: T.text, fontWeight: 500, fontSize: 17, color: T.ink, margin: "0 0 5px" }}>{f.q}</h3>
            <p style={{ fontSize: READ, color: T.ink2, lineHeight: 1.65, margin: 0 }}><Rich text={f.a} /></p>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 36 }}>
        <h2 style={H2}>Where this comes from</h2>
        {ONE_PROGRAMME_SOURCES.map((src) => (
          <div key={src.cite} style={{ marginBottom: 16 }}>
            <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, margin: 0 }}>
              <a href={src.url} rel="noopener" style={LINK}>{src.cite}</a>
              {src.also && <>{" "}Also on the <a href={src.also.url} rel="noopener" style={LINK}>{src.also.label}</a>.</>}
            </p>
            <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, margin: "5px 0 0" }}>{src.note}</p>
          </div>
        ))}
        <p style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, margin: "20px 0 0" }}><Rich text={ONE_PROGRAMME_PROVENANCE} /></p>
      </section>

      <p style={{ marginTop: 44, fontSize: 14, color: T.ink2, lineHeight: 1.6 }}>
        {ONE_PROGRAMME_CLOSING}{" "}
        <Link href="/" style={LINK}>Open the app</Link>.
      </p>
      <ContentFooter />
    </div>
  );
}
