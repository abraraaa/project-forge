// scripts/revision-dates.mjs
// ─────────────────────────────────────────────────────────────────────────────
// Revision dates for the content pages, read from git when the site is built.
// next.config.mjs passes them to the app as env values; lib/site.js reads them.
//
// A date is the committer date (UTC, YYYY-MM-DD) of the last commit touching
// the files that page shows. When that can't be known, the date is null and
// the page states none: no git, no repository, a file with no commits, or a
// shallow clone whose cut falls inside the answer. Never the build date and
// never a guess.
//
// Shallow clones: a commit inside the fetched depth that touched a file is
// still the last commit to touch it (a shallow clone drops OLD history, not
// new). The boundary commit is different: it has no parent here, so git
// reports it as adding every file it holds. A hit on a boundary commit is
// therefore unknown, and returns null.
// ─────────────────────────────────────────────────────────────────────────────

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The files whose content each page shows. Directories cover everything below.
export const REVISION_SOURCES = {
  // The landmarks page, its share card, the term and FAQ copy (lib/site.js)
  // and the per-muscle table it prints.
  landmarks: ["app/volume-landmarks", "lib/site.js", "lib/volume-targets.js"],
  home: ["app/page.jsx"],
  // Library and anatomy page copy. The catalogue data has its own date,
  // LIBRARY_REVISED in lib/library.js.
  libraryPages: ["app/library", "app/anatomy", "components/ContentFooter.jsx"],
  // The progressive overload page, its words, and the landmark numbers and
  // source notes it reads.
  overload: ["app/progressive-overload", "lib/overload-copy.js", "lib/volume-targets.js", "lib/volume-audit.js"],
  // The one-programme page and its words.
  oneProgramme: ["app/why-one-programme", "lib/one-programme-copy.js"],
};

// Each /compare/<slug> page: its own words, plus the layout they share.
export const COMPARE_SLUGS = ["rp-hypertrophy", "hevy", "strong"];
/** @param {string} slug */
export const compareSources = (slug) => [`lib/compare/${slug}.js`, "app/compare", "lib/compare/index.js"];

/** Runs git in `cwd`; throws when git is missing or exits non-zero. */
function defaultRun(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 10_000,
  });
}

/** Unix seconds → "YYYY-MM-DD" in UTC. */
export function utcDay(seconds) {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/**
 * Last commit date touching any of `paths`, or null when it can't be known.
 * @param {string[]} paths repository paths, relative to `cwd`
 * @param {{ cwd?: string, run?: (args: string[], cwd: string) => string }} [opts]
 * @returns {string | null}
 */
export function lastCommitDate(paths, { cwd = process.cwd(), run = defaultRun } = {}) {
  try {
    const out = run(["log", "-1", "--format=%H %ct", "--", ...paths], cwd).trim();
    if (!out) return null;
    const [hash, seconds] = out.split(" ");
    if (!/^[0-9a-f]{40,64}$/.test(hash) || !/^\d+$/.test(seconds)) return null;
    if (run(["rev-parse", "--is-shallow-repository"], cwd).trim() === "true") {
      const shallowFile = resolve(cwd, run(["rev-parse", "--git-path", "shallow"], cwd).trim());
      const boundary = readFileSync(shallowFile, "utf8").split("\n").map((l) => l.trim());
      if (boundary.includes(hash)) return null;
    }
    return utcDay(Number(seconds));
  } catch {
    return null;
  }
}

/**
 * Every page's revision date.
 * @param {{ cwd?: string, run?: (args: string[], cwd: string) => string }} [opts]
 * @returns {{ landmarks: string | null, home: string | null, libraryPages: string | null, overload: string | null, oneProgramme: string | null, compare: Record<string, string | null> }}
 */
export function revisionDates(opts) {
  return {
    landmarks: lastCommitDate(REVISION_SOURCES.landmarks, opts),
    home: lastCommitDate(REVISION_SOURCES.home, opts),
    libraryPages: lastCommitDate(REVISION_SOURCES.libraryPages, opts),
    overload: lastCommitDate(REVISION_SOURCES.overload, opts),
    oneProgramme: lastCommitDate(REVISION_SOURCES.oneProgramme, opts),
    compare: Object.fromEntries(COMPARE_SLUGS.map((slug) => [slug, lastCommitDate(compareSources(slug), opts)])),
  };
}
