import { describe, expect, it } from 'vitest';
import { readLayout, type Dataset } from './layout';
import { PROGRESS_FILE, emptyProgress, mark, nextToDo, parseProgress, serialiseProgress, tally, type Progress } from './progress';

const ds = readLayout([
  'imagesTr/a_0001_0000.mha',
  'imagesTr/a_0002_0000.mha',
  'imagesTr/b_0001_0000.mha',
  'labelsTr/a_0001.mha',
]) as Dataset;

const AT = '2026-11-22T10:00:00.000Z';

describe('progress file', () => {
  it('has a fixed name that is not a case name', () => {
    expect(PROGRESS_FILE).toBe('w-annotator-progress.json');
  });

  it('round-trips through text with cases in a stable order', () => {
    let p = emptyProgress('t1');
    p = mark(p, 'b_0001', { status: 'skipped', at: AT });
    p = mark(p, 'a_0001', { status: 'done', changed: true, start: 'own', at: AT });
    const text = serialiseProgress(p);
    expect(text.indexOf('a_0001')).toBeLessThan(text.indexOf('b_0001'));
    expect(text.endsWith('\n')).toBe(true);
    expect(parseProgress(text)).toEqual(p);
  });

  it('keeps the sequence type written for a case', () => {
    const p = mark(emptyProgress('t1'), 'a_0001', { status: 'done', changed: false, start: 'own', at: AT, sequence: 'T2' });
    const text = serialiseProgress(p);
    expect(text).toContain('"sequence": "T2"');
    expect(parseProgress(text)).toEqual(p);
  });

  it('reads a sequence type cleaned, and leaves out one that is empty or not text', () => {
    const text = JSON.stringify({
      version: 1,
      dataset: 't1',
      cases: {
        a_0001: { status: 'done', at: AT, sequence: '  T1   post ' },
        a_0002: { status: 'skipped', at: AT, sequence: '   ' },
        b_0001: { status: 'skipped', at: AT, sequence: 7 },
      },
    });
    const p = parseProgress(text);
    expect(p.cases.a_0001.sequence).toBe('T1 post');
    expect('sequence' in p.cases.a_0002).toBe(false);
    expect('sequence' in p.cases.b_0001).toBe(false);
  });

  it('marking does not change the progress it was given', () => {
    const p = emptyProgress('t1');
    const q = mark(p, 'a_0001', { status: 'done', at: AT });
    expect(p.cases).toEqual({});
    expect(q.cases.a_0001.status).toBe('done');
  });

  it('reads damaged or foreign text as no progress at all', () => {
    expect(parseProgress('not json')).toEqual(emptyProgress(''));
    expect(parseProgress('[]')).toEqual(emptyProgress(''));
    expect(parseProgress('{"version":2,"cases":{}}')).toEqual(emptyProgress(''));
  });

  it('drops entries it does not understand and keeps the rest', () => {
    const text = JSON.stringify({
      version: 1,
      dataset: 't1',
      cases: {
        a_0001: { status: 'done', at: AT, changed: false, start: 'first' },
        a_0002: { status: 'maybe', at: AT },
        b_0001: 'done',
      },
    });
    expect(parseProgress(text)).toEqual({ version: 1, dataset: 't1', cases: { a_0001: { status: 'done', at: AT, changed: false, start: 'first' } } });
  });
});

