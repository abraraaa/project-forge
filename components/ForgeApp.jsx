"use client";

import { useState, useEffect, useEffectEvent, useRef, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  WEEK, SESSIONS,
  rotationDiff, pushHistoryBlock, computeRotationStimulusDelta,
  dedupeRotationConfig,
  ROTATION_AUTO, DEFAULT_FOCUS, // Retrospective logging helpers (compute past-date programme metadata + missing-day detection)
  sessionMetaForDate, isValidMainLiftChoice, } from "@/lib/programme";
import {
  SessionIntent,
  LS, P, PB, W, F, H, BW, PN, AN, Days, Bk, bumpStreak, recordCompletion,
  detectRecoveryPattern,
  flushPendingPushes, getLocalProfile, backgroundSync, SyncStatus,
  ensurePersistentStorage,
  enableAutoSync, disableAutoSync, pushNow, weeksSince, dateOfWeekdayIdxInCurrentWeek,
  newDraftLog, logSet, finaliseDraft, D, TS,
  planStartWeight,
  TL,
} from "@/lib/storage";
import { keepTrainerSession, discardTrainerSession, holdTrainerSession, setSessionCommit, seenTrainerNotes } from "@/lib/trainer-sync";
import { homeNote } from "@/lib/trainer-notes";
import { commitSessionRecord } from "@/lib/session-commit";
import { makeDayContext, resolveRange, sessionsFrom, owedDays, trainingRhythm, beginSessionIdx } from "@/lib/day-state";
import { useTodayIso } from "@/lib/use-today-iso";
import { nudgeAbsence, weeklySlotsFromWeek } from "@/lib/absence";
import { activeBreak } from "@/lib/breaks";
import { todayLocalIso, jsDow, mondayOfWeekIso, addDaysIso } from "@/lib/dates";
import InstallWalkthrough, { canWalkthroughInstall } from "@/components/InstallWalkthrough";
import { getThemePreference, stampTheme } from "@/lib/theme";
import BreatherModal from "@/components/BreatherModal";
import { T, DISPLAY, heatMarkHeight, heatMark, heatForRpe } from "@/lib/tokens";
import { shouldOfferDeload, startDeload, dismissDeloadOffer, repTargetRepairs } from "@/lib/progression";
import { applySessionToEngine } from "@/lib/session-engine";
import { scheduledPlan, deloadSessionSets, NO_DELOAD_SETS } from "@/lib/programme-resolve";
import { getLiftProfile, sanitiseWorkingWeights, getLoadType, weightStepForLoadType, deriveMuscleAnchors } from "@/lib/lift-translations";
import { solveRotation } from "@/lib/rotation-solver";
import {
  isPlatformAuthenticatorAvailable,
  registerPasskey, hasPasskey,
} from "@/lib/webauthn";
import { track } from "@vercel/analytics";
import {
  computeVolumeAggregates, totalTonnage, pendingTonnageMilestone, } from "@/lib/analytics";
import { useModalA11y, haptic } from "@/lib/a11y";
import { withNavTransition } from "@/lib/nav-transitions";
import ErrorBoundary from "@/components/ErrorBoundary";
import { Fade } from "@/components/ui";
import { LaunchHead, LAUNCH_COLUMN } from "@/components/client-shells";
import Glyph from "@/components/Glyph";
import ScrollDrum from "@/components/ScrollDrum";
import BodyweightEditModal from "@/components/BodyweightEditModal";
import ProfileScreen from "@/components/ProfileScreen";
import FirstRun from "@/components/FirstRun";
import { dayNote } from "@/lib/first-run";
import FocusPickerSheet from "@/components/FocusPickerSheet";
import HomeScreen from "@/components/HomeScreen";
import TrainerSessionSheet, { sessionCardsFrom } from "@/components/TrainerSessionSheet";
import { consentClaim } from "@/lib/consent";
import { activateProfileCore, saveFocusCore, saveMainLiftCore, resetProgrammeCore, takePendingRotationSummary, takePendingFirstRun } from "@/lib/profile-actions";


// getLoadType / weightStepForLoadType / parseTimedReps / WEIGHT_CAPTIONS now
// live in lib/lift-translations.js (PR3 3e-prep — shared by ForgeApp's
// finalise logger, the retro sheet, and components/SessionScreen.jsx).

// ScrollDrum now lives in components/ScrollDrum.jsx (PR3 3c).

// Keep writes through the live finish's commit. Handed in at load so a Keep
// offline after a deploy has nothing left to fetch.
setSessionCommit(commitSessionRecord);

// SyncStatusCard + SyncNowRow now live in components/sync-cards.jsx (PR3 3c).

// First run's step order needs the passkey capability before activation
// reflects, so it must never hold activation: a platform call that does not
// answer in time reads as no, and the flow starts at Focus.
const PASSKEY_PROBE_MS = 1000;
const passkeyCapable = () => Promise.race([
  isPlatformAuthenticatorAvailable(),
  new Promise((resolve) => setTimeout(() => resolve(false), PASSKEY_PROBE_MS)),
]);

