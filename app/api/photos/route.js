import { NextResponse } from "next/server";
import { serverError as apiError } from "@/lib/api-errors";

const serverError = (e, opts = {}) => apiError(e, { label: "photos", ...opts });
import { rateLimit } from "@/lib/rate-limit";
import { put, get, list, del } from "@vercel/blob";
import { resolveTokenIdentity, readTokenData } from "@/lib/auth-server";
import { hasDb, dbUpsertPhoto, dbListPhotos, dbDeletePhoto, dbGetPhoto, dbHasRetiredPhotos } from "@/lib/db";
import { isJpegBytes, jpegWithinBounds, PHOTO_MAX_UPLOAD_BYTES } from "@/lib/photos";
import { stripJpegMetadata } from "@/lib/jpeg-strip";
import { normaliseProfile } from "@/lib/profile-name";
import { photoPath, photosPrefix } from "@/lib/storage-keys";
import { photoLockElapsed, photoLockRemainingMs } from "@/lib/photo-lock";

// Run beside Neon and Blob (London); see tests/regions.test.js.
export const preferredRegion = "lhr1";

// Progress photos (P1) — the ONE gated data surface in Forge.
// Every verb requires a live authToken (minted by login-verify after a real
// passkey ceremony) in the X-HW-Auth HEADER — never a query param, per
// house law: keys don't ride URLs. Tokens are verified WITHOUT consuming
// (the wipe path owns consumption). There is no open-read here and must
// never be: physique photos are the revisit trigger the open-reads decision
// (#20/#21) named. The client re-encode strips EXIF; this route validates
// magic bytes, size and dimensions, then strips metadata segments again
// (lib/jpeg-strip) so a request that skipped the client stores none either.
//
//   POST /api/photos?profile=N&date=YYYY-MM-DD   body: image/jpeg
//        [X-HW-Bodyweight: 76.2] — a header, so it stays out of access logs
//   GET  /api/photos?profile=N                -> { photos: [{date, bodyweightAt, takenAt}] }
//   GET  /api/photos?profile=N&date=...       -> image/jpeg bytes

const normalise = normaliseProfile;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Same character rules as validateProfile in the sync route: control chars
// and path separators are rejected; spaces/hyphens are legal profile names.
// Separators and dot-only names are tested on the normalised key, which is
// what paths are built from. Expressed via code points (not regex escapes)
// to keep this file free of unusual literals.
function isBadProfileName(name) {
  if (typeof name !== "string" || name.trim().length === 0 || name.length > 64) return true;
  const key = normalise(name);
  if (!key || [...key].every((ch) => ch === ".")) return true;
  for (const ch of name + key) {
    const c = ch.codePointAt(0);
    if (c < 32 || c === 127 || ch === "/" || ch === "\\") return true;
  }
  return false;
}

// Deterministic, overwrite-in-place (house pattern): one photo per local day.
// The path comes from lib/storage-keys (photoPath), fed the gate's storage
// key verbatim. Never normalise it again: normaliseProfile is not idempotent
// for every input, and a second pass could land on another account's key.
// Every stored key is a fixed point (claims refuse any other), so this is the
// name-keyed era's path byte for byte.

// A stored blob_path is served or deleted only inside the account's own prefix.
const ownsPath = (g, path) => typeof path === "string" && path.startsWith(photosPrefix(g.profile));

// The photo lock (60 minutes from the Face ID, never renewed): lib/photo-lock.

async function gate(request) {
  const url = new URL(request.url);
  const profile = url.searchParams.get("profile");
  const date = url.searchParams.get("date");
  if (isBadProfileName(profile)) {
    return { fail: NextResponse.json({ error: "Invalid profile" }, { status: 400 }) };
  }
  if (date !== null && !DATE_RE.test(date)) {
    return { fail: NextResponse.json({ error: "Invalid date" }, { status: 400 }) };
  }
  // Header token (fresh ceremony) OR the sliding photo-scope cookie —
  // httpOnly + path-scoped to this route, set by login-verify. Cookie means
  // the phone the user unlocked stays unlocked; the wipe never accepts it.
  const headerToken = request.headers.get("x-hw-auth") || null;
  const cookieToken = request.cookies.get("hw_photos")?.value || null;
  const token = headerToken || cookieToken;
  const data = await readTokenData(token);
  // The token's account must be the one holding the named profile, and the
  // token must be a ceremony token (unscoped) or the photo cookie's own scope.
  // Any other scope (sync, trainer) is refused here, before any photo read or write.
  const identity = await resolveTokenIdentity(data, profile, Date.now());
  if (!identity || (data.scope && data.scope !== "photos")) {
    return { fail: NextResponse.json({ error: "Passkey authentication required", requiresAuth: true }, { status: 401 }) };
  }
  // The lock: a photo-scope token whose Face ID is over an hour old is
  // refused, whatever its record's own expiry says.
  if (data.scope === "photos" && photoLockElapsed(data, Date.now())) {
    return { fail: NextResponse.json({ error: "Passkey authentication required", requiresAuth: true }, { status: 401 }) };
  }
  // profile = the account's storage key, which every index row and path uses.
  return { profile: identity.storageKey, identity, date, url, lockInMs: photoLockRemainingMs(data, Date.now()) };
}

