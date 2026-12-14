import { describe, expect, it } from 'vitest';
import {
  CT_PRESETS,
  MR_NAMES,
  PRESET_MAX,
  actualSizeFactor,
  boxValues,
  CT_THRESHOLD,
  formatWindow,
  isCt,
  looksLikeCt,
  matchChoice,
  mrWindows,
  nudgeWindow,
  parseWindowPresets,
  percentileRange,
  percentileWindow,
  startThreshold,
  startWindow,
  windowSetFor,
  presetNameError,
  sameWindow,
  sampleValues,
  stepChoice,
  toVoi,
  windowChoices,
  windowFields,
  windowFromFields,
  windowStep,
  withPreset,
} from './window';

const mrSet = { soft: { lower: 60, upper: 700 }, fluid: { lower: 60, upper: 1900 }, dark: { lower: 60, upper: 300 } };
const ct = { auto: { lower: -900, upper: 250 }, range: [-1000, 3000] as [number, number], mr: mrSet };
const mr = { auto: { lower: 12, upper: 840 }, range: [0, 1900] as [number, number], mr: mrSet };

describe('window width and level', () => {
  it('turns width and level into a range', () => {
    expect(toVoi(400, 40)).toEqual({ lower: -160, upper: 240 });
  });
  it('never makes a window narrower than nothing', () => {
    expect(toVoi(0, 10).upper).toBeGreaterThan(toVoi(0, 10).lower);
  });
  it('shows whole numbers with a real minus sign', () => {
    expect(formatWindow({ lower: -1350.2, upper: 150.1 })).toEqual({ w: '1500', l: '−600' });
  });
  it('shows decimals when the window is narrower than 10', () => {
    expect(formatWindow({ lower: 0, upper: 1 })).toEqual({ w: '1', l: '0.5' });
    expect(formatWindow({ lower: 0.125, upper: 0.375 })).toEqual({ w: '0.25', l: '0.25' });
  });
  it('treats windows that read the same as the same', () => {
    expect(sameWindow({ lower: -160.2, upper: 240.1 }, toVoi(400, 40))).toBe(true);
    expect(sameWindow(toVoi(401, 40), toVoi(400, 40))).toBe(false);
    expect(sameWindow({ lower: 0, upper: 1 }, { lower: 0, upper: 0.5 })).toBe(false);
  });
});

describe('the CT presets', () => {
  const by = (name: string) => CT_PRESETS.find((p) => p.name === name);
  it('has the abdominal windows, next to each other', () => {
    expect(by('Abdomen')).toEqual({ name: 'Abdomen', w: 350, l: 50 });
    expect(by('Liver')).toEqual({ name: 'Liver', w: 150, l: 30 });
    const at = ['Abdomen', 'Liver', 'Pancreas', 'Pancreas, narrow'].map((n) => CT_PRESETS.findIndex((p) => p.name === n));
    expect(at[0]).toBeGreaterThanOrEqual(0);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBe(1);
  });
  it('shows the pancreas on the window the pancreas studies publish, and keeps the narrow one beside it', () => {
    // Marin et al., Radiology 2010, doi:10.1148/radiol.10091819: soft-tissue window, width 350 HU, level 40 HU.
    expect(by('Pancreas')).toEqual({ name: 'Pancreas', w: 350, l: 40 });
    // Chosen by this project, not published.
    expect(by('Pancreas, narrow')).toEqual({ name: 'Pancreas, narrow', w: 150, l: 65 });
  });
  it('keeps the windows that were there', () => {
    expect(by('Soft tissue')).toMatchObject({ w: 400, l: 40 });
    expect(by('Lung')).toMatchObject({ w: 1500, l: -600 });
    expect(by('Bone')).toMatchObject({ w: 1800, l: 400 });
    expect(by('Brain')).toMatchObject({ w: 80, l: 40 });
    expect(by('Stroke')).toMatchObject({ w: 40, l: 40 });
    expect(by('Subdural')).toMatchObject({ w: 200, l: 75 });
  });
  it('has no two presets with one name or one window', () => {
    expect(new Set(CT_PRESETS.map((p) => p.name)).size).toBe(CT_PRESETS.length);
    expect(new Set(CT_PRESETS.map((p) => `${p.w}/${p.l}`)).size).toBe(CT_PRESETS.length);
  });
});

