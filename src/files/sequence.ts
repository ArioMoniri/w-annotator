/**
 * The MR sequence type of the open image (T1, T2, FLAIR…), written by the
 * annotator. The app cannot tell it from the file, so it is only what the
 * annotator says; it never changes the image or how it is shown.
 */

/** The most a Files row can show next to the image name. */
export const MAX_SEQUENCE = 32;

/** Listed by the image row's sequence chip; Other… takes any other text. */
export const SEQUENCE_TYPES: readonly string[] = [
  'T1',
  'T1 post-contrast',
  'T2',
  'FLAIR',
  'PD',
  'DWI',
  'ADC',
  'SWI',
  'STIR',
  'T2*',
  'CT',
  'PET',
];

/** The text as it is kept: one line, single spaces, no control characters, at most `MAX_SEQUENCE` long. Empty clears it. */
export function cleanSequence(text: string): string {
  return cleanLine(text, MAX_SEQUENCE);
}

/** One line of text: single spaces, no control characters, trimmed, at most `cap` long. */
export function cleanLine(text: string, cap: number): string {
  // Tabs and line breaks count as spaces; every other control character is dropped.
  const printable = Array.from(text, (ch) => {
    const code = ch.codePointAt(0)!;
    if (/\s/.test(ch)) return ' ';
    return code < 0x20 || code === 0x7f ? '' : ch;
  }).join('');
  return printable.replace(/ +/g, ' ').trim().slice(0, cap).trim();
}
