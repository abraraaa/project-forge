// @ts-check
// SPDX-License-Identifier: LicenseRef-PolyForm-Strict-1.0.0
// Copyright (c) 2024-2026 abraraaa. Verification-only licence; no reuse. See LICENSE, NOTICE.
// lib/draft.js
// Moved out of lib/storage (which re-exports D) so the service-worker
// registrar can check for a workout in flight without loading storage.

import { LS } from "./local-store.js";

// ─── Draft persistence (LS-only, survives force-quit) ─────────────────────────
// A draft is the in-progress session. We persist it to localStorage after every
// set logged so a force-quit or crashed tab doesn't wipe the user's work. Blob
// is deliberately NOT written to during a session — too chatty, no consistency
// guarantee, and blob is our least-reliable layer anyway.
//
// Drafts expire after 12 hours. Covers "started morning session, got
// interrupted, resume after work" without carrying yesterday's ghost.
const DRAFT_EXPIRY_MS = 12 * 60 * 60 * 1000; // 12 hours

export const D = {
  key: (profile) => `forge:${profile}:draft`,
  save: (profile, draft) => {
    if (!profile || !draft) return;
    LS.set(D.key(profile), { draft, savedAt: Date.now() });
  },
  // Returns { draft, ageMs, sessionMeta } or null. Silently purges stale drafts.
  load: (profile) => {
    if (!profile) return null;
    const wrapped = LS.get(D.key(profile), null);
    if (!wrapped || !wrapped.draft) return null;
    const ageMs = Date.now() - (wrapped.savedAt || 0);
    if (ageMs > DRAFT_EXPIRY_MS) {
      LS.remove(D.key(profile));
      return null;
    }
    // Count sets logged so the UI can surface a meaningful resume prompt
    let setCount = 0;
    const blocks = wrapped.draft.blocks || {};
    for (const b of Object.values(blocks)) {
      for (const ex of Object.values(b.exercises || {})) {
        setCount += (ex.sets || []).length;
      }
    }
    return { draft: wrapped.draft, ageMs, setCount };
  },
  clear: (profile) => {
    if (!profile) return;
    LS.remove(D.key(profile));
  },
};