describe('the list of windows to choose from', () => {
  it('offers the CT presets, then Auto and Full range, in the CT set', () => {
    const names = windowChoices(ct, [], 'ct').map((c) => c.name);
    expect(names).toEqual([...CT_PRESETS.map((p) => p.name), 'Auto', 'Full range']);
  });
  it('offers windows worked out from the image, and no CT presets, in the MR set', () => {
    expect(windowChoices(mr, [], 'mr').map((c) => c.name)).toEqual(['Auto', 'Full range', 'Mid range', 'Bright fluid', 'Dark detail']);
  });
  it('gives no MR window the name of a CT preset, since the two mean different things', () => {
    const ctNames = new Set(CT_PRESETS.map((p) => p.name.toLowerCase()));
    expect(MR_NAMES.filter((n) => ctNames.has(n.toLowerCase()))).toEqual([]);
    expect(MR_NAMES).toEqual(['Mid range', 'Bright fluid', 'Dark detail']);
  });
  it('takes the MR windows from the image', () => {
    const list = windowChoices(mr, [], 'mr');
    expect(list.map((c) => c.voi)).toEqual([{ lower: 12, upper: 840 }, { lower: 0, upper: 1900 }, mrSet.soft, mrSet.fluid, mrSet.dark]);
  });
  it('puts saved presets after the built-in ones in both sets', () => {
    const custom = [{ name: 'Site lung', w: 1600, l: -550 }];
    expect(windowChoices(ct, custom, 'ct').map((c) => c.name)).toEqual([...CT_PRESETS.map((p) => p.name), 'Site lung', 'Auto', 'Full range']);
    expect(windowChoices(mr, custom, 'mr').map((c) => `${c.kind}:${c.name}`)).toEqual([
      'auto:Auto',
      'full:Full range',
      'builtin:Mid range',
      'builtin:Bright fluid',
      'builtin:Dark detail',
      'custom:Site lung',
    ]);
  });
  it('names the window in use, or none', () => {
    const list = windowChoices(ct, [], 'ct');
    expect(matchChoice(list, toVoi(1500, -600))?.name).toBe('Lung');
    expect(matchChoice(list, toVoi(350, 40))?.name).toBe('Pancreas');
    expect(matchChoice(list, toVoi(150, 65))?.name).toBe('Pancreas, narrow');
    expect(matchChoice(list, toVoi(1501, -600))).toBeNull();
    expect(matchChoice(windowChoices(mr, [], 'mr'), { lower: 60, upper: 1900 })?.name).toBe('Bright fluid');
  });
});

describe('stepping through presets', () => {
  const list = windowChoices(ct, [{ name: 'Mine', w: 900, l: 100 }], 'ct');
  it('goes to the next and the previous one', () => {
    expect(stepChoice(list, toVoi(400, 40), 1)?.name).toBe('Abdomen');
    expect(stepChoice(list, toVoi(350, 50), -1)?.name).toBe('Soft tissue');
    expect(stepChoice(list, toVoi(200, 75), 1)?.name).toBe('Mine');
  });
  it('passes through both pancreas windows between Liver and Lung', () => {
    expect(stepChoice(list, toVoi(150, 30), 1)?.name).toBe('Pancreas');
    expect(stepChoice(list, toVoi(350, 40), 1)?.name).toBe('Pancreas, narrow');
    expect(stepChoice(list, toVoi(150, 65), 1)?.name).toBe('Lung');
    expect(stepChoice(list, toVoi(1500, -600), -1)?.name).toBe('Pancreas, narrow');
    expect(stepChoice(list, toVoi(150, 65), -1)?.name).toBe('Pancreas');
    expect(stepChoice(list, toVoi(350, 40), -1)?.name).toBe('Liver');
  });
  it('wraps at both ends', () => {
    expect(stepChoice(list, { lower: -1000, upper: 3000 }, 1)?.name).toBe('Soft tissue');
    expect(stepChoice(list, toVoi(400, 40), -1)?.name).toBe('Full range');
  });
  it('starts at the first, or the last going back, from a window that is no preset', () => {
    expect(stepChoice(list, toVoi(123, 45), 1)?.name).toBe('Soft tissue');
    expect(stepChoice(list, toVoi(123, 45), -1)?.name).toBe('Full range');
  });
  it('works in the MR set, saved presets included', () => {
    const mrList = windowChoices(mr, [{ name: 'Mine', w: 900, l: 100 }], 'mr');
    expect(stepChoice(mrList, mrSet.dark, 1)?.name).toBe('Mine');
    expect(stepChoice(mrList, toVoi(900, 100), 1)?.name).toBe('Auto');
  });
  it('skips a choice that would show the same window', () => {
    const same = { lower: 0, upper: 100 };
    const flat = windowChoices({ auto: same, range: [0, 100], mr: { soft: same, fluid: same, dark: same } }, [{ name: 'Mine', w: 50, l: 25 }], 'mr');
    expect(stepChoice(flat, same, 1)?.name).toBe('Mine');
  });
  it('gives nothing when there is nothing else to show', () => {
    const same = { lower: 0, upper: 100 };
    const one = windowChoices({ auto: same, range: [0, 100], mr: { soft: same, fluid: same, dark: same } }, [], 'mr');
    expect(stepChoice(one, same, 1)).toBeNull();
  });
});

