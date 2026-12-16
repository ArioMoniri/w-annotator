/**
 * The dataset's own table of cases (`cases.csv` in the dataset folder), read as it is: the
 * row for the open case and what it says, to show beside the image. Pure; reading the file
 * happens in `session.ts`. The table is never written, and no cell leaves the machine.
 */

import type { DatasetCase } from './layout';

/** The most the app reads, checked before decoding. */
export const MAX_TABLE_BYTES = 5 * 1024 * 1024;

export interface Table {
  /** Header names, trimmed. */
  columns: string[];
  /** Cells as written, one per column. */
  rows: string[][];
}

export type TableError = 'encoding' | 'size' | 'quote' | 'empty';

/** What went wrong; `line` is where an unclosed quote starts, counted from 1. */
export interface TableFailure {
  error: TableError;
  line?: number;
}

/** The table as the open dataset keeps it: plain data only, never stored or sent. */
export type CaseTable =
  | { state: 'none'; top: boolean }
  | { state: 'error'; name: string; error: TableError | 'read'; line?: number }
  | ({ state: 'ok'; name: string } & Table);

/** Key and value of a listed column, as the panel shows them. */
export interface CaseField {
  name: string;
  value: string;
}

/** What the table says of one case. */
export type CaseFields =
  | { state: 'missing' }
  | { state: 'conflict'; count: number }
  | {
      state: 'ok';
      /** The `label` cell, with the `level` column's header and value when it has one. */
      status?: { label: string; level?: CaseField };
      rows: CaseField[];
      /** The `report` cell; absent without a `report` column, empty for an empty cell. */
      report?: string;
    };

/** What the panel shows for the open case, with the name the table was found by. */
export type CaseDetails =
  | { state: 'none'; top: boolean }
  | { state: 'error'; name: string; error: TableError | 'read'; line?: number }
  | ({ name: string } & Exclude<CaseFields, { state: 'ok' }>)
  | ({ name: string } & Extract<CaseFields, { state: 'ok' }>);

const SEPARATORS = [',', ';', '\t'] as const;
/** Columns a row is found by. Without any of them, any cell may match. */
const KEYS = ['file', 'study', 'case', 'id'];
/** Columns never listed, by name. */
export const HIDDEN_COLUMNS: readonly string[] = ['size_mb'];

/** Reads a table: UTF-8 only, at most 5 MB, the separator taken from the header line. */
export function parseTable(bytes: ArrayBuffer | Uint8Array): Table | TableFailure {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.byteLength > MAX_TABLE_BYTES) return { error: 'size' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(view);
  } catch {
    return { error: 'encoding' };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const split = splitRows(text, separatorOf(text));
  if ('quote' in split) return { error: 'quote', line: split.quote };
  const kept = split.rows.filter((row) => row.some((cell) => cell.trim() !== ''));
  if (kept.length < 2) return { error: 'empty' };
  const columns = kept[0].map((name) => name.trim());
  const rows = kept.slice(1).map((row) => columns.map((_, i) => row[i] ?? ''));
  return { columns, rows };
}

/**
 * The most frequent of comma, semicolon and tab in the header line, outside quotes; a comma on a
 * tie or with none. As in `splitRows`, a quote opens a quoted cell only at the start of a cell.
 */
function separatorOf(text: string): string {
  const count: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  let header = false;
  let cellStart = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') i++;
        else quoted = false;
      }
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (header) break;
      for (const s of SEPARATORS) count[s] = 0;
      cellStart = true;
    } else if (ch in count) {
      count[ch]++;
      cellStart = true;
    } else {
      if (ch === '"' && cellStart) quoted = true;
      if (!/\s/.test(ch)) header = true;
      cellStart = false;
    }
  }
  const most = Math.max(...SEPARATORS.map((s) => count[s]));
  const best = SEPARATORS.filter((s) => count[s] === most);
  return most > 0 && best.length === 1 ? best[0] : ',';
}

/** Splits text into rows of cells (RFC 4180 quotes); CRLF, LF and a lone CR end a row. */
function splitRows(text: string, sep: string): { rows: string[][] } | { quote: number } {
  const rows: string[][] = [];
  const n = text.length;
  if (n === 0) return { rows };
  let row: string[] = [];
  let line = 1;
  let i = 0;
  for (;;) {
    let cell = '';
    if (text[i] === '"') {
      const started = line;
      i++;
      for (;;) {
        if (i >= n) return { quote: started };
        const ch = text[i];
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
        cell += ch;
        i++;
      }
    }
    // Text after a closing quote, or a cell without quotes; a quote inside it is text.
    let j = i;
    while (j < n && text[j] !== sep && text[j] !== '\n' && text[j] !== '\r') j++;
    cell += text.slice(i, j);
    i = j;
    row.push(cell);
    if (i >= n) {
      rows.push(row);
      break;
    }
    if (text[i] === sep) {
      i++;
      if (i >= n) {
        row.push('');
        rows.push(row);
        break;
      }
      continue;
    }
    i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
    line++;
    rows.push(row);
    row = [];
    if (i >= n) break;
  }
  return { rows };
}

const norm = (s: string) => s.trim().toLowerCase();
const leafOf = (path: string) => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

/** The first column with this name, in any case; -1 when there is none. */
const columnOf = (t: Table, name: string) => t.columns.findIndex((c) => c.toLowerCase() === name);

