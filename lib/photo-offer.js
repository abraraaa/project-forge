// lib/photo-offer.js
// When the weight sheet offers a photo, counted in weigh-ins, not days
// (contact is days to weeks apart). The first weigh-in only mentions it;
// from the next one the sheet offers it. "Not today" costs one weigh-in:
// the next passes without an offer, the one after offers again. The Locker
// room never offers (Add photo is already on screen there).
// Device-local, one small record per profile ("photoOffer" in PROFILE_SUFFIXES,
// so the existing profile wipe clears it with the rest; nothing else removes it).

import { LS } from "./storage.js";

const key = (profile) => `forge:${profile}:photoOffer`;

/** @returns {"hint" | "offer" | "none"} what this weigh-in should show */
export function photoOfferStep(profile) {
  const s = LS.get(key(profile), null) || {};
  if (!s.hinted) return "hint";
  if (s.skipNext) return "none";
  return "offer";
}

/** Record a weigh-in once its step has been shown. */
export function notePhotoOfferShown(profile, step) {
  const s = LS.get(key(profile), null) || {};
  if (step === "hint") s.hinted = true;
  if (step === "none") s.skipNext = false;
  LS.set(key(profile), s);
}

/** "Not today" on the offer: the next weigh-in passes quietly. */
export function notePhotoOfferDeclined(profile) {
  const s = LS.get(key(profile), null) || {};
  s.hinted = true;
  s.skipNext = true;
  LS.set(key(profile), s);
}