describe('window from the values in a region', () => {
  it('spans the 1st to the 99th percentile', () => {
    const values = Array.from({ length: 1001 }, (_, i) => i);
    expect(percentileWindow(values)).toEqual({ lower: 10, upper: 990 });
  });
  it('is not thrown by a few extreme values', () => {
    const values = [...Array.from({ length: 998 }, (_, i) => 100 + (i % 50)), -32768, 32767];
    const voi = percentileWindow(values)!;
    expect(voi.lower).toBeGreaterThanOrEqual(100);
    expect(voi.upper).toBeLessThanOrEqual(149);
  });
  it('does not depend on the order of the values', () => {
    expect(percentileWindow([5, 1, 4, 2, 3])).toEqual(percentileWindow([1, 2, 3, 4, 5]));
  });
  it('ignores values that are not numbers', () => {
    expect(percentileWindow([NaN, 10, Infinity, 20, -Infinity])).toEqual({ lower: 10, upper: 20 });
  });
  it('gives a window one wide for a flat region', () => {
    expect(percentileWindow([7, 7, 7])).toEqual({ lower: 7, upper: 8 });
  });
  it('gives nothing for no values', () => {
    expect(percentileWindow([])).toBeNull();
    expect(percentileWindow([NaN])).toBeNull();
  });
  it('leaves the values as they were', () => {
    const values = new Int16Array([3, 1, 2]);
    percentileWindow(values);
    expect(Array.from(values)).toEqual([3, 1, 2]);
  });
});

describe('windows worked out from an image with no unit', () => {
  // Half air at 0 to 9, then tissue spread evenly from 100 to 1099 with ten very bright voxels of fluid.
  const air = Array.from({ length: 1000 }, (_, i) => i % 10);
  const tissue = Array.from({ length: 1000 }, (_, i) => 100 + i);
  const fluid = Array.from({ length: 10 }, () => 4000);
  const w = mrWindows([...tissue, ...air, ...fluid]);

  it('leaves the background out, so every window starts in the tissue', () => {
    expect(w.soft.lower).toBeGreaterThanOrEqual(100);
    expect(w.soft.lower).toBeLessThan(140);
    expect(w.fluid.lower).toBe(w.soft.lower);
    expect(w.dark.lower).toBe(w.soft.lower);
  });
  it('soft tissue ends at the 90th percentile of the tissue, clipping the brightest', () => {
    expect(w.soft.upper).toBeGreaterThan(980);
    expect(w.soft.upper).toBeLessThan(1030);
  });
  it('bright fluid keeps the top of the range', () => {
    expect(w.fluid.upper).toBe(4000);
  });
  it('dark detail ends at the median of the tissue', () => {
    expect(w.dark.upper).toBeGreaterThan(580);
    expect(w.dark.upper).toBeLessThan(630);
  });
  it('orders them: dark detail is narrowest, bright fluid widest', () => {
    expect(w.dark.upper).toBeLessThan(w.soft.upper);
    expect(w.soft.upper).toBeLessThan(w.fluid.upper);
  });
  it('is the same on the same image scaled and shifted', () => {
    const scaled = mrWindows([...tissue, ...air, ...fluid].map((v) => v * 0.001 + 5));
    expect(scaled.soft.lower).toBeCloseTo(w.soft.lower * 0.001 + 5);
    expect(scaled.soft.upper).toBeCloseTo(w.soft.upper * 0.001 + 5);
    expect(scaled.dark.upper).toBeCloseTo(w.dark.upper * 0.001 + 5);
  });
  it('gives usable windows for a flat or empty image', () => {
    for (const v of [mrWindows([]), mrWindows([5, 5, 5]), mrWindows([NaN])]) {
      for (const voi of [v.soft, v.fluid, v.dark]) expect(voi.upper).toBeGreaterThan(voi.lower);
    }
  });
  it('samples a large image evenly', () => {
    const data = Float32Array.from({ length: 1000 }, (_, i) => i);
    expect(Array.from(sampleValues(data, 4))).toEqual([0, 250, 500, 750]);
    expect(sampleValues(data, 5000).length).toBe(1000);
  });
});

