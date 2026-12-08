// @ts-check
// lib/llms-doc.js
// /llms-full.txt — the library, the anatomy rankings and the volume table,
// from the same modules the pages render. No second copy of the numbers.

import { LIBRARY, exerciseDescription, allTrainedMuscles, contributorsFor, muscleSlug, getMuscleBySlug } from "./library.js";
import { getTempo } from "./exercise-tempo.js";
import { VOLUME_TARGETS, VOLUME_SOURCES } from "./volume-audit.js";
import {
  DESCRIPTION, TAGLINE, VOLUME_TERMS, canonicalUrl, volumeFaqs, volumeTableMarkdown,
} from "./site.js";
import { overloadMarkdown } from "./overload-copy.js";
import { oneProgrammeMarkdown } from "./one-programme-copy.js";
import { COMPARISONS, comparisonMarkdown } from "./compare/index.js";

export function buildLlmsFull() {
  /** @type {string[]} */
  const lines = [
    "# Heatwayve",
    "",
    DESCRIPTION,
    "",
    TAGLINE,
    "",
    "## Volume landmarks",
    "",
    canonicalUrl("/volume-landmarks"),
    "",
  ];

  for (const t of VOLUME_TERMS) {
    lines.push(`### ${t.abbr} — ${t.name}`, "", t.body, "");
  }

  lines.push("Weighted sets per week.", "", volumeTableMarkdown(), "", "## Questions", "");
  for (const f of volumeFaqs()) lines.push(`### ${f.q}`, "", f.a, "");

  lines.push("## Where the landmarks come from", "");
  for (const src of Object.values(VOLUME_SOURCES)) {
    lines.push(`- ${src.cite}${src.url ? ` (${src.url})` : ""}`);
    if (src.note) lines.push(`  ${src.note}`);
  }

  lines.push("", "## Progressive overload vs training to failure", "", canonicalUrl("/progressive-overload"), "");
  lines.push(...overloadMarkdown(canonicalUrl("/").replace(/\/$/, "")));

  lines.push("", "## Why one programme beats fifty", "", canonicalUrl("/why-one-programme"), "");
  lines.push(...oneProgrammeMarkdown(canonicalUrl("/").replace(/\/$/, "")));

  lines.push("", "## Compared with other apps", "");
  for (const c of COMPARISONS) lines.push(...comparisonMarkdown(c, canonicalUrl("/").replace(/\/$/, "")));

  lines.push("", "## Anatomy", "", `Index: ${canonicalUrl("/anatomy")}`, "");
  for (const muscle of allTrainedMuscles()) {
    const target = VOLUME_TARGETS[muscle];
    lines.push(`### ${muscle}`, "", canonicalUrl(`/anatomy/${muscleSlug(muscle)}`), "");
    if (target) {
      lines.push(`Landmarks, weighted sets per week: MEV ${target.mev}, MAV ${target.mav}, MRV ${target.mrv}.`, "");
    }
    for (const c of contributorsFor(muscle)) {
      const kind = c.isPrimary ? "direct" : "on the way past";
      lines.push(`- ${c.entry.name} — ${c.share.toFixed(2)} of a set (${kind}) — ${canonicalUrl(`/library/${c.entry.slug}`)}`);
    }
    lines.push("");
  }

  lines.push("## Exercise library", "", `Index: ${canonicalUrl("/library")}`, "");
  for (const e of LIBRARY) {
    const tempo = getTempo(e.name);
    lines.push(`### ${e.name}`, "", canonicalUrl(`/library/${e.slug}`), "", exerciseDescription(e), "");
    const primaryHref = getMuscleBySlug(muscleSlug(e.primary))
      ? ` — ${canonicalUrl(`/anatomy/${muscleSlug(e.primary)}`)}`
      : "";
    lines.push(`Primary: ${e.primary} (1.00)${primaryHref}`);
    for (const s of e.secondary) {
      const href = getMuscleBySlug(muscleSlug(s.muscle))
        ? ` — ${canonicalUrl(`/anatomy/${muscleSlug(s.muscle)}`)}`
        : "";
      lines.push(`- ${s.muscle}: ${s.weight}${href}`);
    }
    if (tempo?.tempo) lines.push(`Tempo: ${tempo.tempo}`);
    else if (tempo) lines.push("Tempo: Hold, don't count reps.");
    lines.push(`Progression: ${e.progression}`);
    if (e.swaps.length) lines.push(`Swaps: ${e.swaps.map((s) => s.name).join(", ")}`);
    lines.push("");
  }

  return lines.join("\n");
}
