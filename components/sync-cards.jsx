"use client";

// components/sync-cards.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Sync-status UI cards, extracted from ForgeApp.jsx during the PR3 real-routes
// migration (stage 3c — sub-component decomposition). Both subscribe to
// SyncStatus and are self-contained (storage + tokens only, no app state), so
// the Profile route can import them once it's extracted. Behaviour-preserving
// move — definitions are verbatim from the monolith.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect } from "react";
import { SyncStatus, backgroundSync, pushNow } from "@/lib/storage";
import { authenticatePasskey } from "@/lib/webauthn";
import { T } from "@/lib/tokens";
import Glyph from "@/components/Glyph";

// ─── Sync Status Card ──────────────────────────────────────────────────────────
export function SyncStatusCard({ profile, hasPasskey = undefined }) {
  const [status, setStatus] = useState(SyncStatus.get());
  const [retrying, setRetrying] = useState(false);
  // Snapshot of "now" for the relative-time label. Refreshed whenever sync
  // status changes (the only moment the label needs to move), so render stays
  // pure — no Date.now() read mid-render.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const unsub = SyncStatus.subscribe(s => { setStatus(s); setNow(Date.now()); });
    // Boss find (2026-07-28): without a tick, "just now" FROZE at the last
    // sync event while SyncNowRow's per-second counter marched on — two
    // clocks disagreeing on one screen. 30s granularity is enough here
    // (this label's units are minutes).
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => { unsub(); clearInterval(tick); };
  }, []);

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    // The held or failed push first (a delta-era pull alone never sends it),
    // then the pull.
    await pushNow(profile).catch(() => {});
    await backgroundSync(profile, {
      onUpdate: () => {}, // State is handled by the parent component
    });
    setRetrying(false);
  };

  const formatTime = (ts) => {
    if (!ts) return "never";
    const diff = now - ts;
    if (diff < 60000) return "just now";
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return new Date(ts).toLocaleDateString();
  };

  const stateLabel = {
    idle: "Synced",
    pulling: "Syncing…",
    pushing: "Saving…",
    error: "Offline",
    // The server answered but didn't take it yet (lib/storage.js heldBack):
    // online, queued, and it goes with the next push.
    held: "Held on this device",
    // Every write is up; the last pull didn't land (lib/storage.js
    // _deriveSync). Not Synced, not Offline: it checks again next sync.
    waiting: "Waiting",
    // J1 (2026-07-26): not a failure. Nothing is lost and nothing is broken —
    // this device just hasn't proved the profile is its own yet, so the work
    // stays here rather than travelling. Named for what's true, not for what
    // went wrong.
    needsAuth: "On this device only",
  };

  // Steel for in motion, local only and error alike: heat is for effort,
  // and the label says which state it is.
  const stateColour = {
    idle: T.ink2,
    pulling: T.under,
    pushing: T.under,
    error: T.under,
    held: T.under,
    waiting: T.under,
    needsAuth: T.under,
  };

  // Deliberately CLEAR — a status readout, not an interactive card (per the
  // 2026-07-08 unification: only actionable rows get containers; §11.2
  // then retired containers for rows entirely).
  return (
    <div style={{
      marginTop: 16,
      padding: "14px 2px",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: stateColour[status.state],
          animation: status.state === "pulling" || status.state === "pushing" ? "pulse 1s ease-in-out infinite" : "none",
        }} />
        <div>
          <div style={{ fontSize: 13, fontWeight: 500, color: T.ink }}>
            {stateLabel[status.state]}
          </div>
          {status.lastSync && status.state === "idle" && (
            <div style={{ fontSize: 11, color: T.ink2, marginTop: 2 }}>
              Last sync: {formatTime(status.lastSync)}
            </div>
          )}
          {status.state === "error" && (
            <div style={{ fontSize: 11, color: T.ink2, marginTop: 2 }}>
              Will retry when online
            </div>
          )}
          {status.state === "held" && (
            <div style={{ fontSize: 11, color: T.ink2, marginTop: 2 }}>
              Goes up with the next sync
            </div>
          )}
          {status.state === "waiting" && (
            <div style={{ fontSize: 11, color: T.ink2, marginTop: 2 }}>
              Checks again on the next sync{status.lastSync ? ` · last synced ${formatTime(status.lastSync)}` : ""}
            </div>
          )}
          {status.state === "needsAuth" && (
            <div style={{ fontSize: 11, color: T.ink2, marginTop: 2 }}>
              {hasPasskey
                ? "Confirm it's you below to resume"
                : "Add a passkey to carry it across devices"}
            </div>
          )}
        </div>
      </div>
      {(status.state === "error" || status.state === "held" || status.state === "waiting") && (
        <button
          onClick={handleRetry}
          disabled={retrying}
          style={{
            padding: "10px 16px",
            background: "transparent",
            border: `1px solid ${T.rule}`,
            borderRadius: T.r,
            fontSize: 13,
            fontWeight: 500,
            color: T.ink2,
            cursor: retrying ? "default" : "pointer",
            opacity: retrying ? 0.6 : 1,
          }}
        >
          {retrying ? "..." : "Retry"}
        </button>
      )}
    </div>
  );
}

