import { describe, expect, it } from 'vitest';
import { canZip, caseMessage, caseRowName, caseRowTitle, countParts, splitId } from './caseText';

describe('what the case details say when there is nothing to show', () => {
  it('says there is no table, and where to put one', () => {
    expect(caseMessage({ state: 'none', top: false }, 'group_01')).toEqual({
      line: 'No case table in this folder.',
      next: "Put a cases.csv in group_01 to see each case's details here.",
    });
  });

  it('points to the folder above when the image folder itself was picked', () => {
    expect(caseMessage({ state: 'none', top: true }, 'imagesTr')).toEqual({
      line: 'No case table in this folder.',
      next: 'If cases.csv is in the folder above, open that folder instead.',
    });
  });

  it('names the table as it was found when it has no row for the case', () => {
    expect(caseMessage({ state: 'missing', name: 'Cases.CSV' }, 'g')).toEqual({ line: 'Cases.CSV has no row for this case.' });
  });

  it('shows nothing of rows that differ, and says what to do', () => {
    expect(caseMessage({ state: 'conflict', name: 'cases.csv', count: 2 }, 'g')).toEqual({
      line: 'cases.csv has 2 rows for this case that differ.',
      next: 'Fix the table, then open the folder again.',
    });
  });

  it('says what went wrong reading the table, and what to do', () => {
    const error = (error: 'encoding' | 'size' | 'quote' | 'empty' | 'read', line?: number) =>
      caseMessage({ state: 'error', name: 'cases.csv', error, ...(line ? { line } : {}) }, 'g');
    expect(error('encoding')).toEqual({ line: "Couldn't read cases.csv.", next: 'Save it as CSV UTF-8, then open the folder again.' });
    expect(error('size')).toEqual({ line: "cases.csv is over 5 MB, so it isn't shown.", next: 'Make it smaller, then open the folder again.' });
    expect(error('quote', 7)).toEqual({ line: "Couldn't read cases.csv. The quote on line 7 is not closed.", next: 'Fix it, then open the folder again.' });
    expect(error('empty')).toEqual({ line: 'cases.csv has no rows.', next: 'Add a row for each case, then open the folder again.' });
    expect(error('read')).toEqual({ line: "Couldn't read cases.csv.", next: 'Open the folder again.' });
  });

  it('is nothing when the table has the case', () => {
    expect(caseMessage({ state: 'ok', name: 'cases.csv', rows: [] }, 'g')).toBeNull();
  });
});

describe('a case row', () => {
  it('keeps the name of a row that is not flagged exactly as before', () => {
    expect(caseRowName('p1_0001', true, undefined, false)).toBe('p1_0001');
    expect(caseRowName('p1_0002', true, 'done', false)).toBe('p1_0002, done');
    expect(caseRowName('p2_0001', false, undefined, false)).toBe('p2_0001, no label');
  });

  it('adds flagged last', () => {
    expect(caseRowName('p1_0002', true, 'done', true)).toBe('p1_0002, done, flagged');
    expect(caseRowName('p1_0003', true, undefined, true)).toBe('p1_0003, flagged');
    expect(caseRowName('p2_0001', false, 'skipped', true)).toBe('p2_0001, no label, skipped, flagged');
  });

  it('adds the flag and its note to the tooltip on a second line', () => {
    expect(caseRowTitle('p1_0001.mha', undefined)).toBe('p1_0001.mha');
    expect(caseRowTitle('p1_0001.mha', { at: 't' })).toBe('p1_0001.mha\nFlagged');
    expect(caseRowTitle('p1_0001.mha', { at: 't', note: 'Duct or vessel?' })).toBe('p1_0001.mha\nFlagged: Duct or vessel?');
  });
});

describe('the counts line', () => {
  it('reads as before with nothing flagged', () => {
    expect(countParts({ done: 1, skipped: 0, left: 2, flagged: 0 })).toEqual(['1 done', '0 skipped', '2 left']);
  });

  it('adds the flagged count last', () => {
    expect(countParts({ done: 1, skipped: 0, left: 2, flagged: 3 })).toEqual(['1 done', '0 skipped', '2 left', '3 flagged']);
  });

  it('lets a folder holding only flags be zipped', () => {
    expect(canZip({ done: 0, skipped: 0, left: 3, flagged: 0 })).toBe(false);
    expect(canZip({ done: 0, skipped: 0, left: 3, flagged: 1 })).toBe(true);
    expect(canZip({ done: 1, skipped: 0, left: 2, flagged: 0 })).toBe(true);
    expect(canZip({ done: 0, skipped: 1, left: 2, flagged: 0 })).toBe(true);
  });
});

describe('a case id cut in the middle', () => {
  it('keeps a short id whole', () => {
    expect(splitId('p1_0001')).toEqual(['p1_0001', '']);
  });

  it('keeps the end of a long id, so the case number stays in sight', () => {
    const [head, tail] = splitId('100000_00001_with_a_long_name_00012');
    expect(head + tail).toBe('100000_00001_with_a_long_name_00012');
    expect(tail).toBe('00012');
  });
});
