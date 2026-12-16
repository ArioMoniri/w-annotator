import { describe, expect, it } from 'vitest';
import { readLayout, type DatasetLayout } from './layout';
import { MAX_TABLE_BYTES, caseDetails, caseFields, detailsOf, parseTable, rowsFor, tableState, type Table } from './table';

/*
 * Every row here is made up. A real case table holds patient data and is never put in a test.
 */

const bytes = (text: string) => new TextEncoder().encode(text);
const parse = (text: string) => parseTable(bytes(text));
const table = (text: string): Table => {
  const out = parse(text);
  if ('error' in out) throw new Error(out.error);
  return out;
};

const ds = readLayout(['g/imagesTr/p1_0001_0000.nii.gz', 'g/imagesTr/p1_0002_0000.nii.gz', 'g/imagesTr/p2_0001_0000.nii.gz']) as DatasetLayout;
const one = ds.cases[0];
const two = ds.cases[1];
const absent = ds.cases[2];

const FIXTURE = [
  'group,file,study,patient,source,label,level,scanner,size_mb,report',
  'g1,p1_0001_0000.nii.gz,p1_0001,p1,SYNTH,PDAC,pathology,Synth A,1.0,"Line one, with comma',
  'line two"',
  'g1,p1_0002_0000.nii.gz,p1_0002,p1,SYNTH,non-PDAC,radiology / 3yFU,Synth B,1.1,"<b>x</b> <img src=x onerror=alert(1)>"',
  // A case not in the dataset, so that only `group` has one value in every row.
  'g1,p3_0001_0000.nii.gz,p3_0001,p3,OTHER,non-PDAC,radiology,Synth C,0.9,',
  '',
].join('\n');

describe('parseTable', () => {
  it('reads a comma table with the header as columns', () => {
    expect(parse('id,label\na,PDAC\nb,non-PDAC\n')).toEqual({ columns: ['id', 'label'], rows: [['a', 'PDAC'], ['b', 'non-PDAC']] });
  });

  it('takes the separator from the header line: semicolon or tab', () => {
    expect(parse('id;label;note\na;PDAC;x, y\n')).toEqual({ columns: ['id', 'label', 'note'], rows: [['a', 'PDAC', 'x, y']] });
    expect(parse('id\tlabel\na\tPDAC, b\n')).toEqual({ columns: ['id', 'label'], rows: [['a', 'PDAC, b']] });
  });

  it('counts separators in the header outside quotes, and takes a comma on a tie or with none', () => {
    expect(parse('"a,b,c";x;y\n1;2;3\n')).toEqual({ columns: ['a,b,c', 'x', 'y'], rows: [['1', '2', '3']] });
    expect(parse('a;b,c\n1;2,3\n')).toEqual({ columns: ['a;b', 'c'], rows: [['1;2', '3']] });
    expect(parse('id\na;b\n')).toEqual({ columns: ['id'], rows: [['a;b']] });
  });

  it('takes a quote inside a header cell as text when it looks for the separator', () => {
    expect(parse('file;label;size (")\np1_0001_0000.nii.gz;PDAC;"12, 13, 14"\n')).toEqual({
      columns: ['file', 'label', 'size (")'],
      rows: [['p1_0001_0000.nii.gz', 'PDAC', '12, 13, 14']],
    });
    expect(parse('id;say "hi";x\na;b;c\n')).toEqual({ columns: ['id', 'say "hi"', 'x'], rows: [['a', 'b', 'c']] });
  });

  it('drops a UTF-8 byte order mark', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('study,label\np1_0001,PDAC\n')]);
    expect(parseTable(withBom)).toEqual({ columns: ['study', 'label'], rows: [['p1_0001', 'PDAC']] });
  });

  it('ends a row at CRLF, LF or a lone CR', () => {
    const want = { columns: ['id', 'label'], rows: [['a', '1'], ['b', '2']] };
    expect(parse('id,label\r\na,1\r\nb,2\r\n')).toEqual(want);
    expect(parse('id,label\na,1\nb,2')).toEqual(want);
    expect(parse('id,label\ra,1\rb,2\r')).toEqual(want);
  });

  it('reads quoted cells with separators, doubled quotes and line breaks', () => {
    expect(parse('id,report\na,"one, two"\nb,"say ""no"""\nc,"line one\r\nline two"\n')).toEqual({
      columns: ['id', 'report'],
      rows: [
        ['a', 'one, two'],
        ['b', 'say "no"'],
        ['c', 'line one\r\nline two'],
      ],
    });
  });

  it('keeps a quote in the middle of a cell as text', () => {
    expect(parse('id,size\na,5" film\n')).toEqual({ columns: ['id', 'size'], rows: [['a', '5" film']] });
  });

  it('skips blank lines and lines of only separators and spaces', () => {
    expect(parse('\nid,label\n\na,1\n , ,\n\t\nb,2\n\n')).toEqual({ columns: ['id', 'label'], rows: [['a', '1'], ['b', '2']] });
  });

  it('gives a short row empty cells and leaves out cells past the header', () => {
    expect(parse('id,label,level\na\nb,1,2,3,4\n')).toEqual({
      columns: ['id', 'label', 'level'],
      rows: [
        ['a', '', ''],
        ['b', '1', '2'],
      ],
    });
  });

  it('keeps cell text exactly and trims only the column names', () => {
    expect(parse(' id , label \n  a ,  PDAC \n')).toEqual({ columns: ['id', 'label'], rows: [['  a ', '  PDAC ']] });
  });

  it('reads letters of any language', () => {
    expect(parse('id,note\na,Difüzyon kısıtlı\n')).toEqual({ columns: ['id', 'note'], rows: [['a', 'Difüzyon kısıtlı']] });
  });

  it('reads the fixture table', () => {
    const t = table(FIXTURE);
    expect(t.columns).toEqual(['group', 'file', 'study', 'patient', 'source', 'label', 'level', 'scanner', 'size_mb', 'report']);
    expect(t.rows).toHaveLength(3);
    expect(t.rows[0][9]).toBe('Line one, with comma\nline two');
  });
});

