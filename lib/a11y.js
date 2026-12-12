// @ts-check
// lib/a11y.js
// ─────────────────────────────────────────────────────────────────────────────
// Shared accessibility hooks. Extracted from ForgeApp.jsx so other components
// (GlossarySheet, future shared modals) can reuse without duplicating.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from "react";

// Semantic haptic vocabulary. iOS Safari's navigator.vibrate is a no-op
// (returns false silently) — these calls are free on iOS and meaningful
// on Android PWAs. Patterns matched to action weight:
//   toggle  — lightest tick: chip/filter flips, option select
//   tap     — light confirmation: button press, sheet open
//   settle  — soft landing: scroll drum coming to rest on a value
//   commit  — successful submission: log a set, mark a day, confirm RPE
//   alert   — rest timer expired (longer existing pulse)
// Wrapped defensively so undefined navigator / missing vibrate / browser
// rejection never throws into a tap handler.
export const haptic = {
  toggle: () => { try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(6); } catch { /* noop */ } },
  tap:    () => { try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(10); } catch { /* noop */ } },
  settle: () => { try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate([6, 20, 10]); } catch { /* noop */ } },
  commit: () => { try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate([8, 30, 20]); } catch { /* noop */ } },
  alert:  () => { try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(200); } catch { /* noop */ } },
};

// useCloseWatcher — while `active`, a platform CloseWatcher routes the
// system close gesture (Android back, iOS 27.3 back swipe, Escape) to
// onClose, and nested sheets close top-first. Returns a ref that is true
// while a watcher holds, so the hooks below let Escape reach it instead of
// closing twice. Where CloseWatcher is missing the ref stays false and the
// hooks keep their own Escape handling.
function useCloseWatcher(active, onClose) {
  const onCloseRef = useRef(onClose);
  const heldRef = useRef(false);
  // Bumped after each close request: the platform spends a watcher on every
  // request, so a sheet that stays open (onClose refused) re-arms a fresh one.
  const [armed, setArmed] = useState(0);
  const closable = typeof onClose === "function";
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    /** @type {any} */
    const CW = typeof window === "undefined" ? undefined : /** @type {any} */ (window).CloseWatcher;
    // No onClose means the sheet is not dismissible: hold no watcher, so the
    // system gesture is never spent on it.
    if (!active || !closable || typeof CW !== "function") return undefined;
    /** @type {any} */
    let watcher;
    try { watcher = new CW(); } catch { return undefined; }
    watcher.onclose = () => {
      heldRef.current = false;
      if (onCloseRef.current) onCloseRef.current();
      setArmed((n) => n + 1);
    };
    heldRef.current = true;
    return () => { heldRef.current = false; try { watcher.destroy(); } catch { /* noop */ } };
  }, [active, closable, armed]);
  return heldRef;
}

// useModalA11y — accessibility wiring for a bottom-sheet / dialog component.
//
// Behaviour:
//   - Saves the focused element before mount; restores focus to it on unmount
//     so closing the sheet returns you to where you were (no focus loss).
//   - Auto-focuses the dialog container on mount so screen-readers announce
//     it and Tab starts inside.
//   - Escape key closes via onClose; where CloseWatcher exists, the system
//     back gesture does too (useCloseWatcher).
//   - Tab / Shift+Tab focus trap keeps focus inside the modal so screen-reader
//     and keyboard users can't tab into the page underneath.
//
// Usage:
//   const { containerRef, onKeyDown } = useModalA11y(onClose);
//   return <div onKeyDown={onKeyDown} onClick={onClose}>
//     <div ref={containerRef} role="dialog" aria-modal="true"
//          aria-labelledby={titleId} tabIndex={-1} onClick={e=>e.stopPropagation()}>
//       <h2 id={titleId}>…</h2>
//     </div>
//   </div>
export function useModalA11y(onClose) {
  const containerRef = useRef(null);
  const prevFocusRef = useRef(null);
  const watched = useCloseWatcher(true, onClose);

  useEffect(() => {
    prevFocusRef.current = typeof document !== "undefined" ? document.activeElement : null;
    const id = setTimeout(() => {
      if (containerRef.current && typeof containerRef.current.focus === "function") {
        try { containerRef.current.focus({ preventScroll: true }); } catch { /* noop */ }
      }
    }, 0);
    return () => {
      clearTimeout(id);
      const prev = prevFocusRef.current;
      if (prev && typeof prev.focus === "function" && document.contains(prev)) {
        try { prev.focus({ preventScroll: true }); } catch { /* noop */ }
      }
    };
  }, []);

  const onKeyDown = useCallback((e) => {
    if (e.key === "Escape") {
      if (watched.current) return;
      if (onClose) {
        e.stopPropagation();
        onClose();
      }
      return;
    }
    if (e.key === "Tab" && containerRef.current) {
      const focusables = containerRef.current.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) {
        e.preventDefault();
        containerRef.current.focus();
        return;
      }
      const first = focusables[0];
      const last  = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === containerRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }, [onClose, watched]);

  return { containerRef, onKeyDown };
}

// useInlineModalA11y — same contract and behaviour as useModalA11y, but for a
// modal that is CONDITIONALLY RENDERED inside a persistently-mounted parent
// (e.g. ProfileScreen's wipe-confirm / passkey-auth sheets) rather than being
// its own mount/unmount component. useModalA11y keys focus-save/restore on
// mount, which never fires for an inline modal; this keys them on `isOpen`.
// Call it unconditionally at the top of the component and wire the returned
// ref + onKeyDown when the modal renders. Deliberately NOT refactored to share
// useModalA11y's body — that hook backs 13 shipped sheets and is left untouched.
export function useInlineModalA11y(isOpen, onClose) {
  const containerRef = useRef(null);
  const prevFocusRef = useRef(null);
  const watched = useCloseWatcher(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return undefined;
    prevFocusRef.current = typeof document !== "undefined" ? document.activeElement : null;
    const id = setTimeout(() => {
      if (containerRef.current && typeof containerRef.current.focus === "function") {
        try { containerRef.current.focus({ preventScroll: true }); } catch { /* noop */ }
      }
    }, 0);
    return () => {
      clearTimeout(id);
      const prev = prevFocusRef.current;
      if (prev && typeof prev.focus === "function" && document.contains(prev)) {
        try { prev.focus({ preventScroll: true }); } catch { /* noop */ }
      }
    };
  }, [isOpen]);

  const onKeyDown = useCallback((e) => {
    if (e.key === "Escape") {
      if (watched.current) return;
      if (onClose) { e.stopPropagation(); onClose(); }
      return;
    }
    if (e.key === "Tab" && containerRef.current) {
      const focusables = containerRef.current.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) {
        e.preventDefault();
        containerRef.current.focus();
        return;
      }
      const first = focusables[0];
      const last  = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === containerRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }, [onClose, watched]);

  return { containerRef, onKeyDown };
}

// rovingIndex — where a tablist's arrow keys move: Left and Right step and
// wrap, Home and End jump. Null for any other key, so the caller lets it be.
/**
 * @param {string} key  the KeyboardEvent's key
 * @param {number} at  the focused tab's index
 * @param {number} count  how many tabs
 * @returns {number | null}
 */
export function rovingIndex(key, at, count) {
  if (count <= 0) return null;
  if (key === "ArrowRight") return (at + 1) % count;
  if (key === "ArrowLeft") return (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
