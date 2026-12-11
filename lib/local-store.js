// @ts-check
// SPDX-License-Identifier: LicenseRef-PolyForm-Strict-1.0.0
// Copyright (c) 2024-2026 abraraaa. Verification-only licence; no reuse. See LICENSE, NOTICE.
// lib/local-store.js
// The SSR-safe localStorage wrapper and the active-profile read, on their own
// so the root layout's small client components can use them without pulling
// lib/storage (programme, sync, trainer code) onto every page. lib/storage
// re-exports LS; the object is the same one.

// ─── localStorage (SSR-safe) ──────────────────────────────────────────────────
export const LS = {
  get: (key, fallback = null) => {
    if (typeof window === "undefined") return fallback;
    try {
      const v = localStorage.getItem(key);
      return v !== null ? JSON.parse(v) : fallback;
    } catch { return fallback; }
  },
  set: (key, val) => {
    if (typeof window === "undefined") return true;
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (e) {
      // Audit #10: this catch used to be EMPTY — a QuotaExceeded here meant
      // a finished session could silently vanish. Now: loud log, a sticky
      // flag /diag-sync and future UI can read, and a best-effort immediate
      // cloud push of the profile (the data exists in memory NOW; blob/DB
      // may still take it even though localStorage will not).
      console.error("[forge:LS.set] write FAILED (quota?)", key, e?.name || e);
      try {
        LS._quotaFailure = { key, at: new Date().toISOString(), name: e?.name || String(e) };
        // Monotonic counter, separate from the sticky record above: callers
        // that write a BATCH need to know whether any write in their own
        // window failed, which a last-failure record can't answer.
        LS._quotaFailures = (LS._quotaFailures || 0) + 1;
        const active = JSON.parse(localStorage.getItem("forge:active") || "null");
        if (active && !LS._quotaFlushing) {
          LS._quotaFlushing = true;
          Promise.resolve().then(() => import("./storage.js"))
            .then((m) => m.pushNow(active))
            .catch(() => {})
            .finally(() => { LS._quotaFlushing = false; });
        }
      } catch { /* the rescue itself must never throw */ }
      return false;
    }
  },
  remove: (key) => {
    if (typeof window === "undefined") return;
    try { localStorage.removeItem(key); } catch {}
  },
};

/** The active profile name on this device, or null. */
export const activeProfile = () => LS.get("forge:active", null);