describe('parseTable errors', () => {
  it('says the encoding is wrong for text that is not UTF-8, and guesses nothing', () => {
    // "ş" and "ğ" as Windows-1254 writes them.
    const turkish = new Uint8Array([...bytes('id,note\na,'), 0xfe, 0xf0, ...bytes('\n')]);
    expect(parseTable(turkish)).toEqual({ error: 'encoding' });
  });

  it('says it is too large above 5 MB, before reading it', () => {
    expect(MAX_TABLE_BYTES).toBe(5 * 1024 * 1024);
    const big = new Uint8Array(MAX_TABLE_BYTES + 1).fill(0xff);
    expect(parseTable(big)).toEqual({ error: 'size' });
    const header = bytes('id,note\n');
    const full = new Uint8Array(MAX_TABLE_BYTES).fill(0x61);
    full.set(header);
    full[full.length - 1] = 0x0a;
    expect('error' in parseTable(full)).toBe(false);
  });

  it('names the line where an unclosed quote starts', () => {
    expect(parse('id,report\na,"never closed\nb,2\n')).toEqual({ error: 'quote', line: 2 });
    expect(parse('id,report\r\na,"two\r\nlines"\r\nb,ok\r\nc,"open')).toEqual({ error: 'quote', line: 5 });
    expect(parse('"id,report\na,1\n')).toEqual({ error: 'quote', line: 1 });
  });

  it('says it is empty with only a header, or nothing at all', () => {
    expect(parse('id,label\n')).toEqual({ error: 'empty' });
    expect(parse('id,label\r\n\r\n,\r\n')).toEqual({ error: 'empty' });
    expect(parse('')).toEqual({ error: 'empty' });
    expect(parse('\n\n')).toEqual({ error: 'empty' });
    expect(parseTable(new Uint8Array([0xef, 0xbb, 0xbf]))).toEqual({ error: 'empty' });
  });
});

describe('rowsFor', () => {
  it('matches the case id or the image file name in the key columns, trimmed and in any case', () => {
    const t = table(FIXTURE);
    expect(rowsFor(t, one)).toEqual([t.rows[0]]);
    expect(rowsFor(table('Study,label\n  P1_0001 ,PDAC\n'), one)).toHaveLength(1);
    expect(rowsFor(table('FILE,label\nP1_0001_0000.NII.GZ,PDAC\n'), one)).toHaveLength(1);
    expect(rowsFor(table('case,label\np1_0001,PDAC\n'), one)).toHaveLength(1);
    expect(rowsFor(table('ID,label\np1_0001,PDAC\n'), one)).toHaveLength(1);
  });

  it('looks only in the key columns when the table has any', () => {
    // The id in another column, or a case named inside a longer id, is not a match.
    expect(rowsFor(table('study,note\nx_9,see p1_0001\ny_9,p1_0001\nzp1_0001,a\n'), one)).toEqual([]);
  });

  it('falls back to any cell when there is no key column', () => {
    const t = table('scan,label\np1_0001,PDAC\np1_0002,non-PDAC\n');
    expect(rowsFor(t, one)).toEqual([['p1_0001', 'PDAC']]);
  });

  it('finds nothing for a case not in the table', () => {
    expect(rowsFor(table(FIXTURE), absent)).toEqual([]);
    expect(rowsFor(table('scan,label\np1_0001,PDAC\n'), absent)).toEqual([]);
  });
});

