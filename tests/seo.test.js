// Metadata, schema, llms and sitemap dates. The pages render their own
// Open Graph because the root layout's tags would otherwise stay on every URL.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import sitemap from "../app/sitemap.js";
import { metadata as libraryMeta } from "../app/library/page.jsx";
import { metadata as anatomyMeta } from "../app/anatomy/page.jsx";
import { metadata as privacyMeta } from "../app/privacy/page.jsx";
import { metadata as volumeMeta } from "../app/volume-landmarks/page.jsx";
import { generateMetadata as exerciseMeta } from "../app/library/[slug]/page.jsx";
import { generateMetadata as muscleMeta } from "../app/anatomy/[slug]/page.jsx";
import { GET as llmsFull } from "../app/llms-full.txt/route.js";
import { GET as llms } from "../app/llms.txt/route.js";
import { LIBRARY, LIBRARY_REVISED, allTrainedMuscles, muscleSlug, getMuscleBySlug } from "../lib/library.js";
import { VOLUME_TARGETS } from "../lib/volume-targets.js";
import {
  DESCRIPTION, TAGLINE, HOME_TITLE, HOME_PITCH, ORG_ID, homeSocial, siteGraphJsonLd,
  volumeFaqs, VOLUME_READING_ORDER, HOME_UPDATED, LIBRARY_PAGES_REVISED, VOLUME_LANDMARKS_MODIFIED,
  VOLUME_LANDMARKS_PUBLISHED,
} from "../lib/site.js";

const root = resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(resolve(root, rel), "utf8");

function expectSocial(meta, url) {
  expect(meta.alternates.canonical).toBe(url);
  expect(meta.openGraph.url).toBe(meta.alternates.canonical);
  expect(meta.openGraph.url).toBe(url);
  expect(meta.openGraph.title.length).toBeGreaterThan(0);
  expect(meta.openGraph.description.length).toBeGreaterThan(0);
  expect(meta.twitter.title).toBe(meta.openGraph.title);
  expect(meta.twitter.description).toBe(meta.openGraph.description);
  expect(meta.twitter.card).toBe("summary_large_image");
}

describe("og:url is the canonical", () => {
  it("on the homepage and the static content routes", () => {
    expectSocial(homeSocial, "https://heatwayve.app/");
    expectSocial(libraryMeta, "https://heatwayve.app/library");
    expectSocial(anatomyMeta, "https://heatwayve.app/anatomy");
    expectSocial(privacyMeta, "https://heatwayve.app/privacy");
    expectSocial(volumeMeta, "https://heatwayve.app/volume-landmarks");
    expect(volumeMeta.openGraph.type).toBe("article");
    // Home and /volume-landmarks take their image from an opengraph-image file.
    // Every other route has to name one, or the tag is dropped.
    expect(libraryMeta.openGraph.images[0].url).toBe("/opengraph-image");
    expect(anatomyMeta.openGraph.images[0].url).toBe("/opengraph-image");
    expect(privacyMeta.openGraph.images[0].url).toBe("/opengraph-image");
    expect(volumeMeta.openGraph.images).toBeUndefined();
    expect(homeSocial.openGraph.images).toBeUndefined();
  });

  it("on a sample of exercise and muscle pages", async () => {
    const exercises = [LIBRARY[0], LIBRARY[Math.floor(LIBRARY.length / 2)], LIBRARY.at(-1)];
    for (const e of exercises) {
      const meta = await exerciseMeta({ params: Promise.resolve({ slug: e.slug }) });
      expectSocial(meta, `https://heatwayve.app/library/${e.slug}`);
      expect(meta.openGraph.images[0].url).toBe("/opengraph-image");
    }
    const muscles = allTrainedMuscles();
    const sample = [muscles[0], muscles[Math.floor(muscles.length / 2)], muscles.at(-1)];
    for (const m of sample) {
      const slug = muscleSlug(m);
      const meta = await muscleMeta({ params: Promise.resolve({ slug }) });
      expectSocial(meta, `https://heatwayve.app/anatomy/${slug}`);
      expect(meta.openGraph.images[0].url).toBe("/opengraph-image");
    }
  });

  it("the layout actually emits the homepage tags and the graph", () => {
    const layout = read("app/layout.jsx");
    expect(layout).toContain("openGraph: homeSocial.openGraph");
    expect(layout).toContain("twitter: homeSocial.twitter");
    expect(layout).toContain("siteGraphJsonLd()");
  });
});

describe("homepage identity", () => {
  it("puts the category and the tagline in a title that still fits a tab", () => {
    expect(HOME_TITLE).toContain("strength training app");
    expect(HOME_TITLE).toContain(TAGLINE);
    expect(HOME_TITLE.length).toBeLessThanOrEqual(70);
    expect(homeSocial.description).toBe(DESCRIPTION);
    expect(homeSocial.openGraph.title).toBe(HOME_TITLE);
    expect(homeSocial.openGraph.description).toBe(DESCRIPTION);
  });

  it("says the description once in the noscript pitch", () => {
    expect(HOME_PITCH).toBe(`Heatwayve is ${DESCRIPTION.charAt(0).toLowerCase()}${DESCRIPTION.slice(1)}`);
    expect(HOME_PITCH.match(/listens to every set/g)).toHaveLength(1);
    expect(read("app/page.jsx")).toContain("{HOME_PITCH}");
  });

  it("uses the approved description in the manifest and the README", () => {
    expect(JSON.parse(read("public/manifest.json")).description).toBe(DESCRIPTION);
    const readme = read("README.md");
    expect(readme).toContain(TAGLINE);
    expect(readme).toContain(DESCRIPTION);
    expect(readme).not.toContain("Unveil the best you");
  });
});

