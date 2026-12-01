// @ts-check
// lib/compare/index.js
// The /compare/* pages: one data module each, rendered by
// app/compare/[slug]/page.jsx and printed in /llms-full.txt.

import { RP_HYPERTROPHY } from "./rp-hypertrophy.js";
import { HEVY } from "./hevy.js";
import { STRONG } from "./strong.js";

/**
 * A block is a paragraph (links written [text](/path)) or a labelled list.
 * @typedef {string | { lead?: string, items: string[] }} Block
 * @typedef {{
 *   slug: string, competitor: string, published: string, checked: string, checkedFrom: string,
 *   title: string, description: string, socialTitle: string, socialDescription: string,
 *   eyebrow: string, h1: string, intro: string[],
 *   table: { rows: [string, string, string][] },
 *   sections: { id: string, heading: string, blocks: Block[] }[],
 *   faqs: { q: string, a: string }[],
 *   sources: { name: string, url: string | null, note: string }[],
 *   closing: string,
 * }} Comparison
 */

/** @type {Comparison[]} */
export const COMPARISONS = [RP_HYPERTROPHY, HEVY, STRONG];

/** @param {string} slug */
export function getComparison(slug) {
  return COMPARISONS.find((c) => c.slug === slug) ?? null;
}

export const COMPARE_AUTHOR = "Maya D.";

/** @param {string} iso "2026-12-01" → "1 December 2026" */
function longDate(iso) {
  const M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${M[Number(m) - 1]} ${y}`;
}

/** @param {Comparison} c */
export function factsLine(c) {
  return `Based on what was publicly listed on ${longDate(c.checked)}, from ${c.checkedFrom}. Apps change, so check the current listing before you decide.`;
}

/**
 * The page as markdown, for /llms-full.txt.
 * @param {Comparison} c
 * @param {string} origin
 */
export function comparisonMarkdown(c, origin) {
  const abs = (/** @type {string} */ s) => s.replace(/\]\((\/[^)]*)\)/g, (_, p) => `](${origin}${p})`);
  const lines = [`### ${c.h1}`, "", `${origin}/compare/${c.slug}`, "", factsLine(c), ""];
  for (const p of c.intro) lines.push(abs(p), "");
  lines.push(`| | Heatwayve | ${c.competitor} |`, "|---|---|---|");
  for (const r of c.table.rows) lines.push(`| ${r.join(" | ")} |`);
  lines.push("");
  for (const sec of c.sections) {
    lines.push(`#### ${sec.heading}`, "");
    for (const b of sec.blocks) {
      if (typeof b === "string") lines.push(abs(b), "");
      else {
        if (b.lead) lines.push(b.lead, "");
        for (const i of b.items) lines.push(`- ${abs(i)}`);
        lines.push("");
      }
    }
  }
  lines.push("#### Questions", "");
  for (const f of c.faqs) lines.push(`**${f.q}**`, "", f.a, "");
  lines.push("#### Where these facts come from", "");
  for (const s of c.sources) lines.push(`- ${s.name}${s.url ? ` (${s.url})` : ""}: ${abs(s.note)}`);
  lines.push("");
  return lines;
}