/** The first column of each key name the table has. */
function keyColumns(t: Table): number[] {
  return KEYS.map((k) => columnOf(t, k)).filter((i) => i >= 0);
}

/** What a cell may hold to name the case: its id, or its first channel's file name. */
const namesOf = (c: DatasetCase) => new Set([norm(c.id), norm(leafOf(c.image))]);

/**
 * The rows for a case: those whose `file`, `study`, `case` or `id` cell is the case id or its
 * image file name, trimmed and in any case. Only without those columns may any cell match.
 */
export function rowsFor(t: Table, c: DatasetCase): string[][] {
  const names = namesOf(c);
  const keys = keyColumns(t);
  if (keys.length > 0) return t.rows.filter((r) => keys.some((k) => names.has(norm(r[k]))));
  return t.rows.filter((r) => r.some((cell) => names.has(norm(cell))));
}

/** Columns with one value in every row, for a table of two rows or more. */
const uniformCache = new WeakMap<Table, Set<number>>();
function uniform(t: Table): Set<number> {
  let out = uniformCache.get(t);
  if (out) return out;
  out = new Set();
  if (t.rows.length >= 2) {
    for (let i = 0; i < t.columns.length; i++) {
      const first = t.rows[0][i].trim();
      if (t.rows.every((r) => r[i].trim() === first)) out.add(i);
    }
  }
  uniformCache.set(t, out);
  return out;
}

/**
 * What the table says of a case, from its rows (`rowsFor`). Rows that differ in anything shown,
 * or more than one match without a key column, give a conflict and show nothing.
 */
export function caseFields(t: Table, rows: string[][], c: DatasetCase): CaseFields {
  if (rows.length === 0) return { state: 'missing' };
  if (rows.length > 1 && keyColumns(t).length === 0) return { state: 'conflict', count: rows.length };
  const each = rows.map((r) => fieldsOfRow(t, r, c));
  const first = JSON.stringify(each[0]);
  if (each.some((f) => JSON.stringify(f) !== first)) return { state: 'conflict', count: rows.length };
  return each[0];
}

function fieldsOfRow(t: Table, r: string[], c: DatasetCase): CaseFields {
  const labelAt = columnOf(t, 'label');
  const levelAt = columnOf(t, 'level');
  const reportAt = columnOf(t, 'report');
  const label = labelAt >= 0 ? r[labelAt].trim() : '';
  const level = levelAt >= 0 ? r[levelAt].trim() : '';
  const status = label ? { label, ...(level ? { level: { name: t.columns[levelAt], value: level } } : {}) } : undefined;
  const names = namesOf(c);
  const same = uniform(t);
  const listed: CaseField[] = [];
  t.columns.forEach((name, i) => {
    if (i === labelAt || i === reportAt || (i === levelAt && status)) return;
    if (HIDDEN_COLUMNS.includes(name.toLowerCase()) || same.has(i)) return;
    const value = shown(r[i]);
    if (value && !names.has(value.toLowerCase())) listed.push({ name, value });
  });
  return { state: 'ok', ...(status ? { status } : {}), rows: listed, ...(reportAt >= 0 ? { report: shown(r[reportAt]) } : {}) };
}

/**
 * A cell as the panel shows it: trimmed, with Windows (CRLF) and old Mac (CR) line ends inside it
 * as plain line breaks. A browser draws a lone CR as nothing, so two lines would run together.
 */
function shown(cell: string): string {
  return cell.trim().replace(/\r\n?/g, '\n');
}

/** The table as the dataset keeps it, from the name it was found by and what reading it gave. */
export function tableState(name: string, read: Table | TableFailure): CaseTable {
  if ('error' in read) return { state: 'error', name, error: read.error, ...(read.line ? { line: read.line } : {}) };
  return { state: 'ok', name, columns: read.columns, rows: read.rows };
}

const detailsCache = new WeakMap<object, Map<string, CaseDetails>>();

/** What the panel shows for a case, worked out once per table and case. */
export function caseDetails(table: CaseTable, c: DatasetCase): CaseDetails {
  if (table.state !== 'ok') return table;
  let known = detailsCache.get(table);
  if (!known) detailsCache.set(table, (known = new Map()));
  let out = known.get(c.id);
  if (!out) {
    out = { name: table.name, ...caseFields(table, rowsFor(table, c), c) };
    known.set(c.id, out);
  }
  return out;
}

/**
 * The details of the case on screen, and nothing while a case is opening, none is, or the image on
 * screen (`image`, its name) is not the case's own: the table's values are never shown beside
 * another case's image.
 */
export function detailsOf(
  ds: { table: CaseTable; current: string | null; opening: boolean; cases: DatasetCase[] } | null,
  image: string | null | undefined,
): CaseDetails | null {
  const c = onScreen(ds, image);
  return c ? caseDetails(ds!.table, c) : null;
}

/** The dataset's case on screen: the current case, once open, while its own image is the one shown. */
export function onScreen(ds: { current: string | null; opening: boolean; cases: DatasetCase[] } | null, image: string | null | undefined): DatasetCase | null {
  if (!ds?.current || ds.opening || !image) return null;
  const c = ds.cases.find((x) => x.id === ds.current);
  return c && leafOf(c.image) === image ? c : null;
}
