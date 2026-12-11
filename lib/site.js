// @ts-check
// lib/site.js
// Copy and metadata shared by the layout, the content pages, the sitemap
// and the llms routes. One description, so those surfaces can't drift.

import { VOLUME_TARGETS } from "./volume-targets.js";

export const ORIGIN = "https://heatwayve.app";

export const TAGLINE = "Train with purpose. Feel it work.";

export const DESCRIPTION =
  "Evidence-based strength training that listens to every set, keeps each muscle's weekly volume honest, and is beautiful to use.";

// Brand, the category phrase, and the tagline. 68 characters.
export const HOME_TITLE = `Heatwayve: strength training app | ${TAGLINE}`;

export const ORG_ID = `${ORIGIN}/#organization`;

// First commit of app/volume-landmarks/page.jsx (2026-08-17). Fixed.
export const VOLUME_LANDMARKS_PUBLISHED = "2026-08-17";

/**
 * A build-time revision date, or null when the build couldn't know it.
 * @param {string | undefined} value
 * @returns {string | null}
 */
export function revisedDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/**
 * The later of two dates; a null side is ignored.
 * @param {string | null} a
 * @param {string | null} b
 */
export function laterDate(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

// Last commit touching each page's files, from git at build time
// (scripts/revision-dates.mjs, passed in by next.config.mjs). Null when git
// or the history wasn't there; every surface then omits the date.
// Literal process.env reads: Next inlines exactly these.
// Landmarks: sitemap lastmod, Article dateModified, og modifiedTime, "Last reviewed".
export const VOLUME_LANDMARKS_MODIFIED = revisedDate(process.env.HEATWAYVE_REVISED_LANDMARKS);
// Home: sitemap lastmod for /.
export const HOME_UPDATED = revisedDate(process.env.HEATWAYVE_REVISED_HOME);
// Library and anatomy page copy. The catalogue keeps LIBRARY_REVISED; the
// sitemap takes the later of the two.
export const LIBRARY_PAGES_REVISED = revisedDate(process.env.HEATWAYVE_REVISED_LIBRARY_PAGES);
// /progressive-overload: same surfaces as the landmarks date.
export const OVERLOAD_MODIFIED = revisedDate(process.env.HEATWAYVE_REVISED_OVERLOAD);
// /why-one-programme: same surfaces as the landmarks date.
export const ONE_PROGRAMME_MODIFIED = revisedDate(process.env.HEATWAYVE_REVISED_ONE_PROGRAMME);
// /compare/<slug>: one date per page, passed as a JSON map of slug to date.
const COMPARE_REVISED = (() => {
  try { return JSON.parse(process.env.HEATWAYVE_REVISED_COMPARE || "{}"); } catch { return {}; }
})();
/** @param {string} slug */
export function compareModified(slug) {
  return revisedDate(COMPARE_REVISED[slug]);
}

// The noscript pitch. The approved description, said once.
export const HOME_PITCH = `Heatwayve is ${DESCRIPTION.charAt(0).toLowerCase()}${DESCRIPTION.slice(1)}`;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-11-29" → "29 November 2026", the privacy page's date shape. */
export function reviewedLabel(iso) {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

export function canonicalUrl(path) {
  if (path === "/" || path === "") return `${ORIGIN}/`;
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${ORIGIN}${p}`;
}

// The root card. A child that sets openGraph replaces the parent's image, and
// only a segment with its own opengraph-image file gets one back. Home and
// /volume-landmarks have files; every other indexed route points at this one.
const SITE_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: `Heatwayve — ${TAGLINE}`,
};

/**
 * Document title, canonical, Open Graph and Twitter for one URL.
 * og:url is the canonical. Child pages must set this themselves: the root
 * layout's tags would otherwise stay on every route.
 * socialTitle / socialDescription replace the Open Graph and Twitter words
 * when a page wants shorter ones than its document title and description.
 * @param {{ title: string, description: string, path: string, type?: string, published?: string, modified?: string, socialTitle?: string, socialDescription?: string }} page
 */
export function pageMeta({ title, description, path, type = "website", published, modified, socialTitle: shortTitle, socialDescription }) {
  const url = canonicalUrl(path);
  const socialTitle = path === "/" ? title : `${shortTitle ?? title} | Heatwayve`;
  const socialText = socialDescription ?? description;
  // Home uses app/opengraph-image.jsx. The landmarks page has its own file.
  const image = path !== "/" && path !== "/volume-landmarks" ? SITE_IMAGE : null;
  /** @type {Record<string, unknown>} */
  const openGraph = {
    title: socialTitle,
    description: socialText,
    url,
    type,
    siteName: "Heatwayve",
    locale: "en_GB",
  };
  if (published) openGraph.publishedTime = published;
  if (modified) openGraph.modifiedTime = modified;
  if (image) openGraph.images = [image];
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph,
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description: socialText,
      ...(image ? { images: [image] } : {}),
    },
  };
}

export const homeSocial = pageMeta({
  title: HOME_TITLE,
  description: DESCRIPTION,
  path: "/",
});

// The three defined terms on /volume-landmarks, in reading order.
export const VOLUME_TERMS = [
  {
    abbr: "MEV",
    name: "Minimum Effective Volume",
    body: "The least weekly work we plan for steady growth. Less still counts, it just builds more slowly: one set beats none, and two beat one. This is the number worth caring about most, because almost everyone who is stuck is stuck under it on something.",
  },
  {
    abbr: "MAV",
    name: "Maximum Adaptive Volume",
    body: "The upper edge of the productive window. Between MEV and MAV each set buys the most growth, and that is where a sane programme spends its time. From MAV to MRV sets still build muscle, but each one buys less and costs more recovery. It is a band, not a bullseye.",
  },
  {
    abbr: "MRV",
    name: "Maximum Recoverable Volume",
    body: "The ceiling. Past it, extra sets add little and cost recovery. Going over occasionally is a training decision. Living over it mostly buys fatigue.",
  },
];

// Same reading order as the landmarks table.
export const VOLUME_READING_ORDER = [
  "Quads", "Hamstrings", "Glutes", "Calves",
  "Chest", "Lats", "Upper Back", "Traps", "Erectors",
  "Front Delts", "Side Delts", "Rear Delts",
  "Biceps", "Triceps", "Core",
];

// Where the landmarks page stands on "junk volume", for the FAQ.
export const JUNK_VOLUME_FAQ = {
  q: "Is there such a thing as junk volume?",
  a: "Not really: every hard set adds to the week, and less than MEV still builds, just more slowly. What matters is enough weekly sets to grow, without living past MRV, where extra sets mostly buy fatigue.",
};

// The set-count questions the table can answer, MEV in the page's own words,
// and junk volume.
const FAQ_MUSCLES = ["Glutes", "Chest", "Quads", "Side Delts"];

export function volumeFaqs() {
  const counts = FAQ_MUSCLES.filter((m) => VOLUME_TARGETS[m]).map((m) => {
    const t = VOLUME_TARGETS[m];
    return {
      q: `How many sets per week for ${m.toLowerCase()}?`,
      a: `${m}: ${t.mev} MEV, ${t.mav} MAV, ${t.mrv} MRV. Weighted sets per week.`,
    };
  });
  const mev = VOLUME_TERMS.find((t) => t.abbr === "MEV");
  return [...counts, { q: "What is MEV?", a: mev.body }, JUNK_VOLUME_FAQ];
}

export function volumeTableMarkdown() {
  const rows = VOLUME_READING_ORDER.filter((m) => VOLUME_TARGETS[m]).map((m) => {
    const t = VOLUME_TARGETS[m];
    return `| ${m} | ${t.mev} | ${t.mav} | ${t.mrv} |`;
  });
  return ["| Muscle | MEV | MAV | MRV |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

export function siteGraphJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORG_ID,
        name: "Heatwayve",
        url: ORIGIN,
        description: DESCRIPTION,
        sameAs: [
          "https://x.com/heatwayveapp",
          "https://www.reddit.com/user/Heatwayve",
          "https://github.com/abraraaa/project-forge",
        ],
      },
      {
        "@type": "WebSite",
        "@id": `${ORIGIN}/#website`,
        name: "Heatwayve",
        url: ORIGIN,
        description: DESCRIPTION,
        publisher: { "@id": ORG_ID },
      },
      {
        "@type": "SoftwareApplication",
        name: "Heatwayve",
        applicationCategory: ["HealthApplication", "SportsApplication"],
        operatingSystem: "Web",
        // Already offered at no charge: the previous schema said 0 GBP, and
        // nothing in the app sells a plan.
        offers: { "@type": "Offer", price: "0", priceCurrency: "GBP" },
        description: DESCRIPTION,
        url: ORIGIN,
        publisher: { "@id": ORG_ID },
      },
    ],
  };
}