describe('segment names and the Parenchyma start', () => {
  it('round-trips the segment names chosen for the dataset', () => {
    for (const labels of ['files', 'pancreas'] as const) {
      const p = { ...emptyProgress('b1'), labels };
      const text = serialiseProgress(p);
      expect(text).toContain(`"labels": "${labels}"`);
      expect(parseProgress(text)).toEqual(p);
    }
  });

  it('writes the names after the dataset and before the cases', () => {
    const text = serialiseProgress({ ...emptyProgress('b1'), labels: 'pancreas' });
    expect(Object.keys(JSON.parse(text))).toEqual(['version', 'dataset', 'labels', 'cases']);
  });

  it('reads the preset file shipped with each group', () => {
    expect(parseProgress('{"version":1,"dataset":"b1","labels":"pancreas","cases":{}}')).toEqual({ version: 1, dataset: 'b1', labels: 'pancreas', cases: {} });
  });

  it('leaves the names out when none were chosen, as older files have them', () => {
    const text = serialiseProgress(emptyProgress('t1'));
    expect(text).not.toContain('labels');
    expect('labels' in parseProgress(text)).toBe(false);
  });

  it('drops segment names it does not know', () => {
    for (const labels of ['Pancreas', 'lesions', '', 2, true, null, ['pancreas'], { set: 'pancreas' }]) {
      const p = parseProgress(JSON.stringify({ version: 1, dataset: 'b1', labels, cases: { a_0001: { status: 'skipped', at: AT } } }));
      expect('labels' in p).toBe(false);
      expect(p.cases.a_0001).toEqual({ status: 'skipped', at: AT });
    }
  });

  it('round-trips a case whose Pancreas was moved to Parenchyma', () => {
    const p = mark({ ...emptyProgress('b1'), labels: 'pancreas' }, 'a_0001', { status: 'done', changed: true, start: 'own', at: AT, parenchyma: true });
    const text = serialiseProgress(p);
    expect(text).toContain('"parenchyma": true');
    expect(parseProgress(text)).toEqual(p);
  });

  it('keeps parenchyma only when it is true', () => {
    const cases: Record<string, unknown> = {};
    const bad = [false, 'true', 1, 0, null, {}, []];
    bad.forEach((parenchyma, i) => (cases[`c_${i}`] = { status: 'done', at: AT, parenchyma }));
    const p = parseProgress(JSON.stringify({ version: 1, dataset: 'b1', cases }));
    expect(Object.keys(p.cases)).toHaveLength(bad.length);
    for (const entry of Object.values(p.cases)) expect(entry).toEqual({ status: 'done', at: AT });
  });

  it('still reads a file from before, with the same starts', () => {
    const text = JSON.stringify({
      version: 1,
      dataset: 't1',
      cases: {
        a_0001: { status: 'done', at: AT, changed: false, start: 'own' },
        a_0002: { status: 'done', at: AT, changed: true, start: 'first' },
        b_0001: { status: 'done', at: AT, changed: true, start: 'empty' },
        b_0002: { status: 'done', at: AT, start: 'pancreas' },
      },
    });
    const p = parseProgress(text);
    expect(p).toEqual({
      version: 1,
      dataset: 't1',
      cases: {
        a_0001: { status: 'done', at: AT, changed: false, start: 'own' },
        a_0002: { status: 'done', at: AT, changed: true, start: 'first' },
        b_0001: { status: 'done', at: AT, changed: true, start: 'empty' },
        b_0002: { status: 'done', at: AT },
      },
    });
  });
});

describe('nextToDo', () => {
  it('finds the next case with no status after the one given, wrapping round', () => {
    const p = mark(emptyProgress('t1'), 'a_0002', { status: 'done', at: AT });
    expect(nextToDo(ds, p, 'a_0001')).toBe('b_0001');
    expect(nextToDo(ds, p, 'b_0001')).toBe('a_0001');
    expect(nextToDo(ds, p, null)).toBe('a_0001');
  });

  it('counts skipped cases as handled', () => {
    let p = mark(emptyProgress('t1'), 'a_0001', { status: 'done', at: AT });
    p = mark(p, 'a_0002', { status: 'skipped', at: AT });
    expect(nextToDo(ds, p, 'a_0001')).toBe('b_0001');
  });

  it('is null when every case is handled', () => {
    let p = emptyProgress('t1');
    for (const c of ds.cases) p = mark(p, c.id, { status: 'done', at: AT });
    expect(nextToDo(ds, p, 'a_0001')).toBeNull();
  });
});

describe('tally', () => {
  it('counts done, skipped and left over the cases of the dataset only', () => {
    let p = mark(emptyProgress('t1'), 'a_0001', { status: 'done', at: AT });
    p = mark(p, 'b_0001', { status: 'skipped', at: AT });
    p = mark(p, 'gone_0001', { status: 'done', at: AT });
    expect(tally(ds, p)).toEqual({ done: 1, skipped: 1, left: 1, flagged: 0 });
  });

  it('counts flagged cases of the dataset only, whatever their status', () => {
    const p = {
      ...mark(emptyProgress('t1'), 'a_0001', { status: 'done', at: AT }),
      flags: { a_0001: { at: AT }, a_0002: { at: AT, note: 'tail' }, gone_0001: { at: AT } },
    };
    expect(tally(ds, p)).toEqual({ done: 1, skipped: 0, left: 2, flagged: 2 });
  });
});