describe('the values under a box drawn on a slice view', () => {
  // 4 × 3 × 2 voxels, 2 mm apart in the plane; the value is 100·k + 10·j + i.
  const dims: [number, number, number] = [4, 3, 2];
  const data = new Int16Array(24);
  for (let k = 0; k < 2; k++) for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) data[i + 4 * (j + 3 * k)] = 100 * k + 10 * j + i;
  const image = { dims, spacing: [2, 2, 5] as [number, number, number], origin: [0, 0, 0] as [number, number, number], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], data };
  // An axial view of slice k = 1, one screen pixel per mm, with the first voxel's centre at pixel (10, 10).
  const frame = { origin: [-10, -10, 5], right: [1, 0, 0], down: [0, 1, 0] };
  const sorted = (v: ArrayLike<number>) => Array.from(v).sort((a, b) => a - b);
  const unique = (v: ArrayLike<number>) => [...new Set(sorted(v))];

  it('reads the voxels of the slice on screen inside the box', () => {
    // Pixels 12 to 14, across and down, lie over voxels 1 and 2 of each axis.
    const values = boxValues(image, frame, [12, 12], [14, 14]);
    expect(unique(values)).toEqual([111, 112, 121, 122]);
  });
  it('takes the corners in any order', () => {
    expect(sorted(boxValues(image, frame, [14, 14], [12, 12]))).toEqual(sorted(boxValues(image, frame, [12, 12], [14, 14])));
  });
  it('leaves out the part of the box that is off the image', () => {
    const values = boxValues(image, frame, [-50, -50], [10, 10]);
    expect(unique(values)).toEqual([100]);
    expect(boxValues(image, frame, [-50, -50], [-20, -20]).length).toBe(0);
  });
  it('samples a large box rather than reading every pixel', () => {
    // Zoomed far in: 100 screen pixels per mm.
    const near = { origin: [-1, -1, 5], right: [0.01, 0, 0], down: [0, 0.01, 0] };
    const values = boxValues(image, near, [0, 0], [2000, 2000], 400);
    expect(values.length).toBeLessThanOrEqual(400);
    expect(unique(values).length).toBeGreaterThan(1);
  });
  it('does not change the image', () => {
    const before = Array.from(data);
    boxValues(image, frame, [0, 0], [40, 40]);
    expect(Array.from(data)).toEqual(before);
  });
});

describe('saved presets', () => {
  it('keeps well-formed presets', () => {
    expect(parseWindowPresets([{ name: 'Site lung', w: 1600, l: -550 }])).toEqual([{ name: 'Site lung', w: 1600, l: -550 }]);
  });
  it('drops anything that is not a preset', () => {
    expect(parseWindowPresets('nope')).toEqual([]);
    expect(parseWindowPresets([null, 3, { name: '', w: 1, l: 1 }, { name: 'A', w: 0, l: 1 }, { name: 'B', w: 'x', l: 1 }, { name: 'C', w: 5, l: NaN }])).toEqual([]);
  });
  it('trims names, cuts them to 24 characters and keeps the first of two with one name', () => {
    const out = parseWindowPresets([
      { name: '  Long name that goes on and on and on  ', w: 10, l: 5 },
      { name: 'Mine', w: 10, l: 5 },
      { name: 'mine', w: 20, l: 5 },
    ]);
    expect(out.map((p) => p.name)).toEqual(['Long name that goes on a', 'Mine']);
  });
  it('keeps no more than the cap', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `P${i}`, w: 10, l: i }));
    expect(parseWindowPresets(many)).toHaveLength(PRESET_MAX);
  });
});