/**
 * @param {{ headline: string, description: string, url: string }} article
 */
export function volumeArticleJsonLd({ headline, description, url }) {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline,
    description,
    url,
    mainEntityOfPage: url,
    datePublished: VOLUME_LANDMARKS_PUBLISHED,
    ...(VOLUME_LANDMARKS_MODIFIED ? { dateModified: VOLUME_LANDMARKS_MODIFIED } : {}),
    author: { "@type": "Organization", name: "Heatwayve", "@id": ORG_ID },
    publisher: { "@id": ORG_ID },
  };
}

/**
 * Article for /progressive-overload, with the sources it rests on.
 * @param {{ headline: string, description: string, url: string, published: string, modified: string | null, author: string, citations: { cite: string, url: string | null }[] }} article
 */
export function overloadArticleJsonLd({ headline, description, url, published, modified, author, citations }) {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline,
    description,
    url,
    mainEntityOfPage: url,
    datePublished: published,
    ...(modified ? { dateModified: modified } : {}),
    author: { "@type": "Person", name: author },
    publisher: { "@id": ORG_ID },
    citation: citations.map((c) => ({ "@type": "CreativeWork", name: c.cite, ...(c.url ? { url: c.url } : {}) })),
  };
}

// The /compare/* pages take the same Article shape, author and citations.
export const compareArticleJsonLd = overloadArticleJsonLd;

/**
 * @param {string} url
 * @param {{ q: string, a: string }[]} faqs
 */
export function faqPageJsonLd(url, faqs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    url,
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}