describe('caseFields', () => {
  const fields = (text: string, c = one) => {
    const t = table(text);
    return caseFields(t, rowsFor(t, c), c);
  };

  it('shows the label as the status, with the level as written under it', () => {
    expect(fields(FIXTURE)).toMatchObject({ state: 'ok', status: { label: 'PDAC', level: { name: 'level', value: 'pathology' } } });
    expect(fields(FIXTURE, two)).toMatchObject({ status: { label: 'non-PDAC', level: { name: 'level', value: 'radiology / 3yFU' } } });
    expect(fields('Study,LABEL,Level\np1_0001,PDAC,cytology\n')).toMatchObject({ status: { label: 'PDAC', level: { name: 'Level', value: 'cytology' } } });
  });

  it('lists the other columns in file order, hiding the case id, file name, label, level, report, size and empty cells', () => {
    expect(fields(FIXTURE)).toEqual({
      state: 'ok',
      status: { label: 'PDAC', level: { name: 'level', value: 'pathology' } },
      rows: [
        { name: 'patient', value: 'p1' },
        { name: 'source', value: 'SYNTH' },
        { name: 'scanner', value: 'Synth A' },
      ],
      report: 'Line one, with comma\nline two',
    });
  });

  it('hides a column with one value in every row only when the table has two rows or more', () => {
    // `group` is the same in every row of the fixture.
    expect(fields(FIXTURE)).toMatchObject({ rows: [{ name: 'patient' }, { name: 'source' }, { name: 'scanner' }] });
    expect(fields('study,patient,scanner\np1_0001,p1,A\np1_0002,p1,B\n')).toEqual({ state: 'ok', rows: [{ name: 'scanner', value: 'A' }] });
    const single = 'group,study,source,label,Size_MB\ng1,p1_0001,SYNTH,PDAC,1.0\n';
    expect(fields(single)).toMatchObject({ rows: [{ name: 'group', value: 'g1' }, { name: 'source', value: 'SYNTH' }] });
  });

  it('shows the level as an ordinary row when the label is empty, and no status', () => {
    const out = fields('study,label,level,scanner\np1_0001,,pathology,A\np1_0002,PDAC,radiology,B\n');
    expect(out).toEqual({ state: 'ok', rows: [{ name: 'level', value: 'pathology' }, { name: 'scanner', value: 'A' }] });
  });

  it('trims values for display and keeps the report as written, inside', () => {
    expect(fields('study,scanner,report\np1_0001,  Synth A ,"  one\nline two  "\n')).toEqual({
      state: 'ok',
      rows: [{ name: 'scanner', value: 'Synth A' }],
      report: 'one\nline two',
    });
  });

  it('shows Windows and old Mac line ends inside a cell as line breaks, so no two lines run together', () => {
    expect(fields('study,scanner,report\np1_0001,"Synth\rA","one\r\ntwo\rthree"\n')).toEqual({
      state: 'ok',
      rows: [{ name: 'scanner', value: 'Synth\nA' }],
      report: 'one\ntwo\nthree',
    });
  });

  it('gives an empty report for an empty cell, and none without a report column', () => {
    expect(fields('study,report\np1_0001,\n')).toEqual({ state: 'ok', rows: [], report: '' });
    expect('report' in fields('study,scanner\np1_0001,A\n')).toBe(false);
  });

  it('keeps HTML-like text as plain text', () => {
    expect(fields(FIXTURE, two)).toMatchObject({ report: '<b>x</b> <img src=x onerror=alert(1)>' });
  });

  it('uses the first of two columns with one name, and lists the second', () => {
    expect(fields('study,label,label\np1_0001,PDAC,other\n')).toEqual({ state: 'ok', status: { label: 'PDAC' }, rows: [{ name: 'label', value: 'other' }] });
  });

  it('shows identical rows for a case once', () => {
    const t = table(`${FIXTURE}${FIXTURE.split('\n').slice(1, 3).join('\n')}\n`);
    expect(t.rows).toHaveLength(4);
    expect(rowsFor(t, one)).toHaveLength(2);
    expect(caseFields(t, rowsFor(t, one), one)).toEqual(fields(FIXTURE));
  });

  it('shows nothing when rows for a case differ in a shown column', () => {
    const conflict = `${FIXTURE}g1,p1_0001_0000.nii.gz,p1_0001,p1,SYNTH,non-PDAC,radiology,Synth A,1.0,\n`;
    expect(fields(conflict)).toEqual({ state: 'conflict', count: 2 });
    expect(fields('study,scanner\np1_0001,A\np1_0001,B\n')).toEqual({ state: 'conflict', count: 2 });
  });

  it('ignores a difference in a hidden column', () => {
    expect(fields('study,label,size_mb\np1_0001,PDAC,1.0\np1_0001,PDAC,2.0\n')).toEqual({ state: 'ok', status: { label: 'PDAC' }, rows: [] });
  });

  it('takes a single match only when there is no key column, even for identical rows', () => {
    expect(fields('scan,label\np1_0001,PDAC\np1_0001,PDAC\n')).toEqual({ state: 'conflict', count: 2 });
    expect(fields('scan,label\np1_0001,PDAC\np2_0001,PDAC\n')).toMatchObject({ state: 'ok', status: { label: 'PDAC' } });
  });

  it('says a case is missing when no row matches', () => {
    expect(fields(FIXTURE, absent)).toEqual({ state: 'missing' });
  });
});

