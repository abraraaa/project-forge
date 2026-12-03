// @vitest-environment jsdom
// /compare/*: every page renders, carries its metadata and schema, is in the
// sitemap and llms files, and its Heatwayve claims match the code.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMPARISONS, factsLine } from "../lib/compare/index.js";
import { VOLUME_TARGETS } from "../lib/volume-targets.js";
import { plannedRpe } from "../lib/lift-translations.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("notFound"); } }));

import ComparePage, { generateMetadata, generateStaticParams } from "../app/compare/[slug]/page.jsx";

afterEach(cleanup);
const root = join(__dirname, "..");
const params = (slug) => ({ params: Promise.resolve({ slug }) });
const copy = (c) => [
  ...c.intro, ...c.table.rows.flat(),
  ...c.sections.flatMap((s) => s.blocks.flatMap((b) => (typeof b === "string" ? [b] : b.items))),
  ...c.faqs.flatMap((f) => [f.q, f.a]), ...c.sources.map((s) => s.note),
].join("\n");

describe.each(COMPARISONS.map((c) => [c.slug, c]))("/compare/%s", (slug, c) => {
  it("renders the H1, byline, facts line, table, sections and questions", async () => {
    render(await ComparePage(params(slug)));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(c.h1);
    expect(document.body.textContent).toContain(`${c.eyebrow} · Maya D.`);
    expect(document.body.textContent).toContain(factsLine(c));
    // Two renderings of one table; CSS shows one. Wide: a row per line plus
    // the head. Narrow: the head, then a label row and a pair row per line.
    expect(document.querySelectorAll("table.cmp-wide tr")).toHaveLength(c.table.rows.length + 1);
    expect(document.querySelectorAll("table.cmp-narrow tr")).toHaveLength(c.table.rows.length * 2 + 1);
    for (const s of c.sections) expect(screen.getByRole("heading", { level: 2, name: s.heading })).toBeTruthy();
    for (const f of c.faqs) expect(screen.getByRole("heading", { level: 3, name: f.q })).toBeTruthy();
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    for (const h of ["/", "/volume-landmarks", "/progressive-overload", "/library", "/privacy"]) expect(hrefs, h).toContain(h);
    for (const o of COMPARISONS.filter((o) => o.slug !== slug)) expect(hrefs).toContain(`/compare/${o.slug}`);
  });

  it("has its own title, canonical and social words", async () => {
    const m = await generateMetadata(params(slug));
    expect(m.title).toBe(c.title);
    expect(m.alternates.canonical).toBe(`https://heatwayve.app/compare/${slug}`);
    expect(m.openGraph.title).toBe(`${c.socialTitle} | Heatwayve`);
    expect(m.twitter.description).toBe(c.socialDescription);
  });

  it("emits Article by Maya D., BreadcrumbList and FAQPage", async () => {
    const { container } = render(await ComparePage(params(slug)));
    const docs = [...container.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent));
    expect(docs.map((d) => d["@type"]).sort()).toEqual(["Article", "BreadcrumbList", "FAQPage"]);
    const article = docs.find((d) => d["@type"] === "Article");
    expect(article.author).toEqual({ "@type": "Person", name: "Maya D." });
    expect(article.citation.length).toBeGreaterThan(0);
  });

  it("house copy: rotation is for variety, less than MEV still counts, nothing dated to a sale", () => {
    const t = copy(c);
    expect(t).not.toMatch(/stimulus (stays )?fresh|fresh stimulus|least that (still )?grows|want a minimum of/i);
    expect(t).not.toMatch(/ends on 1 December|six-month term/i);
    expect(t).not.toMatch(/—/);
  });
});

describe("claims about Heatwayve match the code", () => {
  it("free: no plan gates anything", () => {
    const ent = readFileSync(join(root, "lib/entitlements.js"), "utf8");
    expect(ent).toMatch(/export const DEFAULT_PLAN = "free"/);
    expect(ent).not.toMatch(/a\.plan\s*===/);
  });
  it("planned effort is two reps in reserve", () => {
    expect(10 - plannedRpe("main")).toBe(2);
  });
  it("glute figures on the Hevy page are VOLUME_TARGETS", () => {
    const hevy = copy(COMPARISONS.find((c) => c.slug === "hevy"));
    expect(VOLUME_TARGETS.Glutes.mev).toBe(4);
    expect(VOLUME_TARGETS.Glutes.mav).toBe(12);
    expect(hevy).toMatch(/four or more weighted sets a week, with most growth in the window up toward twelve/);
  });
  it("the privacy notice says name, never email or phone", () => {
    expect(readFileSync(join(root, "app/privacy/page.jsx"), "utf8")).toMatch(/We ask for a name\. Never an email or phone number\./);
  });
});

describe("discovery", () => {
  it("static params cover every comparison", () => {
    expect(generateStaticParams().map((p) => p.slug).sort()).toEqual(COMPARISONS.map((c) => c.slug).sort());
  });
  it("sitemap lists each page, dated only when the build knows", async () => {
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_COMPARE", JSON.stringify({ hevy: "2026-12-01" }));
    const rows = (await import("../app/sitemap.js")).default();
    expect(rows.find((r) => r.url === "https://heatwayve.app/compare/hevy").lastModified).toBe("2026-12-01");
    expect(rows.find((r) => r.url === "https://heatwayve.app/compare/strong")).not.toHaveProperty("lastModified");
    expect(rows.find((r) => r.url === "https://heatwayve.app/compare/rp-hypertrophy")).toBeTruthy();
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it("llms.txt lists them and llms-full.txt prints them", async () => {
    const { GET: llms } = await import("../app/llms.txt/route.js");
    const { GET: full } = await import("../app/llms-full.txt/route.js");
    const index = await llms().text();
    const text = await full().text();
    for (const c of COMPARISONS) {
      expect(index).toContain(`https://heatwayve.app/compare/${c.slug}`);
      expect(text).toContain(c.h1);
      for (const f of c.faqs) expect(text).toContain(f.a);
    }
  });
  it("home and the footer link to them", () => {
    for (const f of ["app/page.jsx", "components/ContentFooter.jsx"]) {
      const src = readFileSync(join(root, f), "utf8");
      for (const c of COMPARISONS) expect(src, f).toContain(`"/compare/${c.slug}"`);
    }
  });
});