describe('naming a new preset', () => {
  const custom = [{ name: 'Mine', w: 10, l: 5 }];
  it('accepts a new name', () => {
    expect(presetNameError('Site lung', custom)).toBe('');
  });
  it('asks for a name', () => {
    expect(presetNameError('   ', custom)).toBe('Give the preset a name.');
  });
  it('refuses a name that is taken, whatever its case', () => {
    expect(presetNameError('lung', custom)).toBe('There is already a preset called Lung. Choose another name.');
    expect(presetNameError('MINE', custom)).toBe('There is already a preset called Mine. Choose another name.');
    expect(presetNameError('auto', [])).toBe('There is already a preset called Auto. Choose another name.');
    expect(presetNameError('bright fluid', [])).toBe('There is already a preset called Bright fluid. Choose another name.');
  });
  it('says when the list is full', () => {
    const full = Array.from({ length: PRESET_MAX }, (_, i) => ({ name: `P${i}`, w: 10, l: i }));
    expect(presetNameError('One more', full)).toBe(`You can keep ${PRESET_MAX} presets. Remove one to save another.`);
  });
});

describe('saving the window on screen', () => {
  it('adds it after the others as whole numbers', () => {
    const out = withPreset([{ name: 'Mine', w: 10, l: 5 }], ' Site lung ', { lower: -1350.4, upper: 250.2 });
    expect(out).toEqual([
      { name: 'Mine', w: 10, l: 5 },
      { name: 'Site lung', w: 1601, l: -550 },
    ]);
  });
  it('keeps decimals for a narrow window', () => {
    expect(withPreset([], 'Fine', { lower: 0.125, upper: 0.375 })).toEqual([{ name: 'Fine', w: 0.25, l: 0.25 }]);
  });
});

describe('nudging the window', () => {
  it('moves the level by a share of the width and keeps the width', () => {
    const up = nudgeWindow(toVoi(400, 40), 0, 0.1);
    expect(up.lower).toBeCloseTo(-120);
    expect(up.upper).toBeCloseTo(280);
  });
  it('multiplies the width about the same level', () => {
    const wide = nudgeWindow(toVoi(400, 40), Math.log(2), 0);
    expect(wide.lower).toBeCloseTo(-360);
    expect(wide.upper).toBeCloseTo(440);
  });
  it('comes back with the opposite nudge', () => {
    const back = nudgeWindow(nudgeWindow(toVoi(400, 40), 0.3, 0), -0.3, 0);
    expect(back.lower).toBeCloseTo(-160);
    expect(back.upper).toBeCloseTo(240);
  });
  it('never closes the window', () => {
    const v = nudgeWindow(toVoi(400, 40), -50, 0);
    expect(v.upper).toBeGreaterThanOrEqual(v.lower);
    expect((v.upper + v.lower) / 2).toBeCloseTo(40);
  });
  it('feels the same on an image with a tiny range', () => {
    const v = nudgeWindow({ lower: 0, upper: 1 }, 0, 0.1);
    expect(v.lower).toBeCloseTo(0.1);
    expect(v.upper).toBeCloseTo(1.1);
  });
});

describe('actual size', () => {
  it('magnifies until one voxel is one screen pixel', () => {
    expect(actualSizeFactor(2, [1, 1])).toBe(2);
    expect(actualSizeFactor(0.25, [0.5, 0.5])).toBe(0.5);
  });
  it('goes by the smaller voxel side', () => {
    expect(actualSizeFactor(1, [0.5, 3])).toBe(2);
  });
  it('changes nothing when the view is not known', () => {
    expect(actualSizeFactor(0, [1, 1])).toBe(1);
  });
});

