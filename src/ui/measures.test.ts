import { describe, expect, it } from 'vitest';
import type { SegmentStats } from '../mask/ops';
import { EMPTY_MASK, RANGE_HINT_TAIL, anyPainted, eraseAllBlock, measureCopy, rangeTip } from './measures';

const stat = (label: number, voxels: number): SegmentStats => ({ label, voxels, volumeMl: voxels / 1000, mean: 0, sd: 0, min: 0, max: 0, centre: [0, 0, 0] });

describe('the Measurements sheet', () => {
  it('gives image values in HU on a CT', () => {
    expect(measureCopy(true)).toEqual({ mean: 'Mean ± SD (HU)', note: 'Mean, SD, min and max are in HU (CT units) inside each segment.' });
  });

  it('gives them no unit otherwise', () => {
    expect(measureCopy(false)).toEqual({ mean: 'Mean ± SD', note: 'Mean, SD, min and max are the image values inside each segment.' });
  });
});

describe('Erase all in the mask row menu', () => {
  it('is open when the mask has voxels', () => {
    expect(eraseAllBlock({ guest: false, painted: true })).toBeNull();
  });

  it('is closed on an empty mask', () => {
    expect(eraseAllBlock({ guest: false, painted: false })).toBe('empty');
    expect(EMPTY_MASK).toBe('The mask is empty.');
  });

  it('is closed for a guest who views through the host, whatever the mask holds', () => {
    expect(eraseAllBlock({ guest: true, painted: true })).toBe('guest');
    expect(eraseAllBlock({ guest: true, painted: false })).toBe('guest');
  });

  it('counts a mask as painted when any segment has voxels', () => {
    expect(anyPainted({})).toBe(false);
    expect(anyPainted({ 1: stat(1, 0), 2: stat(2, 0) })).toBe(false);
    expect(anyPainted({ 1: stat(1, 0), 4: stat(4, 12) })).toBe(true);
  });
});

describe('the threshold hint', () => {
  it('says how to take the range from a box, with the platform key', () => {
    expect(RANGE_HINT_TAIL).toBe('-drag a box to set the range from it.');
  });

  it('joins the range tip when the strip has no room for it', () => {
    expect(rangeTip(false, 'Ctrl')).toBe('Paints only where the image value is inside the range.');
    expect(rangeTip(true, 'Ctrl')).toBe('Paints only where the image value is inside the range. Ctrl-drag a box to set the range from it.');
    expect(rangeTip(true, '⌘')).toBe('Paints only where the image value is inside the range. ⌘-drag a box to set the range from it.');
  });
});
