// app/llms.txt/route.js
// ─────────────────────────────────────────────────────────────────────────────
// /llms.txt — the llmstxt.org convention: a plain-markdown index that tells
// language models what this site is and which pages answer what. The library
// is the discovery surface — someone asking an assistant "what hits rear
// delts" or "how do I tempo a hip thrust" should land on the page that
// answers it. Built from lib/library.js, so it can never disagree with the
// pages it indexes (same source the sitemap draws from).
// ─────────────────────────────────────────────────────────────────────────────

import { LIBRARY, exerciseDescription, allTrainedMuscles, contributorsFor, muscleSlug } from "@/lib/library";
import { DESCRIPTION, volumeTableMarkdown } from "@/lib/site";
import { COMPARISONS } from "@/lib/compare";

export const dynamic = "force-static";

export function GET() {
  const lines = [
    "# Heatwayve",
    "",
    `> ${DESCRIPTION}`,
    "",
    "Full reference: https://heatwayve.app/llms-full.txt",
    "",
    "## Weekly set landmarks",
    "",
    "Weighted sets per week.",
    "",
    volumeTableMarkdown(),
    "",
    "The reference material below is generated from the same constants the app",
    "computes with, so it cannot drift from the product: per-exercise muscle",
    "contributions, per-muscle weekly set landmarks, and the share of a set each",
    "movement credits to each muscle.",
    "",
    "## Training volume",
    "",
    "- [Volume landmarks](https://heatwayve.app/volume-landmarks): what MEV, MAV and",
    "  MRV mean, the per-muscle weekly set targets Heatwayve audits against, and how a",
    "  single set is apportioned across the muscles that did the work.",
    "- [Progressive overload vs training to failure](https://heatwayve.app/progressive-overload):",
    "  why sets stopped one to three reps short of failure grow as well as sets taken to",
    "  failure, when a set to failure is worth it, and how Heatwayve progresses from logged effort.",
    "- [Why one programme beats fifty](https://heatwayve.app/why-one-programme): the few",
    "  variables that build strength and muscle (weekly hard sets, effort close to failure,",
    "  steady progression), and why Heatwayve keeps one programme and tunes it to you.",
    "",
    "## Compared with other apps",
    "",
    ...COMPARISONS.map((c) => `- [${c.socialTitle}](https://heatwayve.app/compare/${c.slug}): ${c.description}`),
    "",
    "## Anatomy — what trains each muscle",
    "",
    "One page per muscle, ranking every movement by the SHARE OF A SET it credits",
    "to that muscle (1.00 = a full set, 0.30 = three-tenths). This is the question",
    "the training literature cannot answer for you: meta-analyses give weekly set",
    "targets, not per-exercise apportionment.",
    "",
    `- [Anatomy index](https://heatwayve.app/anatomy): all ${allTrainedMuscles().length} muscles`,
    ...allTrainedMuscles().map((m) =>
      `- [What trains ${m.toLowerCase()}](https://heatwayve.app/anatomy/${muscleSlug(m)}): ${contributorsFor(m).length} movements, ranked by contribution`),
    "",
    "## Exercise library",
    "",
    "One page per movement: weighted muscle contributions (the same numbers the",
    "volume audit trains on), tempo prescription, progression category, and",
    "approved alternatives.",
    "",
    `- [Library index](https://heatwayve.app/library): all ${LIBRARY.length} movements, grouped by muscle`,
    ...LIBRARY.map((e) => `- [${e.name}](https://heatwayve.app/library/${e.slug}): ${exerciseDescription(e)}`),
    "",
    "## App",
    "",
    "These are application surfaces, not readable pages — they render client-side",
    "from local data and serve an empty document to a crawler. Listed for context",
    "about what the product does; the readable material is above.",
    "",
    "- [Heatwayve](https://heatwayve.app/): today's session, the week rhythm, progression",
    "- [Performance Lab](https://heatwayve.app/performance): 1RM trends, weekly volume vs landmarks, consistency",
    "",
  ];
  return new Response(lines.join("\n"), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
