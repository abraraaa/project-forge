# Heatwayve

Review the diff for bugs, regressions, and claims the code does not support. Stay quiet when nothing material is wrong: no style notes, no naming notes, no drive-by refactors, no comments that only restate the change. A missing test is worth a comment only when it is the pin for a rule below (contrast, the viewport ratchet, the privacy notice, an engine claim). If you are not sure a finding ships, skip it.

Do not suggest weakening a protection to make a change easier to test or review. Flag a pull request that does.

## Accessibility

Text clears 4.5:1 on `--ground` and `--surface` in both modes. Non-text marks and glyphs clear 3:1. `tests/contrast-tokens.test.js` measures the hexes in `app/globals.css`. A palette change that updates only some copies is a bug: the same colours live in `app/globals.css`, `lib/tokens.js`, `lib/chart-style.js`, the share card, and `app/opengraph-image.jsx`.

Check colours derived from a token, not only the token that moved. Dark `--commit` is near-white, so `--press-lift` (`color-mix` of `--commit` with white) can fall to about 1:1 and the press state disappears. `--under` is the below-MEV mark and has to be re-tuned when the ground moves, or it drops under 3:1.

`app/layout.jsx` sets `viewportFit: "cover"`, so an installed iPhone has a real `env(safe-area-inset-*)`. The shell owns the top inset and the viewport height: `.forge-page` in `app/globals.css`, wired from `app/layout.jsx`. `tests/viewport-contract.test.js` ratchets this. Flag a new `safe-area-inset-top`, or a new `vh`/`dvh` height, outside that shell and the grandfathered files listed in the test. Bottom padding on sheets and toasts via `safe-area-inset-bottom` is correct. Do not remove `viewportFit: "cover"`: without it every inset resolves to 0 and the home-indicator padding dies.

A sticky or fixed bar must not pad itself by the top inset (that leaves a blank band while scrolling) and must not sit flush in a way that hides headings. Offset with `top: env(safe-area-inset-top)`, and include that inset in `scroll-margin-top` on the targets. Side insets belong to `.forge-wide`, not to each screen.

Focusable inputs stay at least 16px. Do not bring back `maximumScale` or `userScalable: false` on the viewport.

An accessible name that hard-codes a count ("the latest 8 weeks") is wrong when the rendered set can be shorter. Use the real length.

## Dates and legal pages

Sitemap `lastmod`, Article `dateModified`, and visible "Last reviewed" lines come from git at build time: `scripts/revision-dates.mjs` writes `HEATWAYVE_REVISED_*`, and `lib/site.js` reads them through `revisedDate`. Do not hand-type those dates. A page that shows new content needs its files added to `REVISION_SOURCES` or `compareSources`, or the date stays stale. When git cannot know the date, the surface omits it. Never substitute the build date or a guess.

`LIBRARY_REVISED` in `lib/library.js` is the catalogue's own date. Do not use it as a rotation or re-plan seed: bumping it for the sitemap then makes every block look drifted.

`TRAINER_TERMS_SINCE` in `lib/trainer-terms.js` moves only together with `TRAINER_TERMS_VERSION` and the terms text. A new date on the old version tells trainers the terms changed, and that carrying on accepts them, without anyone being asked.

`app/privacy/page.jsx` exports a hand-typed `UPDATED`. It moves in the same pull request as the behaviour the notice describes. `tests/privacy.test.js` pins the claims that live in code (region, cookies, retention, what a look logs). A privacy, storage, or trainer-access change that leaves the notice behind is a bug.

First-published dates (`VOLUME_LANDMARKS_PUBLISHED`, `OVERLOAD_PUBLISHED`) stay on the first commit. Do not refresh them.

## Privacy and trainer looks

A full look is a write the client can see. `dbLogFullLook` in `lib/trainer-store.js` rewrites that client's access-log ring (newest 20), bumps `look_count`, and sets `last_used_at` (the roster's `lastLooked`). It runs, before any client data is read, from `app/api/trainer/client/route.js`, `app/api/trainer/change/route.js`, `app/api/trainer/export/route.js`, and `app/api/trainer/note/route.js`. `{ ref: "me" }` is the trainer's own training and logs nothing.

