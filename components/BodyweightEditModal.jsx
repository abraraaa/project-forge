"use client";

// components/BodyweightEditModal.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Bottom-sheet for editing bodyweight — and, since Photos P2, the capture
// point for progress photos: the scale moment is the ideal, consistent
// context for a physique photo (same time, same conditions), which is what
// makes the Lab scrubber honest rather than noisy.
//
// HARD CONSTRAINT (boss, 2026-07-20): ONE sheet, no stacked cards — the
// chin/status-bar seam breaks under stacking (audit #72 territory). The flow
// MORPHS this sheet's content through steps instead:
//
//   weight → offer → [secure] → camera → done
//
// Rules:
//   - The weight SAVES on Confirm, before any photo step — the photo flow
//     never holds the measurement hostage.
//   - Photos are passkey territory (privacy contract, /api/photos): the
//     "secure" step runs passkey setup INLINE and continues the flow — the
//     feature recruits for security rather than hiding behind it.
//   - Support, never demand: "Not today" is always one tap, no nagging, and
//     declining leaves no residue.
//   - All user-facing strings sit in the COPY object below, flagged for the
//     boss's pass ("sexy pass" pending — these are functional drafts).
// ─────────────────────────────────────────────────────────────────────────────

import { useRef, useState } from "react";
import { useModalA11y, haptic } from "@/lib/a11y";
import { T, DISPLAY } from "@/lib/tokens";
import Glyph from "@/components/Glyph";
import BodyweightDrum from "@/components/BodyweightDrum";
import { hasPasskey, registerPasskey, isWebAuthnSupported } from "@/lib/webauthn";
import { getAuthTokenWithCeremony } from "@/lib/auth-session";
import { preparePhoto, uploadPhoto } from "@/lib/photos";
import { todayLocalIso } from "@/lib/dates";
import ConsentLine from "@/components/ConsentLine";
import { consentClaim } from "@/lib/consent";
import { photoOfferStep, notePhotoOfferShown, notePhotoOfferDeclined } from "@/lib/photo-offer";

// COPY: functional drafts — boss pass pending on every string here.
const COPY = {
  offerTitle: "Capture today",
  offerBody: "You're at the scale anyway. The number tells you the weight — a photo tells you where it went.",
  offerYes: "Add a photo",
  offerNo: "Not today",
  // First weigh-in only: the photo is mentioned, not offered (lib/photo-offer).
  offerHint: "Next time you're on the scale, bring the camera. The number won't tell you where it went.",
  secureTitle: "Lock this down",
  secureBody: "Progress photos are yours alone. A passkey locks them to your face or fingerprint — one tap now, and every photo after this is protected.",
  secureCta: "Secure & continue",
  secureCancelled: "No pressure — your weight is saved. Photos will be here when you're ready.",
  cameraTitle: "Today's photo",
  cameraBody: "Same spot, same light. You're tracking your body, not your camera.",
  cameraPick: "Take photo",
  cameraConfirm: "Use this photo",
  cameraRetake: "Retake",
  doneTitle: "Logged.",
  doneBody: "Weight and photo, side by side. Watch it come together in the Locker Room.",
  errorPrepare: "That image didn't work — try another?",
  errorUpload: "Upload hiccup — your weight is saved; try the photo again from Profile.",
};

export default function BodyweightEditModal({ open, onClose, currentKg, onSave, profileName = null }) {
  const [kg, setKg] = useState(currentKg || 75);

  // Reset on open (render-phase adjustment — see prior revision's note).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setKg(currentKg || 75);
  }

  if (!open) return null;

  const isFirstTime = currentKg === null || currentKg === undefined;
  return (
    <BodyweightEditModalInner
      key={String(open)}
      kg={kg} setKg={setKg} onClose={onClose} onSave={onSave}
      isFirstTime={isFirstTime} profileName={profileName}
    />
  );
}

