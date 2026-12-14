/**
 * A patch is the set of voxels that changed between two versions of a mask,
 * stored as runs of consecutive voxel indices. It is what undo, redo and the
 * room sync all pass around.
 */
export interface Patch {
  starts: Uint32Array;
  lengths: Uint32Array;
  /** Values before the change, all runs back to back. Empty for patches received from the network. */
  before: Uint8Array;
  /** Values after the change, all runs back to back. */
  after: Uint8Array;
}

export function diffMask(
  prev: Uint8Array,
  cur: Uint8Array,
  sliceSize: number,
  slices?: number[],
): Patch | null {
  const sliceCount = Math.floor(cur.length / sliceSize);
  let order: number[];
  if (slices) {
    order = [...new Set(slices)].filter((s) => Number.isInteger(s) && s >= 0 && s < sliceCount).sort((a, b) => a - b);
  } else {
    order = Array.from({ length: sliceCount }, (_, i) => i);
  }

  const starts: number[] = [];
  const lengths: number[] = [];
  let total = 0;
  for (const s of order) {
    const end = (s + 1) * sliceSize;
    let i = s * sliceSize;
    while (i < end) {
      if (prev[i] === cur[i]) {
        i++;
        continue;
      }
      const start = i;
      while (i < end && prev[i] !== cur[i]) i++;
      const last = starts.length - 1;
      if (last >= 0 && starts[last] + lengths[last] === start) {
        lengths[last] += i - start;
      } else {
        starts.push(start);
        lengths.push(i - start);
      }
      total += i - start;
    }
  }
  if (total === 0) return null;

  const before = new Uint8Array(total);
  const after = new Uint8Array(total);
  let o = 0;
  for (let r = 0; r < starts.length; r++) {
    before.set(prev.subarray(starts[r], starts[r] + lengths[r]), o);
    after.set(cur.subarray(starts[r], starts[r] + lengths[r]), o);
    o += lengths[r];
  }
  return { starts: Uint32Array.from(starts), lengths: Uint32Array.from(lengths), before, after };
}

export function applyPatch(buf: Uint8Array, patch: Patch, side: 'before' | 'after'): void {
  const values = patch[side];
  let o = 0;
  for (let r = 0; r < patch.starts.length; r++) {
    const start = patch.starts[r];
    const len = patch.lengths[r];
    if (start + len > buf.length || o + len > values.length) {
      throw new Error('Patch does not fit this mask');
    }
    buf.set(values.subarray(o, o + len), start);
    o += len;
  }
}

/**
 * True when every run of the patch lies inside a mask of `length` voxels and the values
 * match the runs. Checked before a patch from someone else is written anywhere, so a bad
 * run at the end cannot leave the runs before it half applied.
 */
export function patchFits(patch: Patch, length: number): boolean {
  let total = 0;
  for (let r = 0; r < patch.starts.length; r++) {
    if (patch.starts[r] + patch.lengths[r] > length) return false;
    total += patch.lengths[r];
  }
  return total === patch.after.length;
}

export function patchSlices(patch: Patch, sliceSize: number): number[] {
  const set = new Set<number>();
  for (let r = 0; r < patch.starts.length; r++) {
    const first = Math.floor(patch.starts[r] / sliceSize);
    const last = Math.floor((patch.starts[r] + patch.lengths[r] - 1) / sliceSize);
    for (let s = first; s <= last; s++) set.add(s);
  }
  return [...set].sort((a, b) => a - b);
}

/** Wire format: u32 run count, then (u32 start, u32 length) per run, then the after values. */
export function encodePatch(patch: Patch): Uint8Array {
  const n = patch.starts.length;
  const out = new Uint8Array(4 + n * 8 + patch.after.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, n, true);
  for (let r = 0; r < n; r++) {
    view.setUint32(4 + r * 8, patch.starts[r], true);
    view.setUint32(8 + r * 8, patch.lengths[r], true);
  }
  out.set(patch.after, 4 + n * 8);
  return out;
}

