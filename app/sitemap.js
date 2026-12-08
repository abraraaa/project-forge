// app/sitemap.js → served as /sitemap.xml by Next.
// Only the public, state-independent routes. /session is app-state-dependent
// (bounces without an intent/draft, and is marked noindex); /diag-* and /api
// are excluded here and disallowed in robots.js.
// Relative import, not the @/ alias: scripts/indexnow.mjs loads this module
// under plain node to submit exactly the URLs we publish, and the alias only
// resolves inside Next's bundler. One list, two consumers, no drift.
import { LIBRARY, LIBRARY_REVISED, allTrainedMuscles, muscleSlug } from "../lib/library.js";
import { HOME_UPDATED, LIBRARY_PAGES_REVISED, OVERLOAD_MODIFIED, ONE_PROGRAMME_MODIFIED, VOLUME_LANDMARKS_MODIFIED, compareModified, laterDate } from "../lib/site.js";
import { COMPARISONS } from "../lib/compare/index.js";

export const BASE = "https://heatwayve.app";

// lastmod only where a revision date is real. Home, the landmarks page and
// the library/anatomy page copy are dated from git at build time (lib/site.js);
// when the build couldn't know a date it is null and the URL carries no
// lastmod. Library and anatomy take the later of that and LIBRARY_REVISED
// (catalogue data). Privacy has no such date, so it carries none: an absent
// lastmod is a smaller lie than a fresh one. Under plain node (IndexNow) the
// git dates are absent; only the URLs are used there.

const libraryLastMod = laterDate(LIBRARY_REVISED, LIBRARY_PAGES_REVISED);
const lastmod = (date) => (date ? { lastModified: date } : {});

export default function sitemap() {
  return [
    { url: `${BASE}/`, changeFrequency: "monthly", priority: 1, ...lastmod(HOME_UPDATED) },
    // /performance and /profile are NOT here, and /session never was. All
    // three are ssr:false shells: a crawler gets an empty document, so listing
    // them asked search engines to index nothing and spent crawl budget doing
    // it. The rule is now stated once and applied consistently — app surfaces
    // are not content. The readable versions of what they do live on
    // /volume-landmarks and /anatomy, which render fully on the server.
    { url: `${BASE}/library`, changeFrequency: "monthly", priority: 0.7, lastModified: libraryLastMod },
    // The concept piece. Higher priority than a single exercise page: it is
    // the thing the library pages cite, and the query it answers ("how many
    // sets per week") is asked far more often than any one movement.
    { url: `${BASE}/volume-landmarks`, changeFrequency: "yearly", priority: 0.8, ...lastmod(VOLUME_LANDMARKS_MODIFIED) },
    // Its companion on effort: how hard each of those sets should be.
    { url: `${BASE}/progressive-overload`, changeFrequency: "yearly", priority: 0.8, ...lastmod(OVERLOAD_MODIFIED) },
    // Why the programme is one programme: the three variables, and what moves.
    { url: `${BASE}/why-one-programme`, changeFrequency: "yearly", priority: 0.8, ...lastmod(ONE_PROGRAMME_MODIFIED) },
    ...COMPARISONS.map((c) => ({
      url: `${BASE}/compare/${c.slug}`, changeFrequency: "monthly", priority: 0.6, ...lastmod(compareModified(c.slug)),
    })),
    { url: `${BASE}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    // Per-muscle contribution rankings. Same lastmod as the library: they are
    // generated from the same anatomy data, so they revise together.
    { url: `${BASE}/anatomy`, changeFrequency: "monthly", priority: 0.7, lastModified: libraryLastMod },
    ...allTrainedMuscles().map((m) => ({
      url: `${BASE}/anatomy/${muscleSlug(m)}`,
      changeFrequency: "monthly",
      priority: 0.6,
      lastModified: libraryLastMod,
    })),
    ...LIBRARY.map((e) => ({
      url: `${BASE}/library/${e.slug}`,
      changeFrequency: "monthly",
      priority: 0.5,
      lastModified: libraryLastMod,
    })),
  ];
}
