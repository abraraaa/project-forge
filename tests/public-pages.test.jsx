// @vitest-environment jsdom
// Public server pages: the 404 sits in the content column, and the volume
// landmarks set MEV/MAV/MRV in the text face (mono is for numerals).
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { T } from "../lib/tokens.js";
import { LIBRARY, muscleSlug } from "../lib/library.js";
import { VOLUME_TARGETS } from "../lib/volume-targets.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));

import NotFound from "../app/not-found.jsx";
import VolumeLandmarksPage from "../app/volume-landmarks/page.jsx";
import ExercisePage from "../app/library/[slug]/page.jsx";
import MusclePage from "../app/anatomy/[slug]/page.jsx";

afterEach(cleanup);

describe("404", () => {
  it("is a centred 640px column with the house copy", () => {
    const { container } = render(<NotFound />);
    const col = /** @type {HTMLElement} */ (container.firstElementChild);
    expect(col.style.maxWidth).toBe("640px");
    expect(col.style.margin).toBe("0px auto");
    expect(screen.getByText("Error 404")).toBeTruthy();
    expect(container.textContent).toContain("This page doesn’t exist, or it moved.");
    expect(screen.getByRole("link").textContent).toBe("Take me home");
    expect(screen.getByRole("link").querySelector("svg")).toBeNull();
  });
});

describe("volume landmarks", () => {
  it("sets the three abbreviations in the text face, not mono", () => {
    render(<VolumeLandmarksPage />);
    for (const abbr of ["MEV", "MAV", "MRV"]) {
      const label = screen.getAllByText(abbr).find((el) => el.tagName === "SPAN");
      expect(label, abbr).toBeTruthy();
      expect(label.style.fontFamily).toBe(T.text);
      expect(label.style.fontFamily).not.toBe(T.measured);
      expect(label.style.fontWeight).toBe("500");
    }
  });

  it("dates the review from the build's git date, and states none without one", async () => {
    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_LANDMARKS", "2026-11-29");
    const { default: Dated } = await import("../app/volume-landmarks/page.jsx");
    render(<Dated />);
    expect(screen.getByText("Volume landmarks · Last reviewed 29 November 2026")).toBeTruthy();
    cleanup();

    vi.resetModules();
    vi.stubEnv("HEATWAYVE_REVISED_LANDMARKS", "");
    const { default: Undated } = await import("../app/volume-landmarks/page.jsx");
    render(<Undated />);
    expect(screen.getAllByText("Volume landmarks").find((el) => el.tagName === "DIV")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Last reviewed");
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("links each muscle to its anatomy page and answers from the table", () => {
    render(<VolumeLandmarksPage />);
    const glutes = screen.getAllByRole("link").find((a) => a.textContent === "Glutes");
    expect(glutes.getAttribute("href")).toBe("/anatomy/glutes");
    const t = VOLUME_TARGETS.Glutes;
    expect(screen.getByRole("heading", { level: 3, name: "How many sets per week for glutes?" })).toBeTruthy();
    expect(document.body.textContent).toContain(`Glutes: ${t.mev} MEV, ${t.mav} MAV, ${t.mrv} MRV.`);
    expect(screen.getByRole("heading", { level: 2, name: "Junk volume" })).toBeTruthy();
    expect(document.body.textContent).toContain("No hard set is junk.");
    expect(screen.getByRole("heading", { level: 3, name: "Is there such a thing as junk volume?" })).toBeTruthy();
    const footer = screen.getByRole("contentinfo");
    expect(footer.querySelector("a[href='/library']")).toBeTruthy();
    expect(footer.querySelector("a[href='/anatomy']")).toBeTruthy();
    expect(footer.querySelector("a[href='/volume-landmarks']")).toBeTruthy();
    expect(footer.querySelector("a[href='/privacy']")).toBeTruthy();
  });
});

describe("exercise and muscle pages", () => {
  it("links the muscles an exercise trains, and the landmarks", async () => {
    const entry = LIBRARY.find((e) => e.slug === "barbell-back-squat");
    expect(entry).toBeTruthy();
    render(await ExercisePage({ params: Promise.resolve({ slug: entry.slug }) }));
    const primary = screen.getAllByRole("link").find((a) => a.textContent === entry.primary);
    expect(primary.getAttribute("href")).toBe(`/anatomy/${muscleSlug(entry.primary)}`);
    // Muscle-bar links underline in the rule colour, one pixel.
    expect(primary.style.textDecorationColor).toBe(T.rule);
    expect(primary.style.textDecorationThickness).toBe("1px");
    const landmarks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/volume-landmarks");
    expect(landmarks.length).toBeGreaterThan(0);
  });

  it("keeps the house headings and asks the set-count question", async () => {
    render(await MusclePage({ params: Promise.resolve({ slug: "glutes" }) }));
    expect(screen.getByRole("heading", { level: 2, name: /Trains it directly/ })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: /Trains it on the way past/ })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: /How many sets per week for glutes\?/ })).toBeTruthy();
  });
});
