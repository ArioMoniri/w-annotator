import { describe, expect, it } from 'vitest';
import { strokeRule } from './paintOver';
import { applyPatch, applyPatchWhereUnchanged, decodePatch, diffMask, encodePatch, patchSlices, patchWithin, restoreWhere, splitPatch, type Patch } from './patch';

const SLICE = 16; // 4 x 4

function mask(slices = 3) {
  return new Uint8Array(SLICE * slices);
}

describe('diffMask', () => {
  it('returns null when nothing changed', () => {
    expect(diffMask(mask(), mask(), SLICE)).toBeNull();
  });

  it('records changed runs with before and after values', () => {
    const prev = mask();
    const cur = mask();
    cur.set([1, 1, 2], 5);
    cur[40] = 3;
    const p = diffMask(prev, cur, SLICE)!;
    expect(Array.from(p.starts)).toEqual([5, 40]);
    expect(Array.from(p.lengths)).toEqual([3, 1]);
    expect(Array.from(p.after)).toEqual([1, 1, 2, 3]);
    expect(Array.from(p.before)).toEqual([0, 0, 0, 0]);
    expect(p.after.length).toBe(4);
  });

  it('only looks at the slices it is given', () => {
    const prev = mask();
    const cur = mask();
    cur[2] = 1; // slice 0
    cur[SLICE * 2 + 1] = 1; // slice 2
    const p = diffMask(prev, cur, SLICE, [2])!;
    expect(Array.from(p.starts)).toEqual([SLICE * 2 + 1]);
  });

  it('ignores slice numbers outside the volume', () => {
    const cur = mask();
    cur[0] = 1;
    expect(diffMask(mask(), cur, SLICE, [-1, 99])).toBeNull();
  });

  it('does not join runs across a slice boundary scan twice', () => {
    const prev = mask();
    const cur = mask();
    cur[SLICE - 1] = 1;
    cur[SLICE] = 1;
    const p = diffMask(prev, cur, SLICE, [1, 0, 1])!;
    expect(p.after.length).toBe(2);
  });
});

describe('applyPatch', () => {
  it('redo then undo restores the buffer', () => {
    const prev = mask();
    prev[7] = 9;
    const cur = prev.slice();
    cur.set([4, 4, 4], 6);
    const p = diffMask(prev, cur, SLICE)!;
    const buf = prev.slice();
    applyPatch(buf, p, 'after');
    expect(buf).toEqual(cur);
    applyPatch(buf, p, 'before');
    expect(buf).toEqual(prev);
  });

  it('lists the slices a patch touches', () => {
    const cur = mask();
    cur[SLICE - 1] = 1;
    cur[SLICE] = 1;
    cur[SLICE * 2 + 3] = 1;
    const p = diffMask(mask(), cur, SLICE)!;
    expect(patchSlices(p, SLICE)).toEqual([0, 1, 2]);
  });
});

describe('encodePatch / decodePatch', () => {
  it('round-trips the after values', () => {
    const cur = mask();
    cur.set([1, 2, 3], 10);
    cur[30] = 7;
    const p = diffMask(mask(), cur, SLICE)!;
    const back = decodePatch(encodePatch(p));
    const buf = mask();
    applyPatch(buf, back, 'after');
    expect(buf).toEqual(cur);
  });

  it('rejects truncated data', () => {
    const cur = mask();
    cur[1] = 1;
    const bytes = encodePatch(diffMask(mask(), cur, SLICE)!);
    expect(() => decodePatch(bytes.subarray(0, bytes.length - 1))).toThrow();
  });

  it('refuses to write outside the buffer', () => {
    const big = new Uint8Array(100);
    big[99] = 1;
    const p = diffMask(new Uint8Array(100), big, 10)!;
    expect(() => applyPatch(new Uint8Array(50), p, 'after')).toThrow();
  });
});