describe('the case details shown for the open case', () => {
  const ok = tableState('cases.csv', parseTable(bytes(FIXTURE)));

  it('keeps the table, or what went wrong with it, under the name it was found by', () => {
    expect(ok).toMatchObject({ state: 'ok', name: 'cases.csv', columns: expect.arrayContaining(['study']) });
    expect(tableState('Cases.CSV', parseTable(bytes('id\n')))).toEqual({ state: 'error', name: 'Cases.CSV', error: 'empty' });
    expect(tableState('cases.csv', { error: 'quote', line: 3 })).toEqual({ state: 'error', name: 'cases.csv', error: 'quote', line: 3 });
  });

  it('gives each state the panel shows', () => {
    expect(caseDetails({ state: 'none', top: true }, one)).toEqual({ state: 'none', top: true });
    expect(caseDetails({ state: 'error', name: 'cases.csv', error: 'encoding' }, one)).toEqual({ state: 'error', name: 'cases.csv', error: 'encoding' });
    expect(caseDetails(ok, absent)).toEqual({ state: 'missing', name: 'cases.csv' });
    expect(caseDetails(ok, one)).toMatchObject({ state: 'ok', name: 'cases.csv', status: { label: 'PDAC' } });
    const conflict = tableState('cases.csv', parseTable(bytes(`${FIXTURE}g1,p1_0001_0000.nii.gz,p1_0001,p1,SYNTH,non-PDAC,radiology,Synth A,1.0,\n`)));
    expect(caseDetails(conflict, one)).toEqual({ state: 'conflict', name: 'cases.csv', count: 2 });
  });

  it('is worked out once per case', () => {
    expect(caseDetails(ok, one)).toBe(caseDetails(ok, one));
  });

  it('belongs only to the case on screen, and is nothing while a case opens or none is open', () => {
    const open = { ...ds, table: ok, current: 'p1_0001', opening: false };
    expect(detailsOf(open, 'p1_0001_0000.nii.gz')).toMatchObject({ state: 'ok', status: { label: 'PDAC' } });
    expect(detailsOf({ ...open, current: 'p1_0002' }, 'p1_0002_0000.nii.gz')).toMatchObject({ status: { label: 'non-PDAC' } });
    expect(detailsOf({ ...open, opening: true }, 'p1_0001_0000.nii.gz')).toBeNull();
    expect(detailsOf({ ...open, current: null }, 'p1_0001_0000.nii.gz')).toBeNull();
    expect(detailsOf({ ...open, current: 'not_a_case' }, 'not_a_case_0000.nii.gz')).toBeNull();
    expect(detailsOf(null, null)).toBeNull();
  });

  it('is nothing when the image on screen is not the case’s own', () => {
    const open = { ...ds, table: ok, current: 'p1_0001', opening: false };
    expect(detailsOf(open, 'p1_0001_0000.nii.gz')).toMatchObject({ state: 'ok', status: { label: 'PDAC' } });
    expect(detailsOf(open, 'p2_0001_0000.nii.gz')).toBeNull();
    expect(detailsOf(open, null)).toBeNull();
  });
});
