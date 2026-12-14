import { describe, expect, it } from 'vitest';
import { activeFor, addable, fitsLabelSet, labelFor, needsParenchyma, PANCREAS_LABELS, segmentsFor } from './labelset';

describe('PANCREAS_LABELS', () => {
  it('numbers the pancreas and its lesions 1 to 11, with the names and tips of the spec', () => {
    expect(PANCREAS_LABELS.map((l) => [l.value, l.name, l.tip])).toEqual([
      [1, 'PDAC', 'Pancreatic ductal adenocarcinoma'],
      [2, 'Pancreas', 'The whole gland outside the lesions'],
      [3, 'Parenchyma', 'The gland without duct and lesions. Not fat, SMV, splenic vein or bile duct'],
      [4, 'Duct', 'Main pancreatic duct lumen (Wirsung, Santorini if seen). Not the common bile duct or splenic vein'],
      [5, 'PanNET', 'Pancreatic neuroendocrine tumour'],
      [6, 'IPMN', 'Intraductal papillary mucinous neoplasm'],
      [7, 'MCN', 'Mucinous cystic neoplasm'],
      [8, 'SCN', 'Serous cystic neoplasm'],
      [9, 'SPN', 'Solid pseudopapillary neoplasm'],
      [10, 'Other cyst', 'Pseudocyst, simple or retention cyst'],
      [11, 'Other lesion', 'Metastasis, lymphoma, other'],
    ]);
  });

  it('marks 5 to 11 as lesion types and 1 to 4 as the rows always listed', () => {
    expect(PANCREAS_LABELS.filter((l) => l.lesion).map((l) => l.value)).toEqual([5, 6, 7, 8, 9, 10, 11]);
  });
});

describe('labelFor', () => {
  it('finds a value of the set and nothing outside it', () => {
    expect(labelFor(4)?.name).toBe('Duct');
    expect(labelFor(0)).toBeUndefined();
    expect(labelFor(12)).toBeUndefined();
  });
});

describe('segmentsFor', () => {
  it('always lists rows 1 to 4, even for an empty mask', () => {
    expect(segmentsFor([])).toEqual([
      { index: 1, name: 'PDAC' },
      { index: 2, name: 'Pancreas' },
      { index: 3, name: 'Parenchyma' },
      { index: 4, name: 'Duct' },
    ]);
  });

  it('lists a lesion type only when its value is in the mask', () => {
    expect(segmentsFor([1, 2, 6]).map((s) => s.index)).toEqual([1, 2, 3, 4, 6]);
    expect(segmentsFor([1, 2, 6])[4]).toEqual({ index: 6, name: 'IPMN' });
  });

  it('keeps a name from the file over the set name', () => {
    const rows = segmentsFor([1, 2], { 1: 'Tumour', 2: 'Gland' });
    expect(rows.slice(0, 2)).toEqual([
      { index: 1, name: 'Tumour' },
      { index: 2, name: 'Gland' },
    ]);
  });

  it('uses the set name over the default name the app writes', () => {
    expect(segmentsFor([1, 2], { 1: 'Segment 1', 2: '  ' }).slice(0, 2)).toEqual([
      { index: 1, name: 'PDAC' },
      { index: 2, name: 'Pancreas' },
    ]);
  });

  it('names a value outside the set from the file, or as Segment N', () => {
    expect(segmentsFor([2, 12, 17], { 17: 'Cyst wall' }).slice(4)).toEqual([
      { index: 12, name: 'Segment 12' },
      { index: 17, name: 'Cyst wall' },
    ]);
  });

  it('lists each value once, in value order', () => {
    expect(segmentsFor([9, 3, 2, 3]).map((s) => s.index)).toEqual([1, 2, 3, 4, 9]);
  });
});