describe('applyPatchWhereUnchanged', () => {
  it('undoes my stroke but keeps voxels someone else changed since', () => {
    const start = mask();
    const mine = start.slice();
    mine.set([1, 1, 1, 1], 4);
    const p = diffMask(start, mine, SLICE)!;
    const shared = mine.slice();
    shared[5] = 2; // a collaborator painted over one of my voxels
    shared[6] = 0; // and erased another
    const written = applyPatchWhereUnchanged(shared, p, 'before')!;
    expect(Array.from(shared.subarray(4, 8))).toEqual([0, 2, 0, 0]);
    expect(Array.from(written.starts)).toEqual([4, 7]);
    expect(Array.from(written.after)).toEqual([0, 0]);
    expect(Array.from(written.before)).toEqual([1, 1]);
  });

  it('redo only fills voxels that are still as undo left them', () => {
    const start = mask();
    const mine = start.slice();
    mine.set([1, 1], 0);
    const p = diffMask(start, mine, SLICE)!;
    const shared = start.slice();
    shared[1] = 3;
    applyPatchWhereUnchanged(shared, p, 'after');
    expect(Array.from(shared.subarray(0, 2))).toEqual([1, 3]);
  });

  it('returns null when everything was changed by others', () => {
    const start = mask();
    const mine = start.slice();
    mine[3] = 1;
    const p = diffMask(start, mine, SLICE)!;
    const shared = start.slice();
    shared[3] = 2;
    expect(applyPatchWhereUnchanged(shared, p, 'before')).toBeNull();
    expect(shared[3]).toBe(2);
  });

  it('writes as many runs as there are, every other voxel of several runs kept by others', () => {
    const start = mask();
    const mine = start.slice();
    mine.fill(1, 0, 7);
    mine.fill(1, 9, 14);
    const p = diffMask(start, mine, SLICE)!;
    expect(Array.from(p.lengths)).toEqual([7, 5]);
    const shared = mine.slice();
    for (const i of [1, 3, 5, 10, 12]) shared[i] = 2;
    const written = applyPatchWhereUnchanged(shared, p, 'before')!;
    expect(Array.from(written.starts)).toEqual([0, 2, 4, 6, 9, 11, 13]);
    expect(Array.from(written.lengths)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(Array.from(written.before)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(Array.from(written.after)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(shared.subarray(0, 14))).toEqual([0, 2, 0, 2, 0, 2, 0, 0, 0, 0, 2, 0, 2, 0]);
  });

  it('returns the whole step when nobody else changed anything', () => {
    const start = mask();
    const mine = start.slice();
    mine.fill(4, 2, 9);
    const p = diffMask(start, mine, SLICE)!;
    const shared = mine.slice();
    expect(applyPatchWhereUnchanged(shared, p, 'before')).toEqual({ starts: p.starts, lengths: p.lengths, before: p.after, after: p.before });
    expect(shared).toEqual(start);
  });
});

describe("restoreWhere with 'Paint over: Empty only'", () => {
  const emptyOnly = strokeRule('empty')!;

  it('puts back voxels of other segments that a stroke painted over, and nothing else', () => {
    const prev = Uint8Array.from([0, 2, 2, 1, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const cur = Uint8Array.from([1, 1, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const patch = diffMask(prev, cur, SLICE)!;
    expect(restoreWhere(cur, patch, emptyOnly)).toBe(2);
    // Painting empty space and erasing segment 3 stay; segment 2 is back.
    expect(Array.from(cur.subarray(0, 6))).toEqual([1, 2, 2, 1, 0, 1]);
  });

  it('reports zero when the stroke only touched empty space', () => {
    const prev = mask(1);
    const cur = mask(1);
    cur[3] = 4;
    expect(restoreWhere(cur, diffMask(prev, cur, SLICE)!, emptyOnly)).toBe(0);
    expect(cur[3]).toBe(4);
  });
});

describe('splitPatch', () => {
  const patch = {
    starts: Uint32Array.from([10, 100]),
    lengths: Uint32Array.from([4, 10]),
    before: Uint8Array.from([0, 0, 0, 0, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]),
    after: Uint8Array.from([1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3]),
  };

  it('leaves a patch that fits alone', () => {
    expect(splitPatch(patch, 1000)).toEqual([patch]);
  });

  it('cuts a large patch into pieces that each fit and together do the same', () => {
    const pieces = splitPatch(patch, 20);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) expect(encodePatch(piece).length).toBeLessThanOrEqual(20);
    for (const side of ['before', 'after'] as const) {
      const whole = new Uint8Array(120).fill(7);
      const parts = new Uint8Array(120).fill(7);
      applyPatch(whole, patch, side);
      for (const piece of pieces) applyPatch(parts, piece, side);
      expect(Array.from(parts)).toEqual(Array.from(whole));
    }
  });

  it('cuts through a single long run', () => {
    const long = { starts: Uint32Array.from([0]), lengths: Uint32Array.from([100]), before: new Uint8Array(100), after: new Uint8Array(100).fill(5) };
    const pieces = splitPatch(long, 40);
    expect(pieces.map((p) => Array.from(p.starts))).toEqual([[0], [28], [56], [84]]);
    expect(pieces.map((p) => p.after.length)).toEqual([28, 28, 28, 16]);
  });
});

describe('patchWithin', () => {
  const runs = (starts: number[], lengths: number[], after: number[], before: number[] = after.map(() => 0)): Patch => ({
    starts: Uint32Array.from(starts),
    lengths: Uint32Array.from(lengths),
    before: Uint8Array.from(before),
    after: Uint8Array.from(after),
  });

  it('keeps only the voxels another patch also covers, with their values', () => {
    const later = runs([5], [10], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    const out = patchWithin(later, [runs([0], [8], new Array(8).fill(1)), runs([12], [1], [1])])!;
    expect(Array.from(out.starts)).toEqual([5, 12]);
    expect(Array.from(out.lengths)).toEqual([3, 1]);
    expect(Array.from(out.after)).toEqual([1, 2, 3, 8]);
    expect(Array.from(out.before)).toEqual([11, 12, 13, 18]);
  });

  it('handles runs out of order and overlapping each other', () => {
    const later = runs([20, 0], [2, 4], [7, 8, 1, 2, 3, 4]);
    const out = patchWithin(later, [runs([21, 2, 1], [5, 1, 2], new Array(8).fill(1))])!;
    expect(Array.from(out.starts)).toEqual([21, 1]);
    expect(Array.from(out.lengths)).toEqual([1, 2]);
    expect(Array.from(out.after)).toEqual([8, 2, 3]);
  });

  it('gives nothing when no voxel is shared', () => {
    expect(patchWithin(runs([0], [4], [1, 1, 1, 1]), [runs([4], [4], [1, 1, 1, 1])])).toBeNull();
    expect(patchWithin(runs([0], [4], [1, 1, 1, 1]), [])).toBeNull();
  });

  it('keeps a patch from the network without before values as one', () => {
    const later: Patch = { starts: Uint32Array.of(0), lengths: Uint32Array.of(4), before: new Uint8Array(0), after: Uint8Array.of(1, 2, 3, 4) };
    const out = patchWithin(later, [runs([2], [4], [1, 1, 1, 1])])!;
    expect(Array.from(out.after)).toEqual([3, 4]);
    expect(out.before.length).toBe(0);
  });
});
