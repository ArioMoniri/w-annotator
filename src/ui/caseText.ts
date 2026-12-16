/**
 * Words of the case details panel and of the case list, worked out from plain data. Pure, so
 * every state's copy is tested without a browser. The copy is in DESIGN §6.
 */

import type { CaseFlag, CaseStatus } from '../dataset/progress';
import type { CaseDetails } from '../dataset/table';

/** A first line, and a second that says what to do. */
export interface CaseMessage {
  line: string;
  next?: string;
}

/** What the panel says in place of the table's values, or null when it shows them. */
export function caseMessage(d: CaseDetails, dataset: string): CaseMessage | null {
  switch (d.state) {
    case 'none':
      return {
        line: 'No case table in this folder.',
        next: d.top ? 'If cases.csv is in the folder above, open that folder instead.' : `Put a cases.csv in ${dataset} to see each case's details here.`,
      };
    case 'missing':
      return { line: `${d.name} has no row for this case.` };
    case 'conflict':
      return { line: `${d.name} has ${d.count} rows for this case that differ.`, next: 'Fix the table, then open the folder again.' };
    case 'error':
      switch (d.error) {
        case 'encoding':
          return { line: `Couldn't read ${d.name}.`, next: 'Save it as CSV UTF-8, then open the folder again.' };
        case 'size':
          return { line: `${d.name} is over 5 MB, so it isn't shown.`, next: 'Make it smaller, then open the folder again.' };
        case 'quote':
          return { line: `Couldn't read ${d.name}. The quote on line ${d.line} is not closed.`, next: 'Fix it, then open the folder again.' };
        case 'empty':
          return { line: `${d.name} has no rows.`, next: 'Add a row for each case, then open the folder again.' };
        case 'read':
          return { line: `Couldn't read ${d.name}.`, next: 'Open the folder again.' };
      }
      return null;
    case 'ok':
      return null;
  }
}

/** The accessible name of a case row. A row that is not flagged keeps the name it always had. */
export function caseRowName(id: string, hasLabel: boolean, status: CaseStatus | undefined, flagged: boolean): string {
  return [id, hasLabel ? '' : 'no label', status ?? '', flagged ? 'flagged' : ''].filter(Boolean).join(', ');
}

/** A case row's tooltip, with the flag and its note on a second line. */
export function caseRowTitle(base: string, flag: CaseFlag | undefined): string {
  if (!flag) return base;
  return `${base}\n${flag.note ? `Flagged: ${flag.note}` : 'Flagged'}`;
}

interface Counts {
  done: number;
  skipped: number;
  left: number;
  flagged: number;
}

/** The counts line, a pair per item; the flagged count only when there is one. */
export function countParts(c: Counts): string[] {
  const parts = [`${c.done} done`, `${c.skipped} skipped`, `${c.left} left`];
  if (c.flagged > 0) parts.push(`${c.flagged} flagged`);
  return parts;
}

/** Zip for email has something to send: a case done or skipped, or a flag. */
export function canZip(c: Counts): boolean {
  return c.done + c.skipped + c.flagged > 0;
}

/** Ids longer than this are cut in the middle. */
const LONG_ID = 12;

/** A case id in two parts, so a long one is cut in the middle and its end stays in sight. */
export function splitId(id: string): [string, string] {
  if (id.length <= LONG_ID) return [id, ''];
  return [id.slice(0, -5), id.slice(-5)];
}