describe('typing a window', () => {
  it('steps in whole numbers on images whose values are whole numbers apart', () => {
    expect(windowStep([-1024, 3071])).toBe(1);
    expect(windowStep([0, 255])).toBe(1);
    expect(windowStep([0, 150])).toBe(1);
  });

  it('steps finer on an image with a narrow range, such as one scaled 0 to 1', () => {
    expect(windowStep([0, 1])).toBe(0.01);
    expect(windowStep([0, 4.5])).toBe(0.01);
    expect(windowStep([-0.02, 0.02])).toBe(0.0001);
    expect(windowStep([0, 50])).toBe(0.1);
  });

  it('falls back to 1 when the range says nothing', () => {
    expect(windowStep([0, 0])).toBe(1);
    expect(windowStep([NaN, 1])).toBe(1);
    expect(windowStep([0, Infinity])).toBe(1);
  });

  it('shows width and level to the step, without stray digits', () => {
    const step = windowStep([0, 1]);
    expect(windowFields({ lower: 0.2, upper: 0.7 }, step)).toEqual({ w: 0.5, l: 0.45 });
    expect(windowFields({ lower: 0.1, upper: 0.30000000000000004 }, step)).toEqual({ w: 0.2, l: 0.2 });
    expect(windowFields({ lower: -160, upper: 240.4 }, 1)).toEqual({ w: 400, l: 40 });
  });

  it('sets a width under 1 on a 0 to 1 image', () => {
    const step = windowStep([0, 1]);
    const voi = windowFromFields(0.05, 0.5, step);
    expect(voi.lower).toBeCloseTo(0.475, 10);
    expect(voi.upper).toBeCloseTo(0.525, 10);
    expect(windowFields(voi, step)).toEqual({ w: 0.05, l: 0.5 });
  });

  it('never makes a window narrower than one step', () => {
    expect(windowFromFields(0, 0.5, 0.01)).toEqual({ lower: 0.495, upper: 0.505 });
    expect(windowFromFields(-3, 40, 1)).toEqual({ lower: 39.5, upper: 40.5 });
    expect(windowFromFields(0.2, 40, 1)).toEqual({ lower: 39.5, upper: 40.5 });
  });
});

describe('an 8-bit picture of someone else\'s view', () => {
  const source = { auto: { lower: 0, upper: 255 }, range: [0, 255] as [number, number], mr: { soft: { lower: 0, upper: 255 }, fluid: { lower: 0, upper: 255 }, dark: { lower: 0, upper: 255 } } };
  it('offers the whole grey scale and nothing in Hounsfield units', () => {
    const choices = windowChoices(source, [{ name: 'Mine', w: 400, l: 40 }], 'grey');
    expect(choices).toEqual([{ name: 'Full range', voi: { lower: 0, upper: 255 }, kind: 'full' }]);
  });
  it('is the set for such an image whatever list was asked for', () => {
    expect(windowSetFor({ ct: false, grey: true }, 'ct')).toBe('grey');
    expect(windowSetFor({ ct: true }, null)).toBe('ct');
    expect(windowSetFor({ ct: false }, null)).toBe('mr');
    expect(windowSetFor({ ct: false }, 'ct')).toBe('ct');
  });
});

describe('a threshold range from the values under a box', () => {
  it('spans the 5th to the 95th percentile', () => {
    const values = Array.from({ length: 101 }, (_, i) => i * 2);
    expect(percentileRange(values)).toEqual([10, 190]);
  });
  it('does not depend on the order of the values', () => {
    const values = Array.from({ length: 40 }, (_, i) => (i * 17) % 40);
    expect(percentileRange(values)).toEqual(percentileRange(Array.from({ length: 40 }, (_, i) => i)));
  });
  it('is not thrown by a few extreme values', () => {
    const values = [...Array.from({ length: 98 }, (_, i) => 30 + (i % 20)), -1024, 3000];
    const [lo, hi] = percentileRange(values)!;
    expect(lo).toBeGreaterThanOrEqual(30);
    expect(hi).toBeLessThanOrEqual(49);
  });
  it('gives nothing for fewer than 20 values', () => {
    expect(percentileRange(Array.from({ length: 19 }, (_, i) => i))).toBeNull();
    expect(percentileRange([])).toBeNull();
    expect(percentileRange(Array.from({ length: 20 }, (_, i) => i))).not.toBeNull();
  });
  it('counts only values that are numbers', () => {
    expect(percentileRange([...Array.from({ length: 19 }, (_, i) => i), NaN, Infinity])).toBeNull();
  });
  it('keeps a range for a flat region, lowest first', () => {
    const [lo, hi] = percentileRange(new Array<number>(30).fill(40))!;
    expect(lo).toBe(40);
    expect(hi).toBeGreaterThanOrEqual(lo);
  });
  it('leaves the values as they were', () => {
    const values = Int16Array.from({ length: 25 }, (_, i) => 25 - i);
    percentileRange(values);
    expect(Array.from(values)).toEqual(Array.from({ length: 25 }, (_, i) => 25 - i));
  });
});

