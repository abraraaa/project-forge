// Metadata, schema, llms and sitemap dates. The pages render their own
// Open Graph because the root layout's tags would otherwise stay on every URL.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
  volumeFaqs, faqPageJsonLd, VOLUME_READING_ORDER, VOLUME_LANDMARKS_PUBLISHED, revisedDate, laterDate,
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
  const rowFor = (rows, url) => rows.find((r) => r.url === url);

  async function freshSitemap(env) {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const mod = await import("../app/sitemap.js");
    return mod.default();
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("stamps /, /volume-landmarks and the library from the build's git dates", async () => {
    const rows = await freshSitemap({
      HEATWAYVE_REVISED_HOME: "2026-10-02",
      HEATWAYVE_REVISED_LANDMARKS: "2026-10-03",
      HEATWAYVE_REVISED_LIBRARY_PAGES: "2030-01-04",
    });
    expect(rowFor(rows, "https://heatwayve.app/").lastModified).toBe("2026-10-02");
    expect(rowFor(rows, "https://heatwayve.app/volume-landmarks").lastModified).toBe("2026-10-03");
    // The later of the page copy and the catalogue.
    for (const url of ["https://heatwayve.app/library", "https://heatwayve.app/anatomy"]) {
      expect(rowFor(rows, url).lastModified).toBe("2030-01-04");
    }
    expect(rows.find((r) => /\/library\/.+/.test(r.url)).lastModified).toBe("2030-01-04");
    expect(rows.find((r) => /\/anatomy\/.+/.test(r.url)).lastModified).toBe("2030-01-04");
    expect(rowFor(rows, "https://heatwayve.app/privacy")).not.toHaveProperty("lastModified");
  });

  it("keeps the catalogue date when it is the later one", async () => {
    const rows = await freshSitemap({ HEATWAYVE_REVISED_LIBRARY_PAGES: "2000-01-01" });
    expect(rowFor(rows, "https://heatwayve.app/library").lastModified).toBe(LIBRARY_REVISED);
  });

  it("omits lastmod when the build had no git date, and the library falls back to the catalogue", async () => {
    const rows = await freshSitemap({
      HEATWAYVE_REVISED_HOME: "",
      HEATWAYVE_REVISED_LANDMARKS: "",
      HEATWAYVE_REVISED_LIBRARY_PAGES: "",
    });
    expect(rowFor(rows, "https://heatwayve.app/")).not.toHaveProperty("lastModified");
    expect(rowFor(rows, "https://heatwayve.app/volume-landmarks")).not.toHaveProperty("lastModified");
    expect(rowFor(rows, "https://heatwayve.app/library").lastModified).toBe(LIBRARY_REVISED);
    expect(rows.find((r) => /\/library\/.+/.test(r.url)).lastModified).toBe(LIBRARY_REVISED);
  });

  it("drops dateModified and og modifiedTime with it", async () => {
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_LANDMARKS", "");
    const site = await import("../lib/site.js");
    const page = await import("../app/volume-landmarks/page.jsx");
    const ld = site.volumeArticleJsonLd({ headline: "h", description: "d", url: "u" });
    expect(ld).not.toHaveProperty("dateModified");
    expect(ld.datePublished).toBe(VOLUME_LANDMARKS_PUBLISHED);
    expect(page.metadata.openGraph).not.toHaveProperty("modifiedTime");

    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_LANDMARKS", "2026-10-03");
    const site2 = await import("../lib/site.js");
    const page2 = await import("../app/volume-landmarks/page.jsx");
    expect(site2.volumeArticleJsonLd({ headline: "h", description: "d", url: "u" }).dateModified).toBe("2026-10-03");
    expect(page2.metadata.openGraph.modifiedTime).toBe("2026-10-03");
  });

  it("accepts only a plain date from the build", () => {
    expect(revisedDate("2026-11-30")).toBe("2026-11-30");
    for (const v of [undefined, "", "null", "2026-11-30T10:00:00Z", "yesterday"]) expect(revisedDate(v)).toBeNull();
    expect(laterDate("2026-01-02", "2026-01-03")).toBe("2026-01-03");
    expect(laterDate("2026-01-02", null)).toBe("2026-01-02");
    expect(laterDate(null, null)).toBeNull();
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

  it("ends with MEV and junk volume, and the FAQ schema carries them", () => {
    const faqs = volumeFaqs();
    expect(faqs.map((f) => f.q).slice(-2)).toEqual(["What is MEV?", "Is there such a thing as junk volume?"]);
    expect(faqs).toHaveLength(6);
    const ld = faqPageJsonLd("https://heatwayve.app/volume-landmarks", faqs);
    const junk = ld.mainEntity.find((q) => q.name === "Is there such a thing as junk volume?");
    expect(junk.acceptedAnswer.text).toMatch(/less than MEV still builds, just more slowly/);
    expect(junk.acceptedAnswer.text).toMatch(/past MRV/);
  });

  it("every landmark muscle has an anatomy page to link", () => {
    for (const m of VOLUME_READING_ORDER) {
      expect(getMuscleBySlug(muscleSlug(m)), m).toBe(m);
    }
  });
});

describe("one tagline everywhere", () => {
  it("the launch masthead and the share card print the site tagline", () => {
    expect(read("components/client-shells.jsx")).toContain("{TAGLINE}");
    expect(read("lib/share-card.js")).toContain("fillText(TAGLINE");
    for (const f of ["components/client-shells.jsx", "lib/share-card.js"]) {
      expect(read(f), f).not.toContain("Train with intention");
    }
  });
});