describe("JSON-LD", () => {
  it("parses, and the Organization carries the three sameAs profiles", () => {
    const graph = JSON.parse(JSON.stringify(siteGraphJsonLd()));
    const org = graph["@graph"].find((n) => n["@type"] === "Organization");
    const site = graph["@graph"].find((n) => n["@type"] === "WebSite");
    const app = graph["@graph"].find((n) => n["@type"] === "SoftwareApplication");
    expect(org.sameAs).toEqual([
      "https://x.com/heatwayveapp",
      "https://www.reddit.com/user/Heatwayve",
      "https://github.com/abraraaa/project-forge",
    ]);
    expect(org.description).toBe(DESCRIPTION);
    expect(site.description).toBe(DESCRIPTION);
    expect(site.publisher).toEqual({ "@id": ORG_ID });
    expect(app.description).toBe(DESCRIPTION);
    expect(app.applicationCategory).toEqual(["HealthApplication", "SportsApplication"]);
    expect(app.operatingSystem).toBe("Web");
    expect(app.offers).toEqual({ "@type": "Offer", price: "0", priceCurrency: "GBP" });
    expect(app.url).toBe("https://heatwayve.app");
    expect(app.publisher).toEqual({ "@id": ORG_ID });
  });
});

describe("llms", () => {
  it("llms-full.txt returns 200 and the description", async () => {
    const res = await llmsFull();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(DESCRIPTION);
    expect(text).toContain("| Glutes | 4 | 12 | 16 |");
    expect(text).toContain("https://heatwayve.app/library/");
    expect(text).toContain("https://heatwayve.app/anatomy/");
  });

  it("llms.txt leads with the description and the volume table", async () => {
    const res = await llms();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.indexOf(DESCRIPTION)).toBeGreaterThan(-1);
    expect(text.indexOf(DESCRIPTION)).toBeLessThan(text.indexOf("## Anatomy"));
    expect(text).toContain("| Glutes | 4 | 12 | 16 |");
    expect(text).toContain("https://heatwayve.app/llms-full.txt");
  });
});

describe("sitemap lastmod", () => {
  it("stamps / and /volume-landmarks, and only those dates", () => {
    const rows = sitemap();
    expect(rows.find((r) => r.url === "https://heatwayve.app/").lastModified).toBe(HOME_UPDATED);
    expect(rows.find((r) => r.url === "https://heatwayve.app/volume-landmarks").lastModified).toBe(VOLUME_LANDMARKS_MODIFIED);
    expect(VOLUME_LANDMARKS_PUBLISHED < VOLUME_LANDMARKS_MODIFIED).toBe(true);
    // The bump notes sit on the lines a later edit will touch.
    expect(read("lib/site.js")).toContain("BUMP when app/page.jsx changes");
    expect(read("lib/site.js")).toContain("BUMP when app/volume-landmarks/page.jsx changes");
    expect(read("app/volume-landmarks/page.jsx")).toContain("bump it with this copy");
    expect(read("app/page.jsx")).toContain("bump it when this paragraph changes");
  });

  it("dates library and anatomy by the later of the catalogue and the page copy", () => {
    const expected = LIBRARY_REVISED > LIBRARY_PAGES_REVISED ? LIBRARY_REVISED : LIBRARY_PAGES_REVISED;
    expect(expected).toBe("2026-11-29");
    const rows = sitemap();
    for (const url of ["https://heatwayve.app/library", "https://heatwayve.app/anatomy"]) {
      expect(rows.find((r) => r.url === url).lastModified).toBe(expected);
    }
    expect(rows.find((r) => /\/library\/.+/.test(r.url)).lastModified).toBe(expected);
    expect(rows.find((r) => /\/anatomy\/.+/.test(r.url)).lastModified).toBe(expected);
    expect(read("lib/site.js")).toContain("BUMP when the library or anatomy page copy changes");
  });
});

describe("volume questions use the table", () => {
  it("answers glutes, chest, quads and side delts with their own landmarks", () => {
    const faqs = volumeFaqs();
    for (const muscle of ["Glutes", "Chest", "Quads", "Side Delts"]) {
      const t = VOLUME_TARGETS[muscle];
      const faq = faqs.find((f) => f.q === `How many sets per week for ${muscle.toLowerCase()}?`);
      expect(faq.a).toBe(`${muscle}: ${t.mev} MEV, ${t.mav} MAV, ${t.mrv} MRV. Weighted sets per week.`);
      expect(faq.a.match(/\d+/g)).toEqual([String(t.mev), String(t.mav), String(t.mrv)]);
    }
  });

  it("every landmark muscle has an anatomy page to link", () => {
    for (const m of VOLUME_READING_ORDER) {
      expect(getMuscleBySlug(muscleSlug(m)), m).toBe(m);
    }
  });
});

describe("slogans left in the app shell", () => {
  it("does not rewrite the launch masthead", () => {
    expect(read("components/client-shells.jsx")).toContain("Train with intention");
  });
});
