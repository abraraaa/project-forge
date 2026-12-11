"use client";

// app/locker-room/page.jsx
// ─────────────────────────────────────────────────────────────────────────────
// THE LOCKER ROOM — Forge's body surface (boss decision 2026-07-21): the Lab
// is what you lift; the Locker Room is what it's doing to you. Bodyweight
// chart UNGATED on top (always metro-safe); photos are a hidden layer behind
// "Show photos" — the toggle IS the auth boundary. Fail-modest every visit:
// photos never render until asked. The photo cookie (httpOnly, path-scoped)
// opens them for 60 minutes after a Face ID (boss, 2026-12-11: about one
// workout), so flipping in and out is zero-prompt; after the hour the
// ceremony runs again (lib/photo-lock). "Hide photos" flips back to chart-only
// at any time. Copy: functional drafts — joint intimacy pass pending.
//
// Boss decisions (2026-07-21) built in:
//   - ONE ceremony per visit: tokens ride the in-memory auth session
//     (lib/auth-session); Face ID only when no live token exists.
//   - "Add photo" lives here too, any time — tagged with the most recent
//     bodyweight, then a gentle ask whether to update the weight; declining
//     keeps the latest-known tag.
//   - Until photos exist this page is JUST the bodyweight history chart
//     (sourced from session-record snapshots — the timeline predates the
//     photo feature) with a quiet invitation to add the first photo.
//   - Delete-a-photo (the metro clause): per-photo, behind a confirm,
//     token-gated at the API. Regret must be reversible.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { T, DISPLAY } from "@/lib/tokens";
import Glyph from "@/components/Glyph";
import { P, BW, getLocalProfile, pushNow } from "@/lib/storage";
import { haptic } from "@/lib/a11y";
import { ensurePhotoAccess } from "@/lib/auth-session";
import { preparePhoto, uploadPhoto, deletePhoto, fetchPhotoIndex, fetchPhotoObjectUrl } from "@/lib/photos";
import { todayLocalIso, parseLocalDate } from "@/lib/dates";
import BodyweightDrum from "@/components/BodyweightDrum";
import BodyweightEditModal from "@/components/BodyweightEditModal";
import { BTN } from "@/components/ui";

// ── Prefetch/eviction geometry — pure, exported, and PINNED ──────────────────
// The bounded-window loader that replaced the N+1 reveal (#264) is a real
// contract: which frames load, in what order, and which get revoked. An
// external review rightly noted it was undone-able by the next "harmless"
// refactor because nothing tested it. These two pure functions ARE that
// contract; tests/locker-window.test.js pins them.
export const PREFETCH = 6;   // frames each side to preload (<=13 photos load whole)
export const EVICT = 9;      // frames each side to keep; beyond this, revoke

// Indices to load around `center`, CENTRE-OUTWARD so the frame the user is
// actually looking at — and its immediate neighbour across a drag — are
// requested FIRST, not queued behind their own prefetch. This is the external
// review's point 1: on a slow link the visible frame must not compete equally
// with the six frames past it.
export function photoWindowIndices(center, length, prefetch = PREFETCH) {
  if (!length) return [];
  const lo = Math.max(0, center - prefetch);
  const hi = Math.min(length - 1, center + prefetch);
  const out = [];
  const push = (i) => { if (i >= lo && i <= hi && !out.includes(i)) out.push(i); };
  push(center);
  for (let d = 1; d <= prefetch; d++) { push(center + d); push(center - d); }
  return out;
}

// True when frame `i` should have its object URL revoked: outside the keep-band,
// or `i < 0` meaning the frame is no longer in the list at all (e.g. deleted).
export function outsideEvictBand(i, center, evict = EVICT) {
  return i < 0 || i < center - evict || i > center + evict;
}