// ─── Root ──────────────────────────────────────────────────────────────────────
export default function ForgeApp(){
  // The old `if (!mounted) return null` SSR guard is retired (instant home
  // hydration): returning null on first client render collapsed the page to
  // zero height at the exact moment the browser applies scroll restoration
  // on back-navigation, losing the user's position (measured 300 → 0).
  // State initializers read LS lazily (same storage-as-store pattern as
  // SessionHost/ProfileView), so the first client render IS the full home.
  // The server renders the empty-LS branches; React 19 recovers the
  // client/server divergence — the same trade the /profile and /session
  // hosts have shipped with, console-clean in Chromium.

  // Next router — PR3 real-routes migration. Screens that have become real
  // routes (Performance Lab → /performance) navigate via soft client routing
  // (no document reload, no shimmer) rather than setScreen state.
  const router = useRouter();

  const [activeProfile,setActiveProfileState]=useState(()=>typeof window!=="undefined"?P.getActive():null);
  // showProfiles retired (PR3 3d-route): the switch/settings surface is the
  // /profile route now; this gate renders only when there is NO profile.

  // Hydrating state — blocks the home screen render while we pull the user's
  // training data from blob storage. Critical because localStorage is
  // per-context (PWA vs Safari are separate sandboxes on iOS), so a returning
  // user opening the app on a different surface has empty localStorage until
  // the blob round-trip completes. Without this, the UI flashes "no history"
  // for ~500ms-2s before the data lands, which makes users think the app
  // has lost their data and forces them to close-reopen.
  //
  // Defaults to true when an activeProfile is already set on mount (returning
  // user) and stays true until the activation effect's blob sync resolves.
  const [hydrating,setHydrating]=useState(()=>{
    if (typeof window === "undefined") return false;
    // Splash ONLY when LS is genuinely empty for a signed-in profile (the
    // cross-context case the splash exists for: PWA and Safari are separate
    // sandboxes, so a returning user on a new surface needs the blob pull
    // before home has anything truthful to show). When LS already has
    // history, home renders instantly at full height from local data and
    // the sync refreshes silently — this is what keeps back-navigation
    // scroll restoration working (instant home hydration).
    const p = P.getActive();
    return p !== null && H.get(p).length === 0;
  });
  const [streak,setStreak]=useState(0); // retained for compat — now derived from history, see useMemo below
  const [screen,setScreenRaw]=useState(()=>{
    if (typeof window === "undefined") return "home";
    return LS.get("forge:onboarded", false) ? "home" : "onboarding";
  });
  // Screen swap as a typed React transition (PR3 3f). The <ViewTransition>
  // boundary in app/layout.jsx animates any transition that updates its
  // subtree — this in-shell swap and route navigations flow through the
  // SAME boundary and CSS, so the motion vocabulary can't fork. The old
  // hand-rolled document.startViewTransition + flushSync wrapper is retired:
  // flushSync forced sync commits (bypassing concurrent rendering), and the
  // browser API call is now React's job.
  //
  // Direction: forward (slide up) for any destination, "nav-back" (old
  // slides down) when returning to home — every in-shell screen exits to
  // home, so "next === home" cleanly captures the back direction without a
  // history stack. On runtimes without View Transitions (jsdom, older
  // Safari) the transition commits without animating; reduced-motion users
  // get the instant swap via the CSS layer.
  const setScreen = useCallback((next) => {
    withNavTransition(() => setScreenRaw(next), next === "home" ? "nav-back" : null);
  }, []);
  const [programmeBlock,setProgrammeBlock]=useState(()=>PB.get());
  // Days store revision. Every Days write bumps it; everything that reads
  // Days (the day context, the tick dates) keys on it instead of holding a
  // mirrored copy that each write path had to remember to refresh.
  const [daysRev,setDaysRev]=useState(0);
  const bumpDays=useCallback(()=>setDaysRev((n)=>n+1),[]);
  // Local date as state, re-anchored when the calendar day changes, so the
  // home week and everything derived from it roll over at midnight.
  const todayIso=useTodayIso();
  // Breathers — declared pauses (lib/breaks.js, Bk store). Hydrated from LS
  // in the profile-load effect; kept in state so the resting badge + nudge
  // react to start/end without a reload.
  const [breaks,setBreaks]=useState([]);
  const [breatherOpen,setBreatherOpen]=useState(false);
  // Start date of the absence whose nudge was dismissed (AN store), so the
  // dismissal outlives reloads but not the absence.
  const [absenceDismissedStart,setAbsenceDismissedStart]=useState(null);
  const [userFocus,setUserFocus]=useState(DEFAULT_FOCUS);
  const [mainLifts,setMainLifts]=useState({});
  const [focusPickerOpen,setFocusPickerOpen]=useState(false);
  // First run: set by a successful claim, in memory only (a reload lands on
  // home). { webAuthnSupported } | null.
  const [firstRun,setFirstRun]=useState(null);
  // A name claimed on /profile, taken from its one-shot marker by the seed
  // effect; the effect after it opens first run. State, so a re-run of the
  // seed effect (dev runs effects twice) cannot lose a marker already taken.
  const [routeClaim,setRouteClaim]=useState(/** @type {string|null} */ (null));
  // Session overview — lets users jump between blocks when gym constraints
  // dictate a different order than the prescribed flow. Auto-advance still
  // happens; this is the escape hatch.
  const [workingWeights,setWWState]=useState({});
  const [workingReps,setWRState]=useState({});
  // A relic rep target (below the lift's base, not an adoption) reads as the
  // base on the retro sheet too, so a retro log never bakes one back in.
  const retroRepairs = useMemo(() => repTargetRepairs({ reps: workingReps, lifts: TS.get(activeProfile)?.lifts ?? {}, sessions: SESSIONS }), [workingReps, activeProfile]);
  const retroReps = useMemo(() => ({ ...workingReps, ...retroRepairs }), [workingReps, retroRepairs]);
  // Append-only session log built during an active session
  // Snapshot of workingWeights at SESSION START. State (not ref) because the
  // DoneScreen consumes it during render. Set in handleReadinessStart /
  // handleResumeDraft. Without this, the Done summary compared the user's
  // current (post-progression) weight against the static SESSIONS template
  // default — so a user training at 100kg Bench for weeks saw "50 → 100kg"
  // every session ("base" = template default 50kg). Now base = what the
  // user lifted at the start of this session; if the engine bumped weight
  // after the session, the diff is real.
  // Snapshot of the in-progress draft log, captured when the overview sheet
  // opens. State (not ref) for the same render-time-readability reason — the
  // sheet displays "sets done per block" at open time; subsequent set-logs
  // while the sheet is open don't need to live-update (user is mid-jump).
  // Shown when auto-rotation fires — acknowledge before starting session
  const [rotationSummary,setRotationSummary]=useState(null);
  // Preview-before-commit for user-initiated rotation. Holds the candidate
  // computed by computeRotationPreview(); null = sheet closed. Re-rolling
  // replaces the candidate; confirm commits it; cancel drops it (engine
  // state stays untouched because computeRotationPreview never mutates).
  const [rotationPreview,setRotationPreview]=useState(null);
  // Full session history — lazy-hydrated from localStorage (instant home),
  // merged/refreshed from blob by the sync effect.
  const [history,setHistory]=useState(()=>{
    if (typeof window === "undefined") return [];
    const p = P.getActive();
    return p ? H.get(p) : [];
  });
  // What the home card plans with, read the way the session reads it
  // (lib/session-source.js). Re-read whenever the prescription moves; the
  // anchors derive from the history the card shows (deriveMuscleAnchors).
  const homePlan = useMemo(() => {
    let ts = null;
    try { ts = activeProfile ? TS.get(activeProfile) : null; } catch { ts = null; }
    return { weights: workingWeights, reps: workingReps, lifts: ts?.lifts || {}, anchors: deriveMuscleAnchors(history) };
  }, [activeProfile, workingWeights, workingReps, history]);
  // Anti-dysmorphia: dismiss-once-per-render for recovery nudge
  const [recoveryDismissed,setRecoveryDismissed]=useState(false);
  // PWA install prompt (iOS needs custom UI; Android gets the OS prompt for free)
  const [showIosInstall,setShowIosInstall]=useState(false);
  // Sync status for subtle UI indicator
  const [syncState,setSyncState]=useState("idle"); // "idle" | "pulling" | "pushing" | "error" | "held" | "waiting" | "needsAuth"
  // In-flight draft from a prior, interrupted session — shown as a resume card on home
  const [pendingDraft,setPendingDraft]=useState(null); // { draft, ageMs, setCount } | null
  // Bodyweight state — loaded from BW helper, used for bodyweight movements
  const [bodyweight,setBodyweightState]=useState(null); // current BW in kg or null
  const [bwIsStale,setBwIsStale]=useState(false); // true if BW > 14 days old or never set
  const [bwCardDismissed,setBwCardDismissed]=useState(false); // in-memory dismiss for this session
  const [bwEditOpen,setBwEditOpen]=useState(false); // BW edit modal state

  // Phase 3 — Deload state. Driven by training-state mesocycle subtree.
  //   activeDeload: when set, every prescribed weight is deloaded + carries the day-N tag.
  //   deloadOffer: signal object when an offer should surface on home; null when not.
  //   showDeloadComplete: one-shot flag for "Deload complete. Welcome back." on Done screen.
  const [activeDeload,setActiveDeload]=useState(null); // { startedAt, plannedDays, ... } | null
  const [deloadOffer,setDeloadOffer]=useState(null);   // signal object | null
  // One-shot for the Done screen's "Back at it" praise: days since the
  // PREVIOUS strength session, computed in the done effect BEFORE the new
  // record is appended (afterwards the newest record is today's and the gap
  // is always 0). null = no praise (regular cadence or first-ever session).

  // Retrospective logging state. Driven from the home picker — when retroDate
  // is set the app jumps to a single-screen form pre-populated from the
  // programme rotation for that date. After submit, the record lands in
  // history and runs through the same finalise pipeline as a live session.
  // 3-day rolling window — anything older is archaeology, not gap-filling.
  const [retroPickerOpen,setRetroPickerOpen]=useState(false);
  const [retroDate,setRetroDate]            =useState(null); // ISO YYYY-MM-DD or null
  // The retro sheet prefills from the prescription as the card showed it on
  // the day being logged: the deload calendar's weight and reps in place of
  // W and R (scheduledPlan), judged as of retroDate.
  const retroPlan = useMemo(() => scheduledPlan({
    weights: workingWeights, reps: retroReps, trainingState: { lifts: homePlan.lifts, mesocycle: { activeDeload } }, history,
    todayIso: retroDate || undefined,
  }), [workingWeights, retroReps, homePlan.lifts, activeDeload, history, retroDate]);
  const [retroToast,setRetroToast]          =useState(null); // { date, sessionName } | null

  // Passkey nudge state. PN.stage(profile) returns "chip" | "card" | "hidden",
  // recomputed from createdAt + snoozedUntil + current time. We pull it once
  // per profile activation + once per home-screen render trigger and store
  // the effective stage here so the UI can subscribe without re-reading LS.
  // Also tracks the WebAuthn support flag and the registration ceremony state
  // so the home nudge can register a passkey without bouncing through
  // ProfileScreen. The chip opens the card first, so consent is only claimed
  // where the consent line shows.
  const [pnStage,setPnStage]               =useState("hidden");
  const [pnWebAuthnSupported,setPnWebAuthnSupported]=useState(false);
  const [pnHasPasskey,setPnHasPasskey]     =useState(false);
  const [pnBusy,setPnBusy]                 =useState(false);
  const [pnError,setPnError]               =useState(null);
  const [pnSuccessToast,setPnSuccessToast] =useState(false);

  // Subscribe to sync status changes
  useEffect(() => {
    return SyncStatus.subscribe(status => setSyncState(status.state));
  }, []);

  const recoveryNudge = useMemo(
    () => (recoveryDismissed ? null : detectRecoveryPattern(history)),
    [history, recoveryDismissed]
  );

  // Silent migration for cross-slot duplicate rotation picks. Pools overlap
  // (Leaning Lateral Raise lives in both bfin-B and css1-B) so two
  // independent picks could land on the same exercise — re-rolls the later
  // slot from its pool excluding the claimed name. Returns input reference
  // when nothing needs changing; cheap guard keeps this from looping.
  //
  // The stale-name prune (pruneStaleRotationConfig) was retired here: the
  // session derivation chain (rawSession → applyRotationToSession → ...)
  // self-heals at read time so the ghost-pick problem is solved without
  // mutating storage. Prune is still exported for callers that want clean
  // persisted state, just no longer wired here.
  // mutation-audit: exempt — silent read-time dedupe migration. Runs on every
  // programmeBlock change; pushing on each render that triggers it would
  // be excessive (and unnecessary since the dedupe is deterministic — every
  // device reaches the same state on read, so eventual consistency holds).
  useEffect(() => {
    if (!activeProfile || !programmeBlock?.config) return;
    const deduped = dedupeRotationConfig(programmeBlock.config, programmeBlock.history, { focus: userFocus });
    if (deduped === programmeBlock.config) return;
    const next = { ...programmeBlock, config: deduped };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read-time self-heal; the `deduped === config` guard above makes it converge in one pass, no cascade
    setProgrammeBlock(next);
    PB.save(next);
  }, [activeProfile, programmeBlock, userFocus]);

  // Each profile carries its own appearance (lib/theme.js). Stamp it
  // whenever the active profile changes; sign-out reverts to auto. The
  // stamp is idempotent, so the mount-time re-stamp of what the pre-paint
  // script already applied is a no-op.
  useEffect(() => {
    stampTheme(getThemePreference(activeProfile));
  }, [activeProfile]);

  // Lifetime-tonnage milestone. Recomputes on every history change (cheap — O(n)
  // over sessions). When the user crosses a new milestone, a small card surfaces
  // on home as a once-per-threshold celebration. Tap dismisses, persists the
  // milestone so it doesn't reappear. No backfill — the first time we see a
  // user above a threshold, that threshold becomes their "highest seen" and the
  // next one upwards is the next surprise.
  const [tonnageMilestoneSeen, setTonnageMilestoneSeen] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydration-safe LS seed: server HTML renders the 0 default; seeding in useState would mismatch on hydrate
    setTonnageMilestoneSeen(LS.get("forge:tonnageMilestoneSeen", 0));
  }, []);
  const totalKg = useMemo(() => totalTonnage(history), [history]);
  const pendingMilestone = useMemo(
    () => pendingTonnageMilestone(totalKg, tonnageMilestoneSeen),
    [totalKg, tonnageMilestoneSeen]
  );
  const handleDismissTonnageMilestone = () => {
    if (!pendingMilestone) return;
    LS.set("forge:tonnageMilestoneSeen", pendingMilestone);
    setTonnageMilestoneSeen(pendingMilestone);
  };

  // Retro discoverability — only surface the "Log past session" link on home
  // when there's actually something to fill. If the user trained every strength
  // day in the last 3, the link stays hidden and home stays calm. Recomputed
  // automatically as history grows.
  // User-customised week (per-device). useState so the editor sheet can
  // commit a new week and have the home strip / retro / done screens reflow
  // without a reload. Falls back to the default WEEK when nothing is stored.
  const [userWeek, setUserWeek] = useState(() => W.get() || WEEK);

  // ONE day context per render (lib/day-state.js): every date's plan as it
  // stood, what was actually done, coverage and breathers. The strip, the
  // headline and the done ticks all read it, so they can't disagree.
  const dayCtx = useMemo(() => makeDayContext({
    todayIso,
    history,
    days: activeProfile ? Days.getAll(activeProfile) : {},
    breaks,
    weekFor: (iso) => W.getEffectiveOn(iso),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- daysRev/userWeek signal Days and schedule writes read inside
  }), [activeProfile, history, daysRev, userWeek, breaks, todayIso]);
  // Rhythm — every non-rest planned day in the last 28, conditioning ticks
  // included, off the same ctx as the strip (lib/day-state.js trainingRhythm).
  const rhythm = useMemo(() => trainingRhythm(dayCtx, { days: 28 }), [dayCtx]);
  // Catch-up rows ("Anything missed?" link and the picker) come off the same
  // ctx as the strip, so a day the strip shows done or made up is never
  // offered. Each date is judged under the schedule in force on it.
  const untickedDays = useMemo(() => owedDays(dayCtx, { daysBack: 7 }), [dayCtx]);
  const hasRetroGaps = untickedDays.length > 0;
  const homeWeek = useMemo(() => {
    const monday = mondayOfWeekIso(todayIso);
    return resolveRange(dayCtx, monday, addDaysIso(monday, 6));
  }, [dayCtx, todayIso]);
  const homeWeekDays = useMemo(() => homeWeek.map((d) => d.shown), [homeWeek]);
  const homeWeekSessions = useMemo(() => sessionsFrom(homeWeek), [homeWeek]);
  const homeWeekDone = useMemo(() => Object.fromEntries(homeWeek.map((d, i) => [i, d.done]).filter(([, v]) => v)), [homeWeek]);
  const bonusDone = useMemo(() => Object.fromEntries(homeWeek.map((d, i) => [i, d.bonus]).filter(([, v]) => v)), [homeWeek]);
  // Status and coverage per strip cell: covered and resting days draw
  // differently from a plain miss.
  const homeWeekStates = useMemo(() => homeWeek.map((d) => ({ status: d.status, coveredBy: d.coveredBy })), [homeWeek]);

  // Breathers — the resting state (rhythm pauses) and the absence nudge.
  // restingBreak drives the badge; absenceNudge surfaces the Home prompt
  // only when NOT already resting and not dismissed for this absence.
  // Activity and breather days come off the day context (any did counts,
  // including a finalised session whose history hasn't synced), judged
  // against the schedule's cadence (lib/absence.js). current = an ongoing
  // absence; breather days are skipped and today is never a day off.
  const restingBreak = useMemo(() => activeBreak(breaks), [breaks]);
  const absenceNudge = useMemo(() => {
    if (restingBreak) return null;
    return nudgeAbsence(dayCtx, { weeklySlots: weeklySlotsFromWeek(userWeek), dismissedStart: absenceDismissedStart });
  }, [restingBreak, dayCtx, userWeek, absenceDismissedStart]);
  const handleDismissAbsenceNudge = useCallback(() => {
    if (!absenceNudge) return;
    AN.dismiss(activeProfile, absenceNudge.start);
    setAbsenceDismissedStart(absenceNudge.start);
  }, [absenceNudge, activeProfile]);

  // Sessions a trainer ran with them, waiting on this device for Keep or Not
  // mine (lib/trainer-sync.js lists them in trainerLocal on each home pull). One
  // sheet at a time; felt edits are held per session so a closed sheet keeps
  // them. The mirror is the hydrate effect's onSyncUpdate, so a keep reaches
  // React the way a pull does.
  const [trainerSessions, setTrainerSessions] = useState([]);
  // A trainer's session note not yet seen: Home's one line (trainerLocal.notes).
  const [trainerNote, setTrainerNote] = useState(null);
  const [trainerSheetId, setTrainerSheetId] = useState(null);
  const [trainerFelt, setTrainerFelt] = useState({});
  const syncMirrorRef = useRef(null);
  const autoKeepTriedRef = useRef(new Set());
  const trainerSheet = screen === "home" ? trainerSessions.find((c) => c.id === trainerSheetId) ?? null : null;
  const openTrainerId = trainerSheet ? trainerSheet.id : null;

  const heldFelt = (id) => {
    const held = activeProfile ? TL.get(activeProfile)?.sessions?.[id]?.felt : null;
    return held && typeof held === "object" ? held : {};
  };
  // Home's note line: seen here at once (and on the server), then the
  // trainer screen, where the note is, with its Notes in view.
  const handleOpenTrainerNote = () => {
    if (!activeProfile) return;
    setTrainerNote(null);
    seenTrainerNotes(activeProfile);
    router.push("/profile/trainer#notes");
  };
  const handleOpenTrainerSession = (id) => {
    setTrainerFelt((prev) => (prev[id] ? prev : { ...prev, [id]: heldFelt(id) }));
    setTrainerSheetId(id);
  };
  // Writes: trainerLocal overwritten in place, this session's felt only.
  const handleTrainerFelt = (id, felt) => {
    if (!activeProfile) return;
    setTrainerFelt((prev) => ({ ...prev, [id]: felt }));
    const tl = TL.get(activeProfile);
    const sessions = tl?.sessions && typeof tl.sessions === "object" ? tl.sessions : {};
    TL.save(activeProfile, { ...tl, sessions: { ...sessions, [id]: { ...(sessions[id] || {}), felt } } });
  };
  // Keep and discard write through lib/trainer-sync.js (history, the day, the
  // engine, W/R, then the push and the report); this re-reads what landed.
  const settleTrainerSessions = (run) => {
    const profile = activeProfile;
    const mirror = () => {
      setTrainerSessions(sessionCardsFrom(TL.get(profile)));
      setTrainerNote(homeNote(TL.get(profile)?.notes));
      try {
        const now = getLocalProfile(profile);
        syncMirrorRef.current?.({ meta: now.meta, history: now.history });
      } catch (e) {
        console.error("[forge:trainer] home update failed", e?.message || e);
      }
    };
    let out = null;
    try { out = run(profile); } catch (e) { console.error("[forge:trainer] session not settled", e?.message || e); }
    mirror();
    Promise.all([].concat(out)).then(mirror, (e) => console.error("[forge:trainer] session not settled", e?.message || e));
  };
  // A session the client decided is off the timer at once: the store's keep
  // is async, so the card is still listed for a moment after the sheet goes.
  const handleKeepTrainerSession = (id) => {
    const felt = trainerFelt[id] ?? heldFelt(id);
    autoKeepTriedRef.current.add(id);
    setTrainerSheetId(null);
    settleTrainerSessions((profile) => keepTrainerSession(profile, id, { auto: false, felt }));
  };
  const handleDiscardTrainerSession = (id) => {
    autoKeepTriedRef.current.add(id);
    setTrainerSheetId(null);
    settleTrainerSessions((profile) => discardTrainerSession(profile, id));
  };
  // Due sessions only ever keep through a pull that lands: it carries sharing
  // as it is now, and its own step keeps what is still due (lib/trainer-sync.js
  // _trainerOnPull, which honours the open sheet). Auto-keep runs only while
  // sharing is live, so a pull that does not land keeps nothing; a manual
  // Keep still works offline. Each session is tried once per mount: one the
  // store would not keep is never retried in a loop.
  const onTrainerSessionsDue = useEffectEvent((ids) => {
    const fresh = ids.filter((id) => !autoKeepTriedRef.current.has(id));
    if (!fresh.length) return;
    for (const id of fresh) autoKeepTriedRef.current.add(id);
    const onUpdate = syncMirrorRef.current ?? undefined;
    settleTrainerSessions((profile) => backgroundSync(profile, { onUpdate, applyTrainer: true })
      .then((res) => (res?.trainer ? res.trainer.delivery : true)));
  });

  // Auto-keep, on Home only: a waiting session keeps itself at keepsAt, five
  // hours after it first reached their device. Never while the sheet is open
  // (it fires on the next tick after it closes), never before the pull has
  // landed, never off Home (a keep runs the engine, which must not land under
  // a live session), and never once sharing stopped (keepsAt null, as the
  // pull a due session triggers finds out). The timer rechecks when the app
  // comes back to the foreground, like the rest clock.
  useEffect(() => {
    if (!activeProfile || screen !== "home" || hydrating || openTrainerId !== null) return undefined;
    const timed = trainerSessions.filter((c) => typeof c.keepsAt === "number" && Number.isFinite(c.keepsAt));
    if (!timed.length) return undefined;
    let timer = null;
    const check = () => {
      clearTimeout(timer);
      const now = Date.now();
      const open = timed.filter((c) => !autoKeepTriedRef.current.has(c.id));
      const due = open.filter((c) => c.keepsAt <= now).map((c) => c.id);
      if (due.length) onTrainerSessionsDue(due);
      const later = open.filter((c) => c.keepsAt > now);
      if (!later.length) return;
      const next = Math.min(...later.map((c) => c.keepsAt));
      timer = setTimeout(check, Math.min(next - now, 3_600_000));
    };
    timer = setTimeout(check, 0);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [activeProfile, screen, hydrating, openTrainerId, trainerSessions]);

  // The open sheet holds its session: a pull that lands meanwhile shows it,
  // never keeps it.
  useEffect(() => {
    if (openTrainerId === null) return undefined;
    holdTrainerSession(openTrainerId);
    return () => holdTrainerSession(null);
  }, [openTrainerId]);

  const handleStartBreather = useCallback((reason) => {
    if (!activeProfile) return;
    Bk.start(activeProfile, reason);
    setBreaks(Bk.getAll(activeProfile));
    setBreatherOpen(false);
    pushNow(activeProfile);
  }, [activeProfile]);
  const [weekEditorOpen, setWeekEditorOpen] = useState(false);
  // A schedule edit changes what "done" means (a tick satisfies only its own
  // type), so both handlers re-key the day context, not just profile load.
  const handleSaveWeek = (newWeek) => {
    W.saveEdit(newWeek);
    setUserWeek(W.get() || WEEK); // re-read so state mirrors the persisted/normalised shape
    bumpDays();
    setWeekEditorOpen(false);
    pushNow(activeProfile);
  };
  const handleResetWeek = () => {
    W.reset();
    setUserWeek(WEEK);
    bumpDays();
    setWeekEditorOpen(false);
    pushNow(activeProfile);
  };

  // Seed on profile change: instant load from localStorage, background sync from blob
  useEffect(()=>{
    if(!activeProfile) return;
    
    // INSTANT: Load from localStorage (0ms, works offline)
    const local = getLocalProfile(activeProfile);
    // One-shot handoff: if focus was changed on the /profile route, the
    // rotation summary was stashed for us (the modal lives on this shell).
    const pendingSummary = takePendingRotationSummary(activeProfile);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot LS handoff consumed on profile change; store-sync is what effects are for (see note below)
    if (pendingSummary) setRotationSummary(pendingSummary);
    // Same handoff for a claim on /profile: first run opens for the active
    // name only; a marker for any other name is taken and dropped.
    const claimed = takePendingFirstRun();
    if (claimed === activeProfile) setRouteClaim(claimed);
    // Hydrating React state from the localStorage cache on profile change —
    // synchronising with an external store, which is exactly what effects are
    // for. The seed runs once per profile, no cascade. Intentional.
    // A corrupt stored weight reads as absent and is never written back
    // here; see sanitiseWorkingWeights.
    setWWState(sanitiseWorkingWeights(local.meta.weights || {}));
    setWRState(local.meta.reps || {});
    setStreak(local.meta.streak?.count || 0);
    setProgrammeBlock(local.meta.programmeBlock || PB.get());
    // The week schedule is per profile (storage.js W), so a profile switch
    // re-reads it here, not only after a pull.
    setUserWeek(W.get(activeProfile) || WEEK);
    // Completion reads come from the unified Day entity (date-keyed,
    // type-stamped at mark time) through the day context; a new profile
    // re-reads it because activeProfile is a ctx dep. A schedule edit can't
    // change a stored Day, so completion no longer drifts when the week is
    // reshaped.
    bumpDays();
    setUserFocus(F.get(activeProfile));
    setMainLifts(P.getMainLifts(activeProfile));
    setBreaks(Bk.getAll(activeProfile));
    setAbsenceDismissedStart(AN.get(activeProfile));
    setHistory(local.history || []);
    setTrainerSessions(sessionCardsFrom(TL.get(activeProfile)));
    setTrainerNote(homeNote(TL.get(activeProfile)?.notes));
    setTrainerSheetId(null);

    // Retry any failed pushes from previous sessions. NO payload argument,
    // deliberately: this call once hand-built {weights, reps, streak,
    // programmeBlock} — and because the server overwrites meta wholesale,
    // every app-open retry DELETED days/schedule/focus/bodyweight/
    // trainingState/breaks from the blob (sync audit S1). The default
    // builder is getLocalProfile, the principle-0 single source.
    flushPendingPushes();

    // Protect local storage from iOS eviction — local is the recovery
    // source, so persistence is survivability, not luxury. Fire-and-forget.
    ensurePersistentStorage();

    // Cancellation flag — if this effect cleans up (e.g. user switches
    // profiles before the sync resolves), we ignore the late callback to
    // avoid setting state after unmount or polluting the new profile's view.
    let cancelled = false;

    // BACKGROUND: Sync from blob, update state if remote has newer data
    const onSyncUpdate = ({ meta, history: remoteHistory }) => {
      if (cancelled) return;
      // Blob had newer data — update React state silently (a corrupt weight
      // reads as absent; see sanitiseWorkingWeights).
      // EVERY synced field refreshes, not just the original four: the old
      // callback ignored days/breaks/focus/schedule/bodyweight, so a pull
      // landed those in localStorage while the screen kept stale state
      // until remount (sync audit S4). persistToLocal already wrote LS —
      // this only mirrors the canonical local stores into React.
      if (meta.weights) setWWState(sanitiseWorkingWeights(meta.weights));
      if (meta.reps) setWRState(meta.reps);
      // PRESENCE-gated, not truthiness-gated (audit #54): a remote streak
      // reset to 0 and a legitimately-emptied history are real states that
      // must reflect — the old `?.count` / `?.length` guards silently
      // dropped every falsy value, so a reset never landed until remount.
      // Absence (field not in the payload) still skips, as it should.
      if (meta.streak && typeof meta.streak.count === "number") setStreak(meta.streak.count);
      if (meta.programmeBlock) setProgrammeBlock(meta.programmeBlock);
      if (Array.isArray(remoteHistory)) setHistory(remoteHistory);
      setUserWeek(W.get() || WEEK);
      setUserFocus(F.get(activeProfile));
      setMainLifts(P.getMainLifts(activeProfile));
      setBreaks(Bk.getAll(activeProfile));
      bumpDays();
      const bw = BW.getKg(activeProfile);
      if (bw != null) setBodyweightState(bw);
      const ts = TS.get(activeProfile);
      setActiveDeload(ts?.mesocycle?.activeDeload || null);
      setDeloadOffer(shouldOfferDeload(ts, H.get(activeProfile)));
      setTrainerSessions(sessionCardsFrom(TL.get(activeProfile)));
      setTrainerNote(homeNote(TL.get(activeProfile)?.notes));
    };
    syncMirrorRef.current = onSyncUpdate;

    // BLOCKING sync — await blob round-trip before unblocking the UI. On
    // error, still unblock (we'll show whatever's in localStorage — a
    // recoverable error state, not a frozen UI). Home applies any trainer
    // changes the pull carries (lib/trainer-sync.js applyTrainerRows).
    backgroundSync(activeProfile, { onUpdate: onSyncUpdate, applyTrainer: true })
      .then(() => {
        if (cancelled) return;
        setTrainerSessions(sessionCardsFrom(TL.get(activeProfile)));
        setTrainerNote(homeNote(TL.get(activeProfile)?.notes));
        setHydrating(false);
      })
      .catch((e) => {
        console.error("[forge:hydrate]", e);
        if (!cancelled) setHydrating(false);
      });

    // Enable auto-sync on visibility change and online events.
    // The third arg is the "push current snapshot" callback — fires on
    // visibilitychange=hidden and pagehide so a backgrounding event is a
    // durability checkpoint, not a data-loss window.
    enableAutoSync(activeProfile, onSyncUpdate);

    // Check for an interrupted session — surfaces as a resume card on home
    const interrupted = D.load(activeProfile);
    setPendingDraft(interrupted);

    // Load bodyweight state
    const bw = BW.getKg(activeProfile);
    setBodyweightState(bw);
    setBwIsStale(BW.isStale(activeProfile));

    // Phase 3 — hydrate deload state from training state
    // activeDeload tells the session screen to show the "deload · day N" tag.
    // shouldOfferDeload checks signals + cooldowns to decide if the home card surfaces.
    try {
      const ts = TS.get(activeProfile);
      const fullHist = H.get(activeProfile);
      setActiveDeload(ts?.mesocycle?.activeDeload || null);
      setDeloadOffer(shouldOfferDeload(ts, fullHist));
    } catch (e) {
      console.error("[forge:phase3-hydrate]", e);
    }

    // Passkey nudge — hydrate stage + WebAuthn capability + current passkey state.
    // PN.init is idempotent so calling it on every activation is safe; for a
    // returning user it's a no-op, for a brand-new profile (claimed via
    // ProfileScreen → first appearance here) it seeds the createdAt timestamp
    // that drives the chip→card escalation.
    PN.init(activeProfile);
    setPnStage(PN.stage(activeProfile));
    isPlatformAuthenticatorAvailable().then(supported => {
      setPnWebAuthnSupported(supported);
      // Capability gate — if the device can't do WebAuthn, hide the nudge
      // entirely. No point asking for something that can't be delivered.
      if (!supported) setPnStage("hidden");
    });
    hasPasskey(activeProfile).then(has => {
      setPnHasPasskey(has);
      // true → they have one, nudge is moot. null → the check failed;
      // don't nag off an unknown (hidden this session, re-checked next).
      // Only a confirmed false lets the nudge run its staging.
      if (has !== false) setPnStage("hidden");
    });

    return () => {
      cancelled = true;
      syncMirrorRef.current = null;
      disableAutoSync();
    };
  },[activeProfile, bumpDays]);

  // First run for a /profile claim: the passkey capability is settled first
  // so the step order is fixed, then the same state the gate's claim sets.
  useEffect(() => {
    if (!routeClaim) return undefined;
    let off = false;
    passkeyCapable().then((webAuthnSupported) => {
      if (off) return;
      setRouteClaim(null);
      setFirstRun({ webAuthnSupported });
      setScreenRaw("first-run");
    });
    return () => { off = true; };
  }, [routeClaim]);

  // PWA install prompt — iOS needs a custom overlay because Safari has no
  // beforeinstallprompt event. Android/Chrome handles this natively via
  // the manifest, so we only target iOS Safari here.
  //
  // Trigger rule: after the user has completed ≥1 session and isn't already
  // installed. Shown once, dismissable, remembered via localStorage.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!activeProfile) return;

    // Already dismissed in the past? Leave it alone.
    if (LS.get("forge:iosInstallDismissed", false)) return;

    // iOS Safari, not yet installed — the only audience the walkthrough
    // serves (Android gets the native manifest prompt).
    if (!canWalkthroughInstall()) return;

    // Gate on ≥1 completed session — don't nag new visitors
    if (history.length < 1) return;

    // Let the user settle on home for a beat before surfacing
    const t = setTimeout(() => setShowIosInstall(true), 1200);
    return () => clearTimeout(t);
  }, [activeProfile, history.length]);

  const setWW=useCallback((upd)=>{
    setWWState(prev=>{
      const next=typeof upd==="function"?upd(prev):upd;
      if(activeProfile) P.saveWeights(activeProfile,next);
      return next;
    });
  },[activeProfile]);
  const setWR=useCallback((upd)=>{
    setWRState(prev=>{
      const next=typeof upd==="function"?upd(prev):upd;
      if(activeProfile) P.saveReps(activeProfile,next);
      return next;
    });
  },[activeProfile]);

  const updateBodyweight = useCallback((kg) => {
    // Guard: no-op if profile isn't active yet (theoretical race during onboarding
    // where claimProfile resolved but the parent state hasn't reflected it).
    // We log so the case is visible in DevTools rather than failing silently.
    if (!activeProfile) {
      console.warn("[forge:updateBodyweight] no active profile — BW not saved", { kg });
      return;
    }
    if (!kg) return;
    BW.set(activeProfile, kg);
    setBodyweightState(kg);
    setBwIsStale(false);
    pushNow(activeProfile);
  }, [activeProfile]);

  // Open Performance Lab — triggers background sync first to hydrate from blob
  // if localStorage is stale (e.g. switching from PWA to Safari on same device).
  // Navigation happens immediately; sync runs in background and updates state
  // silently if newer data is found.
  // Performance Lab is now a real route (PR3 3a). Soft-navigate via the
  // router — the page reads history + runs its own background refresh on
  // mount, so the sync that used to live here moved there.
  const handleOpenPerformance = useCallback(() => {
    router.push("/performance");
  }, [router]);

  // Thin wrapper over the shared core (lib/profile-actions). The in-place
  // gate path reflects activation into React state directly; the /profile
  // route calls the same core then navigates home, where this component
  // remounts and hydrates from LS.
  //
  // A successful claim is a new person, whatever else is on the device: it
  // opens FirstRun in the same commit that activates, so its steps never
  // depend on the gate staying mounted. The passkey capability is settled
  // first so the step order is fixed; it starts with the claim and is
  // awaited only when the claim succeeded.
  const activateProfile = async (name, opts = {}) => {
    const webAuthn = opts.claim ? passkeyCapable() : null;
    const result = await activateProfileCore(name, opts);
    const fresh = !!opts.claim && result.ok;
    if (result.ok) {
      if (fresh) {
        setFirstRun({ webAuthnSupported: await webAuthn });
        setScreenRaw("first-run");
      }
      setActiveProfileState(result.name);
    }
    return result;
  };

  // Session derivation chain + set-logging + finalise pipeline moved to
  // components/SessionHost.jsx (PR3 3e-route).

  // Mark a non-strength day complete (zone 2, cardio, HIIT, rest). Defaults
  // to today; pass an explicit weekday index (0=Mon..6=Sun, monday-start) to
  // tick a past day from the retro-catch-up picker. Streak only bumps when
  // marking today — backfilling past days shouldn't count toward "today's
  // streak", that's gaming the metric.
  //
  // Guard: only an integer 0–6 counts as a target index. Anything else
  // (including the React SyntheticEvent that arrives when this is wired
  // directly as onClick={onMarkDayDone}) falls through to "today". That
  // exact mistake shipped once — the home Mark complete button passed the
  // click event as idx and weekDone got keyed by "[object Object]".
  // Mark a non-strength day complete. Accepts either:
  //   - a date string ("YYYY-MM-DD") — preferred, cross-week capable
  //   - a weekday idx (0=Mon..6=Sun) — convenience for "today"; resolves to
  //     today's date for that weekday within the current week
  //   - nothing → today
  // Streak only bumps when the resolved date IS today (no gaming the streak
  // by backfilling). Writes the date-keyed Days entry; bumpDays re-resolves
  // the home week from it.
  const handleMarkDayDone = useCallback((target)=>{
    if(!activeProfile) return;
    const todayDate = todayLocalIso();
    let dateStr;
    if (typeof target === "string" && /^\d{4}-\d{2}-\d{2}$/.test(target)) {
      dateStr = target;
    } else if (Number.isInteger(target) && target >= 0 && target <= 6) {
      dateStr = dateOfWeekdayIdxInCurrentWeek(target);
    } else {
      dateStr = todayDate;
    }
    // One-call completion: schedule stamping (effective on THAT date, with
    // the default-week fallback — see recordCompletion in lib/storage.js for
    // why both matter), the Days write, and breather resumption (a tick dated
    // after an open breather's start resumes the rhythm; a retro-fill for a
    // day BEFORE it confirmed leaves the breather intact).
    const res = recordCompletion(activeProfile, dateStr, { kind: "tick" });
    if (res?.endedBreak) setBreaks(Bk.getAll(activeProfile));
    bumpDays();
    if (dateStr === todayDate) {
      const newStreak = bumpStreak(activeProfile);
      setStreak(newStreak);
    }
    pushNow(activeProfile);
  },[activeProfile, bumpDays]);

  // Mark today's optional cardio bonus complete. A Days mark, never a completion;
  // deliberately does NOT bump the streak — bonuses are extras, not adherence.
  const handleMarkBonusDone = useCallback((renderedDate)=>{
    if(!activeProfile) return;
    // Bonus is an extra mark on the RENDERED day's date (passed by
    // HomeScreen) — falling back to tap-time today only if absent. Same
    // midnight-straddle guard as handleMarkDayDone: an app open across
    // midnight must mark the day the user is looking at.
    const today = (typeof renderedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(renderedDate)) ? renderedDate : todayLocalIso();
    // recordCompletion stamps scheduledType even for bonus-only entries.
    // Without it they'd land with null scheduledType — indistinguishable
    // from the buggy null/null Mark ✓ writes, forcing the repair migration
    // to guess. Bonus never sets completedType, never bumps rhythm, never
    // resumes a breather — extras, not adherence.
    recordCompletion(activeProfile, today, { kind: "bonus" });
    bumpDays();
    pushNow(activeProfile);
  },[activeProfile, bumpDays]);

  // Save the user's training focus + re-rotate accessories IMMEDIATELY with the
  // new bias. Keeps block number and startDate (the change is a re-pick, not
  // a new training block); workingWeights carry forward via existing storage,
  // so progressive overload context isn't lost. Closes the picker on save.
  // Thin wrapper over saveFocusCore (lib/profile-actions) — persistence,
  // re-rotation, and the snapshot push live there; this reflects the result
  // into React state and surfaces the rotation summary.
  const handleSaveFocus = (focus) => {
    if (!activeProfile) return;
    const { next, summary } = saveFocusCore(activeProfile, focus);
    setUserFocus(focus);
    setProgrammeBlock(next);
    setRotationSummary(summary);
    setFocusPickerOpen(false);
  };

  // First-run saves: the same cores as Profile, with the rotation summary
  // dropped (no accessories seen yet, so "what changed" means nothing).
  const handleFirstRunFocus = (focus) => {
    if (!activeProfile) return;
    const { next } = saveFocusCore(activeProfile, focus);
    setUserFocus(focus);
    setProgrammeBlock(next);
  };
  const handleFirstRunMainLift = (canonical, choice) => {
    if (!activeProfile || !isValidMainLiftChoice(canonical, choice)) return;
    const { mainLifts: next, summary } = saveMainLiftCore(activeProfile, canonical, choice);
    setMainLifts(next);
    if (summary) setProgrammeBlock(PB.get());
  };
  // Home, and a fresh passkey read: one added on the first-run step landed
  // after activation's check, so the home nudge must not ask again.
  // Forward motion: Let's go is not a step back.
  const finishFirstRun = useCallback(() => {
    setFirstRun(null);
    withNavTransition(() => setScreenRaw("home"), null);
    if (!activeProfile) return;
    hasPasskey(activeProfile).then((has) => {
      setPnHasPasskey(has);
      if (has !== false) setPnStage("hidden");
    });
  }, [activeProfile]);

  // After rotation summary acknowledged, hand off to the session route. A
  // reset's summary closes instead: the reset was made on home, not on the
  // way into a session, so it stays there.
  // Declared ABOVE the early returns, deliberately: the no-active-profile
  // return below references this in its JSX — declared in its old spot
  // (after the returns) it sat in the temporal dead zone for that path and
  // threw ReferenceError the moment a rotation summary rendered while
  // signed out (typecheck widening found it, #63). startSessionRoute is
  // resolved at call time, so the body may reference later declarations.
  const handleRotationContinue = () => {
    const reset = rotationSummary?.reason === "reset";
    setRotationSummary(null);
    if (!reset) startSessionRoute();
  };

  // Onboarding — first-time intro, shown before ProfileScreen
  if(screen==="onboarding"){
    return <OnboardingScreen onContinue={()=>{
      LS.set("forge:onboarded", true);
      setScreen("home");
    }}/>;
  }

  if(!activeProfile){
  return (
    <>
      <ProfileScreen existing={P.list()} current={activeProfile} onActivate={activateProfile} onCancel={null} bodyweight={bodyweight} bwEditOpen={bwEditOpen} setBwEditOpen={setBwEditOpen} updateBodyweight={updateBodyweight} userFocus={userFocus} onEditFocus={()=>setFocusPickerOpen(true)} mainLifts={mainLifts}/>
      {/* Modals triggerable from ProfileScreen must mount here too — the
          early return above bypasses the main JSX where these live, so
          without this Fragment, tapping "Edit focus" in Profile sets state
          but the sheet doesn't appear until the user backs out of Profile.
          BodyweightEditModal is fine because it lives inside ProfileScreen. */}
      {focusPickerOpen && (
        <FocusPickerSheet
          current={userFocus}
          onSave={handleSaveFocus}
          onCancel={()=>setFocusPickerOpen(false)}
        />
      )}
      {rotationSummary && <RotationSummaryModal summary={rotationSummary} onContinue={handleRotationContinue}/>}
    </>
  );
  }

  if(screen==="first-run"){
    return (
      <ErrorBoundary>
        <FirstRun
          name={activeProfile}
          webAuthnSupported={!!firstRun?.webAuthnSupported}
          bodyweight={bodyweight}
          userFocus={userFocus}
          mainLifts={mainLifts}
          userWeek={userWeek}
          onSaveFocus={handleFirstRunFocus}
          onSaveMainLift={handleFirstRunMainLift}
          onSaveWeek={handleSaveWeek}
          onSaveBodyweight={updateBodyweight}
          onDone={finishFirstRun}
        />
      </ErrorBoundary>
    );
  }

  // The session Begin starts — off the same day context as the home preview.
  const todaySessionIdx = beginSessionIdx(dayCtx);

  // Pure rotation preview — computes a candidate config without touching
  // state. Used by the preview sheet so users can see the proposed picks
  // (and re-roll if they don't like them) before anything commits. Each call
  // burns one weighted-random draw; rolling again is just calling again.
  // No-op on engine state — programmeBlock.history is unchanged.
  const computeRotationPreview = () => {
    const oldConfig = programmeBlock.config;
    const updatedHistory = pushHistoryBlock(programmeBlock.history, oldConfig);
    // Volume-solving rotation (lib/rotation-solver.js): the focus's target
    // volume shape is the objective, bands are hard constraints, and the
    // temperature keeps picks varied inside the good region.
    const { config: newConfig, report } = solveRotation({
      history: updatedHistory,
      focus: userFocus,
      mainLifts,
    });
    return {
      oldConfig,
      newConfig,
      updatedHistory,
      changes: rotationDiff(oldConfig, newConfig),
      stimulusDelta: computeRotationStimulusDelta(oldConfig, newConfig),
      report,
    };
  };

  // Commit a previously-computed preview. Bumps block number + startDate,
  // persists, and optionally surfaces the existing rotation summary modal.
  const commitRotationPreview = (preview, showSummary = true) => {
    const next = {
      number: programmeBlock.number + 1,
      startDate: todayLocalIso(),
      config: preview.newConfig,
      history: preview.updatedHistory,
    };
    setProgrammeBlock(next);
    PB.save(next);
    // Push immediately — the previous code only sync'd programmeBlock via
    // the next session-finalise, so users who rotated and then reinstalled
    // before training lost the new rotation. Also covers the case where
    // session-complete fires later with a stale closure over programmeBlock
    // (the closure captures `programmeBlock` from the render where the user
    // rotated; pushing here pins the latest persisted state regardless).
    pushNow(activeProfile);
    if (showSummary) {
      setRotationSummary({
        blockNumber: next.number,
        changes: preview.changes,
        stimulusDelta: preview.stimulusDelta,
        // The modal only claims the block is tuned when the solver says every
        // muscle landed in band. Dropping the report here made that claim
        // unreachable on this path while saveFocusCore carried it.
        report: preview.report,
      });
    }
    return next;
  };

  // Combined preview + commit for the auto-rotate path (beginSession at
  // ROTATION_AUTO weeks). Auto-rotation skips the preview sheet — it's a
  // programmatic trigger, not a user-initiated choice, so the existing
  // post-rotation summary is enough.
  const rotate = (showSummary = false) => commitRotationPreview(computeRotationPreview(), showSummary);

  // User-initiated rotation: open the preview sheet instead of committing.
  // Was previously committing-then-showing-summary, which surprised users who
  // tapped "Rotate" expecting "show me what I'd get" and got force-committed.
  const handleRotate = () => setRotationPreview(computeRotationPreview());

  // Sheet actions
  const handleRotationReroll = () => setRotationPreview(computeRotationPreview());
  const handleRotationConfirm = () => {
    if (!rotationPreview) return;
    commitRotationPreview(rotationPreview, true);
    setRotationPreview(null);
  };
  const handleRotationCancel = () => setRotationPreview(null);

  // Reset rotation drift to SESSIONS defaults (preserves block number/start),
  // re-planned when the defaults break a band under the chosen main lifts;
  // that re-plan's summary shows in the rotation summary sheet.
  // Used by the "Reset accessories" link on home for users who've over-rotated.
  const handleResetProgramme = () => {
    if (!activeProfile) return;
    const { next, summary } = resetProgrammeCore(activeProfile);
    setProgrammeBlock(next);
    if (summary) setRotationSummary(summary);
  };

  const beginSession = () => {
    // Auto-rotate if we're past the threshold: show the summary card first;
    // its continue button performs the /session handoff.
    const weeks = weeksSince(programmeBlock.startDate);
    if (weeks >= ROTATION_AUTO) {
      rotate(true);
      return;
    }
    startSessionRoute();
  };

  // One-shot intent handoff to the /session route (PR3 3e-route). The route
  // hydrates everything else from LS — see components/SessionHost.jsx.
  const startSessionRoute = () => {
    SessionIntent.stash(activeProfile, { sessionIdx: todaySessionIdx });
    router.push("/session");
  };

  // Resume a draft from a previous, interrupted session.
  // Jumps straight into session screen at the furthest block the user reached.
  // Resume a draft from a previous, interrupted session — the /session route
  // reconstructs position from the persisted draft itself.
  const handleResumeDraft = () => {
    if (!pendingDraft) return;
    SessionIntent.stash(activeProfile, { resume: true });
    router.push("/session");
  };

  const handleDiscardDraft = () => {
    D.clear(activeProfile);
    setPendingDraft(null);
  };

  // Phase 3 — deload accept handler. Snapshots current weights, sets activeDeload,
  // closes the offer card. From the next session forward, prescriptions come back
  // scaled until auto-completion fires.
  const handleAcceptDeload = () => {
    if (!activeProfile || !deloadOffer) return;
    try {
      const ts = TS.get(activeProfile);
      const newState = startDeload(ts, deloadOffer);
      TS.replaceState(activeProfile, newState);
      setActiveDeload(newState.mesocycle.activeDeload);
      setDeloadOffer(null);
      pushNow(activeProfile);
    } catch (e) {
      console.error("[forge:deload-accept]", e);
    }
  };

  // Phase 3 — dismiss handler. Sets the 5-day cooldown so the card hides for a
  // sensible window. If signals persist after cooldown, card re-surfaces.
  const handleDismissDeload = () => {
    if (!activeProfile) return;
    try {
      const ts = TS.get(activeProfile);
      const newState = dismissDeloadOffer(ts);
      TS.replaceState(activeProfile, newState);
      setDeloadOffer(null);
      pushNow(activeProfile);
    } catch (e) {
      console.error("[forge:deload-dismiss]", e);
    }
  };

  // ─── Retrospective logging handlers ────────────────────────────────────────
  // Three handlers: open the picker, pick a date (transitions to retro screen),
  // and finalise — taking the user-filled data and pushing it through the
  // standard newDraftLog → logSet → finaliseDraft → H.append pipeline. The
  // engine block immediately afterwards (Phase 2/3/4) runs unchanged because
  // the session record looks identical to a live one save for `retrospective: true`.
  const handleOpenRetroPicker = () => {
    if (pendingDraft) return; // can't retro-log while a live draft is open
    setRetroPickerOpen(true);
  };

  const handlePickRetroDate = (dateStr) => {
    setRetroDate(dateStr);
    setRetroPickerOpen(false);
    setScreen("retro");
  };

  // Finalise a retrospective session. Called by RetrospectiveSessionSheet
  // with a payload describing what the user filled in. This handler is
  // intentionally chunky — it owns the "make this look identical to a live
  // session record so the engine doesn't need a code path for it" job.
  //
  // INTENTIONALLY a plain arrow function, NOT useCallback. The function lives
  // after the state initializers have hydrated from LS earlier in this
  // component, so wrapping it in useCallback creates a hook-ordering violation:
  // the first render (pre-mount) skips this hook entirely, the second render
  // calls it. React detects the mismatch and crashes with Error #310 in prod
  // ("Rendered more hooks than during the previous render"). Plain function
  // closure preserves identical behaviour with zero perf cost — this handler
  // fires once per retrospective submission.
  const handleSubmitRetro = (payload) => {
    if (!activeProfile || !retroDate) return;
    // The schedule IN FORCE on the retro date decides what that day was —
    // not today's config. Under today's week a retro day whose slot has
    // since been edited away from strength was refused here outright, and
    // one whose strength letter moved got the wrong A/B/C session.
    const retroWeek = W.getEffectiveOn(retroDate) || WEEK;
    const meta = sessionMetaForDate(retroDate, retroWeek, history);
    if (!meta || meta.type !== "strength") return;

    const sessionDef = SESSIONS[meta.sessionIdx];
    if (!sessionDef) return;

    // Duplicate guard — retro ids are DETERMINISTIC (noon UTC of the date),
    // so a re-log of an already-recorded day would hit H.append's silent
    // dedupe: success toast, no new record, no rhythm bump. Confusing.
    // (Real-world: the week-strip bug used to hide successful retro logs,
    // inviting exactly this double-submit.) Surface it honestly instead.
    const dupeId = `${retroDate}T12:00:00.000Z`;
    if (H.get(activeProfile).some(r => r.id === dupeId)) {
      setRetroToast({
        date: meta.dateLabel,
        sessionName: "Already logged. No changes made",
      });
      setRetroDate(null);
      setScreen("home");
      setTimeout(() => setRetroToast(null), 3000);
      return;
    }

    try {
      // Build a draft, pre-anchored to the selected date so the resulting
      // record's id sorts to the correct chronological position in history.
      const draft = newDraftLog({
        profileName: activeProfile,
        session: `strength-${["a","b","c"][meta.sessionIdx]}`,
        blockNumber: programmeBlock?.number ?? 1,
        readiness: "normal",                  // user skipped readiness for retro
        readinessReason: null,
        mesocyclePhase: activeDeload ? "deload" : "accumulation",
        bodyweight: bodyweight,               // current BW — close enough at 3-day window
        hoursSlept: null,
        daysSinceLast: null,
      });

      // Override id + date to the SELECTED retro date — anchored at noon UTC
      // so it sorts cleanly against live records (which are timestamped at log time).
      draft.id   = `${retroDate}T12:00:00.000Z`;
      draft.date = retroDate;
      draft.dow  = jsDow(retroDate);
      draft.startedAt = new Date(retroDate + "T12:00:00").getTime();
      draft.retrospective = true;             // explicit flag — survives finaliseDraft
      draft.loggedAt = new Date().toISOString(); // when the user actually entered it

      // Walk the user's filled-in payload and log each set. Skipped exercises
      // contribute no sets (and therefore no engine signal) — they're just absent.
      for (const exEntry of payload.exercises) {
        if (exEntry.skipped) continue;
        for (let setIdx = 0; setIdx < exEntry.weights.length; setIdx++) {
          const w = exEntry.weights[setIdx];
          const r = exEntry.reps[setIdx];
          if (w === null && (r === null || r === undefined || r === "")) continue;
          logSet(draft, {
            blockId: exEntry.blockId,
            blockType: exEntry.blockType,
            exerciseName: exEntry.name,
            muscle: exEntry.muscle,
            swapped: false,
            fromPool: null,
            loadType: exEntry.loadType,
            bodyweight: bodyweight,
            weight: w,
            reps: r,
            rpe: exEntry.rpe || "normal",     // picker label, one for all sets; logSet stores its number (easy 7 · normal 8 · cooked 10)
            prescribed: exEntry.prescribed,
            tempo: null,
            blockIntent: exEntry.blockIntent || null,
          });
        }
      }

      const sessionRecord = finaliseDraft(draft);
      // Preserve retro flag through finalise (spread `...rest` in finaliseDraft
      // would have stripped it if newDraftLog hadn't put it on the draft, but
      // since we set it on the draft directly, finaliseDraft preserves it).
      sessionRecord.retrospective = true;

      H.append(activeProfile, sessionRecord);
      // One-call completion — same path as live finalise. This is also what
      // makes a retro strength session resume an open breather: training on
      // or after the breather's start counts whether logged live or from
      // memory (lib/breaks.js contract). The old hand-rolled Days.set here
      // skipped Bk.endOnActivity, so a session trained during a breather but
      // logged a day later left the app showing "resting" indefinitely.
      const completion = recordCompletion(activeProfile, sessionRecord.date, {
        kind: "session",
        sessionId: sessionRecord.id,
      });
      if (completion?.endedBreak) setBreaks(Bk.getAll(activeProfile));
      setHistory(H.get(activeProfile));
      // Refresh the unified Day projection so a retro-logged strength day
      // marks the strip dot in the same tick. No legacy dayDone write —
      // strength completion is history-backed. See the live finalise path
      // for the rationale (mixing the two stores would mean a schedule edit
      // could promote a cardio tick into a phantom strength completion).
      bumpDays();

      // ─── Engine block — THE engine (lib/session-engine, #16), shared
      // with the live finalise path. UI mirrors stay here.
      {
        const engine = applySessionToEngine(activeProfile, sessionRecord, { currentWeights: workingWeights, repairedReps: retroRepairs });
        if (Object.keys(engine.wwUpdates).length) {
          setWW(p => ({ ...p, ...engine.wwUpdates }));
        }
        if (Object.keys(engine.wrUpdates || {}).length) {
          setWR(p => ({ ...p, ...engine.wrUpdates }));
        }
        // Phase 3 — refresh offer state from the post-engine snapshot.
        const finalState = TS.get(activeProfile);
        setDeloadOffer(shouldOfferDeload(finalState, H.get(activeProfile)));
        setActiveDeload(finalState?.mesocycle?.activeDeload || null);
      }

      // Anonymous completion signal — same path as live session finalise.
      // No PII; enum-only dimensions. retro=1 lets us see post-launch how
      // often this feature is used vs live logging.
      try {
        track("session_complete", {
          session: sessionRecord.session,
          retro: 1,
        });
      } catch {/* analytics never blocks */}

      // Push the FULL canonical snapshot — never a hand-rolled subset.
      // The retro engine block above already wrote history, Days, and
      // trainingState to localStorage, so getLocalProfile carries them with
      // stamps intact. The old hand-rolled payload here dropped weightStamps/
      // repStamps/trainingState/bodyweight/breaks exactly like the live path
      // did (audit S1); routing through pushNow closes both at once.
      pushNow(activeProfile);

      // Confirm with toast, return to home — DoneScreen would be jarring here
      // (user is rapid-firing through past sessions, not celebrating each one).
      setRetroToast({
        date: meta.dateLabel,
        sessionName: meta.sessionName,
      });
      setRetroDate(null);
      setScreen("home");
      // Auto-dismiss toast after 3s
      setTimeout(() => setRetroToast(null), 3000);
    } catch (e) {
      console.error("[forge:retro-submit]", e);
    }
  };

  const handleCancelRetro = () => {
    setRetroDate(null);
    setScreen("home");
  };

  // ─── Passkey nudge handlers ────────────────────────────────────────────────
  // The card's button calls handleRegisterPasskeyFromHome (the chip opens
  // the card first, so the consent line is always shown) — which runs the
  // WebAuthn ceremony and, on success, hides the nudge forever for this profile.
  // On cancellation/error, we silently snooze for 7 days. The user can
  // re-attempt by waiting out the snooze or by going to the profile sheet.
  const handleRegisterPasskeyFromHome = async () => {
    if (!activeProfile || pnBusy) return;
    setPnBusy(true);
    setPnError(null);
    try {
      const result = await registerPasskey(activeProfile, null, { consent: consentClaim() });
      if (result?.ok) {
        setPnHasPasskey(true);
        setPnStage("hidden");
        setPnSuccessToast(true);
        setTimeout(() => setPnSuccessToast(false), 3000);
      } else if (result === null) {
        // User cancelled the OS prompt — auto-snooze for 7 days.
        // No error message; cancellation isn't a failure.
        PN.snooze(activeProfile);
        setPnStage("hidden");
      } else {
        setPnError("The passkey didn't take. Another go in a bit.");
        // Don't auto-snooze on error — let the user retry on their own terms.
      }
    } catch (e) {
      console.error("[forge:passkey-register]", e);
      setPnError(e?.message === "WebAuthn not supported" ? "This browser can't use passkeys." : "The passkey didn't take. Another go in a bit.");
    }
    setPnBusy(false);
  };

  const handleSnoozeNudge = () => {
    if (!activeProfile) return;
    PN.snooze(activeProfile);
    setPnStage("hidden");
  };

  const weeksOnBlock = weeksSince(programmeBlock.startDate);

  // Hydrating gate — show "Restoring your training" while we await the blob
  // round-trip on profile activation. Sits ABOVE all screen routing so users
  // see a clear loading state instead of an empty home that fills in 1-2s
  // later. All hooks have already executed before this early return — safe.
  const showHydrating = hydrating && activeProfile && screen !== "onboarding";

  if (showHydrating) {
    return (
      <div style={{background:"transparent",minHeight:"100vh",maxWidth:430,margin:"0 auto",fontFamily:T.text,color:T.ink,WebkitFontSmoothing:"antialiased",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"0 32px",position:"relative",overflow:"clip"}}>
        <div style={{position:"relative",textAlign:"center"}}>
          <div style={{width:8,height:8,borderRadius:"50%",background:T.ink3,margin:"0 auto 24px",animation:`pulse 1400ms ${T.ease} infinite`}}/>
          <div style={{fontSize:13,color:T.ink2,marginBottom:14}}>
            Restoring
          </div>
          <div style={{...DISPLAY,fontSize:28,color:T.ink,marginBottom:10}}>
            Welcome back, {activeProfile}
          </div>
          <div style={{fontSize:13,color:T.ink2,lineHeight:1.55}}>
            Pulling your training history…
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{background:"transparent",minHeight:"100vh",maxWidth:430,margin:"0 auto",fontFamily:T.text,color:T.ink,WebkitFontSmoothing:"antialiased"}}>
      {screen==="home"        && <HomeScreen rhythm={rhythm} profileName={activeProfile} userWeek={homeWeekDays} strengthDaySessions={homeWeekSessions} onEditWeek={()=>setWeekEditorOpen(true)} onBegin={beginSession} onProfile={()=>router.push("/profile")} weekDone={homeWeekDone} dayStates={homeWeekStates} onMarkDayDone={handleMarkDayDone} bonusDone={bonusDone} onMarkBonusDone={handleMarkBonusDone} programmeBlock={programmeBlock} weeksOnBlock={weeksOnBlock} onRotate={handleRotate} onResetProgramme={handleResetProgramme} userFocus={userFocus} onEditFocus={()=>setFocusPickerOpen(true)} mainLifts={mainLifts} onPerformance={handleOpenPerformance} onLockerRoom={()=>router.push("/locker-room")} historyCount={history.length} history={history} recoveryNudge={recoveryNudge} onDismissRecovery={()=>setRecoveryDismissed(true)} syncState={syncState} pendingDraft={pendingDraft} onResumeDraft={handleResumeDraft} onDiscardDraft={handleDiscardDraft} showBwCard={bwIsStale && !bwCardDismissed} onOpenBwEdit={()=>setBwEditOpen(true)} onDismissBwCard={()=>setBwCardDismissed(true)} deloadOffer={deloadOffer} onAcceptDeload={handleAcceptDeload} onDismissDeload={handleDismissDeload} untickedDays={untickedDays} onOpenRetroPicker={handleOpenRetroPicker} retroToast={retroToast} onDismissRetroToast={()=>setRetroToast(null)} pnStage={pnStage} pnBusy={pnBusy} pnError={pnError} pnSuccessToast={pnSuccessToast} onPnRegister={handleRegisterPasskeyFromHome} onPnSnooze={handleSnoozeNudge} onPnDismissToast={()=>setPnSuccessToast(false)} tonnageMilestone={pendingMilestone} tonnageTotalKg={totalKg} onDismissTonnageMilestone={handleDismissTonnageMilestone} resting={!!restingBreak} absenceNudge={absenceNudge} onOpenBreather={()=>setBreatherOpen(true)} onDismissAbsenceNudge={handleDismissAbsenceNudge} trainerSessions={trainerSessions} onOpenTrainerSession={handleOpenTrainerSession} trainerNote={trainerNote} onOpenTrainerNote={handleOpenTrainerNote} workingWeights={homePlan.weights} workingReps={homePlan.reps} liftStates={homePlan.lifts} muscleAnchors={homePlan.anchors} bodyweight={bodyweight} activeDeload={activeDeload}/>}
      {breatherOpen           && <BreatherModal onConfirm={handleStartBreather} onCancel={()=>setBreatherOpen(false)}/>}
      {trainerSheet           && <TrainerSessionSheet key={trainerSheet.id} card={trainerSheet} todayIso={todayIso} felt={trainerFelt[trainerSheet.id] ?? {}} onFelt={(felt)=>handleTrainerFelt(trainerSheet.id, felt)} onKeep={()=>handleKeepTrainerSession(trainerSheet.id)} onDiscard={()=>handleDiscardTrainerSession(trainerSheet.id)} onClose={()=>setTrainerSheetId(null)}/>}
      {screen==="retro"       && retroDate && <ErrorBoundary><RetrospectiveSessionSheet date={retroDate} bodyweight={bodyweight} workingWeights={retroPlan.weights} muscleAnchors={homePlan.anchors} workingReps={retroPlan.reps} deloadSets={retroPlan.sets} effectiveWeek={W.getEffectiveOn(retroDate) || WEEK} history={history} onCancel={handleCancelRetro} onSubmit={handleSubmitRetro}/></ErrorBoundary>}
      {retroPickerOpen        && <RetroPickerSheet untickedDays={untickedDays} pendingDraft={pendingDraft} onPick={handlePickRetroDate} onTickDate={handleMarkDayDone} onClose={()=>setRetroPickerOpen(false)}/>}
      {rotationSummary        && <RotationSummaryModal summary={rotationSummary} onContinue={handleRotationContinue}/>}
      {rotationPreview        && <RotationPreviewSheet preview={rotationPreview} onConfirm={handleRotationConfirm} onReroll={handleRotationReroll} onCancel={handleRotationCancel}/>}
      {showIosInstall         && <InstallWalkthrough onDismiss={()=>{ LS.set("forge:iosInstallDismissed", true); setShowIosInstall(false); }}/>}
      <BodyweightEditModal open={bwEditOpen} onClose={()=>setBwEditOpen(false)} currentKg={bodyweight} onSave={updateBodyweight} profileName={activeProfile}/>
      {weekEditorOpen && (
        <WeekEditorSheet
          initialWeek={userWeek}
          isCustom={W.get() !== null}
          onSave={handleSaveWeek}
          onReset={handleResetWeek}
          onCancel={()=>setWeekEditorOpen(false)}
        />
      )}
      {focusPickerOpen && (
        <FocusPickerSheet
          current={userFocus}
          onSave={handleSaveFocus}
          onCancel={()=>setFocusPickerOpen(false)}
        />
      )}
      
    </div>
  );
}