describe('flags for discussion', () => {
  const flagged = (flags: Progress['flags']): Progress => ({ ...mark({ ...emptyProgress('b1'), labels: 'pancreas' }, 'a_0001', { status: 'done', at: AT }), flags });

  it('round-trip with and without a note, for cases with and without a status', () => {
    const p = flagged({ b_0001: { at: AT, note: 'Duct or vessel at the tail?' }, a_0001: { at: AT } });
    const text = serialiseProgress(p);
    expect(parseProgress(text)).toEqual(p);
    expect(text.indexOf('"a_0001": {\n      "at"')).toBeLessThan(text.indexOf('b_0001'));
  });

  it('are written after the segment names and before the cases', () => {
    const text = serialiseProgress(flagged({ a_0001: { at: AT } }));
    expect(Object.keys(JSON.parse(text))).toEqual(['version', 'dataset', 'labels', 'flags', 'cases']);
    expect(Object.keys(JSON.parse(serialiseProgress({ ...emptyProgress('t1'), flags: { a_0001: { at: AT } } })))).toEqual(['version', 'dataset', 'flags', 'cases']);
  });

  it('are left out when there are none', () => {
    for (const flags of [undefined, {}]) {
      const text = serialiseProgress(flagged(flags));
      expect(text).not.toContain('flags');
      expect('flags' in parseProgress(text)).toBe(false);
    }
  });

  it('read as none from a file without them', () => {
    expect('flags' in parseProgress('{"version":1,"dataset":"b1","cases":{}}')).toBe(false);
  });

  it('drop entries without a time, and a flags field that is not an object', () => {
    for (const flags of ['a_0001', 3, null, true, [{ at: AT }]]) {
      expect('flags' in parseProgress(JSON.stringify({ version: 1, dataset: 'b1', flags, cases: {} }))).toBe(false);
    }
    const p = parseProgress(
      JSON.stringify({
        version: 1,
        dataset: 'b1',
        flags: { a_0001: { at: AT, by: 'x' }, a_0002: { note: 'no time' }, b_0001: { at: 5 }, b_0002: 'yes', b_0003: null, b_0004: [AT] },
        cases: {},
      }),
    );
    expect(p.flags).toEqual({ a_0001: { at: AT } });
  });

  it('keep a note only as cleaned text, at most 200 long', () => {
    const p = parseProgress(
      JSON.stringify({
        version: 1,
        dataset: 'b1',
        flags: {
          a_0001: { at: AT, note: '  two\nlines\u0000 ' },
          a_0002: { at: AT, note: '   ' },
          b_0001: { at: AT, note: 7 },
          b_0002: { at: AT, note: 'x'.repeat(300) },
        },
        cases: {},
      }),
    );
    expect(p.flags).toEqual({ a_0001: { at: AT, note: 'two lines' }, a_0002: { at: AT }, b_0001: { at: AT }, b_0002: { at: AT, note: 'x'.repeat(200) } });
  });

  it('write a note cleaned, and none when it is empty', () => {
    const text = serialiseProgress(flagged({ a_0001: { at: AT, note: ' a\nb ' }, a_0002: { at: AT, note: '' } }));
    expect(JSON.parse(text).flags).toEqual({ a_0001: { at: AT, note: 'a b' }, a_0002: { at: AT } });
  });

  it('do not change what is next to do: a flagged case with no status is still to do', () => {
    const p = { ...mark(emptyProgress('t1'), 'a_0001', { status: 'done', at: AT }), flags: { a_0002: { at: AT }, a_0001: { at: AT } } };
    expect(nextToDo(ds, p, 'a_0001')).toBe('a_0002');
    expect(nextToDo(ds, p, null)).toBe('a_0002');
  });
});
