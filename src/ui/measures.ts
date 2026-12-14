import type { SegmentStats } from '../mask/ops';

/** The Measurements sheet's mean heading and note: in HU on a CT, with no unit otherwise. */
export function measureCopy(ct: boolean): { mean: string; note: string } {
  return ct
    ? { mean: 'Mean ± SD (HU)', note: 'Mean, SD, min and max are in HU (CT units) inside each segment.' }
    : { mean: 'Mean ± SD', note: 'Mean, SD, min and max are the image values inside each segment.' };
}

export const EMPTY_MASK = 'The mask is empty.';

/** Whether any segment of the mask has voxels, from the measured stats. */
export function anyPainted(stats: Record<number, SegmentStats>): boolean {
  return Object.values(stats).some((x) => x.voxels > 0);
}

/**
 * Why `Erase all…` is not offered, or null when it is: a guest who views through the host
 * holds no mask to erase, and an empty mask has nothing in it.
 */
export function eraseAllBlock({ guest, painted }: { guest: boolean; painted: boolean }): 'guest' | 'empty' | null {
  if (guest) return 'guest';
  return painted ? null : 'empty';
}

const RANGE_TIP = 'Paints only where the image value is inside the range.';
/** Follows the platform's main key: `Ctrl-drag a box…`, or `⌘-drag a box…` on a Mac. */
export const RANGE_HINT_TAIL = '-drag a box to set the range from it.';

/** The tip of the threshold range. Where the strip has no room for the hint, the hint joins it. */
export function rangeTip(withHint: boolean, mod: string): string {
  return withHint ? `${RANGE_TIP} ${mod}${RANGE_HINT_TAIL}` : RANGE_TIP;
}