describe('fitsLabelSet', () => {
  it('passes a PANTHER mask of 1 and 2 without names', () => {
    expect(fitsLabelSet([1, 2])).toBe(true);
    expect(fitsLabelSet([2])).toBe(true);
    expect(fitsLabelSet([])).toBe(true);
  });

  it('passes a mask whose other values all have names in the file', () => {
    expect(fitsLabelSet([1, 3, 4, 17], { 3: 'Parenchyma', 4: 'Duct', 17: 'Cyst wall' })).toBe(true);
  });

  it('does not count the default name the app writes, Segment N, as a name', () => {
    // A label numbered another way, saved once by the app with the files names.
    const saved = { 2: 'Segment 2', 3: 'Segment 3', 4: 'Segment 4', 5: 'Segment 5', 6: 'Segment 6' };
    expect(fitsLabelSet([2, 3, 4, 5, 6], saved)).toBe(false);
    expect(fitsLabelSet([2, 3, 4, 5], { 2: 'Segment 2', 3: 'Segment 3', 4: 'Segment 4', 5: 'Segment 5' })).toBe(false);
    expect(fitsLabelSet([1, 2, 7], { 1: 'Segment 1', 2: 'Segment 2', 7: 'Segment 7' })).toBe(false);
    // Another value's default name is still a name the file gives.
    expect(fitsLabelSet([3], { 3: 'Segment 7' })).toBe(true);
  });

  it('passes a New segment the app saved under the set, from 12 up, by the name it gave it', () => {
    expect(fitsLabelSet([1, 3, 4, 12], { 1: 'PDAC', 2: 'Pancreas', 3: 'Parenchyma', 4: 'Duct', 12: 'Segment 12' })).toBe(true);
    expect(fitsLabelSet([2, 17], { 17: 'Segment 17' })).toBe(true);
    // Only that name: an unnamed value is still unknown, and so is a value the set gives a meaning to.
    expect(fitsLabelSet([2, 12])).toBe(false);
    expect(fitsLabelSet([2, 11], { 11: 'Segment 11' })).toBe(false);
  });

  it('passes a PANTHER mask saved by the app with the files names', () => {
    expect(fitsLabelSet([1, 2], { 1: 'Segment 1', 2: 'Segment 2' })).toBe(true);
  });

  it('fails a mask with an unnamed value other than 1 or 2', () => {
    expect(fitsLabelSet([2, 3, 4, 5, 6])).toBe(false);
    expect(fitsLabelSet([1, 2, 3], { 1: 'PDAC', 2: 'Pancreas' })).toBe(false);
  });

  it('does not count a blank name as a name', () => {
    expect(fitsLabelSet([3], { 3: '   ' })).toBe(false);
  });
});

describe('activeFor', () => {
  it('starts on Duct when Parenchyma has voxels', () => {
    expect(activeFor([1, 3])).toBe(4);
  });

  it('starts on Pancreas otherwise, also for an empty mask', () => {
    expect(activeFor([1, 2])).toBe(2);
    expect(activeFor([])).toBe(2);
  });
});

describe('needsParenchyma', () => {
  it('moves a mask of Pancreas, with or without PDAC', () => {
    expect(needsParenchyma([1, 2])).toBe(true);
    expect(needsParenchyma([2])).toBe(true);
  });

  it('leaves a mask without Pancreas', () => {
    expect(needsParenchyma([])).toBe(false);
    expect(needsParenchyma([1])).toBe(false);
  });

  it('moves a mask of Pancreas that also holds lesion types or New segments', () => {
    expect(needsParenchyma([1, 2, 5])).toBe(true);
    expect(needsParenchyma([1, 2, 6])).toBe(true);
    expect(needsParenchyma([1, 2, 12])).toBe(true);
    expect(needsParenchyma([2, 12])).toBe(true);
    expect(needsParenchyma([2, 5, 6, 7, 8, 9, 10, 11, 40])).toBe(true);
  });

  it('leaves a mask that already has Parenchyma or Duct', () => {
    expect(needsParenchyma([2, 3])).toBe(false);
    expect(needsParenchyma([1, 2, 3])).toBe(false);
    expect(needsParenchyma([1, 2, 4])).toBe(false);
    expect(needsParenchyma([1, 2, 4, 6])).toBe(false);
  });
});

describe('addable', () => {
  it('offers the missing rows among 1 to 4, then the lesion types not yet listed', () => {
    const a = addable([1, 2, 4, 6, 10]);
    expect(a.base.map((l) => l.value)).toEqual([3]);
    expect(a.lesions.map((l) => l.value)).toEqual([5, 7, 8, 9, 11]);
  });

  it('offers no base rows when 1 to 4 are listed', () => {
    expect(addable([1, 2, 3, 4]).base).toEqual([]);
  });

  it('gives a new segment 12 when it is free', () => {
    expect(addable([1, 2, 3, 4]).next).toBe(12);
  });

  it('gives a new segment the lowest free value from 12 that does not repeat the colours of 1 to 4', () => {
    expect(addable([1, 2, 3, 4, 12]).next).toBe(17);
    expect(addable([1, 2, 3, 4, 12, 17, 18, 19, 20, 21, 22, 23, 24]).next).toBe(29);
  });

  it('gives no new segment when every allowed value is taken', () => {
    const taken: number[] = [];
    for (let v = 1; v <= 255; v++) taken.push(v);
    expect(addable(taken).next).toBeNull();
  });

  it('never offers a value above 255', () => {
    const taken: number[] = [];
    for (let v = 1; v <= 252; v++) taken.push(v);
    // 253 is (253-1)%12 = 0, so it repeats PDAC's colour; 254 and 255 too.
    expect(addable(taken).next).toBeNull();
  });
});