Do not call those routes from a render, a default selection, or a background refresh. Opening `/trainer` must not record a look on whoever is first on the roster. A preview that is not an intentional look needs a path that does not log. Flag any new log of lifter or trainer activity that the pull request does not justify, and that `app/privacy/page.jsx` does not already describe.

## Copy and the training engine

Marketing pages, FAQ JSON-LD, `/llms-full.txt`, the README, and in-app strings have to describe what the engine does. The progression lines in `lib/overload-copy.js` change with `lib/progression.js`.

In `decideMovement`, a moderate miss is `DROP_5` and a heavy miss is `DROP_10`. A hold is a light miss, or a completed set at RIR 0 or 1. Copy that says a failed session "just holds" is false, including in structured data.

Assisted lifts progress by taking assistance away (`progressesByLoad`). The ordinary `computeNextPrescription` path must see the catalogue `loadType` (`knownContext` in `lib/session-engine.js`), not only whatever the record stored. An assisted add that increases the assisting weight is the wrong direction.

A power lift's rep target never climbs on a stall (Power Clean stays at 3). Its load still adds when the set clears the power RIR threshold (Power Clean adds at RIR 3). Below-MEV copy is "less still counts, it just builds more slowly". Do not claim a muscle grows nothing under MEV, and do not bring back "junk volume" (`tests/acsm-copy.test.js`). Deload copy that promises less volume has to match the set count the card actually prescribes.

A new live exercise whose name matches `TRAVEL_PATTERNS` in `lib/travel.js` needs an explicit `TRAVEL_TWINS` entry. Those patterns run after the twins and will send a rear-delt "pec deck" to Sliding Fly (chest), or a rear-delt row down the `\brow\b` path.

MCP reads in `lib/mcp-server.js` and `lib/coach-context.js`: if a caller's `asOf` is dropped, say so in every dated tool. Do not present an older session's loads or deload state as today. Every section of a snapshot respects the same cutoff.

Sync status in `lib/storage.js`: "held" / "Goes up with the next sync" is only for a retryable failure (409 or 5xx). A 400 or a 413 (the sync route's body cap) fails the same way every time and must not be described as held.

## Brand copy

These two strings are locked. Flag a pull request that changes them, including a rewrite that leaves the constants and pastes new words into the README, `public/manifest.json`, `lib/share-card.js`, or an Open Graph alt.

- `TAGLINE` in `lib/site.js`: `Train with purpose. Feel it work.`
- `DESCRIPTION` in `lib/site.js`: `Evidence-based strength training that listens to every set, keeps each muscle's weekly volume honest, and is beautiful to use.`

`HOME_PITCH` is that description, said once. Do not repeat it in the homepage `<noscript>` block.

The older line "Evidence-based training built around effective stimulus. Less junk volume, more growth, all made beautiful." is retired. Do not restore it.

## Protections

Flag any change that loosens a protection. Do not recommend loosening one.

- Passkeys (`lib/auth-server.js`) are an optional lock on destructive operations and the photo layer, not an account system. A credential counts only when it has a stored `publicKey` (`hasRealPasskey`). Legacy id-only credentials are not a lock. Login verifies the assertion. HMAC challenges fail closed when the secret is missing. Do not drop the signature check, widen who counts as authenticated, or skip the gate on sync DELETE.
- `app/api/cron/*`, `app/api/indexnow`, and the cron-backed diag routes (`db-import`, `identity-backfill`, `name-census`, `passkey-census`) require `Authorization: Bearer CRON_SECRET` and fail closed when it is unset. `app/api/diag/identity-backfill/admin`, `identity-backfill/apply`, and `diag/trainers` use `requireAdminCeremony` instead, and that is the gate to keep. Do not make any of these public, skip their check, or log the secret. A ceremony-gated route is not missing `CRON_SECRET`.
- Vercel Deployment Protection stays on for preview deployments. Flag a change that turns it off, commits a protection-bypass secret, sends `x-vercel-protection-bypass`, or makes a preview URL public. Do not suggest disabling it so a review can reach the deployment.
- Do not weaken `lib/rate-limit.js`, the trainer gate (`lib/trainer-session.js`), or cookie flags that `tests/privacy.test.js` pins.