export function decodePatch(bytes: Uint8Array): Patch {
  if (bytes.length < 4) throw new Error('Patch is too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(0, true);
  if (bytes.length < 4 + n * 8) throw new Error('Patch is too short');
  const starts = new Uint32Array(n);
  const lengths = new Uint32Array(n);
  let total = 0;
  for (let r = 0; r < n; r++) {
    starts[r] = view.getUint32(4 + r * 8, true);
    lengths[r] = view.getUint32(8 + r * 8, true);
    total += lengths[r];
  }
  if (bytes.length !== 4 + n * 8 + total) throw new Error('Patch length does not match its header');
  return { starts, lengths, before: new Uint8Array(0), after: bytes.slice(4 + n * 8) };
}

/**
 * Undo or redo in a shared mask: a voxel is only changed if it still holds the
 * value this patch left there, so someone else's later edit is never erased.
 * Returns what was actually written, or null if nothing was.
 */
export function applyPatchWhereUnchanged(buf: Uint8Array, patch: Patch, side: 'before' | 'after'): Patch | null {
  const want = patch[side];
  const expect = side === 'before' ? patch.after : patch.before;
  // Sized for the most that can be written: every voxel, in at most one run per two voxels of each run, rounded up.
  const total = want.length;
  const maxRuns = Math.min(total, patch.starts.length + Math.ceil(total / 2));
  const starts = new Uint32Array(maxRuns);
  const lengths = new Uint32Array(maxRuns);
  const before = new Uint8Array(total);
  const after = new Uint8Array(total);
  let runs = 0;
  let n = 0;
  let o = 0;
  for (let r = 0; r < patch.starts.length; r++) {
    const start = patch.starts[r];
    const len = patch.lengths[r];
    if (start + len > buf.length || o + len > want.length || o + len > expect.length) {
      throw new Error('Patch does not fit this mask');
    }
    let inRun = false;
    for (let i = 0; i < len; i++) {
      const at = start + i;
      if (buf[at] === expect[o + i] && want[o + i] !== buf[at]) {
        if (!inRun) {
          inRun = true;
          starts[runs] = at;
          lengths[runs++] = 0;
        }
        lengths[runs - 1]++;
        before[n] = buf[at];
        after[n++] = want[o + i];
        buf[at] = want[o + i];
      } else {
        inRun = false;
      }
    }
    o += len;
  }
  if (runs === 0) return null;
  return {
    starts: starts.slice(0, runs),
    lengths: lengths.slice(0, runs),
    before: n === total ? before : before.slice(0, n),
    after: n === total ? after : after.slice(0, n),
  };
}

/**
 * The part of `patch` on voxels one of `others` also covers, with its values there, or null
 * when there is none. Runs keep the order they have in `patch`.
 */
export function patchWithin(patch: Patch, others: Patch[]): Patch | null {
  const spans: [number, number][] = [];
  for (const o of others) for (let r = 0; r < o.starts.length; r++) if (o.lengths[r] > 0) spans.push([o.starts[r], o.starts[r] + o.lengths[r]]);
  spans.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [s, e] of spans) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  const hasBefore = patch.before.length === patch.after.length;
  const starts: number[] = [];
  const lengths: number[] = [];
  const pieces: [from: number, to: number][] = [];
  let o = 0;
  for (let r = 0; r < patch.starts.length; r++) {
    const s = patch.starts[r];
    const e = s + patch.lengths[r];
    // The first span that ends after this run starts.
    let lo = 0;
    let hi = merged.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (merged[mid][1] <= s) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < merged.length && merged[i][0] < e; i++) {
      const a = Math.max(s, merged[i][0]);
      const b = Math.min(e, merged[i][1]);
      starts.push(a);
      lengths.push(b - a);
      pieces.push([o + a - s, o + b - s]);
    }
    o += patch.lengths[r];
  }
  if (starts.length === 0) return null;
  const total = lengths.reduce((n, l) => n + l, 0);
  const after = new Uint8Array(total);
  const before = new Uint8Array(hasBefore ? total : 0);
  let at = 0;
  for (const [from, to] of pieces) {
    after.set(patch.after.subarray(from, to), at);
    if (hasBefore) before.set(patch.before.subarray(from, to), at);
    at += to - from;
  }
  return { starts: Uint32Array.from(starts), lengths: Uint32Array.from(lengths), before, after };
}

/**
 * Takes back part of a patch: puts back, in `cur`, every voxel whose change
 * `undo(before, after)` picks. Returns how many voxels were put back.
 */
export function restoreWhere(cur: Uint8Array, patch: Patch, undo: (before: number, after: number) => boolean): number {
  let restored = 0;
  let o = 0;
  for (let r = 0; r < patch.starts.length; r++) {
    const start = patch.starts[r];
    const len = patch.lengths[r];
    for (let i = 0; i < len; i++, o++) {
      const before = patch.before[o];
      if (before !== patch.after[o] && undo(before, patch.after[o])) {
        cur[start + i] = before;
        restored++;
      }
    }
  }
  return restored;
}

/**
 * Cuts a patch into pieces whose encoded size is at most `maxBytes` each, so a large
 * edit fits the messages a room allows. Applied in order, the pieces equal the patch.
 */
export function splitPatch(patch: Patch, maxBytes: number): Patch[] {
  if (4 + patch.starts.length * 8 + patch.after.length <= maxBytes) return [patch];
  const out: Patch[] = [];
  let starts: number[] = [];
  let lengths: number[] = [];
  let from = 0;
  let o = 0;
  let size = 4;
  const hasBefore = patch.before.length === patch.after.length;
  const close = () => {
    if (starts.length === 0) return;
    out.push({
      starts: Uint32Array.from(starts),
      lengths: Uint32Array.from(lengths),
      before: hasBefore ? patch.before.slice(from, o) : new Uint8Array(0),
      after: patch.after.slice(from, o),
    });
    starts = [];
    lengths = [];
    from = o;
    size = 4;
  };
  for (let r = 0; r < patch.starts.length; r++) {
    let start = patch.starts[r];
    let left = patch.lengths[r];
    while (left > 0) {
      // A run costs 8 bytes plus one per voxel; start a new piece when not even one voxel fits.
      if (size + 9 > maxBytes) close();
      const take = Math.min(left, maxBytes - size - 8);
      starts.push(start);
      lengths.push(take);
      size += 8 + take;
      o += take;
      start += take;
      left -= take;
    }
  }
  close();
  return out;
}
