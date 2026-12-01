// @vitest-environment jsdom
// /progressive-overload: the page, its metadata, its place in the sitemap and
// llms files, and the claims it makes about the engine and the evidence.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VOLUME_TARGETS } from "../lib/volume-targets.js";
import { VOLUME_SOURCES } from "../lib/volume-audit.js";
import { ADD_THRESHOLD_RIR, plannedRpe } from "../lib/lift-translations.js";
import {
  OVERLOAD_SECTIONS, OVERLOAD_FAQS, OVERLOAD_SOURCES, OVERLOAD_INTRO, OVERLOAD_TABLE, linkParts, overloadMarkdown,
} from "../lib/overload-copy.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));

import Page, { metadata } from "../app/progressive-overload/page.jsx";

afterEach(cleanup);

const allText = () => [
  ...OVERLOAD_INTRO,
  ...OVERLOAD_SECTIONS.flatMap((s) => s.blocks.flatMap((b) => (typeof b === "string" ? [b] : "items" in b ? b.items : []))),
  ...OVERLOAD_FAQS.flatMap((f) => [f.q, f.a]),
  ...OVERLOAD_SOURCES.map((s) => s.note),
].join("\n");

describe("the page", () => {
  it("renders the H1, every section, the table and the questions", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("You don’t have to go to failure");
    for (const s of OVERLOAD_SECTIONS) expect(screen.getByRole("heading", { level: 2, name: s.heading })).toBeTruthy();
    for (const f of OVERLOAD_FAQS) expect(screen.getByRole("heading", { level: 3, name: f.q })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(OVERLOAD_TABLE.rows.length + 1);
    expect(screen.getByRole("contentinfo").querySelector("a[href='/progressive-overload']")).toBeTruthy();
  });

  it("links back to the hubs", () => {
    render(<Page />);
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    for (const h of ["/", "/volume-landmarks", "/library"]) expect(hrefs, h).toContain(h);
  });

  it("carries its own title, canonical and social words", () => {
    expect(metadata.title).toBe("Progressive overload vs training to failure: what actually grows muscle");
    expect(metadata.alternates.canonical).toBe("https://heatwayve.app/progressive-overload");
    expect(metadata.openGraph.url).toBe("https://heatwayve.app/progressive-overload");
    expect(metadata.openGraph.title).toBe("Progressive overload vs training to failure | Heatwayve");
    expect(metadata.twitter.description).toMatch(/^Sets taken close to failure grow muscle\./);
    expect(metadata.description).toMatch(/^You grow by adding to work you can repeat/);
  });

  it("emits Article, BreadcrumbList and FAQPage", () => {
    const { container } = render(<Page />);
    const types = [...container.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent)["@type"]);
    expect(types.sort()).toEqual(["Article", "BreadcrumbList", "FAQPage"]);
    const article = [...container.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent)).find((d) => d["@type"] === "Article");
    expect(article.author).toEqual({ "@type": "Person", name: "Maya D." });
  });

  it("dates the review from the build's git date, and states none without one", async () => {
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_OVERLOAD", "2026-12-01");
    const { default: Dated } = await import("../app/progressive-overload/page.jsx");
    render(<Dated />);
    expect(screen.getByText("Progressive overload · Maya D. · Last reviewed 1 December 2026")).toBeTruthy();
    cleanup();
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_OVERLOAD", "");
    const { default: Undated } = await import("../app/progressive-overload/page.jsx");
    render(<Undated />);
    expect(document.body.textContent).not.toContain("Last reviewed");
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

describe("claims match the engine and the evidence", () => {
  it("the planned top set is two reps in reserve; power adds only at three", () => {
    expect(10 - plannedRpe("main")).toBe(2);
    expect(ADD_THRESHOLD_RIR.lower_compound).toBe(2);
    expect(ADD_THRESHOLD_RIR.power).toBe(3);
    expect(allText()).toMatch(/top set lands around two reps in reserve/);
    expect(allText()).toMatch(/weight goes up only with three reps in reserve, and the reps never climb/);
  });

  it("no 9.5 pass after a failure session", () => {
    expect(allText()).not.toMatch(/9\.5/);
    expect(allText()).toMatch(/After a session that went to failure, the weight holds/);
  });

  it("a clear miss lowers the load; only a grind or failure holds", () => {
    const faq = OVERLOAD_FAQS.find((f) => f.q === "What is progressive overload, in practice?").a;
    expect(faq).not.toMatch(/or you failed, you hold/);
    expect(faq).toMatch(/If you clearly missed repetitions, the load comes down a little\./);
    const engine = readFileSync(join(__dirname, "..", "lib/progression.js"), "utf8");
    expect(engine).toMatch(/MISSED_MODERATE"\) \{\s*return \{ decision: "DROP_5"/);
    expect(engine).toMatch(/MISSED_HEAVY"\) \{\s*return \{ decision: "DROP_10"/);
  });

  it("weekly sets are the growth dose; nothing says split beats stacked", () => {
    expect(allText()).not.toMatch(/not the same twelve|better split than stacked|at least two sessions/);
    expect(OVERLOAD_SOURCES.map((s) => s.cite)).toContain(VOLUME_SOURCES.acsm2026.cite);
  });

  it("less than MEV still counts; the glute numbers are VOLUME_TARGETS", () => {
    expect(allText()).not.toMatch(/least that (still )?grows|want a minimum of/);
    expect(allText()).toMatch(/planned at four or more weighted sets a week/);
    expect(allText()).toMatch(/up toward twelve/);
    expect(VOLUME_TARGETS.Glutes.mev).toBe(4);
    expect(VOLUME_TARGETS.Glutes.mav).toBe(12);
  });

  it("every source has a note and a DOI link; shared sources keep the landmarks page's link", () => {
    const known = Object.values(VOLUME_SOURCES).map((v) => v.url);
    const added = [
      "https://doi.org/10.1016/j.jshs.2021.01.007",
      "https://doi.org/10.1007/s40279-022-01784-y",
      "https://doi.org/10.1519/JSC.0000000000002200",
    ];
    for (const s of OVERLOAD_SOURCES) {
      expect(s.note).toBeTruthy();
      if (s.url) expect([...known, ...added]).toContain(s.url);
    }
    for (const u of added) expect(OVERLOAD_SOURCES.map((s) => s.url)).toContain(u);
  });

  it("house punctuation: no semicolons or em dashes in the copy", () => {
    expect(allText()).not.toMatch(/[;—]/);
  });
});

describe("links in the copy", () => {
  it("splits [text](/path) into parts", () => {
    expect(linkParts("see [the library](/library).")).toEqual([
      { text: "see " }, { text: "the library", href: "/library" }, { text: "." },
    ]);
  });
  it("llms text makes them absolute", () => {
    expect(overloadMarkdown("https://heatwayve.app").join("\n")).toContain("](https://heatwayve.app/volume-landmarks)");
  });
});

describe("discovery", () => {
  it("is in the sitemap, dated only when the build knows", async () => {
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_OVERLOAD", "2026-12-01");
    const rows = (await import("../app/sitemap.js")).default();
    expect(rows.find((r) => r.url === "https://heatwayve.app/progressive-overload").lastModified).toBe("2026-12-01");
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_OVERLOAD", "");
    const rows2 = (await import("../app/sitemap.js")).default();
    expect(rows2.find((r) => r.url === "https://heatwayve.app/progressive-overload")).not.toHaveProperty("lastModified");
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("is in llms.txt, and llms-full.txt prints the page", async () => {
    const { GET: llms } = await import("../app/llms.txt/route.js");
    const { GET: full } = await import("../app/llms-full.txt/route.js");
    expect(await llms().text()).toContain("https://heatwayve.app/progressive-overload");
    const text = await full().text();
    expect(text).toContain("# You don’t have to go to failure");
    for (const f of OVERLOAD_FAQS) expect(text).toContain(f.a);
  });

  it("home, the landmarks page and the library pages link to it", () => {
    const root = join(__dirname, "..");
    for (const f of ["app/page.jsx", "app/volume-landmarks/page.jsx", "app/library/[slug]/page.jsx", "components/ContentFooter.jsx"]) {
      expect(readFileSync(join(root, f), "utf8"), f).toContain('"/progressive-overload"');
    }
  });
});
