// @ts-check
// lib/session-progress.js
// How far each block of a live session has got, read from the draft. A block's
// count is the most sets logged against any one of its exercises: a superset
// logs A and B once per round, so that is its rounds. Same maths as the
// overview sheet and the jump/resume paths in SessionHost.

/**
 * Sets (supersets: rounds) done on one block of the draft: logged or skipped
 * (lib/storage.js skipSet). A skipped set is behind the lifter, so it never
 * leaves the block short; it is still never a logged set.
 * @param {any} draft  the live draft log, or null
 * @param {string} blockId
 * @returns {number}
 */
export function loggedOnBlock(draft, blockId) {
  const saved = draft?.blocks?.[blockId]?.exercises ?? {};
  const skipped = draft?.skips?.[blockId] ?? {};
  const names = new Set([...Object.keys(saved), ...Object.keys(skipped)]);
  let most = 0;
  for (const name of names) {
    const logged = (saved[name]?.sets || []).length;
    const skips = Array.isArray(skipped[name]) ? skipped[name].length : 0;
    most = Math.max(most, logged + skips);
    // A skip carries its set's place in the block, which outlasts a swap
    // mid-block (the replacement's own count starts again from nothing).
    if (Array.isArray(skipped[name])) {
      for (const k of skipped[name]) if (Number.isInteger(k?.n)) most = Math.max(most, k.n);
    }
  }
  return most;
}

/** The name a block goes by on a button: its exercise, or a superset's A. */
export function leadExerciseName(block) {
  return (block?.ex ?? block?.exA)?.name ?? block?.label ?? null;
}

/**
 * Blocks, other than the current one, with fewer sets logged than prescribed.
 * Skipped blocks (0 logged) count; extra sets past the prescription are fine.
 * @param {{ blocks: any[] }} session  the active (scaled) session
 * @param {any} draft
 * @param {number} [currentIdx]  excluded; defaults to the last block
 * @returns {{ idx: number, block: any, logged: number, total: number }[]}
 */
/**
 * Where Next goes: the first block after the current one that is still short
 * of its prescription. Blocks done out of order are skipped. null when every
 * later block is done (the fork then offers Finish, or Back to an earlier
 * short block).
 * @param {{ blocks: any[] }} session
 * @param {any} draft
 * @param {number} currentIdx
 * @returns {number | null}
 */
export function nextUnfinishedIdx(session, draft, currentIdx) {
  const blocks = session?.blocks || [];
  for (let idx = currentIdx + 1; idx < blocks.length; idx++) {
    const block = blocks[idx];
    if (loggedOnBlock(draft, block?.id) < (block?.sets || 0)) return idx;
  }
  return null;
}

export function unfinishedBlocks(session, draft, currentIdx) {
  const blocks = session?.blocks || [];
  const skip = currentIdx ?? blocks.length - 1;
  const out = [];
  blocks.forEach((block, idx) => {
    if (idx === skip) return;
    const total = block?.sets || 0;
    const logged = loggedOnBlock(draft, block?.id);
    if (logged < total) out.push({ idx, block, logged, total });
  });
  return out;
}