// TakenNameModal now lives in components/TakenNameModal.jsx (PR3 3c-final).

// ─── Onboarding Screen ────────────────────────────────────────────────────────
// First-time intro. Sets forge:onboarded on continue so returning visitors
// skip straight to ProfileScreen or home. The rest of setup follows the name
// claim (components/FirstRun.jsx).
function OnboardingScreen({ onContinue }) {
  return (
    <div style={{
      ...LAUNCH_COLUMN, paddingBottom: "max(28px, calc(env(safe-area-inset-bottom, 0px) + 16px))",
      flex: "1 0 auto", boxSizing: "border-box", display: "flex", flexDirection: "column",
      background: "transparent",
      fontFamily: T.text, color: T.ink, WebkitFontSmoothing: "antialiased",
      position: "relative", overflow: "hidden",
    }}>
      {/* Masthead per the grammar (§14): kicker Heatwayve · title the line ·
          the sentence lives in the lede. It is the launch masthead's own head
          and column (components/client-shells.jsx), so the swap moves nothing. */}
      {/* No Fade on the head: the masthead has already painted it in this
          exact place, so it must not move or dim. It is also what a cold
          visitor (and every crawler) sees, and a fade from zero disqualifies
          an element as an LCP candidate in Chromium. */}
      <LaunchHead />

      {/* The promise, felt: one set as the app will show it, its effort mark
          warming to the RPE it was logged at. Heat here IS effort (a logged
          set), never garnish. Then the commit, low in the thumb zone. */}
      <Fade d={120}>
        <p style={{ fontSize: 16, color: T.ink2, lineHeight: 1.6, marginTop: 26 }}>
          Three sessions. A, B and C, always in that order. Miss a day and the next one waits for you.
        </p>
      </Fade>
      <Fade d={240}>
        <div aria-hidden="true" style={{ marginTop: 26, padding: "16px 18px", background: T.surface, boxShadow: T.elev, borderRadius: T.r, display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: T.ink2 }}>Squat · set 3</div>
            <div style={{ marginTop: 4, display: "flex", alignItems: "baseline", gap: 6 }}>
              <span style={{ fontFamily: T.measured, fontSize: 30, fontWeight: 300, letterSpacing: "-0.03em", color: T.ink }}>60</span>
              <span style={{ fontSize: 13, color: T.ink2 }}>kg ×</span>
              <span style={{ fontFamily: T.measured, fontSize: 20, color: T.ink }}>5</span>
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="hw-heat-arrive" style={/** @type {any} */ ({ width: 44, height: heatMarkHeight(8), borderRadius: T.rMark, marginLeft: "auto", ...heatMark(8), "--heat-to": heatForRpe(8), "--t-bloom": "1400ms", animationDelay: "700ms" })} />
            <div style={{ fontSize: 12, color: T.ink2, marginTop: 8 }}>felt like <span style={{ fontFamily: T.measured }}>8</span></div>
          </div>
        </div>
        <p style={{ fontSize: 16, color: T.ink2, lineHeight: 1.6, marginTop: 14 }}>
          Say how each set felt. Easy, and next time the bar gets heavier. Hard, and it holds or eases back until you catch up.
        </p>
      </Fade>

      <div style={{ flex: 1, minHeight: 28 }} />
      <Fade d={360}>
        <button className="forge-press" onClick={() => onContinue()} style={{
          width: "100%", height: 56,
          background: T.commit, border: "none", borderRadius: T.r, cursor: "pointer",
          fontFamily: T.text, fontSize: 17, fontWeight: 500, color: T.commitInk,
          boxShadow: T.elevStrong,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          Begin
        </button>
      </Fade>
    </div>
  );
}

// ─── Profile Screen ────────────────────────────────────────────────────────────
// ProfileScreen now lives in components/ProfileScreen.jsx (PR3 3d-prep).

// ─── Home Screen ───────────────────────────────────────────────────────────────
// HomeScreen now lives in components/HomeScreen.jsx (PR3 3e-prep).

// ─── Session flow ──────────────────────────────────────────────────────────────
// ReadinessScreen / SessionScreen / DoneScreen + session satellites now live
// in components/SessionScreen.jsx (PR3 3e-prep).

// ─── Rotation Summary Modal ───────────────────���───────────────────────────────
// Shown when auto-rotation fires. Non-dismissible — you acknowledge, you continue.
// ─── Week editor sheet ────────────────────────────────────────────────────────
// Lets users customise their training week (e.g. "no gym Monday — shift the
// strength days back to Thu/Fri/Sat"). Persists via W.saveEdit() (effective
// from this week's Monday); the engine reads the new week and reflows home /
// retro / done screens. Validation is advisory
// only — a banner for no strength days, or for what a count other than three
// does to the A/B/C round — and never blocks saving.
const WEEK_DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEK_DAY_TYPES = [
  { type: "strength", label: "Strength" },
  { type: "zone2",    label: "Zone 2" },
  { type: "cardio",   label: "Cardio" },
  { type: "hiit",     label: "HIIT" },
  { type: "rest",     label: "Rest" },
];
// ─── Focus picker sheet ──────────────────────────────────────────────────────
// Lets users tune the accessory bias (Forged / Strong / Sculpt). Tap a focus
// FocusPickerSheet now lives in components/FocusPickerSheet.jsx (PR3 3d-route).

function WeekEditorSheet({ initialWeek, isCustom, onSave, onReset, onCancel }) {
  // Local draft — only commits on Save. Holds the full {s, label, type} shape;
  // the W.save validator will re-derive s/label from type on persist.
  const [draft, setDraft] = useState(() =>
    initialWeek.map((d, i) => ({
      s:     d.s     || ["M","T","W","T","F","S","S"][i],
      label: d.label || (WEEK_DAY_TYPES.find(t => t.type === d.type)?.label || "—"),
      type:  d.type,
    })),
  );
  const setDayType = (i, type) => {
    setDraft(prev => prev.map((d, j) => j === i
      ? { ...d, type, label: WEEK_DAY_TYPES.find(t => t.type === type)?.label || d.label }
      : d,
    ));
  };
  const strengthCount = draft.filter(d => d.type === "strength").length;
  // A, B and C continue across weeks, so a count other than three changes
  // how often the round comes back, not which sessions are reached.
  const warning =
    strengthCount === 0 ? "No strength days. Your programme won't progress." :
    dayNote(strengthCount);
  const { containerRef, onKeyDown } = useModalA11y(onCancel);
  const titleId = "week-editor-title";
  return (
    <div onKeyDown={onKeyDown} onClick={onCancel} className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:300,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={{padding:"26px 24px 32px",width:"100%",animation:`slideUp 280ms ${T.ease}`,maxHeight:"90vh",display:"flex",flexDirection:"column",outline:"none"}}>
        <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>
          Programme
        </div>
        <div id={titleId} style={{...DISPLAY,fontSize:28,color:T.ink,marginBottom:6}}>
          Your week
        </div>
        <p style={{fontSize:13,color:T.ink2,marginBottom:16,lineHeight:1.5}}>
          Move days, swap modalities. The programme adapts.
        </p>

        <div style={{flex:1,overflowY:"auto",marginRight:-8,paddingRight:8}}>
          {draft.map((d, i) => (
            <div key={i} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 0",borderBottom:i<6?`1px solid ${T.ruleFaint}`:"none"}}>
              <div style={{width:42,fontSize:13,fontWeight:500,color:T.ink2}}>
                {WEEK_DAY_LABELS[i]}
              </div>
              <div style={{flex:1,display:"flex",flexWrap:"wrap",gap:4}}>
                {WEEK_DAY_TYPES.map(opt => {
                  const active = d.type === opt.type;
                  const key = T.dayKey[opt.type] || T.dayKey.rest;
                  return (
                    <button key={opt.type} onClick={()=>setDayType(i, opt.type)}
                      aria-pressed={active}
                      style={{padding:"6px 9px 5px",minHeight:44,background:active?T.surface:"transparent",border:"none",boxShadow:active?T.elev:"none",borderRadius:T.rSm,cursor:"pointer",fontSize:12,fontWeight:active?600:400,color:active?T.ink:T.ink2,justifyContent:"center",fontFamily:T.text,display:"flex",flexDirection:"column",alignItems:"center",gap:4,transition:`background 160ms ${T.ease}`}}>
                      {opt.label}
                      <span aria-hidden="true" style={{width:14,height:3,background:key,opacity:active?1:0.4}}/>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {warning && (
          <div style={{marginTop:14,padding:"10px 12px",background:T.surface,boxShadow:T.elev,borderRadius:T.r,fontSize:13,color:T.ink2,lineHeight:1.5}}>
            {warning}
          </div>
        )}

        <div style={{display:"flex",gap:8,marginTop:16,flexShrink:0}}>
          <button onClick={onCancel} style={{flex:1,padding:"14px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontSize:13,color:T.ink2,fontFamily:T.text}}>
            Cancel
          </button>
          <button onClick={()=>onSave(draft)} style={{flex:2,padding:"14px",background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:15,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong}}>
            Save week
          </button>
        </div>
        {isCustom && (
          <button onClick={onReset} style={{marginTop:10,flexShrink:0,padding:"6px",minHeight:44,background:"none",border:"none",cursor:"pointer",fontSize:12,color:T.ink2,textDecoration:"underline",textUnderlineOffset:3,fontFamily:T.text,alignSelf:"center"}}>
            Reset to default week (Mon/Wed/Fri strength)
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Rotation preview sheet (pre-commit) ────────────────────────────────────
// Surfaces the candidate rotation before anything saves. Three actions:
//   Confirm    — commit the preview, bump block, persist, show summary.
//   Roll again — recompute the candidate (fresh weighted-random draw).
//   Cancel     — drop the preview, no engine state change. Same as never
//                tapping rotate. Escape / backdrop tap also cancel.
//
// Re-rolls are unlimited — the engine is biased-probabilistic, not
// authoritative; the trainer is the user. The button hierarchy still nudges
// toward confirming the first reasonable preview (Confirm is primary gold,
// Roll again is secondary outlined).
function RotationPreviewSheet({ preview, onConfirm, onReroll, onCancel }) {
  const { changes = [], stimulusDelta = [], report = null } = preview || {};
  const count = changes.length;
  const topDeltas = stimulusDelta.slice(0, 4);
  // The solver's verdict, surfaced at decision time. outOfBand is [] on
  // virtually every solve; the non-empty branch is the honest fallback for
  // a history-constrained week where no in-band config exists.
  const solved = report && report.outOfBand?.length === 0;
  const unsolved = report && report.outOfBand?.length > 0;
  const { containerRef, onKeyDown } = useModalA11y(onCancel);
  const titleId = "rotation-preview-title";

  return (
    <div onKeyDown={onKeyDown} onClick={onCancel}
      className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:400,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()}
        className="forge-sheet-ground forge-vellum" style={{padding:"26px 24px 32px",width:"100%",animation:`slideUp 280ms ${T.ease}`,maxHeight:"85vh",display:"flex",flexDirection:"column",outline:"none"}}>
        <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>
          Rotation preview
        </div>
        <div id={titleId} style={{...DISPLAY,fontSize:30,color:T.ink,marginBottom:8}}>
          New picks
        </div>
        <p style={{fontSize:13,color:T.ink2,marginBottom:topDeltas.length?14:18,lineHeight:1.6}}>
          {count === 0
            ? "Same picks came up this roll. Roll again or confirm to start the block fresh anyway."
            : `${count} ${count === 1 ? "accessory" : "accessories"} would swap. Nothing's saved until you confirm.`}
        </p>

        {topDeltas.length > 0 && <StimulusShift deltas={topDeltas} label="Would shift stimulus toward" />}

        {solved && (
          <div style={{fontSize:13,color:T.ink2,marginBottom:14,lineHeight:1.5}}>
            Ready for you. Each muscle group tuned to hit just how you like it.
          </div>
        )}
        {unsolved && (
          <div style={{fontSize:13,color:T.ink2,marginBottom:14,lineHeight:1.5}}>
            This roll couldn&rsquo;t fully balance {report.outOfBand.join(", ")} — roll again, or confirm knowing that.
          </div>
        )}

        <div style={{flex:1,overflowY:"auto",marginBottom:18,marginRight:-8,paddingRight:8}}>
          {changes.map((c, i) => (
            <div key={c.slot} style={{padding:"12px 0",borderBottom:i<count-1?`1px solid ${T.ruleFaint}`:"none"}}>
              <div style={{fontSize:12,color:T.ink2,marginBottom:4}}>{c.slot}</div>
              <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                <span style={{fontSize:14,color:T.ink2,textDecoration:"line-through",textDecorationColor:T.ink2}}>{c.from}</span>
                <Glyph name="arrowRight" size={12} color={T.ink2}/>
                <span style={{fontSize:15,fontWeight:500,color:T.ink}}>{c.to}</span>
              </div>
            </div>
          ))}
        </div>

        <div style={{display:"flex",flexDirection:"column",gap:10,flexShrink:0}}>
          <button onClick={onConfirm}
            style={{width:"100%",height:56,background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:16,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong}}>
            Confirm rotation
          </button>
          <div style={{display:"flex",gap:10}}>
            <button onClick={onReroll}
              style={{flex:1,padding:"12px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:13,fontWeight:500,color:T.ink}}>
              Roll again
            </button>
            <button onClick={onCancel}
              style={{flex:1,padding:"12px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:13,minHeight:44,color:T.ink2}}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Stimulus deltas as quiet rows — measured values in mono, sentence-case
// muscle names, sign carried by the number itself (no categorical colour:
// bucket tints are retired with the pastel palette).
function StimulusShift({ deltas, label }) {
  return (
    <div style={{marginBottom:16}}>
      <div style={{fontSize:12,color:T.ink2,marginBottom:6}}>{label}</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:"6px 18px"}}>
        {deltas.map(({ bucket, delta }) => (
          <span key={bucket} style={{fontSize:13,color:T.ink2}}>
            {bucket} <span style={{fontFamily:T.measured,color:delta>0?T.ink:T.ink2}}>{delta>0?"+":""}{delta.toFixed(1)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function RotationSummaryModal({summary,onContinue}){
  const count = summary.changes.length;
  const topDeltas = (summary.stimulusDelta || []).slice(0, 4);
  const solvedLine = summary.report && summary.report.outOfBand?.length === 0;
  // Auto-rotation summary is non-dismissible (user must Continue) — no onClose
  // wired to the a11y hook; Escape is intentionally inert here.
  const { containerRef, onKeyDown } = useModalA11y(null);
  const titleId = "rotation-summary-title";
  return (
    <div onKeyDown={onKeyDown} className="forge-scrim forge-scrim-deep" style={{overscrollBehavior:"contain",zIndex:400,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="forge-sheet-ground forge-vellum" style={{padding:"26px 24px 32px",width:"100%",animation:`slideUp 280ms ${T.ease}`,maxHeight:"85vh",display:"flex",flexDirection:"column",outline:"none"}}>
        {/* Four causes, one sheet: a new block, a focus change, a main-lift
            swap that pushed a muscle out of band, or a reset whose template
            did. Mid-block re-plans keep the block number and must not claim
            a new one. */}
        <div style={{fontSize:13,color:T.ink2,marginBottom:8}}>
          {summary.reason ? "Block" : "New block"} · <span style={{fontFamily:T.measured}}>{summary.blockNumber}</span>
        </div>
        <div id={titleId} style={{...DISPLAY,fontSize:30,color:T.ink,marginBottom:8}}>
          {summary.reason === "main_lift" ? "Rebalanced for your lift"
            : summary.reason === "focus" ? `Retuned for ${summary.focus || "your focus"}`
            : summary.reason === "reset" ? "Reset and rebalanced"
            : "Your programme has rotated"}
        </div>
        <p style={{fontSize:13,color:T.ink2,marginBottom:topDeltas.length?14:18,lineHeight:1.6}}>
          {summary.reason === "main_lift"
            ? `${count} ${count===1?"accessory":"accessories"} swapped so every muscle stays in its range with your new main lift.`
            : summary.reason === "focus"
            ? `${count} ${count===1?"accessory":"accessories"} swapped to match your focus. Main lifts stay the same.`
            : summary.reason === "reset"
            ? `${count} ${count===1?"accessory":"accessories"} swapped from the defaults so every muscle stays in its range with your main lifts.`
            : `${count} ${count===1?"accessory":"accessories"} swapped for variety. Main lifts stay the same, so progressive overload continues.`}
        </p>
        {solvedLine && (
          <div style={{fontSize:13,color:T.ink2,marginBottom:14,lineHeight:1.5}}>
            Ready for you. Each muscle group tuned to hit just how you like it.
          </div>
        )}
        {topDeltas.length > 0 && <StimulusShift deltas={topDeltas} label="Muscle stimulus this block" />}
        <div style={{flex:1,overflowY:"auto",marginBottom:18,marginRight:-8,paddingRight:8}}>
          {count===0 && (
            <div style={{padding:"18px 0",fontSize:13,color:T.ink2,textAlign:"center"}}>
              Rotation ran — same picks held. Rare but possible.
            </div>
          )}
          {summary.changes.map((c,i)=>(
            <div key={i} style={{padding:"12px 0",borderBottom:i<count-1?`1px solid ${T.ruleFaint}`:"none"}}>
              <div style={{fontSize:12,color:T.ink2,marginBottom:4}}>{c.slot}</div>
              <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                <span style={{fontSize:14,color:T.ink2,textDecoration:"line-through",textDecorationColor:T.ink2}}>{c.from}</span>
                <Glyph name="arrowRight" size={12} color={T.ink2}/>
                <span style={{fontSize:15,fontWeight:500,color:T.ink}}>{c.to}</span>
              </div>
            </div>
          ))}
        </div>
        <button onClick={onContinue} style={{width:"100%",height:56,flexShrink:0,background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:16,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong,display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>
          {summary.reason === "reset" ? "Done" : <>Continue to readiness <Glyph name="arrowRight" size={13}/></>}
        </button>
      </div>
    </div>
  );
}


// ═════════════════════════════════════════════════════════════════════════════
// RETROSPECTIVE LOGGING — picker bottom sheet + single-screen entry form
// ═════════════════════════════════════════════════════════════════════════════
//
// Two components handle the retro flow. The picker is a small bottom sheet
// listing the last 3 calendar days; only missed strength days are tappable.
// The session sheet is a full screen showing every exercise on one page —
// optimised for memory recall, not workout pacing. No timers, no readiness
// modal, single RPE per exercise. Engine treats the resulting record exactly
// like a live one.
// ═════════════════════════════════════════════════════════════════════════════

// ─── Retro Picker Sheet ────────────────────────────────────────────────────────
// Exported for direct component testing (tests/components/RetroPickerSheet.test.jsx).
// Still rendered only via the in-file mount at <RetroPickerSheet ... /> below.
// Reflective catch-up — voice is "be honest," not "tick everything off."
// The list shows the recent days that don't have a record yet, ordered
// newest-first. Each row has one tap: strength → log via retro sheet,
// non-strength → "Yes" confirms you did it (writes dayDone). Confirmed
// rows fade out in place. No count badge, no auto-close celebration, no
// "back to it" closure beat — those rewarded clearing the list, which is
// the speedrun/streak-gaming antipattern we explicitly want to avoid.
// The user reads, decides per day, closes when they're done.
export function RetroPickerSheet({untickedDays=[], pendingDraft, onPick, onTickDate, onClose}){
  const draftBlocks = !!pendingDraft;
  const { containerRef, onKeyDown } = useModalA11y(onClose);
  const titleId = "retro-picker-title";

  // Local view-state: rows dismissed in-place during this sheet session.
  const [dismissed, setDismissed] = useState(() => new Set());
  const visible = untickedDays.filter(r => !dismissed.has(r.date));

  const dismissRow = (dateStr) => setDismissed(prev => {
    const next = new Set(prev);
    next.add(dateStr);
    return next;
  });

  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:400,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={{padding:"24px 24px calc(32px + env(safe-area-inset-bottom))",width:"100%",animation:`slideUp 260ms ${T.ease}`,outline:"none"}}>

        <div style={{marginBottom:16}}>
          <div id={titleId} style={{...DISPLAY,fontSize:28,color:T.ink}}>Recent days</div>
          <div style={{fontSize:13,color:T.ink2,marginTop:5,lineHeight:1.5}}>
            {draftBlocks
              ? "Finish your live session first"
              : "Log what you actually trained. Leave the rest."}
          </div>
        </div>

        <div style={{display:"flex",flexDirection:"column"}}>
          {visible.length === 0 && (
            dismissed.size > 0 ? (
              <div style={{padding:"20px 4px 6px",display:"flex",flexDirection:"column",alignItems:"center",gap:6}}>
                <Glyph name="check" size={14} color={T.ink2}/>
                <span style={{fontSize:14,color:T.ink2}}>Well kept.</span>
              </div>
            ) : (
              <div style={{padding:"14px 4px 4px",fontSize:13,color:T.ink2,textAlign:"center",lineHeight:1.5}}>
                Nothing pending.
              </div>
            )
          )}
          {visible.map((row) => {
            const isLog = row.action === "log";
            const onTap = draftBlocks ? undefined : (isLog
              ? () => onPick?.(row.date)
              : () => { onTickDate?.(row.date); dismissRow(row.date); }
            );
            return (
              <button key={row.date}
                onClick={onTap}
                disabled={draftBlocks}
                style={{
                  padding:"13px 2px",
                  background:"none",
                  border:"none",
                  borderBottom:`1px solid ${T.ruleFaint}`,
                  cursor: draftBlocks ? "default" : "pointer",
                  display:"flex",alignItems:"center",justifyContent:"space-between",
                  opacity: draftBlocks ? 0.5 : 1,
                  animation: `fadeSlide 220ms ${T.ease}`,
                  textAlign:"left",
                  fontFamily:T.text,
                }}>
                <span style={{display:"flex",flexDirection:"column",gap:3}}>
                  <span style={{fontSize:15,fontWeight:500,color:T.ink,lineHeight:1.2}}>
                    {row.dateLabel}
                  </span>
                  <span style={{fontSize:12,color:T.ink2}}>
                    {row.sessionName}
                  </span>
                </span>
                {!draftBlocks && (isLog
                  ? <span style={{fontSize:13,fontWeight:500,color:T.ink,display:"inline-flex",alignItems:"center",gap:5}}>Log <Glyph name="arrowRight" size={11}/></span>
                  : <span style={{fontSize:13,fontWeight:500,color:T.ink2}}>Yes, done</span>
                )}
              </button>
            );
          })}
        </div>

        <div style={{marginTop:14,fontSize:12,color:T.ink2,textAlign:"center",lineHeight:1.5}}>
          Only the last week. Anything older is archaeology.
        </div>
        {/* House pattern: actions live on the bottom row, no corner ✕ */}
        <button onClick={onClose} style={{marginTop:12,width:"100%",padding:"14px",background:"none",border:`1px solid ${T.rule}`,borderRadius:T.r,cursor:"pointer",fontSize:14,color:T.ink2,fontFamily:T.text}}>Close</button>
      </div>
    </div>
  );
}

// ─── Retrospective Session Sheet ───────────────────────────────────────────────
// Full-screen single-page form. Pre-populated from the programme rotation for
// the selected date. Auto-fill across cells in a row; tap any cell to override
// via the existing ScrollDrum overlay. Skip toggle per exercise. One RPE
// applied to all sets in an exercise.
// effectiveWeek = the schedule in force ON `date` (resolved by the host via
// W.getEffectiveOn) — never today's config; see handleSubmitRetro.
export function RetrospectiveSessionSheet({date, bodyweight, workingWeights, muscleAnchors = null, workingReps, deloadSets = NO_DELOAD_SETS, effectiveWeek=WEEK, history=[], onCancel, onSubmit}){
  const meta = useMemo(() => sessionMetaForDate(date, effectiveWeek, history), [date, effectiveWeek, history]);
  // The set counts the session would show (deloadSessionSets).
  const sessionDef = useMemo(() => (meta?.type === "strength" ? deloadSessionSets(SESSIONS[meta.sessionIdx], deloadSets) : null), [meta, deloadSets]);

  // Flatten blocks into a single exercise list, but keep a back-reference to
  // the source block so we can preserve block type/intent in the session record.
  // Supersets and finishers contribute both exA + exB as independent rows in
  // retro mode (no superset visual grouping — keeping the form simple).
  const exerciseRows = useMemo(() => {
    if (!sessionDef) return [];
    const rows = [];
    for (const block of sessionDef.blocks) {
      if (block.type === "main") {
        rows.push({ ...block.ex, blockId: block.id, blockType: block.type, sets: block.sets });
      } else {
        // superset / finisher — both exercises
        if (block.exA) rows.push({ ...block.exA, blockId: block.id, blockType: block.type, sets: block.sets });
        if (block.exB) rows.push({ ...block.exB, blockId: block.id, blockType: block.type, sets: block.sets });
      }
    }
    return rows;
  }, [sessionDef]);

  // Per-exercise state. Initialised from prescribed weight/reps with all cells
  // pre-filled. weightEdited / repsEdited tracks per-cell user overrides so the
  // first-cell auto-fill only propagates to cells the user hasn't touched.
  const [entries, setEntries] = useState(() => exerciseRows.map(ex => {
    const setCount = ex.sets || 3;
    // The live session's order (planStartWeight). A pure bodyweight row
    // resolves to null: its column is hidden, and W for these lifts is not
    // the user's.
    const lt = getLoadType(ex);
    const baseWeight = planStartWeight(ex, { working: workingWeights, bodyweight, anchors: muscleAnchors });
    const baseReps   = workingReps[ex.name] ?? ex.reps ?? null;
    return {
      name: ex.name,
      muscle: ex.muscle,
      blockId: ex.blockId,
      blockType: ex.blockType,
      blockIntent: null,
      loadType: lt,
      sets: setCount,
      weights: Array(setCount).fill(baseWeight),
      reps:    Array(setCount).fill(baseReps),
      weightEdited: Array(setCount).fill(false),
      repsEdited:   Array(setCount).fill(false),
      rpe: "normal",
      // Normal is a default, not a report: its mark stays neutral (no heat)
      // until the effort is touched, so heat only ever shows effort given.
      rpeTouched: false,
      skipped: false,
      prescribed: { sets: setCount, reps: baseReps, weight: baseWeight, rir: null },
      vid: ex.vid,
    };
  }));

  // Inline cell editor — { exIdx, cellIdx, kind: "weight"|"reps" }
  const [editor, setEditor] = useState(null);

  const updateCell = useCallback((exIdx, cellIdx, kind, value) => {
    setEntries(prev => prev.map((entry, i) => {
      if (i !== exIdx) return entry;
      const arr = kind === "weight" ? [...entry.weights] : [...entry.reps];
      const editedArr = kind === "weight" ? [...entry.weightEdited] : [...entry.repsEdited];

      arr[cellIdx] = value;
      editedArr[cellIdx] = true;

      // Auto-fill: changing the first cell propagates to all subsequent cells
      // that haven't been individually touched. Subsequent cell edits just
      // mark themselves as edited and don't propagate.
      if (cellIdx === 0) {
        for (let j = 1; j < arr.length; j++) {
          if (!editedArr[j]) arr[j] = value;
        }
      }

      return {
        ...entry,
        ...(kind === "weight" ? { weights: arr, weightEdited: editedArr } : { reps: arr, repsEdited: editedArr }),
      };
    }));
  }, []);

  const toggleSkip = useCallback((exIdx) => {
    setEntries(prev => prev.map((entry, i) => i === exIdx ? { ...entry, skipped: !entry.skipped } : entry));
  }, []);

  const setRpe = useCallback((exIdx, rpe) => {
    setEntries(prev => prev.map((entry, i) => i === exIdx ? { ...entry, rpe, rpeTouched: true } : entry));
  }, []);

  const allSkipped = entries.every(e => e.skipped);

  if (!meta || meta.type !== "strength" || !sessionDef) {
    return (
      <div style={{padding:"72px 24px",fontFamily:T.text,color:T.ink2,textAlign:"center"}}>
        <p>Couldn&rsquo;t resolve the session for that date.</p>
        <button onClick={onCancel} style={{marginTop:20,padding:"12px 20px",background:T.surface,border:"none",boxShadow:T.elev,borderRadius:T.r,color:T.ink,cursor:"pointer",fontFamily:T.text,display:"inline-flex",alignItems:"center",gap:5}}><Glyph name="arrowLeft" size={12}/> Back</button>
      </div>
    );
  }

  return (
    <div style={{minHeight:"100vh",position:"relative",overflow:"clip",paddingBottom:120}}>
      {/* Header */}
      <Fade d={0}>
        <div style={{padding:"20px 20px 0",display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
          <button onClick={onCancel} aria-label="Cancel"
            style={{background:"none",border:"none",padding:"4px 0",cursor:"pointer",fontSize:13,color:T.ink2,fontFamily:T.text,flexShrink:0,display:"inline-flex",alignItems:"center",gap:5}}><Glyph name="arrowLeft" size={12} color={T.ink3}/> Cancel</button>
          <div style={{textAlign:"right",flex:1}}>
            <div style={{fontSize:16,fontWeight:500,lineHeight:1.25,color:T.ink}}>
              {meta.sessionName} <span style={{color:T.ink2,fontWeight:400}}>· {meta.dateLabel}</span>
            </div>
            <div style={{fontSize:12,color:T.ink2,marginTop:3}}>
              Logging from memory
            </div>
          </div>
        </div>
      </Fade>

      {/* Hint about auto-fill — small, only relevant on first use */}
      <Fade d={60}>
        <div style={{padding:"16px 20px 0"}}>
          <div style={{fontSize:13,color:T.ink2,lineHeight:1.5}}>
            Each set starts as the plan had it. Change the first set and the rest follow. Skip what you didn&rsquo;t do.
          </div>
        </div>
      </Fade>

      {/* Exercise rows */}
      <div style={{padding:"20px 20px 0",display:"flex",flexDirection:"column",gap:14}}>
        {entries.map((entry, idx) => {
          const isBwOnly      = entry.loadType === "bodyweight";
          const isLoadedBw    = entry.loadType === "loaded_bodyweight";
          const isAssistedBw  = entry.loadType === "assisted_bodyweight";
          const showWeight    = !isBwOnly;
          const weightUnit    = isLoadedBw ? "+ kg" : isAssistedBw ? "− kg" : "kg";

          return (
            <Fade key={entry.name + idx} d={120 + idx * 30}>
              <div style={{
                padding:"16px 18px 18px",
                background: T.surface,
                boxShadow: T.elev,
                borderRadius: T.r,
                opacity: entry.skipped ? 0.45 : 1,
                transition: `opacity 180ms ${T.ease}`,
              }}>
                {/* Exercise name + skip toggle */}
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,marginBottom:10}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:16,fontWeight:500,lineHeight:1.25,color:T.ink}}>
                      {entry.name}
                    </div>
                    <div style={{fontSize:12,color:T.ink2,marginTop:3}}>
                      <span style={{fontFamily:T.measured}}>{entry.sets} × {entry.prescribed.reps}</span> {entry.muscle ? `· ${entry.muscle}` : ""}
                    </div>
                  </div>
                  <button onClick={() => toggleSkip(idx)}
                    aria-pressed={entry.skipped}
                    style={{flexShrink:0,padding:"6px 12px",background:entry.skipped?T.well:"transparent",border:`1px solid ${T.rule}`,borderRadius:T.rSm,cursor:"pointer",fontFamily:T.text,fontSize:12,fontWeight:500,color:entry.skipped?T.ink:T.ink3}}>
                    {entry.skipped ? "Skipped" : "Skip"}
                  </button>
                </div>

                {!entry.skipped && (
                  <>
                    {/* Set cells — compact horizontal grid */}
                    <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:12}}>
                      {Array.from({length: entry.sets}).map((_, cellIdx) => {
                        const value = showWeight ? entry.weights[cellIdx] : entry.reps[cellIdx];
                        const display = value === null || value === undefined ? "—" : (typeof value === "string" ? value : String(value));
                        return (
                          <button key={cellIdx}
                            onClick={() => setEditor({ exIdx: idx, cellIdx, kind: showWeight ? "weight" : "reps" })}
                            style={{
                              flex:1,
                              minHeight:44,
                              padding:"10px 4px",
                              background:T.well,
                              border:"none",
                              borderRadius:T.r,
                              cursor:"pointer",
                              fontFamily:T.measured,
                              fontSize:17,
                              fontWeight:400,
                              color:T.ink,
                              textAlign:"center",
                            }}>
                            {display}
                          </button>
                        );
                      })}
                      <span style={{fontSize:12,color:T.ink2,marginLeft:6,minWidth:32}}>
                        {showWeight ? weightUnit : "reps"}
                      </span>
                    </div>

                    {/* RPE selector — 3-point */}
                    <div style={{display:"flex",gap:6}}>
                      {[
                        {id:"easy",  label:"Easy",  rpe:7},
                        {id:"normal",label:"Normal",rpe:8},
                        {id:"cooked",label:"Cooked",rpe:10},
                      ].map(o => {
                        const sel = entry.rpe === o.id;
                        return (
                          <button key={o.id} onClick={() => setRpe(idx, o.id)}
                            aria-pressed={sel}
                            style={{
                              flex:1,
                              minHeight:44,
                              padding:"8px 4px",
                              background: sel ? T.well : "transparent",
                              border: `1px solid ${sel ? "transparent" : T.rule}`,
                              borderRadius: T.r,
                              cursor:"pointer",
                              fontFamily:T.text,
                              fontSize:12,
                              fontWeight:500,
                              color: sel ? T.ink : T.ink2,
                              display:"flex",alignItems:"center",justifyContent:"center",gap:7,
                            }}>
                            <span aria-hidden="true" style={{width:14,height:heatMarkHeight(o.rpe)-1,...(entry.rpeTouched ? heatMark(o.rpe) : { background: T.ink3 }),borderRadius:T.rMark,opacity:entry.rpeTouched ? (sel?1:0.5) : (sel?0.7:0.35)}}/>
                            {o.label}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </Fade>
          );
        })}
      </div>

      {/* Submit bar — sticky bottom. Sage CTA: this is honest gap-filling,
          not a training action, so semantically aligned with measurement. */}
      {/* Submit bar — in flow at the foot (a fixed painted bar bordering
          the bottom edge re-triggers Safari 26's opaque chrome slabs). */}
      <div style={{padding:"20px 20px calc(20px + env(safe-area-inset-bottom))"}}>
        <button
          onClick={() => onSubmit({ exercises: entries })}
          disabled={allSkipped}
          style={{
            width:"100%",
            height:56,
            background: allSkipped ? T.well : T.commit,
            border:"none",
            borderRadius:T.r,
            cursor: allSkipped ? "default" : "pointer",
            fontFamily:T.text,
            fontSize:16,
            fontWeight:500,
            color: allSkipped ? T.ink3 : T.commitInk,
            boxShadow: allSkipped ? "none" : T.elevStrong,
            display:"flex",alignItems:"center",justifyContent:"space-between",
            padding:"0 22px",
            transition:`background 200ms ${T.ease}, color 200ms ${T.ease}`,
          }}>
          <span>{allSkipped ? "Skip everything?" : "Log session"}</span>
          {!allSkipped && <Glyph name="arrowRight" size={14}/>}
        </button>
      </div>

      {/* Cell editor — single ScrollDrum bottom sheet */}
      {editor !== null && (() => {
        const entry = entries[editor.exIdx];
        const isWeight = editor.kind === "weight";
        const value = isWeight ? entry.weights[editor.cellIdx] : entry.reps[editor.cellIdx];
        const numericValue = (() => {
          if (typeof value === "number") return value;
          if (typeof value === "string") {
            const m = value.match(/^([0-9]+)/);
            return m ? parseInt(m[1], 10) : 8;
          }
          return isWeight ? 60 : 8;
        })();
        const isLoadedBw    = entry.loadType === "loaded_bodyweight";
        const isAssistedBw  = entry.loadType === "assisted_bodyweight";
        const unit = isWeight ? (isLoadedBw ? "+ kg" : isAssistedBw ? "− kg" : "kg") : "reps";

        return (
          <div onClick={() => setEditor(null)} className="forge-scrim" style={{overscrollBehavior:"contain",zIndex:500,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
            <div onClick={e=>e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={{padding:"24px 24px calc(32px + env(safe-area-inset-bottom))",width:"100%",animation:`slideUp 260ms ${T.ease}`}}>
              <div style={{marginBottom:18}}>
                <div style={{...DISPLAY,fontSize:28,color:T.ink}}>
                  {entry.name}
                </div>
                <div style={{fontSize:13,color:T.ink2,marginTop:5}}>
                  Set <span style={{fontFamily:T.measured}}>{editor.cellIdx + 1}</span> of <span style={{fontFamily:T.measured}}>{entry.sets}</span>{editor.cellIdx === 0 ? " · auto-fills the rest" : ""}
                </div>
              </div>

              <div style={{display:"flex",justifyContent:"center",marginBottom:20}}>
                <ScrollDrum
                  value={numericValue}
                  onChange={(v) => updateCell(editor.exIdx, editor.cellIdx, editor.kind, v)}
                  step={isWeight ? weightStepForLoadType(entry.loadType) : 1}
                  min={isWeight ? 0 : 1}
                  max={isWeight ? 400 : 30}
                  integer={!isWeight}
                  unit={unit}
                />
              </div>

              <button onClick={() => setEditor(null)}
                style={{width:"100%",padding:"14px",background:T.commit,border:"none",borderRadius:T.r,cursor:"pointer",fontFamily:T.text,fontSize:15,fontWeight:500,color:T.commitInk,boxShadow:T.elevStrong}}>
                Done
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// BodyweightEditModal now lives in components/BodyweightEditModal.jsx (PR3 3c).


