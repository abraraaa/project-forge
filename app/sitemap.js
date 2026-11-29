// app/sitemap.js → served as /sitemap.xml by Next.
// Only the public, state-independent routes. /session is app-state-dependent
// (bounces without an intent/draft, and is marked noindex); /diag-* and /api
// are excluded here and disallowed in robots.js.
// Relative import, not the @/ alias: scripts/indexnow.mjs loads this module
// under plain node to submit exactly the URLs we publish, and the alias only
// resolves inside Next's bundler. One list, two consumers, no drift.
import { LIBRARY, LIBRARY_REVISED, allTrainedMuscles, muscleSlug } from "../lib/library.js";
import { HOME_UPDATED, VOLUME_LANDMARKS_MODIFIED } from "../lib/site.js";

export const BASE = "https://heatwayve.app";

// lastmod only where a revision date is real. Library and anatomy share
// LIBRARY_REVISED. Home and the landmarks page use HOME_UPDATED and
// VOLUME_LANDMARKS_MODIFIED in lib/site.js — bump those when that copy
// changes. Privacy has no such date, so it carries none: an absent lastmod
// is a smaller lie than a fresh one.

export default function sitemap() {
  return [
    { url: `${BASE}/`, changeFrequency: "monthly", priority: 1, lastModified: HOME_UPDATED },
    // /performance and /profile are NOT here, and /session never was. All
    // three are ssr:false shells: a crawler gets an empty document, so listing
    // them asked search engines to index nothing and spent crawl budget doing
    // it. The rule is now stated once and applied consistently — app surfaces
    // are not content. The readable versions of what they do live on
    // /volume-landmarks and /anatomy, which render fully on the server.
    { url: `${BASE}/library`, changeFrequency: "monthly", priority: 0.7, lastModified: LIBRARY_REVISED },
    // The concept piece. Higher priority than a single exercise page: it is
    // the thing the library pages cite, and the query it answers ("how many
    // sets per week") is asked far more often than any one movement.
    { url: `${BASE}/volume-landmarks`, changeFrequency: "yearly", priority: 0.8, lastModified: VOLUME_LANDMARKS_MODIFIED },
    { url: `${BASE}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    // Per-muscle contribution rankings. Same lastmod as the library: they are
    // generated from the same anatomy data, so they revise together.
    { url: `${BASE}/anatomy`, changeFrequency: "monthly", priority: 0.7, lastModified: LIBRARY_REVISED },
    ...allTrainedMuscles().map((m) => ({
      url: `${BASE}/anatomy/${muscleSlug(m)}`,
      changeFrequency: "monthly",
      priority: 0.6,
      lastModified: LIBRARY_REVISED,
    })),
    ...LIBRARY.map((e) => ({
      url: `${BASE}/library/${e.slug}`,
      changeFrequency: "monthly",
      priority: 0.5,
      lastModified: LIBRARY_REVISED,
    })),
  ];
}
