/**
 * Which cases of a dataset have been handled, kept as a small JSON file in the
 * output folder next to the saved masks, so work can stop and start again and
 * whoever receives the folder sees what was looked at.
 */

import { cleanSequence } from '../files/sequence';
import type { Dataset, StartFrom } from './layout';
import { cleanNote } from './note';

export const PROGRESS_FILE = 'w-annotator-progress.json';

export type CaseStatus = 'done' | 'skipped';

/** Where segment names come from: the label files, or the pancreas and lesions set. */
export type LabelSet = 'files' | 'pancreas';

const LABEL_SETS = new Set(['files', 'pancreas']);

/** The value as a label set, or null when it is not one. */
export function labelSetOf(v: unknown): LabelSet | null {
  return typeof v === 'string' && LABEL_SETS.has(v) ? (v as LabelSet) : null;
}

export interface CaseProgress {
  status: CaseStatus;
  /** When it was marked, as an ISO 8601 time. */
  at: string;
  /** Done only: the saved mask differs from the one the case started from. */
  changed?: boolean;
  /** Done only: what the case started from. */
  start?: StartFrom | 'empty';
  /** The sequence type the annotator wrote for the case's image (T2, FLAIR…), if any. */
  sequence?: string;
  /** Pancreas (2) was moved to Parenchyma (3) when the case opened. */
  parenchyma?: true;
}

/** A case flagged for discussion. It says nothing of the case's status. */
export interface CaseFlag {
  /** When it was flagged, as an ISO 8601 time. Changing the note keeps it. */
  at: string;
  /** One line for the discussion (`cleanNote`); absent when there is none. */
  note?: string;
}

export interface Progress {
  version: 1;
  /** The dataset folder's name. */
  dataset: string;
  /** Where segment names come from; absent in files written before the choice existed. */
  labels?: LabelSet;
  /** Cases flagged for discussion, with or without a status; absent when there are none. */
  flags?: Record<string, CaseFlag>;
  cases: Record<string, CaseProgress>;
}

export function emptyProgress(dataset: string): Progress {
  return { version: 1, dataset, cases: {} };
}

const STATUSES = new Set(['done', 'skipped']);
const STARTS = new Set(['own', 'first', 'empty']);

/** Reads the file's text. Anything damaged or not ours reads as no progress; entries not understood are dropped. */
export function parseProgress(text: string): Progress {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return emptyProgress('');
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return emptyProgress('');
  const top = doc as Record<string, unknown>;
  if (top.version !== 1 || typeof top.cases !== 'object' || top.cases === null) return emptyProgress('');
  const out = emptyProgress(typeof top.dataset === 'string' ? top.dataset : '');
  const labels = labelSetOf(top.labels);
  if (labels) out.labels = labels;
  const flags = parseFlags(top.flags);
  if (flags) out.flags = flags;
  for (const [id, raw] of Object.entries(top.cases as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.status !== 'string' || !STATUSES.has(e.status) || typeof e.at !== 'string') continue;
    const entry: CaseProgress = { status: e.status as CaseStatus, at: e.at };
    if (typeof e.changed === 'boolean') entry.changed = e.changed;
    if (typeof e.start === 'string' && STARTS.has(e.start)) entry.start = e.start as CaseProgress['start'];
    const sequence = typeof e.sequence === 'string' ? cleanSequence(e.sequence) : '';
    if (sequence) entry.sequence = sequence;
    if (e.parenchyma === true) entry.parenchyma = true;
    out.cases[id] = entry;
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The flags of a file: entries with a time are kept, with a note when it is text; null when there are none. */
function parseFlags(raw: unknown): Record<string, CaseFlag> | null {
  if (!isRecord(raw)) return null;
  const out: Record<string, CaseFlag> = {};
  for (const [id, e] of Object.entries(raw)) {
    if (!isRecord(e) || typeof e.at !== 'string') continue;
    out[id] = flagOf(e.at, typeof e.note === 'string' ? e.note : '');
  }
  return Object.keys(out).length > 0 ? out : null;
}

const flagOf = (at: string, note: string): CaseFlag => {
  const clean = cleanNote(note);
  return clean ? { at, note: clean } : { at };
};

/** The file's text: flags and cases sorted by name, two-space indent, a final newline. */
export function serialiseProgress(p: Progress): string {
  const cases: Record<string, CaseProgress> = {};
  for (const id of Object.keys(p.cases).sort()) cases[id] = p.cases[id];
  const flags: Record<string, CaseFlag> = {};
  for (const id of Object.keys(p.flags ?? {}).sort()) flags[id] = flagOf(p.flags![id].at, p.flags![id].note ?? '');
  const labels = p.labels ? { labels: p.labels } : {};
  const flagged = Object.keys(flags).length > 0 ? { flags } : {};
  return `${JSON.stringify({ version: p.version, dataset: p.dataset, ...labels, ...flagged, cases }, null, 2)}\n`;
}

/** A copy of `p` with `id` marked. */
export function mark(p: Progress, id: string, entry: CaseProgress): Progress {
  return { ...p, cases: { ...p.cases, [id]: entry } };
}

/** The first case without a status after `from` in list order, going round to the start; null when all are handled. */
export function nextToDo(ds: Dataset, p: Progress, from: string | null): string | null {
  const n = ds.cases.length;
  const at = from === null ? -1 : ds.cases.findIndex((c) => c.id === from);
  for (let k = 1; k <= n; k++) {
    const c = ds.cases[(at + k + n) % n];
    if (!p.cases[c.id]) return c.id;
  }
  return null;
}

/** Done, skipped, left and flagged, over the cases of the dataset only. A flag does not change the status counts. */
export function tally(ds: Dataset, p: Progress): { done: number; skipped: number; left: number; flagged: number } {
  let done = 0;
  let skipped = 0;
  let flagged = 0;
  for (const c of ds.cases) {
    const s = p.cases[c.id]?.status;
    if (s === 'done') done++;
    else if (s === 'skipped') skipped++;
    if (p.flags?.[c.id]) flagged++;
  }
  return { done, skipped, left: ds.cases.length - done - skipped, flagged };
}