// Sync now — manual flush of the local snapshot to blob. The auto-sync
// machinery (per-mutation pushNow, deferred-flush on lifecycle events) is
// the normal path; this row exists as power-user reassurance and as an
// escape hatch when observability looks stale. Subscribes to SyncStatus
// so the subtitle reflects the same state as the SyncStatusCard above.
export function SyncNowRow({ profile, hasPasskey = undefined }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(SyncStatus.get());
  // `now` is snapshotted on mount + whenever sync status changes — same
  // pattern as SyncStatusCard. Keeps render pure (no Date.now read mid-
  // render, which the react-hooks/purity rule rightly flags) and the
  // label still updates when it meaningfully needs to (a push completed).
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const unsub = SyncStatus.subscribe(s => { setStatus(s); setNow(Date.now()); });
    // Per-second tick because the subtitle's unit is seconds — without
    // this the label freezes between sync events. Lint allows Date.now()
    // inside an interval callback; the render itself stays pure (reads
    // `now` from state, not the clock).
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { unsub(); clearInterval(tick); };
  }, []);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Resting state with a passkey on file: the cookie lapsed, and this
      // tap IS the transient user activation WebAuthn needs — run the
      // ceremony here, then a FULL sync (the device may be days stale, so
      // it needs the pull, not just a push). A cancelled prompt returns
      // null and the row simply stays at rest — cancelling is an answer.
      if (SyncStatus.get().state === "needsAuth" && hasPasskey) {
        const auth = await authenticatePasskey(profile);
        if (!auth) return;
        await backgroundSync(profile, { onUpdate: () => {} });
        return;
      }
      await pushNow(profile);
    } catch { /* surfaced via SyncStatus — the card names the state */ } finally {
      setBusy(false);
      setNow(Date.now());
    }
  };

  const ago = (ts) => {
    const s = Math.max(1, Math.round((now - ts) / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    return `${Math.floor(s / 86400)}d`;
  };
  const subtitle = busy
    ? "Syncing now…"
    : status.state === "needsAuth" && hasPasskey
      ? "Tap to confirm it's you and resume"
      : status.lastSync
        ? `Last sync ${ago(status.lastSync)} ago`
        : "Never synced";

  return (
    <div onClick={handleClick} role="button" aria-label="Sync now" className="forge-press"
      style={{ padding: "15px 2px", borderTop: `1px solid ${T.rule}`, borderBottom: `1px solid ${T.rule}`, cursor: busy ? "default" : "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", opacity: busy ? 0.7 : 1 }}>
      <div>
        <div style={{ fontSize: 15, fontWeight: 500, color: T.ink }}>Sync now</div>
        <div style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>{subtitle}</div>
      </div>
      {busy ? <span style={{ fontSize: 14, color: T.ink3 }}>…</span> : <Glyph name="refresh" size={14} color={T.ink3}/>}
    </div>
  );
}
