/**
 * The note kept with a case flagged for discussion: one line, saved in the progress file
 * and sent with Zip for email, so it is kept short and plain.
 */

import { cleanLine } from '../files/sequence';

/** The most a note keeps. */
export const MAX_NOTE = 200;

/** The note as it is kept: one line, single spaces, no control characters, at most `MAX_NOTE` long. Empty means none. */
export function cleanNote(text: string): string {
  return cleanLine(text, MAX_NOTE);
}