export default function LockerRoom() {
  const router = useRouter();
  // Hydration-safe (#76): SSR renders the empty shell; the first client
  // render matches it (mounted=false), and localStorage-derived content
  // appears after mount. Without the gate, the lazy P.getActive() read made
  // the first client render diverge from the server HTML and React threw
  // away the tree (silent in prod, flagged in dev).
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the canonical two-pass hydration gate; runs once
  useEffect(() => setMounted(true), []);
  const [profile] = useState(() => (typeof window !== "undefined" ? P.getActive() : null));
  const [token, setToken] = useState(null);
  const [shown, setShown] = useState(false); // "Show photos" toggle — fail-modest each visit
  const [photos, setPhotos] = useState(null);
  const [urls, setUrls] = useState({});
  const [pos, setPos] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [lockAt, setLockAt] = useState(null); // performance.now() when the photo lock shuts (lib/photo-lock)
  const lockGenRef = useRef(0); // bumped at each lock, so a fetch that lands after it is dropped
  const shownRef = useRef(false);
  const curveRef = useRef(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [askBw, setAskBw] = useState(null); // date just uploaded, awaiting the weight question
  const [bwDraft, setBwDraft] = useState(75);
  const [showDrum, setShowDrum] = useState(false);
  const [bwEditOpen, setBwEditOpen] = useState(false);
  // Then vs now: holding the photo (or the button under it) shows the first
  // frame until you let go. Where it shows, without dragging blind.
  const [comparing, setComparing] = useState(false);
  const holdRef = useRef(null);
  // When the compare button's last press-and-hold let go, so the click that
  // follows a hold isn't read as a toggle.
  const cmpHeldRef = useRef({ down: false, at: 0 });
  const trackRef = useRef(null);
  const lastSnapRef = useRef(0);
  const urlsRef = useRef({});
  const inflightRef = useRef(new Set());
  const [failed, setFailed] = useState(new Set()); // dates whose fetch died — tappable to retry

  useEffect(() => () => { Object.values(urlsRef.current).forEach((u) => URL.revokeObjectURL(u)); }, []);

  // The door shuts the moment the page stops being looked at: app switch,
  // tab switch, lock screen. The stage is blanked in the event itself (a
  // direct style write, no render to wait for) so the switcher's snapshot
  // has nothing to show, then the layer closes. Coming back is one tap,
  // with no prompt inside the hour the photo lock allows.
  useEffect(() => {
    // pagehide always shuts: on iOS it can be the only signal a backgrounded
    // PWA gets, with visibilityState still reading "visible".
    const shut = (e) => {
      if (e.type === "visibilitychange" && document.visibilityState !== "hidden") return;
      if (trackRef.current) trackRef.current.style.visibility = "hidden";
      setShown(false);
      setConfirmDelete(false);
      setComparing(false);
    };
    document.addEventListener("visibilitychange", shut);
    window.addEventListener("pagehide", shut);
    return () => {
      document.removeEventListener("visibilitychange", shut);
      window.removeEventListener("pagehide", shut);
    };
  }, []);

  // The lock reaches the page too: at the hour every loaded frame is dropped,
  // whether the layer is open or was hidden earlier, and an open stage blanks
  // and closes. A fetch still in flight at that moment is discarded when it
  // lands. (Photo responses are no-store, so the next look asks again.)
  useEffect(() => { shownRef.current = shown; }, [shown]);
  useEffect(() => {
    if (lockAt == null) return;
    const t = setTimeout(() => {
      lockGenRef.current += 1;
      const wasOpen = shownRef.current;
      if (trackRef.current) trackRef.current.style.visibility = "hidden";
      for (const u of Object.values(urlsRef.current)) URL.revokeObjectURL(u);
      urlsRef.current = {};
      inflightRef.current.clear();
      setUrls({});
      setToken(null);
      setLockAt(null);
      setShown(false);
      setConfirmDelete(false);
      setComparing(false);
      if (wasOpen) setErr("The hour's up, so the photos locked again. Face ID opens them.");
    }, Math.max(0, lockAt - performance.now()));
    return () => clearTimeout(t);
  }, [lockAt]);

  // Mint ONE photo's object URL, deduped: skip if already loaded or in flight.
  // (Was called in a loop over every photo on reveal — the N+1 full-res fetch
  // our own audit + an external review both flagged. Now driven by the window
  // below, so only a bounded neighbourhood is ever fetched.)
  // An <img> that mounts but can't DECODE its blob paints nothing while
  // urls[date] exists — the one failure the fetch-level state can't see.
  // Treat it identically: drop the dud URL, mark failed, offer the retry.
  const onImgError = useCallback((date) => {
    const u = urlsRef.current[date];
    if (u) { URL.revokeObjectURL(u); delete urlsRef.current[date]; }
    setUrls((prev) => { const n = { ...prev }; delete n[date]; return n; });
    setFailed((prev) => new Set(prev).add(date));
  }, []);

  const mintUrl = useCallback((tok, date) => {
    if (urlsRef.current[date] || inflightRef.current.has(date)) return;
    inflightRef.current.add(date);
    const gen = lockGenRef.current;
    setFailed((prev) => { if (!prev.has(date)) return prev; const n = new Set(prev); n.delete(date); return n; });
    fetchPhotoObjectUrl(profile, tok, date)
      .then((u) => {
        if (gen !== lockGenRef.current) { if (u) URL.revokeObjectURL(u); return; }
        inflightRef.current.delete(date);
        if (u) { urlsRef.current[date] = u; setUrls((prev) => ({ ...prev, [date]: u })); }
        // A null is a real outcome (timeout, auth lapse, 404) — surface
        // it. Silent null painted a permanent white frame with no retry.
        else setFailed((prev) => new Set(prev).add(date));
      })
      .catch(() => { if (gen !== lockGenRef.current) return; inflightRef.current.delete(date); setFailed((prev) => new Set(prev).add(date)); });
  }, [profile]);

  // Bounded prefetch window + LRU eviction (geometry in photoWindowIndices /
  // outsideEvictBand above). The window keeps the drag smooth (neighbours load
  // before you reach them); anything past the keep-band is revoked so a long
  // timeline never holds every full-res frame (or trips the 90/min read limit).
  // A collection that fits in the window loads fully — today's small collections
  // behave EXACTLY as before; the bounding only engages past the window.
  const syncWindow = useCallback((center, tok, list) => {
    // NOT guarded on `tok`: access can be COOKIE-based, where `tok` is null
    // but the httpOnly hw_photos cookie authenticates every /api/photos GET
    // (fetch sends it same-origin). The old `!tok` guard skipped all image
    // loading on the cookie path — the "photo shows, or white space"
    // intermittency (root-caused 2026-08-04). `shown` already proves access:
    // reveal() only renders after the index GET succeeds. A truly-expired
    // credential surfaces as a per-frame retry, not a blank.
    if (!list?.length) return;
    for (const i of photoWindowIndices(center, list.length)) mintUrl(tok, list[i].date);
    // The first frame is the "then" in then-vs-now: always loaded, never evicted.
    mintUrl(tok, list[0].date);
    for (const d of Object.keys(urlsRef.current)) {
      const i = list.findIndex((p) => p.date === d);
      if (i !== 0 && outsideEvictBand(i, center)) {
        URL.revokeObjectURL(urlsRef.current[d]);
        delete urlsRef.current[d];
        setUrls((prev) => { const n = { ...prev }; delete n[d]; return n; });
      }
    }
  }, [mintUrl]);

  // An earlier holder of this name left photos behind (server reports the
  // bare fact — no count, no dates). Shown so a returning owner knows there is
  // something to ask about; a stranger learns only that something exists,
  // which they can neither see nor reach.
  const [held, setHeld] = useState(false);

  const reveal = async () => {
    setBusy(true); setErr(null);
    try {
      // Cookie-first: most visits need no prompt at all.
      const { token: t, result: idx } = await ensurePhotoAccess(profile, (tok) => fetchPhotoIndex(profile, tok));
      if (!idx?.ok) { setErr(idx?.requiresAuth ? "No bother — the chart's still here." : "The door stuck. Pull it again?"); return; }
      setToken(t);
      setPhotos(idx.photos);
      setHeld(!!idx.heldPhotos);
      setLockAt(idx.lockInMs != null ? performance.now() + idx.lockInMs : null);
      setPos(Math.max(0, idx.photos.length - 1));
      // Window loading is driven by the effect below (keyed on the centre
      // frame) — no eager all-photos fetch here.
      setShown(true);
    } finally { setBusy(false); }
  };

  // Add-photo, any time: tag with the most recent known bodyweight, then ask.
  const onPick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !f.type?.startsWith("image/")) return;
    setBusy(true); setErr(null);
    try {
      const blob = await preparePhoto(f);
      if (!blob) { setErr("That image didn't work — try another?"); return; }
      const date = todayLocalIso();
      const latestBw = BW.getKg(profile);
      const res = await uploadPhoto(profile, token, date, blob, { bodyweightAt: latestBw });
      if (!res.ok) { setErr("That one didn't stick. Try it again?"); return; }
      haptic.commit();
      const idx = await fetchPhotoIndex(profile, token);
      if (idx.ok) {
        setPhotos(idx.photos);
        setPos(idx.photos.findIndex((p) => p.date === date));
        mintUrl(token, date);
      }
      setBwDraft(latestBw || 75);
      setAskBw(date); // gentle: "log today's weight too?"
    } finally { setBusy(false); }
  };

  const saveBwAndTag = async () => {
    setBusy(true);
    try {
      BW.set(profile, bwDraft);
      pushNow(profile).catch(() => {});
      // Re-tag today's photo with the fresh number (overwrite-in-place upsert).
      const u = urls[askBw];
      if (u) {
        const blob = await fetch(u).then((r) => r.blob()).catch(() => null);
        if (blob) await uploadPhoto(profile, token, askBw, blob, { bodyweightAt: bwDraft });
      }
      const idx = await fetchPhotoIndex(profile, token);
      if (idx.ok) setPhotos(idx.photos);
      haptic.commit();
    } finally { setAskBw(null); setShowDrum(false); setBusy(false); }
  };

  // Same save as Profile's bodyweight edit: journal entry, then the sync push.
  const saveBw = (kg) => {
    if (!kg) return;
    BW.set(profile, kg);
    pushNow(profile).catch(() => {});
  };

  const doDelete = async () => {
    const cur = photos[Math.round(pos)];
    if (!cur) return;
    setBusy(true); setErr(null);
    try {
      const res = await deletePhoto(profile, token, cur.date);
      if (!res.ok) { setErr("Couldn't remove it — try again."); return; }
      if (urls[cur.date]) { URL.revokeObjectURL(urls[cur.date]); delete urlsRef.current[cur.date]; }
      const next = photos.filter((p) => p.date !== cur.date);
      setPhotos(next);
      setPos(Math.max(0, Math.min(Math.round(pos), next.length - 1)));
      haptic.commit();
    } finally { setConfirmDelete(false); setBusy(false); }
  };

  // Sync the prefetch window whenever the visible frame changes. Keyed on the
  // ROUNDED centre so a drag re-syncs once per frame crossed, not per pixel.
  const centerFrame = photos?.length ? Math.max(0, Math.min(photos.length - 1, Math.round(pos))) : 0;
  useEffect(() => {
    // `shown` implies access (reveal gates on the index GET); `token` may be
    // null on the cookie path — see syncWindow. Loading must not depend on it.
    if (!shown || !photos?.length) return;
    syncWindow(centerFrame, token, photos);
  }, [shown, token, photos, centerFrame, syncWindow]);

  // Position along whichever strip is being dragged (the photo or the curve
  // under it), so the two can sit in different columns on a desk.
  const posFromClientX = (clientX, el) => {
    if (!el || !photos?.length) return 0;
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (photos.length - 1);
  };
  // The curve is drawn inset in its own viewBox and centred in the strip, so
  // its points are read through the SVG's screen transform; the photo strip
  // uses its full width.
  const posFromCurve = (clientX) => {
    const svg = curveRef.current;
    const m = svg?.getScreenCTM?.();
    if (!m || !photos?.length || typeof DOMPoint === "undefined") return null;
    const x = new DOMPoint(clientX, 0).matrixTransform(m.inverse()).x;
    return Math.min(1, Math.max(0, x / curveW)) * (photos.length - 1);
  };
  const onDrag = (e) => {
    if (e.buttons === 0 && e.type === "pointermove") return;
    const p = (e.currentTarget.getAttribute("role") === "slider" ? posFromCurve(e.clientX) : null)
      ?? posFromClientX(e.clientX, e.currentTarget);
    setPos(p);
    const snap = Math.round(p);
    if (snap !== lastSnapRef.current) { lastSnapRef.current = snap; haptic.settle(); }
  };

  // The photo takes two gestures: drag sideways to scrub, or hold still to
  // see the first frame. A move past a few pixels makes it a scrub; holding
  // ~380ms without moving makes it a compare, until the finger lifts.
  const onStageDown = (e) => {
    const x = e.clientX;
    holdRef.current = { x, moved: false, timer: setTimeout(() => { setComparing(true); haptic.settle(); }, 380) };
  };
  const onStageMove = (e) => {
    const h = holdRef.current;
    if (!h || e.buttons === 0) return;
    if (!h.moved && Math.abs(e.clientX - h.x) > 6) { h.moved = true; clearTimeout(h.timer); }
    if (h.moved && !comparing) onDrag(e);
  };
  const endHold = () => {
    if (holdRef.current) clearTimeout(holdRef.current.timer);
    holdRef.current = null;
    setComparing(false);
  };
  useEffect(() => () => { if (holdRef.current) clearTimeout(holdRef.current.timer); }, []);

  const onSliderKey = (e) => {
    if (!photos?.length) return;
    const last = photos.length - 1;
    const at = Math.round(pos);
    const next = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setPos(Math.max(0, Math.min(last, next)));
  };

  // ── Shared bits ─────────────────────────────────────────────────────────
  // Shell-compliant (Phase 2 contract, .forge-page owns the viewport): no
  // vh/dvh, no safe-area math, no local background — the substrate runs
  // continuous under the status bar; this page only adds design spacing.
  // 430 column like every app surface (Lab, Home) — the shell owns the
  // viewport; screens own their column. Without the cap this was the one
  // screen that filled a desktop window edge to edge.
  const fmtD = (iso) => parseLocalDate(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const page = { color: T.ink, fontFamily: T.text, padding: "20px 20px 24px", maxWidth: 430, margin: "0 auto" };
  const mono = { fontFamily: T.measured };
  const commitBtn = { padding: "14px 20px", minHeight: 52, background: T.commit, border: "none", borderRadius: T.r, fontFamily: T.text, fontWeight: 500, fontSize: 15, color: T.commitInk, boxShadow: T.elevStrong, cursor: "pointer" };
  const quietBtn = { padding: "10px 14px", minHeight: 44, background: "none", border: "none", fontSize: 13, color: T.ink2, cursor: "pointer", fontFamily: T.text };
  // One door button in both states: same shape, same 44px, only the word changes.
  const doorBtn = { padding: "13px 18px", minHeight: 44, background: "transparent", border: `1px solid ${T.rule}`, borderRadius: T.r, fontSize: 13, fontWeight: 500, color: T.ink2, cursor: "pointer", fontFamily: T.text };
  // Who can see the photos, said plainly where people decide to take one.
  // Every clause is enforced elsewhere: trainers never receive photos
  // (lib/trainer-view), the AI coach's tools have none (lib/mcp-server),
  // shares carry none, and lib/photos re-encodes on the phone, dropping
  // location and camera data, before upload.
  const whoSees = (
    <p style={{ fontSize: 13, color: T.ink2, marginTop: 8, lineHeight: 1.5 }}>
      Only you see them here. Not your trainer, not your AI coach, not a share link. Location data is stripped before a photo leaves your phone.
    </p>
  );
  const PICK_ID = "scrub-photo-input";
  const picker = <input id={PICK_ID} type="file" accept="image/*" onChange={onPick} style={{ display: "none" }} />;

  // Bodyweight chart data, three sources in rising precedence: session-record
  // snapshots (retro coverage — the timeline predates the journal), photo
  // tags, then THE JOURNAL (boss, 2026-07-24) — every BW.set stamps a
  // date-keyed entry, so logging weight populates this page immediately,
  // no photos or sessions required. Journal wins overlaps: it IS the scale
  // reading; the other two are derived echoes of it.
  const bwSeries = (() => {
    if (!profile) return [];
    const seen = new Map();
    for (const rec of getLocalProfile(profile).history) {
      if (rec?.date && rec.bodyweight != null) seen.set(rec.date, rec.bodyweight);
    }
    for (const p of photos || []) if (p.bodyweightAt != null) seen.set(p.date, p.bodyweightAt);
    for (const [date, e] of Object.entries(BW.getLogRaw(profile))) {
      if (e?.kg != null) seen.set(date, e.kg);
    }
    return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, kg]) => ({ date, kg }));
  })();

  const bwChart = (h = 120, { headerOnly = false } = {}) => {
    if (bwSeries.length === 0) return (
      <div>
        <p style={{ fontSize: 13, color: T.ink2 }}>Log a weight. The line needs two points; the truth needs a few more.</p>
        <button type="button" onClick={() => setBwEditOpen(true)} style={{ ...BTN.text, marginTop: 8 }}>Log a weight</button>
      </div>
    );
    if (bwSeries.length === 1) {
      // The very first log must visibly LAND (boss, 2026-07-24) — one point
      // renders as a marked reading, not placeholder copy.
      const only = bwSeries[0];
      return (
        <div style={{ minHeight: headerOnly ? 0 : h, display: "flex", flexDirection: "column", justifyContent: "center" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            <span aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", background: T.ink2, alignSelf: "center" }} />
            <span style={{ fontSize: 28 }}><span style={{ ...mono, letterSpacing: "-0.03em" }}>{only.kg}</span> <span style={{ fontSize: 15, color: T.ink2 }}>kg</span></span>
            <span style={{ fontSize: 12, color: T.ink2 }}>{fmtD(only.date)}</span>
          </div>
          {!headerOnly && (<>
            <p style={{ fontSize: 13, color: T.ink2, marginTop: 8 }}>First point on the curve — the next one draws the line.</p>
            <button type="button" onClick={() => setBwEditOpen(true)} style={{ ...BTN.text, marginTop: 8, alignSelf: "flex-start" }}>Log today&apos;s weight</button>
          </>)}
        </div>
      );
    }
    // Multi-point (boss, 2026-07-26: "this line means nothing without either
    // a scale or specific numbering"): numbering chosen over axes — the
    // house chart language stays gridless, and the numbers do the work.
    // Anatomy mirrors the Lab's 1RM chart: current reading + delta above,
    // values ON the points while they're few enough to read (≤6; endpoints
    // only beyond that), dates anchoring the ends.
    const w = 340, PAD_X = 14, PAD_TOP = 18, PAD_BOT = 16;
    const n = bwSeries.length;
    const ks = bwSeries.map((d) => d.kg);
    const kMin = Math.min(...ks), kMax = Math.max(...ks);
    const pts = bwSeries.map((d, i) => ({
      ...d,
      x: PAD_X + (i / (n - 1)) * (w - 2 * PAD_X),
      y: kMax === kMin ? h / 2 : PAD_TOP + (1 - (d.kg - kMin) / (kMax - kMin)) * (h - PAD_TOP - PAD_BOT),
    }));
    const first = bwSeries[0], last = bwSeries[n - 1];
    const delta = Math.round((last.kg - first.kg) * 10) / 10;
    const labelled = n <= 6 ? pts : [pts[0], pts[n - 1]];
    return (
      <div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: headerOnly ? "2px 0 0" : "2px 0 6px" }}>
          <span style={{ ...mono, fontSize: 26, letterSpacing: "-0.03em" }}>{last.kg}</span>
          <span style={{ fontSize: 14, color: T.ink2, marginLeft: -4 }}>kg</span>
          {delta !== 0 && (
            <span style={{ fontSize: 12, color: T.ink2 }}>
              <span style={mono}>{delta > 0 ? "+" : "−"}{Math.abs(delta)}</span> kg since {fmtD(first.date)}
            </span>
          )}
        </div>
        {!headerOnly && (<>
        <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: h, display: "block" }}>
          <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="var(--ink-2)" strokeWidth="1.5" opacity="0.8" />
          {pts.map((p, i) => (
            <circle key={p.date} cx={p.x} cy={p.y} r={i === n - 1 ? 3 : 2.5} fill={i === n - 1 ? "var(--ink)" : "var(--ink-2)"} />
          ))}
          {labelled.map((p) => {
            // Label on the side the line isn't: below a point its neighbours
            // sit above (a dip), above otherwise. Sitting on the line was
            // where 84.4 and 80.8 used to collide with their neighbours.
            const i = pts.indexOf(p);
            const nb = [pts[i - 1], pts[i + 1]].filter(Boolean);
            const below = nb.length > 0 && nb.every((q) => q.y < p.y);
            return (
            <text key={`t${p.date}`} x={p.x} y={below ? p.y + 14 : p.y - 8}
              textAnchor={p.x < 30 ? "start" : p.x > w - 30 ? "end" : "middle"}
              style={{ fontSize: 10, fontFamily: T.measured, fill: p.date === last.date ? "var(--ink)" : "var(--ink-3)" }}>
              {p.kg}
            </text>
            );
          })}
        </svg>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
          <span style={{ fontSize: 11, color: T.ink2 }}>{fmtD(first.date)}</span>
          <span style={{ fontSize: 11, color: T.ink2 }}>{fmtD(last.date)}</span>
        </div>
        <button type="button" onClick={() => setBwEditOpen(true)} style={{ ...BTN.text, marginTop: 8 }}>Log today&apos;s weight</button>
        </>)}
      </div>
    );
  };

  if (!mounted) return <div style={page} />;
  if (!profile) return <div style={page}><p style={{ color: T.ink2 }}>No active profile — sign in first, then come back to the Locker Room.</p></div>;

  // ── Chart-first layout: ungated bodyweight on top, photos behind the toggle ──
  const photosVisible = shown && photos !== null;
  const cur = photosVisible && photos.length ? photos[Math.round(pos)] : null;
  const i0 = photosVisible && photos.length ? Math.floor(pos) : 0;
  const i1 = photosVisible && photos.length ? Math.min(photos.length - 1, i0 + 1) : 0;
  const frac = pos - i0;
  const weights = (photos || []).map((p) => p.bodyweightAt).filter((w) => w != null);
  const wMin = weights.length ? Math.min(...weights) : 0, wMax = weights.length ? Math.max(...weights) : 1;
  const curveW = 320, curveH = 56;
  const pts = (photos || []).map((p, i) => {
    const x = photos.length === 1 ? curveW / 2 : (i / (photos.length - 1)) * curveW;
    const y = p.bodyweightAt == null || wMax === wMin ? curveH / 2 : curveH - ((p.bodyweightAt - wMin) / (wMax - wMin)) * (curveH - 8) - 4;
    return { x, y };
  });
  const markerX = !photos?.length ? 0 : photos.length === 1 ? curveW / 2 : (pos / (photos.length - 1)) * curveW;
  const markerY = pts.length ? pts[i0].y + ((pts[i1]?.y ?? pts[i0].y) - pts[i0].y) * frac : curveH / 2;
  const photosOpen = photosVisible && photos.length > 0;
  const first = photosOpen ? photos[0] : null;
  const showing = comparing && first ? first : cur;
  const cmpHold = (on) => {
    const h = cmpHeldRef.current;
    if (on) { h.down = true; setComparing(true); return; }
    if (h.down) { h.down = false; h.at = Date.now(); setComparing(false); }
  };

  return (
    <div className="forge-locker" data-open={photosOpen ? "" : undefined} style={page}>
      {picker}
      {/* Header anatomy mirrors the Performance Lab (#73c/d): safe-area-aware
          back-nav row with the photos toggle right-aligned, then eyebrow +
          serif headline. Same bones as the Lab; no hue of its own (boss,
          2026-12-11): bodyweight change is goal-neutral, so it never takes
          the progress bronze, and the room's warmth comes from the photo
          and its materials, not a colour. */}
      {/* No self-clearance: .forge-page owns the status bar (Phase 2 shell
          contract — the ratchet rejects new safe-area-inset padding here,
          unlike the Lab's grandfathered header). Design spacing only. */}
      <div style={{ padding: "32px 0 0", minHeight: 76, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <button onClick={() => router.push("/")} style={{ background: "none", border: "none", padding: 0, minHeight: 44, minWidth: 44, margin: "-14px 0", cursor: "pointer", fontSize: 13, color: T.ink2, fontFamily: T.text, display: "inline-flex", alignItems: "center", gap: 5 }}>
          <Glyph name="arrowLeft" size={12} color={T.ink3}/> Home
        </button>
        {photosVisible ? (
          // Nothing to hide until there is a photo.
          photos.length > 0 && <button onClick={() => setShown(false)} style={doorBtn}>Hide photos</button>
        ) : (
          <button onClick={reveal} disabled={busy} style={{ ...doorBtn, opacity: busy ? 0.6 : 1 }}>{busy ? "One sec…" : "Show photos"}</button>
        )}
      </div>
      <div style={{ padding: "24px 0 0" }}>
        <div style={{ fontSize: 13, color: T.ink2, marginBottom: 8 }}>
          Bodyweight &amp; photos
        </div>
        <h1 className="home-headline" style={{ ...DISPLAY, fontSize: 45, color: T.ink, margin: 0, transformOrigin: "left top" }}>
          Locker room
        </h1>
        <p style={{ fontSize: 15, color: T.ink2, margin: "10px 0 16px", lineHeight: 1.5 }}>The mirror lies day to day; the line doesn&apos;t. Weigh in, shoot the photo, let the weeks argue for you.</p>
      </div>

      {/* The always-on bodyweight reading. Open, the line itself moves under
          the photo as its scrubber, so the same curve is never drawn twice. */}
      {bwChart(photosVisible ? 90 : 150, { headerOnly: photosOpen })}
      {err && <p style={{ fontSize: 13, color: T.ink2, marginTop: 10 }}>{err}</p>}

      {!photosVisible && (
        <div style={{ marginTop: 14 }}>
          <p style={{ fontSize: 13, color: T.ink2 }}>
            Your photos wait behind the door. Nothing shows until you ask.
          </p>
          {whoSees}
        </div>
      )}

      {photosVisible && photos.length === 0 && (
        <div style={{ marginTop: 18 }}>
          <p style={{ fontSize: 13, color: T.ink2 }}>No photos yet. The first one&apos;s the hardest.</p>
          <div style={{ marginBottom: 14 }}>{whoSees}</div>
          <label htmlFor={PICK_ID} role="button" style={{ ...commitBtn, display: "inline-block" }}>Add your first photo</label>
        </div>
      )}

      {/* Deliberately says only THAT photos are held — never how many, whose,
          or when. Enough for someone returning to their own name to know to
          ask; nothing a stranger can act on. */}
      {photosVisible && held && (
        <p style={{ marginTop: 14, fontSize: 12, color: T.ink2, lineHeight: 1.6 }}>
          Earlier photos from a previous sign-in on this name are held, and are
          not shown here. If they&rsquo;re yours,{" "}
          <a
            href="mailto:ab@heatwayve.app?subject=Held%20photos"
            style={{ color: T.ink, textDecoration: "underline", textUnderlineOffset: 3 }}
          >
            get in touch
          </a>{" "}
          and we&rsquo;ll sort it out.
        </p>
      )}

      {photosOpen && (
        // Ceremony layout (Pack: display, photograph, vellum): the photograph
        // leads, the line under it is its scrubber, the commit sits last in
        // the thumb's reach. At a desk the photo takes the left column.
        <div className="forge-locker-room" style={{ marginTop: 16 }}>
          <div>
            {/* The mat: the photo sits on the raised surface, a tonal step
                off the ground, so a bright gym shot doesn't glare on dark. */}
            <div style={{ padding: 8, background: T.surface, borderRadius: T.r, boxShadow: T.elev }}>
              <div ref={trackRef} className="forge-locker-stage"
                onPointerDown={onStageDown} onPointerMove={onStageMove} onPointerUp={endHold} onPointerCancel={endHold} onPointerLeave={endHold}
                onContextMenu={(e) => e.preventDefault()}
                style={{ position: "relative", width: "100%", aspectRatio: "3/4", borderRadius: T.r, overflow: "hidden", background: T.ground, touchAction: "pan-y", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}>
                {urls[photos[i0].date] && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={urls[photos[i0].date]} alt={`Progress photo, ${fmtD(photos[i0].date)}`} draggable={false} onError={() => onImgError(photos[i0].date)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 1 - frac, pointerEvents: "none" }} />
                )}
                {i1 !== i0 && urls[photos[i1].date] && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={urls[photos[i1].date]} alt={`Progress photo, ${fmtD(photos[i1].date)}`} draggable={false} onError={() => onImgError(photos[i1].date)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: frac, pointerEvents: "none" }} />
                )}
                {comparing && urls[first.date] && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={urls[first.date]} alt={`Progress photo, ${fmtD(first.date)}, the first`} draggable={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none" }} />
                )}
                {!comparing && !urls[photos[i0].date] && failed.has(photos[i0].date) && (
                  <button onClick={() => mintUrl(token, photos[i0].date)}
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, fontFamily: T.text }}>
                    <Glyph name="refresh" size={18} color={T.ink3}/>
                    <span style={{ fontSize: 13, color: T.ink2 }}>Didn&apos;t load. Tap to try again.</span>
                  </button>
                )}
                {!comparing && !urls[photos[i0].date] && !failed.has(photos[i0].date) && (
                  <div role="status"
                    style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <span style={{ fontSize: 13, color: T.ink2 }}>One moment</span>
                  </div>
                )}
                <div className="forge-vellum" style={{ position: "absolute", left: 12, bottom: 12, padding: "8px 12px", borderRadius: T.r, boxShadow: "0 4px 14px -8px rgba(36,28,25,0.4)", pointerEvents: "none" }}>
                  {comparing && <div style={{ fontSize: 11, color: T.ink2 }}>Where you started</div>}
                  <div style={{ ...mono, fontSize: 17, color: T.ink }}>{showing?.bodyweightAt != null ? `${showing.bodyweightAt} kg` : "—"}</div>
                  <div style={{ fontSize: 11, color: T.ink2 }}>{showing ? fmtD(showing.date) : ""}</div>
                </div>
              </div>
            </div>
            {photos.length > 1 && (
              // The same compare for a keyboard or a screen reader, and the
              // hint that holding the photo does it.
              <button type="button" aria-pressed={comparing}
                onPointerDown={(e) => { e.preventDefault(); cmpHold(true); }} onPointerUp={() => cmpHold(false)} onPointerLeave={() => cmpHold(false)}
                onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); cmpHold(true); } }}
                onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") cmpHold(false); }}
                // A screen reader or switch activates with a bare click and no
                // hold: that toggles, and blur or a second click comes back.
                onClick={() => { const h = cmpHeldRef.current; if (h.down || Date.now() - h.at < 500) return; setComparing((c) => !c); }}
                onBlur={() => { cmpHeldRef.current.down = false; setComparing(false); }}
                style={{ ...quietBtn, paddingLeft: 0, marginTop: 4 }}>
                Hold to see where you started
              </button>
            )}
          </div>

          <div>
            {askBw && (
              <div style={{ marginBottom: 14, padding: "12px 14px", borderRadius: T.r, background: T.surface, boxShadow: T.elev }}>
                {showDrum ? (<>
                  <div style={{ display: "flex", justifyContent: "center", marginBottom: 10 }}><BodyweightDrum value={bwDraft} onChange={setBwDraft} /></div>
                  <button onClick={saveBwAndTag} disabled={busy} style={{ ...commitBtn, width: "100%" }}>{busy ? "Saving…" : "Save weight"}</button>
                </>) : (<>
                  <span style={{ fontSize: 13, color: T.ink }}>Photo saved. What did the scale say?</span>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button onClick={() => setShowDrum(true)} style={{ ...commitBtn, padding: "10px 16px", fontSize: 14 }}>Update it</button>
                    <button onClick={() => setAskBw(null)} style={quietBtn}>Keep {photos.find((p) => p.date === askBw)?.bodyweightAt ?? "latest"} kg</button>
                  </div>
                </>)}
              </div>
            )}

            {/* The line through your photos, and the scrubber: drag it, or
                use the arrow keys. The handle rides the line at the frame
                you're on. */}
            <div role="slider" tabIndex={0} aria-label="Photo timeline"
              aria-valuemin={0} aria-valuemax={photos.length - 1} aria-valuenow={Math.round(pos)}
              aria-valuetext={cur ? `${fmtD(cur.date)}${cur.bodyweightAt != null ? `, ${cur.bodyweightAt} kg` : ""}` : undefined}
              onPointerDown={onDrag} onPointerMove={onDrag} onKeyDown={onSliderKey}
              style={{ touchAction: "pan-y", padding: "10px 0 4px", cursor: "pointer", borderRadius: T.r }}>
              <svg ref={curveRef} viewBox={`-8 -8 ${curveW + 16} ${curveH + 16}`} style={{ width: "100%", height: curveH + 16, display: "block", overflow: "visible" }}>
                <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="var(--ink-2)" strokeWidth="1.5" opacity="0.7" />
                {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.5" fill={Math.round(pos) === i ? "var(--ink)" : "var(--ink-3)"} />)}
                <line x1={markerX} y1="-6" x2={markerX} y2={curveH + 6} stroke="var(--ink)" strokeWidth="1" opacity="0.5" />
                <circle cx={markerX} cy={markerY} r="7" fill="var(--surface)" stroke="var(--ink)" strokeWidth="1.5" />
              </svg>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 2 }}>
              <span style={{ fontSize: 11, color: T.ink2 }}>{fmtD(photos[0].date)}</span>
              <span style={{ fontSize: 11, color: T.ink2 }}>{fmtD(photos[photos.length - 1].date)}</span>
            </div>

            {/* The room's commit, last, in the thumb's reach: black, like
                every commit. Log weight beside it, so the tracker can log
                the thing it tracks without a photo. */}
            <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
              <label htmlFor={PICK_ID} role="button" style={{ ...commitBtn, flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
                <Glyph name="plus" size={13} color={T.commitInk}/> Add photo
              </label>
              <button type="button" onClick={() => setBwEditOpen(true)} style={{ ...doorBtn, minHeight: 52 }}>Log weight</button>
            </div>

            <div style={{ marginTop: 10 }}>
              {confirmDelete ? (
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, color: T.ink2 }}>Remove {cur ? fmtD(cur.date) : "this photo"} for good?</span>
                  <button onClick={doDelete} disabled={busy} style={{ padding: "8px 14px", minHeight: 44, background: T.surface, boxShadow: `inset 0 0 0 1px ${T.under}`, border: "none", borderRadius: T.r, fontSize: 12, fontWeight: 500, color: T.under, cursor: "pointer" }}>{busy ? "Removing…" : "Remove"}</button>
                  <button onClick={() => setConfirmDelete(false)} style={quietBtn}>Keep it</button>
                </div>
              ) : (
                <button onClick={() => setConfirmDelete(true)} style={{ ...quietBtn, paddingLeft: 0 }}>Remove this photo</button>
              )}
            </div>
          </div>
        </div>
      )}
      <BodyweightEditModal open={bwEditOpen} onClose={() => setBwEditOpen(false)} currentKg={BW.getKg(profile)} onSave={saveBw} />
    </div>
  );
}
