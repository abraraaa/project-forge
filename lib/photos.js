// @ts-check
// lib/photos.js
// ─────────────────────────────────────────────────────────────────────────────
// Progress-photo client pipeline (Photos P1 — design settled with the boss,
// 2026-07-20). Quality over thrift: ~2048px long edge at JPEG ~0.85
// (~400–800KB) so zoomed detail survives; storage math is trivial at weekly
// cadence. The canvas re-encode strips ALL metadata (EXIF/GPS) by
// construction — createImageBitmap applies the EXIF orientation to the
// PIXELS first, so uprightness survives the strip. A future opt-in
// "where you've been" captures location explicitly at upload time instead
// of retaining EXIF.
//
// Privacy contract: photos are passkey-territory. Every request carries a
// short-lived authToken minted by login-verify; there is no open-read path
// (the #20/#21 open-reads decision's revisit trigger, honoured).
// ─────────────────────────────────────────────────────────────────────────────

import { fetchWithTimeout, UPLOAD_TIMEOUT_MS } from "./net.js";

export const PHOTO_MAX_EDGE = 2048;
export const PHOTO_JPEG_QUALITY = 0.85;
export const PHOTO_MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // safety ceiling, not a target

/**
 * Pure: target dimensions for a downscale to `maxEdge` on the LONG edge.
 * Never upscales. Preserves aspect ratio, rounds to integers.
 */
export function computeTargetDims(width, height, maxEdge = PHOTO_MAX_EDGE) {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const long = Math.max(width, height);
  if (long <= maxEdge) return { width: Math.round(width), height: Math.round(height) };
  const scale = maxEdge / long;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Pure: JPEG structure check — SOI marker (FF D8 FF) at the HEAD and EOI
 *  marker (FF D9) at the TAIL. The head-only check let "FF D8 FF + arbitrary
 *  payload" through (a zip/junk body wearing a JPEG hat); requiring the tail
 *  marker too rejects that class for a few bytes of work and no decode. The
 *  server never decodes the image, so this is the strongest validation that
 *  stays O(1) — deliberately NOT a full parse. The client re-encodes every
 *  input to JPEG, so JPEG-only here matches what we actually store; widening
 *  to other formats would only widen the surface. (2026-07-27) */
export function isJpegBytes(bytes) {
  if (!bytes || bytes.length < 4) return false;
  const soi = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const eoi = bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  return soi && eoi;
}

/** Pure: width/height from the JPEG frame header (SOFn), or null when the
 *  stream has none. Walks segment headers only — still no pixel decode. */
export function jpegDims(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const m = bytes[i + 1];
    if (m === 0xff) { i += 1; continue; } // fill byte
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m === 0xd9 || m === 0xda) return null; // image data before any frame header
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return width && height ? { width, height } : null;
    }
    i += 2 + len;
  }
  return null;
}

/** Server check: a frame header exists and the long edge is within what the
 *  client ever produces (every upload is re-encoded at ≤ PHOTO_MAX_EDGE). */
export function jpegWithinBounds(bytes, maxEdge = PHOTO_MAX_EDGE) {
  const d = jpegDims(bytes);
  return !!d && Math.max(d.width, d.height) <= maxEdge;
}

/**
 * Downscale + re-encode a captured image file to a clean JPEG Blob.
 * Returns null if the input can't be decoded (caller shows a soft error).
 */
export async function preparePhoto(file) {
  try {
    // imageOrientation:"from-image" bakes EXIF rotation into the pixels
    // BEFORE we strip metadata — otherwise iPhone portraits land sideways.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      return await firstFitting(PHOTO_ENCODE_LADDER, ({ edge, quality }) => {
        const { width, height } = computeTargetDims(bitmap.width, bitmap.height, edge);
        if (!width) return Promise.resolve(null);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return Promise.resolve(null);
        ctx.drawImage(bitmap, 0, 0, width, height);
        return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      });
    } finally {
      bitmap.close?.();
    }
  } catch {
    return null;
  }
}