export async function POST(request) {
  const limited = rateLimit(request, "photos-upload", 20);
  if (limited) return limited;
  try {
    const g = await gate(request);
    if (g.fail) return g.fail;
    if (!g.date) return NextResponse.json({ error: "Date required" }, { status: 400 });
    if (!hasDb()) return NextResponse.json({ error: "Photo index unavailable" }, { status: 503 });

    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.length === 0 || buf.length > PHOTO_MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Image missing or too large" }, { status: 413 });
    }
    if (!isJpegBytes(buf)) {
      return NextResponse.json({ error: "Not a JPEG" }, { status: 415 });
    }
    if (!jpegWithinBounds(buf)) {
      return NextResponse.json({ error: "Image dimensions not accepted" }, { status: 415 });
    }
    const clean = stripJpegMetadata(buf);
    if (!clean) {
      return NextResponse.json({ error: "Not a JPEG" }, { status: 415 });
    }

    const bwRaw = request.headers.get("x-hw-bodyweight");
    const bodyweightAt = bwRaw !== null && Number.isFinite(Number(bwRaw)) ? Number(bwRaw) : null;

    const path = photoPath(g.profile, g.date);
    await put(path, Buffer.from(clean.buffer, clean.byteOffset, clean.byteLength), {
      access: "private",
      contentType: "image/jpeg",
      allowOverwrite: true,
      addRandomSuffix: false,
    });
    await dbUpsertPhoto(g.profile, { date: g.date, blobPath: path, bodyweightAt });
    return NextResponse.json({ ok: true, date: g.date });
  } catch (e) {
    return serverError(e);
  }
}

export async function GET(request) {
  const limited = rateLimit(request, "photos-read", 90);
  if (limited) return limited;
  try {
    const g = await gate(request);
    if (g.fail) return g.fail;

    if (g.date === null) {
      // Index — blob paths stay server-side.
      const rows = await dbListPhotos(g.profile);
      return NextResponse.json({
        photos: rows.map((r) => ({ date: r.date, bodyweightAt: r.bodyweight_at, takenAt: r.taken_at })),
        // Says only THAT photos are held — no count, no dates.
        heldPhotos: await dbHasRetiredPhotos(g.profile),
        // When the page must shut and drop what it has loaded.
        lockInMs: g.lockInMs,
      });
    }

    // The index decides what is fetchable, not the path formula: a recomputed
    // path is guessable a date at a time.
    const row = await dbGetPhoto(g.profile, g.date);
    if (!row?.blob_path || !ownsPath(g, row.blob_path)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const result = await get(row.blob_path, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return new NextResponse(result.stream, {
      headers: {
        "Content-Type": "image/jpeg",
        // Never cached anywhere: a cached copy would outlive the photo lock.
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}

// DESTRUCTIVE — announced (2026-07-21), the metro clause: remove ONE photo.
// User-initiated from the scrubber behind a confirm, token-gated like every
// verb here, scoped to a single (profile, date): the blob at the
// deterministic path + its index row. Enumerated target, no glob, nothing
// else in the namespace is touchable from this handler.
export async function DELETE(request) {
  const limited = rateLimit(request, "photos-delete", 20);
  if (limited) return limited;
  try {
    const g = await gate(request);
    if (g.fail) return g.fail;
    if (!g.date) return NextResponse.json({ error: "Date required" }, { status: 400 });

    // Through the index, never the path formula: a computed path let a caller
    // delete a blob their own index does not point at. No row, nothing to delete.
    const row = await dbGetPhoto(g.profile, g.date);
    if (!row?.blob_path) {
      return NextResponse.json({ ok: true, deleted: null });
    }
    // A row pointing outside the account's own prefix: refuse, delete nothing.
    if (!ownsPath(g, row.blob_path)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const path = row.blob_path;
    // Blob FIRST, then the index row (the wipe's order): if the blob delete
    // fails the row survives, so a retry finds it and finishes the job. Row
    // first would orphan the image on a failed del, unreachable by any retry.
    try {
      const { blobs } = await list({ prefix: path });
      const exact = blobs.filter((b) => b.pathname === path);
      if (exact.length) await del(exact.map((b) => b.url));
    } catch (e) {
      return serverError(e, { label: "photos-delete" });
    }
    await dbDeletePhoto(g.profile, g.date);
    return NextResponse.json({ ok: true, deleted: g.date });
  } catch (e) {
    return serverError(e);
  }
}
