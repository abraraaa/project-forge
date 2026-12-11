// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import BodyMap from "@/components/BodyMap";
import { FRONT, BACK } from "@/lib/body-figure";
import { allTrainedMuscles, muscleSlug } from "@/lib/library";

// The real Link schedules prefetch work that can outlive jsdom teardown.
vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));
afterEach(cleanup);

describe("anatomy body map", () => {
  it("draws every trained muscle, and nothing the library doesn't know", () => {
    const drawn = new Set([...Object.keys(FRONT), ...Object.keys(BACK)]);
    expect([...drawn].sort()).toEqual([...allTrainedMuscles()].sort());
  });

  it("links each muscle to its page, once per figure it shows on", () => {
    const { getAllByRole } = render(<BodyMap/>);
    const links = getAllByRole("link");
    expect(links).toHaveLength(Object.keys(FRONT).length + Object.keys(BACK).length);
    const chest = links.find((a) => a.getAttribute("aria-label") === "Chest");
    expect(chest.getAttribute("href")).toBe(`/anatomy/${muscleSlug("Chest")}`);
  });

  it("paints no depth encoding: muscle paths carry no inline fill", () => {
    const { container } = render(<BodyMap/>);
    const muscles = container.querySelectorAll(".forge-body-muscle path");
    expect(muscles.length).toBeGreaterThan(30);
    muscles.forEach((p) => expect(p.getAttribute("fill")).toBeNull());
  });
});