/** Encode steps, best first. Size never refuses a photo: a rare very detailed
 *  frame that encodes over the ceiling steps down quality, then edge. */
export const PHOTO_ENCODE_LADDER = [
  { edge: PHOTO_MAX_EDGE, quality: PHOTO_JPEG_QUALITY },
  { edge: PHOTO_MAX_EDGE, quality: 0.75 },
  { edge: 1600, quality: 0.75 },
  { edge: 1280, quality: 0.7 },
  { edge: 1024, quality: 0.65 },
];

/** Pure driver (exported for tests): first encode under the ceiling, or null
 *  when a step can't encode at all (a decode problem, not a size one). */
export async function firstFitting(ladder, encode, maxBytes = PHOTO_MAX_UPLOAD_BYTES) {
  for (const step of ladder) {
    const blob = await encode(step);
    if (!blob) return null;
    if (blob.size <= maxBytes) return blob;
  }
  return null;
}

/**
 * Upload a prepared JPEG for a LOCAL calendar date (lib/dates doctrine).
 * Returns { ok, date } or { ok:false, error, requiresAuth? }.
 */
export async function uploadPhoto(profile, authToken, date, blob, { bodyweightAt = null } = {}) {
  try {
    const params = new URLSearchParams({ profile, date });
    // Bodyweight rides a header, not the URL: query strings land in access logs.
    /** @type {Record<string, string>} */
    const headers = { "Content-Type": "image/jpeg", "X-HW-Auth": authToken || "" };
    if (bodyweightAt != null) headers["X-HW-Bodyweight"] = String(bodyweightAt);
    const res = await fetchWithTimeout(`/api/photos?${params}`, {
      method: "POST",
      headers,
      body: blob,
    }, UPLOAD_TIMEOUT_MS);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error || `Upload failed (${res.status})`, requiresAuth: res.status === 401 };
    return { ok: true, date: body.date };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Upload failed" };
  }
}

/** Photo index (dates + bodyweight overlay data), oldest first. */
export async function fetchPhotoIndex(profile, authToken) {
  try {
    const res = await fetchWithTimeout(`/api/photos?profile=${encodeURIComponent(profile)}`, {
      headers: { "X-HW-Auth": authToken || "" },
    });
    if (!res.ok) return { ok: false, requiresAuth: res.status === 401 };
    const body = await res.json();
    // heldPhotos: an earlier holder of this name left photos behind. Passed
    // through as the bare fact the server reports — no count, no dates.
    // lockInMs: how long until the photo lock shuts (lib/photo-lock).
    const lockInMs = Number.isFinite(body.lockInMs) ? body.lockInMs : null;
    return { ok: true, photos: body.photos || [], heldPhotos: !!body.heldPhotos, lockInMs };
  } catch {
    return { ok: false };
  }
}

/** One photo's bytes as an object URL (caller revokes). */
export async function fetchPhotoObjectUrl(profile, authToken, date) {
  try {
    // The upload budget, not the API default: this is a full-resolution
    // binary, and 15s over a weak cell signal aborts mid-body — which
    // painted a permanent white frame (boss report, 2026-08-04).
    const res = await fetchWithTimeout(`/api/photos?profile=${encodeURIComponent(profile)}&date=${encodeURIComponent(date)}`, {
      headers: { "X-HW-Auth": authToken || "" },
    }, UPLOAD_TIMEOUT_MS);
    if (!res.ok) return null;
    return URL.createObjectURL(await res.blob());
  } catch {
    return null;
  }
}

/** DESTRUCTIVE (the metro clause): remove one photo. Caller confirms first. */
export async function deletePhoto(profile, authToken, date) {
  try {
    const res = await fetchWithTimeout(`/api/photos?profile=${encodeURIComponent(profile)}&date=${encodeURIComponent(date)}`, {
      method: "DELETE",
      headers: { "X-HW-Auth": authToken || "" },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error, requiresAuth: res.status === 401 };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Delete failed" };
  }
}
