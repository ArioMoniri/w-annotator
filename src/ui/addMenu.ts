import { create } from 'zustand';
import type { SegmentInfo } from '../collab/protocol';
import { addable, labelFor, type LabelDef } from '../dataset/labelset';
import { get, set } from '../state/store';

/** One choice of the add menu: the label value it adds, its name, accessible name and tip. */
export interface AddItem {
  value: number;
  name: string;
  /** The accessible name: the short name, then its full term or definition. */
  label: string;
  tip: string;
}

const item = (l: LabelDef): AddItem => ({ value: l.value, name: l.name, label: `${l.name}, ${l.tip}`, tip: l.tip });

/**
 * What `+` offers with the pancreas and lesions set, given the values already listed: the
 * missing rows among 1 to 4, then the lesion types not yet listed, then `New segment`
 * (null when no value is left for one).
 */
export function addMenu(listed: readonly number[]): { base: AddItem[]; lesions: AddItem[]; fresh: AddItem | null } {
  const { base, lesions, next } = addable(listed);
  return {
    base: base.map(item),
    lesions: lesions.map(item),
    fresh: next === null ? null : { value: next, name: 'New segment', label: 'New segment', tip: `Segment ${next}` },
  };
}

/** A segment row's tip: the set's definition for a row named as the set names it, otherwise its name. */
export function rowTip(seg: SegmentInfo, pancreasSet: boolean): string {
  const def = pancreasSet ? labelFor(seg.index) : undefined;
  return def && def.name === seg.name ? def.tip : seg.name;
}

/** Whether the add menu is open. It is opened by `+` and by the New segment key. */
export const useAddMenu = create<{ open: boolean }>(() => ({ open: false }));

export function openAddMenu(): void {
  // The menu hangs from `+` in the segments panel, so the panel shows first.
  if (!get().panelOpen) set({ panelOpen: true });
  useAddMenu.setState({ open: true });
}

export function closeAddMenu(): void {
  if (useAddMenu.getState().open) useAddMenu.setState({ open: false });
}

/** The New segment action: with the pancreas set it opens the add menu, otherwise `add` runs. */
export function newSegment(add: () => void): void {
  if (get().pancreasSet) openAddMenu();
  else add();
}