describe('telling a CT from its values', () => {
  it('is CT when air and dense tissue are both there', () => {
    expect(looksLikeCt([-1024, 1500])).toBe(true);
    expect(looksLikeCt([-500, 301])).toBe(true);
  });
  it('is not CT for values with no air or nothing dense', () => {
    expect(looksLikeCt([0, 4000])).toBe(false);
    expect(looksLikeCt([-1024, 300])).toBe(false);
    expect(looksLikeCt([-499, 2000])).toBe(false);
  });
  it('follows the list the user chose over the guess', () => {
    expect(isCt({ ct: false }, 'ct')).toBe(true);
    expect(isCt({ ct: true }, 'mr')).toBe(false);
    expect(isCt({ ct: true }, null)).toBe(true);
    expect(isCt({ ct: false }, null)).toBe(false);
    expect(isCt({ ct: true, grey: true }, 'ct')).toBe(false);
  });
});

describe('the threshold range an image opens with', () => {
  const ctImage = { ct: true, range: [-1024, 3071] as [number, number], auto: { lower: -900, upper: 300 } };
  const mrImage = { ct: false, range: [0, 1900] as [number, number], auto: { lower: 12, upper: 840 } };

  it('is -20 to 250 HU on a CT', () => {
    expect(CT_THRESHOLD).toEqual([-20, 250]);
    expect(startThreshold(ctImage, null)).toEqual([-20, 250]);
  });
  it('keeps -20 to 250 inside the values of the image', () => {
    expect(startThreshold({ ...ctImage, range: [0, 200] }, null)).toEqual([0, 200]);
  });
  it('keeps the last range when the last image and this one are both CT', () => {
    expect(startThreshold(ctImage, { ct: true, threshold: [30, 180] })).toEqual([30, 180]);
  });
  it('clamps a kept range to the values of the new image', () => {
    expect(startThreshold({ ...ctImage, range: [-1000, 150] }, { ct: true, threshold: [-1100, 180] })).toEqual([-1000, 150]);
    expect(startThreshold({ ...ctImage, range: [-1000, 150] }, { ct: true, threshold: [400, 600] })).toEqual([150, 150]);
  });
  it('does not keep a range from an image that was not CT', () => {
    expect(startThreshold(ctImage, { ct: false, threshold: [500, 900] })).toEqual([-20, 250]);
  });
  it('does not carry a CT range onto an image that is not CT', () => {
    expect(startThreshold(mrImage, { ct: true, threshold: [30, 180] })).toEqual([426, 1900]);
  });
  it('starts other images at the middle of their auto window up to their top value', () => {
    expect(startThreshold(mrImage, null)).toEqual([426, 1900]);
    expect(startThreshold({ ...mrImage, range: [0, 1899.6] }, null)).toEqual([426, 1900]);
  });
  it('follows the modality it is given, not a guess of its own', () => {
    expect(startThreshold({ ...mrImage, ct: true }, null)).toEqual([0, 250]);
    expect(startThreshold({ ...ctImage, ct: false }, { ct: true, threshold: [30, 180] })).toEqual([-300, 3071]);
  });
});

describe('the window an image opens with', () => {
  const auto = { lower: 12, upper: 840 };
  it('is soft tissue, -160 to 240, on a CT', () => {
    expect(startWindow({ ct: true, auto }, null)).toEqual({ lower: -160, upper: 240 });
  });
  it('keeps the last window when the last image and this one are both CT', () => {
    const narrow = toVoi(150, 65);
    expect(startWindow({ ct: true, auto }, { ct: true, voi: narrow })).toEqual(narrow);
  });
  it('does not keep a window across a change of modality', () => {
    expect(startWindow({ ct: true, auto }, { ct: false, voi: auto })).toEqual({ lower: -160, upper: 240 });
    expect(startWindow({ ct: false, auto }, { ct: true, voi: toVoi(150, 65) })).toEqual(auto);
  });
  it('is the auto window on other images', () => {
    expect(startWindow({ ct: false, auto }, null)).toEqual(auto);
  });
});
