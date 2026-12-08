// @vitest-environment jsdom
// /why-one-programme: the page, its metadata, its place in the sitemap and
// llms files, and the claims it makes about the engine.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VOLUME_TARGETS } from "../lib/volume-targets.js";
import { COOKED_LOAD } from "../lib/programme-resolve.js";
import {
  ONE_PROGRAMME_SECTIONS, ONE_PROGRAMME_FAQS, ONE_PROGRAMME_SOURCES, ONE_PROGRAMME_INTRO,
  ONE_PROGRAMME_PROVENANCE, richParts, plainText, oneProgrammeMarkdown,
} from "../lib/one-programme-copy.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));

import Page, { metadata } from "../app/why-one-programme/page.jsx";

afterEach(cleanup);

const root = join(__dirname, "..");
const allText = () => [
  ...ONE_PROGRAMME_INTRO,
  ...ONE_PROGRAMME_SECTIONS.flatMap((s) => s.blocks.flatMap((b) => (typeof b === "string" ? [b] : b.items))),
  ...ONE_PROGRAMME_FAQS.flatMap((f) => [f.q, f.a]),
  ...ONE_PROGRAMME_SOURCES.map((s) => s.note),
  ONE_PROGRAMME_PROVENANCE,
].join("\n");

describe("the page", () => {
  it("renders the H1, every section and the questions", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("You don’t need fifty programmes. You need one that moves.");
    for (const s of ONE_PROGRAMME_SECTIONS) expect(screen.getByRole("heading", { level: 2, name: s.heading })).toBeTruthy();
    for (const f of ONE_PROGRAMME_FAQS) expect(screen.getByRole("heading", { level: 3, name: f.q })).toBeTruthy();
    expect(screen.getByRole("contentinfo").querySelector("a[href='/why-one-programme']")).toBeTruthy();
    expect(document.body.textContent).not.toContain("**");
  });

  it("links to the landmarks, overload and library pages, and home", () => {
    render(<Page />);
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    for (const h of ["/", "/volume-landmarks", "/progressive-overload", "/library"]) expect(hrefs, h).toContain(h);
  });

  it("carries its own title, canonical and social words", () => {
    expect(metadata.title).toBe("Why one programme beats fifty: the few variables that build strength and muscle");
    expect(metadata.alternates.canonical).toBe("https://heatwayve.app/why-one-programme");
    expect(metadata.openGraph.url).toBe("https://heatwayve.app/why-one-programme");
    expect(metadata.openGraph.title).toBe("Why Heatwayve doesn’t sell you 50 programmes | Heatwayve");
    expect(metadata.twitter.description).toBe("You don’t need more choice. You need the same lifts long enough to watch them climb.");
  });

  it("emits Article, BreadcrumbList and FAQPage, with plain-text answers", () => {
    const { container } = render(<Page />);
    const docs = [...container.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent));
    expect(docs.map((d) => d["@type"]).sort()).toEqual(["Article", "BreadcrumbList", "FAQPage"]);
    const article = docs.find((d) => d["@type"] === "Article");
    expect(article.author).toEqual({ "@type": "Person", name: "Maya D." });
    expect(article.citation).toHaveLength(ONE_PROGRAMME_SOURCES.length);
    const faq = JSON.stringify(docs.find((d) => d["@type"] === "FAQPage"));
    expect(faq).not.toMatch(/\]\(\//);
  });

  it("dates the review from the build's git date, and states none without one", async () => {
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_ONE_PROGRAMME", "2026-12-07");
    const { default: Dated } = await import("../app/why-one-programme/page.jsx");
    render(<Dated />);
    expect(screen.getByText("How Heatwayve programmes · Maya D. · Last reviewed 7 December 2026")).toBeTruthy();
    cleanup();
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_ONE_PROGRAMME", "");
    const { default: Undated } = await import("../app/why-one-programme/page.jsx");
    render(<Undated />);
    expect(document.body.textContent).not.toContain("Last reviewed");
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

describe("claims match the engine", () => {
  it("MEV is the least we plan for, not the least that grows", () => {
    expect(allText()).not.toMatch(/least that (still )?grows/);
    expect(allText()).toMatch(/the least we plan for steady growth/);
  });

  it("glutes start lower than the big muscles", () => {
    expect(VOLUME_TARGETS.Glutes.mev).toBeLessThan(VOLUME_TARGETS.Quads.mev);
    expect(VOLUME_TARGETS.Glutes.mev).toBeLessThan(VOLUME_TARGETS.Chest.mev);
  });

  it("cooked is lighter weights, same session, and nothing moves", () => {
    expect(COOKED_LOAD).toBeLessThan(1);
    const picker = readFileSync(join(root, "components/SessionScreen.jsx"), "utf8");
    expect(picker).toMatch(/Lighter weights, same session\. Nothing today moves your numbers\./);
    const engine = readFileSync(join(root, "lib/progression.js"), "utf8");
    expect(engine).toMatch(/export function recordCookedSession/);
  });

  it("every source has a note and a DOI link", () => {
    for (const s of ONE_PROGRAMME_SOURCES) {
      expect(s.note).toBeTruthy();
      expect(s.url).toMatch(/^https:\/\/doi\.org\/10\./);
    }
  });

  it("house punctuation: no semicolons or em dashes in the copy", () => {
    expect(allText()).not.toMatch(/[;—]/);
  });
});

describe("rich text", () => {
  it("splits links and emphasis", () => {
    expect(richParts("**Loads progress.** See [the library](/library).")).toEqual([
      { text: "Loads progress.", strong: true }, { text: " See " }, { text: "the library", href: "/library" }, { text: "." },
    ]);
    expect(plainText("on the [volume landmarks](/volume-landmarks) page")).toBe("on the volume landmarks page");
  });
  it("llms text makes links absolute", () => {
    expect(oneProgrammeMarkdown("https://heatwayve.app").join("\n")).toContain("](https://heatwayve.app/volume-landmarks)");
  });
});

describe("discovery", () => {
  it("is in the sitemap, dated only when the build knows", async () => {
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_ONE_PROGRAMME", "2026-12-07");
    const rows = (await import("../app/sitemap.js")).default();
    expect(rows.find((r) => r.url === "https://heatwayve.app/why-one-programme").lastModified).toBe("2026-12-07");
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_ONE_PROGRAMME", "");
    const rows2 = (await import("../app/sitemap.js")).default();
    expect(rows2.find((r) => r.url === "https://heatwayve.app/why-one-programme")).not.toHaveProperty("lastModified");
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("is in llms.txt, and llms-full.txt prints the page", async () => {
    const { GET: llms } = await import("../app/llms.txt/route.js");
    const { GET: full } = await import("../app/llms-full.txt/route.js");
    expect(await llms().text()).toContain("https://heatwayve.app/why-one-programme");
    const text = await full().text();
    expect(text).toContain("# You don’t need fifty programmes. You need one that moves.");
    for (const f of ONE_PROGRAMME_FAQS) expect(text).toContain(f.q);
  });

  it("home, the footer and the overload page link to it", () => {
    for (const f of ["app/page.jsx", "components/ContentFooter.jsx"]) {
      expect(readFileSync(join(root, f), "utf8"), f).toContain('"/why-one-programme"');
    }
    expect(readFileSync(join(root, "lib/overload-copy.js"), "utf8")).toContain("(/why-one-programme)");
  });
});
