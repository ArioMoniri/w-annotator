/**
 * The "Pancreas and lesions" segment names for a dataset (docs/process/DECISIONS.md, 2026-12-13).
 * Values are permanent once written: 1 PDAC and 2 Pancreas match PANTHER, 3 and 4 split the gland,
 * 5 to 11 are lesion types. Pure functions only; the session decides when the set applies.
 */

export interface LabelDef {
  value: number;
  name: string;
  /** Shown as the row tip and used as the accessible name. */
  tip: string;
  /** Listed only when present or added, unlike rows 1 to 4. */
  lesion: boolean;
}

/** A segment row the set gives: its label value and the name to show. */
export interface LabelRow {
  index: number;
  name: string;
}

export const PDAC = 1;
export const PANCREAS = 2;
export const PARENCHYMA = 3;
export const DUCT = 4;

/** The highest label value a mask can hold. */
const MAX_VALUE = 255;
/** The palette length; colour is `SEGMENT_COLORS[(value - 1) % 12]`. */
const PALETTE = 12;
/** The lowest value a `New segment` can take: the first after the set. */
const FIRST_NEW = 12;

const def = (value: number, name: string, tip: string): LabelDef => ({ value, name, tip, lesion: value > DUCT });

export const PANCREAS_LABELS: readonly LabelDef[] = [
  def(PDAC, 'PDAC', 'Pancreatic ductal adenocarcinoma'),
  def(PANCREAS, 'Pancreas', 'The whole gland outside the lesions'),
  def(PARENCHYMA, 'Parenchyma', 'The gland without duct and lesions. Not fat, SMV, splenic vein or bile duct'),
  def(DUCT, 'Duct', 'Main pancreatic duct lumen (Wirsung, Santorini if seen). Not the common bile duct or splenic vein'),
  def(5, 'PanNET', 'Pancreatic neuroendocrine tumour'),
  def(6, 'IPMN', 'Intraductal papillary mucinous neoplasm'),
  def(7, 'MCN', 'Mucinous cystic neoplasm'),
  def(8, 'SCN', 'Serous cystic neoplasm'),
  def(9, 'SPN', 'Solid pseudopapillary neoplasm'),
  def(10, 'Other cyst', 'Pseudocyst, simple or retention cyst'),
  def(11, 'Other lesion', 'Metastasis, lymphoma, other'),
];

const BASE = PANCREAS_LABELS.filter((l) => !l.lesion);
const LESIONS = PANCREAS_LABELS.filter((l) => l.lesion);

/** The set's entry for a label value, if it has one. */
export function labelFor(value: number): LabelDef | undefined {
  return PANCREAS_LABELS.find((l) => l.value === value);
}

/**
 * A name the file gives a value, or undefined when it gives none, a blank one, or only the
 * `Segment N` the app writes for a row it has no name for. That default says nothing of what
 * the value means, so it neither passes the guard nor stands against the set's name.
 */
function fileName(value: number, names: Record<number, string> | undefined): string | undefined {
  const name = names?.[value]?.trim();
  return name && name !== `Segment ${value}` ? name : undefined;
}

/**
 * The numbering guard: the set applies only when every value in the starting mask
 * has a name in the file or is 1 or 2. Other numberings keep their own names and are never moved.
 * A label numbered another way that the app once saved under `From the files` carries only
 * `Segment N` names, and still fails. A `New segment` the app saved under the set is the
 * exception: from 12 up, the set gives no meaning, and `Segment N` is the name the app gave it.
 */
export function fitsLabelSet(values: readonly number[], names?: Record<number, string>): boolean {
  return values.every((v) => v === PDAC || v === PANCREAS || fileName(v, names) !== undefined || (v >= FIRST_NEW && names?.[v]?.trim() === `Segment ${v}`));
}

/**
 * The segment rows for a mask under the set: rows 1 to 4 always, then every other value present,
 * in value order. A name from the file wins, then the set's name, then `Segment N`. The app's
 * default `Segment N` in a file is not a name (`fileName`), so the set's name takes its place.
 */
export function segmentsFor(values: readonly number[], names?: Record<number, string>): LabelRow[] {
  const all = [...new Set([...BASE.map((l) => l.value), ...values])].sort((a, b) => a - b);
  return all.map((index) => ({ index, name: fileName(index, names) ?? labelFor(index)?.name ?? `Segment ${index}` }));
}

/** The row to start on: Duct when Parenchyma has voxels, otherwise Pancreas. */
export function activeFor(values: readonly number[]): number {
  return values.includes(PARENCHYMA) ? DUCT : PANCREAS;
}

/**
 * Whether a starting mask the set applies to (`fitsLabelSet`) gets the Parenchyma start
 * (Pancreas moved to Parenchyma): Pancreas is present and neither Parenchyma nor Duct is.
 * PDAC, lesion types and New segments may be there too; the move never touches them.
 */
export function needsParenchyma(values: readonly number[]): boolean {
  return values.includes(PANCREAS) && !values.includes(PARENCHYMA) && !values.includes(DUCT);
}

/**
 * What the add menu offers, given the values already listed: the missing rows among 1 to 4,
 * the lesion types not yet listed, and the value a `New segment` takes. That is the lowest
 * free value from 12, skipping any whose colour repeats rows 1 to 4, or null when none is left.
 */
export function addable(listed: readonly number[]): { base: LabelDef[]; lesions: LabelDef[]; next: number | null } {
  const used = new Set(listed);
  let next: number | null = null;
  for (let v = FIRST_NEW; v <= MAX_VALUE; v++) {
    if (!used.has(v) && (v - 1) % PALETTE >= BASE.length) {
      next = v;
      break;
    }
  }
  return {
    base: BASE.filter((l) => !used.has(l.value)),
    lesions: LESIONS.filter((l) => !used.has(l.value)),
    next,
  };
}
