// @ts-check
// lib/site.js
// Copy and metadata shared by the layout, the content pages, the sitemap
// and the llms routes. One description, so those surfaces can't drift.

import { VOLUME_TARGETS } from "./volume-targets.js";

export const ORIGIN = "https://heatwayve.app";

export const TAGLINE = "Train with purpose. Feel it work.";

export const DESCRIPTION =
  "Evidence-based training built around effective stimulus. Less junk volume, more growth, all made beautiful.";

// Brand, the category phrase, and the tagline. 68 characters.
export const HOME_TITLE = `Heatwayve: strength training app | ${TAGLINE}`;

export const ORG_ID = `${ORIGIN}/#organization`;

// First commit of app/volume-landmarks/page.jsx (2026-08-17). Do not bump.
export const VOLUME_LANDMARKS_PUBLISHED = "2026-08-17";
// BUMP when app/volume-landmarks/page.jsx changes, to that commit's date.
// Sitemap lastmod, Article dateModified, and the "Last reviewed" line.
export const VOLUME_LANDMARKS_MODIFIED = "2026-11-29";
// BUMP when app/page.jsx changes, to that commit's date. Sitemap lastmod for /.
export const HOME_UPDATED = "2026-11-29";
// BUMP when the library or anatomy page copy changes (headings, links,
// footer), to that commit's date. Not the catalogue: that stays
// LIBRARY_REVISED. Sitemap lastmod for those URLs is the later of the two.
export const LIBRARY_PAGES_REVISED = "2026-11-29";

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
 * @param {{ title: string, description: string, path: string, type?: string, published?: string, modified?: string }} page
 */
export function pageMeta({ title, description, path, type = "website", published, modified }) {
  const url = canonicalUrl(path);
  const socialTitle = path === "/" ? title : `${title} | Heatwayve`;
  // Home uses app/opengraph-image.jsx. The landmarks page has its own file.
  const image = path !== "/" && path !== "/volume-landmarks" ? SITE_IMAGE : null;
  /** @type {Record<string, unknown>} */
  const openGraph = {
    title: socialTitle,
    description,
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
      description,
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
    body: "The least work that still moves the needle. Below it you are maintaining at best — the sessions happen, the muscle stays where it is. This is the number worth caring about most, because almost everyone who is stuck is stuck under it on something.",
  },
  {
    abbr: "MAV",
    name: "Maximum Adaptive Volume",
    body: "The upper edge of the productive window. Between MEV and MAV is where most growth actually accrues, and where a sane programme spends its time. It is a band, not a bullseye.",
  },
  {
    abbr: "MRV",
    name: "Maximum Recoverable Volume",
    body: "The ceiling. Past it the sets still happen, the fatigue still accumulates, and the adaptation does not follow — you are paying for work you cannot recover from. Going over occasionally is a training decision. Living over it is a slow injury.",
  },
];

// Same reading order as the landmarks table.
export const VOLUME_READING_ORDER = [
  "Quads", "Hamstrings", "Glutes", "Calves",
  "Chest", "Lats", "Upper Back", "Traps", "Erectors",
  "Front Delts", "Side Delts", "Rear Delts",
  "Biceps", "Triceps", "Core",
];

// The set-count questions the table can answer, plus MEV in the page's own words.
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
  return [...counts, { q: "What is MEV?", a: mev.body }];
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
    dateModified: VOLUME_LANDMARKS_MODIFIED,
    author: { "@type": "Organization", name: "Heatwayve", "@id": ORG_ID },
    publisher: { "@id": ORG_ID },
  };
}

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
