import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SegmentInfo } from '../collab/protocol';
import { get, set } from '../state/store';
import { addMenu, closeAddMenu, newSegment, rowTip, useAddMenu } from './addMenu';

const seg = (index: number, name: string): SegmentInfo => ({ index, name, color: '#fff', visible: true, locked: false });

describe('the add menu with the pancreas set', () => {
  it('offers the lesion types in order, then a new segment, when rows 1 to 4 are listed', () => {
    const menu = addMenu([1, 2, 3, 4]);
    expect(menu.base).toEqual([]);
    expect(menu.lesions.map((x) => x.name)).toEqual(['PanNET', 'IPMN', 'MCN', 'SCN', 'SPN', 'Other cyst', 'Other lesion']);
    expect(menu.lesions.map((x) => x.value)).toEqual([5, 6, 7, 8, 9, 10, 11]);
    expect(menu.fresh).toMatchObject({ name: 'New segment', value: 12, label: 'New segment' });
  });

  it('puts the missing rows among 1 to 4 first', () => {
    const menu = addMenu([2, 3, 5]);
    expect(menu.base.map((x) => [x.value, x.name])).toEqual([
      [1, 'PDAC'],
      [4, 'Duct'],
    ]);
    expect(menu.lesions.map((x) => x.value)).toEqual([6, 7, 8, 9, 10, 11]);
  });

  it('names each item with its full term for a screen reader, and keeps the definition as its tip', () => {
    const [pannet] = addMenu([1, 2, 3, 4]).lesions;
    expect(pannet.label).toBe('PanNET, Pancreatic neuroendocrine tumour');
    expect(pannet.tip).toBe('Pancreatic neuroendocrine tumour');
    const [pdac] = addMenu([2, 3, 4]).base;
    expect(pdac.label).toBe('PDAC, Pancreatic ductal adenocarcinoma');
  });

  it('has no lesion types left once all are listed', () => {
    expect(addMenu([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]).lesions).toEqual([]);
  });

  it('gives a new segment a value whose colour is not one of rows 1 to 4', () => {
    // 13 to 16 repeat the colours of 1 to 4; 12 is taken, so the next is 17.
    expect(addMenu([1, 2, 3, 4, 12]).fresh?.value).toBe(17);
  });
});

describe('the row tip', () => {
  it('is the definition for a row named as the set names it', () => {
    expect(rowTip(seg(3, 'Parenchyma'), true)).toBe('The gland without duct and lesions. Not fat, SMV, splenic vein or bile duct');
    expect(rowTip(seg(4, 'Duct'), true)).toMatch(/^Main pancreatic duct lumen/);
  });

  it('is the name for a row the file or the annotator named otherwise', () => {
    expect(rowTip(seg(5, 'Liver'), true)).toBe('Liver');
    expect(rowTip(seg(14, 'Segment 14'), true)).toBe('Segment 14');
  });

  it('is the name when the set does not apply', () => {
    expect(rowTip(seg(2, 'Pancreas'), false)).toBe('Pancreas');
  });
});

describe('the new segment action', () => {
  beforeEach(() => {
    closeAddMenu();
    set({ pancreasSet: false, panelOpen: false });
  });

  it('adds a segment straight away when the set does not apply', () => {
    const add = vi.fn();
    newSegment(add);
    expect(add).toHaveBeenCalledOnce();
    expect(useAddMenu.getState().open).toBe(false);
  });

  it('opens the add menu, and the panel it sits in, with the pancreas set', () => {
    set({ pancreasSet: true });
    const add = vi.fn();
    newSegment(add);
    expect(add).not.toHaveBeenCalled();
    expect(useAddMenu.getState().open).toBe(true);
    expect(get().panelOpen).toBe(true);
  });
});