function BodyweightEditModalInner({ kg, setKg, onClose, onSave, isFirstTime, profileName }) {
  const { containerRef, onKeyDown } = useModalA11y(onClose);
  const titleId = "bw-edit-title";

  // Step machine: weight → offer → secure → camera → done. Photo steps are
  // only reachable when a profile is known and WebAuthn exists; otherwise
  // Confirm closes exactly as it always did.
  const [step, setStep] = useState("weight");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [token, setToken] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const pickedFileRef = useRef(null);

  const photoCapable = !!profileName && isWebAuthnSupported();
  // Read once per opening: hint on the first weigh-in, offer after that, and
  // a quiet pass on the weigh-in after a "Not today".
  const [offerStep] = useState(() => (photoCapable ? photoOfferStep(profileName) : "none"));

  const confirmWeight = () => {
    onSave(kg);
    haptic.commit();
    // The very first weigh-in shows what bodyweight is for instead of the
    // hint, so the hint waits for the next one.
    if (photoCapable && !(offerStep === "hint" && isFirstTime)) notePhotoOfferShown(profileName, offerStep);
    if (offerStep === "offer") setStep("offer");
    else onClose();
  };
  const declineOffer = () => {
    if (photoCapable) notePhotoOfferDeclined(profileName);
    onClose();
  };

  // offer → camera (token in hand) or secure (no passkey yet).
  const startPhoto = async () => {
    setBusy(true); setNote(null);
    try {
      const has = await hasPasskey(profileName);
      if (has === false) { setStep("secure"); return; }
      const t = await getAuthTokenWithCeremony(profileName);
      if (t) { setToken(t); setStep("camera"); }
      else setNote(COPY.secureCancelled);
    } catch {
      setNote(COPY.secureCancelled);
    } finally {
      setBusy(false);
    }
  };

  // secure: register inline, then authenticate to mint the photo token.
  const secureThenContinue = async () => {
    setBusy(true); setNote(null);
    try {
      const reg = await registerPasskey(profileName, null, { consent: consentClaim() });
      if (!reg?.ok) { setNote(COPY.secureCancelled); return; }
      const t = await getAuthTokenWithCeremony(profileName);
      if (t) { setToken(t); setStep("camera"); }
      else setNote(COPY.secureCancelled);
    } catch {
      setNote(COPY.secureCancelled);
    } finally {
      setBusy(false);
    }
  };

  const onFilePicked = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    // MIME gate: accept= on the input is advisory only — reject non-image
    // picks outright so nothing non-image ever reaches preview or upload.
    if (!f.type || !f.type.startsWith("image/")) { setNote(COPY.errorPrepare); return; }
    pickedFileRef.current = f;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(f));
    setNote(null);
  };

  // The preview src is only ever a browser-minted object URL — enforce that
  // invariant at the render boundary so it's provable, not just argued
  // (answers the "DOM text reinterpreted as HTML" scanner class: no
  // user-authored string can reach the img src).
  const safePreviewUrl = previewUrl && previewUrl.startsWith("blob:") ? previewUrl : null;

  const confirmPhoto = async () => {
    setBusy(true); setNote(null);
    try {
      const blob = await preparePhoto(pickedFileRef.current);
      if (!blob) { setNote(COPY.errorPrepare); return; }
      const res = await uploadPhoto(profileName, token, todayLocalIso(), blob, { bodyweightAt: kg });
      if (!res.ok) { setNote(COPY.errorUpload); return; }
      haptic.commit();
      setStep("done");
      setTimeout(onClose, 1400);
    } finally {
      setBusy(false);
    }
  };

  const sub = (text) => (
    <div style={{ fontSize: 13, color: T.ink2, marginTop: 5, lineHeight: 1.5, maxWidth: 280 }}>{text}</div>
  );
  const cta = (label, onClick, { disabled = false, describedBy = undefined } = {}) => (
    <button onClick={onClick} disabled={disabled || busy} aria-describedby={describedBy} style={{ width: "100%", padding: "16px", background: T.commit, border: "none", borderRadius: T.r, cursor: busy ? "default" : "pointer", fontFamily: T.text, fontSize: 16, fontWeight: 500, color: T.commitInk, boxShadow: T.elevStrong, display: "flex", alignItems: "center", justifyContent: "space-between", opacity: busy ? 0.6 : 1 }}>
      <span>{busy ? "One sec…" : label}</span>
      <Glyph name="arrowRight" size={13}/>
    </button>
  );
  const quiet = (label, onClick) => (
    <button onClick={onClick} disabled={busy} style={{ width: "100%", padding: "12px", background: "none", border: "none", cursor: "pointer", fontSize: 13, color: T.ink2, fontFamily: T.text }}>{label}</button>
  );
  // Picker triggers are <label htmlFor> — native association opens the hidden
  // file input with no ref access (react-hooks/refs stays quiet, and it's
  // less code than a click() forward anyway).
  const PICKER_ID = "bw-photo-input";
  const ctaLabel = (label) => (
    <label htmlFor={PICKER_ID} role="button" style={{ width: "100%", padding: "16px", background: T.commit, border: "none", borderRadius: T.r, cursor: "pointer", fontFamily: T.text, fontSize: 16, fontWeight: 500, color: T.commitInk, boxShadow: T.elevStrong, display: "flex", alignItems: "center", justifyContent: "space-between", boxSizing: "border-box" }}>
      <span>{label}</span><Glyph name="arrowRight" size={13}/>
    </label>
  );
  const quietLabel = (label) => (
    <label htmlFor={PICKER_ID} role="button" style={{ display: "block", width: "100%", padding: "12px", textAlign: "center", cursor: "pointer", fontSize: 13, color: T.ink2, boxSizing: "border-box", fontFamily: T.text }}>{label}</label>
  );

  const titles = { weight: "Bodyweight", offer: COPY.offerTitle, secure: COPY.secureTitle, camera: COPY.cameraTitle, done: COPY.doneTitle };
  const subs = {
    weight: isFirstTime ? "Used for loaded pull-ups, dips, and other weighted bodyweight movements."
      : offerStep === "hint" ? COPY.offerHint : "Scroll to adjust",
    offer: COPY.offerBody, secure: COPY.secureBody, camera: COPY.cameraBody, done: COPY.doneBody,
  };

  return (
    <div onKeyDown={onKeyDown} onClick={onClose} className="forge-scrim" style={{ overscrollBehavior: "contain", zIndex: 400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="forge-sheet-ground forge-vellum" style={{ padding: "24px 24px calc(32px + env(safe-area-inset-bottom))", width: "100%", animation: `slideUp 260ms ${T.ease}`, outline: "none" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
          <div>
            <div id={titleId} style={
              // Serif fence: only the noun titles (Bodyweight, Today's
              // photo) wear the display face; imperative steps stay text.
              step === "weight" || step === "camera"
                ? { ...DISPLAY, fontSize: 28, color: T.ink }
                : { fontSize: 18, fontWeight: 500, fontFamily: T.text, color: T.ink, lineHeight: 1.3 }
            }>{titles[step]}</div>
            {sub(subs[step])}
          </div>
        </div>

        {note && (
          <div style={{ marginBottom: 16, padding: "10px 14px", borderRadius: T.r, background: T.surface, boxShadow: T.elev, fontSize: 13, color: T.ink, lineHeight: 1.5 }}>{note}</div>
        )}

        {step === "weight" && (<>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 24 }}>
            <BodyweightDrum value={kg} onChange={setKg} />
          </div>
          {/* House pattern (boss, 2026-07-21): clear Cancel/primary on the
              bottom row — no corner ✕. Escape still closes via useModalA11y. */}
          <div style={{ display: "flex", gap: 10 }}>
            <button onClick={onClose} disabled={busy} style={{ flex: 1, padding: "16px", background: "none", border: `1px solid ${T.rule}`, borderRadius: T.r, cursor: "pointer", fontSize: 14, color: T.ink2, fontFamily: T.text }}>Cancel</button>
            <div style={{ flex: 2 }}>{cta("Confirm", confirmWeight)}</div>
          </div>
        </>)}

        {step === "offer" && (<>
          {cta(COPY.offerYes, startPhoto)}
          {quiet(COPY.offerNo, declineOffer)}
        </>)}

        {step === "secure" && (<>
          {cta(COPY.secureCta, secureThenContinue, { describedBy: "bw-consent" })}
          <ConsentLine id="bw-consent" style={{ marginTop: 12, marginBottom: 4 }} />
          {quiet(COPY.offerNo, onClose)}
        </>)}

        {step === "camera" && (<>
          <input id="bw-photo-input" type="file" accept="image/*" onChange={onFilePicked} style={{ display: "none" }} />
          {safePreviewUrl ? (<>
            <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={safePreviewUrl} alt="Today's progress photo preview" style={{ maxWidth: "100%", maxHeight: "44vh", borderRadius: T.r, objectFit: "contain" }} />
            </div>
            {cta(COPY.cameraConfirm, confirmPhoto)}
            {quietLabel(COPY.cameraRetake)}
          </>) : (<>
            {ctaLabel(COPY.cameraPick)}
            {quiet(COPY.offerNo, onClose)}
          </>)}
        </>)}

        {step === "done" && (
          <div style={{ textAlign: "center", padding: "8px 0 16px" }}><Glyph name="check" size={32} color={T.ink2}/></div>
        )}
      </div>
    </div>
  );
}
