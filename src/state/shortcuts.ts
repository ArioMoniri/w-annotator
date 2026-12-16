import { create } from 'zustand';

/** Everything that has a keyboard shortcut, with its default key. */
export const ACTIONS = [
  { id: 'tool.crosshair', label: 'Crosshair', group: 'Tools', key: 'c' },
  { id: 'tool.pan', label: 'Pan', group: 'Tools', key: 'h' },
  { id: 'tool.zoom', label: 'Zoom', group: 'Tools', key: 'z' },
  { id: 'tool.window', label: 'Window / Level', group: 'Tools', key: 'w' },
  { id: 'tool.measure', label: 'Ruler', group: 'Tools', key: 'r' },
  { id: 'tool.brush', label: 'Brush', group: 'Tools', key: 'b' },
  { id: 'tool.eraser', label: 'Eraser', group: 'Tools', key: 'e' },
  { id: 'tool.threshold', label: 'Threshold brush', group: 'Tools', key: 't' },
  { id: 'tool.scissors', label: 'Scissors', group: 'Tools', key: 's' },
  { id: 'tool.fill', label: 'Fill', group: 'Tools', key: 'f' },
  { id: 'tool.last', label: 'Last tool', group: 'Tools', key: 'space' },
  { id: 'brush.smaller', label: 'Smaller brush', group: 'Tools', key: '[' },
  { id: 'brush.larger', label: 'Larger brush', group: 'Tools', key: ']' },
  { id: 'mask.interpolate', label: 'Fill between slices', group: 'Tools', key: 'i' },
  { id: 'segment.new', label: 'New segment', group: 'Segments', key: 'n' },
  { id: 'segment.next', label: 'Next segment', group: 'Segments', key: '.' },
  { id: 'segment.previous', label: 'Previous segment', group: 'Segments', key: ',' },
  { id: 'mask.outline', label: 'Outline only', group: 'Segments', key: 'o' },
  { id: 'mask.toggle', label: 'Hide or show the mask', group: 'Segments', key: 'x' },
  // Destructive and asked about first, so it has no key until one is chosen.
  { id: 'mask.eraseAll', label: 'Erase all', group: 'Segments', key: '' },
  { id: 'window.next', label: 'Next window preset', group: 'View and file', key: 'p' },
  { id: 'window.previous', label: 'Previous window preset', group: 'View and file', key: 'shift+p' },
  { id: 'window.brighter', label: 'Brighter', group: 'View and file', key: 'shift+arrowup' },
  { id: 'window.darker', label: 'Darker', group: 'View and file', key: 'shift+arrowdown' },
  { id: 'window.moreContrast', label: 'More contrast', group: 'View and file', key: 'shift+arrowright' },
  { id: 'window.lessContrast', label: 'Less contrast', group: 'View and file', key: 'shift+arrowleft' },
  { id: 'view.zoomIn', label: 'Zoom in', group: 'View and file', key: '=' },
  { id: 'view.zoomOut', label: 'Zoom out', group: 'View and file', key: '-' },
  { id: 'view.fit', label: 'Fit to view', group: 'View and file', key: '0' },
  { id: 'slice.previous', label: 'Previous slice', group: 'View and file', key: 'arrowup' },
  { id: 'slice.next', label: 'Next slice', group: 'View and file', key: 'arrowdown' },
  { id: 'slice.back5', label: 'Back 5 slices', group: 'View and file', key: 'pageup' },
  { id: 'slice.forward5', label: 'Forward 5 slices', group: 'View and file', key: 'pagedown' },
  { id: 'view.maximise', label: 'Maximise or restore', group: 'View and file', key: 'm' },
  { id: 'layout.grid', label: 'Layout: 2 × 2', group: 'View and file', key: 'mod+1' },
  { id: 'layout.focus', label: 'Layout: 1 large and 3 stacked', group: 'View and file', key: 'mod+2' },
  { id: 'layout.three', label: 'Layout: 3 side by side', group: 'View and file', key: 'mod+3' },
  { id: 'layout.two', label: 'Layout: 2 side by side', group: 'View and file', key: 'mod+4' },
  { id: 'layout.single', label: 'Layout: single view', group: 'View and file', key: 'mod+5' },
  { id: 'view.panel', label: 'Show or hide segments', group: 'View and file', key: 'mod+\\' },
  { id: 'view.casePanel', label: 'Show or hide case details', group: 'View and file', key: 'mod+shift+l' },
  { id: 'edit.undo', label: 'Undo', group: 'View and file', key: 'mod+z' },
  { id: 'edit.redo', label: 'Redo', group: 'View and file', key: 'mod+shift+z' },
  { id: 'file.openImage', label: 'Open image', group: 'View and file', key: 'mod+o' },
  { id: 'file.openMask', label: 'Open mask', group: 'View and file', key: 'mod+shift+o' },
  { id: 'file.save', label: 'Save mask', group: 'View and file', key: 'mod+s' },
  { id: 'dataset.next', label: 'Next case', group: 'View and file', key: 'alt+arrowdown' },
  { id: 'dataset.previous', label: 'Previous case', group: 'View and file', key: 'alt+arrowup' },
  { id: 'dataset.done', label: 'Done and next case', group: 'View and file', key: 'mod+enter' },
  { id: 'dataset.flag', label: 'Flag for discussion', group: 'View and file', key: 'shift+f' },
  { id: 'help.shortcuts', label: 'Keyboard shortcuts', group: 'View and file', key: '?' },
  { id: 'app.settings', label: 'Settings', group: 'View and file', key: 'mod+,' },
] as const;

export type ActionId = (typeof ACTIONS)[number]['id'];
export type Bindings = Record<ActionId, string>;

/** Keys that stay fixed: digits pick segments, Escape closes and cancels. */
const RESERVED = new Set(['escape', 'enter', 'tab', '1', '2', '3', '4', '5', '6', '7', '8', '9']);

const STORAGE_KEY = 'w-annotator:shortcuts';

export function defaultBindings(): Bindings {
  const out = {} as Bindings;
  for (const a of ACTIONS) out[a.id] = a.key;
  return out;
}

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** One spelling for a key press, e.g. "mod+shift+z", "[", "space", "arrowup". Null for bare modifiers. */
export function comboFromEvent(e: KeyLike): string | null {
  let key = e.key;
  if (key === 'Control' || key === 'Meta' || key === 'Shift' || key === 'Alt' || key === 'Dead' || key === 'Unidentified') return null;
  if (key === ' ') key = 'space';
  key = key.toLowerCase();
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  // Shift is part of typing a symbol such as "?" or "{", so it only counts for named keys and letters.
  const symbol = key.length === 1 && !/[a-z0-9]/.test(key);
  if (e.shiftKey && !symbol) parts.push('shift');
  parts.push(key);
  return parts.join('+');
}

/** What is going on when Esc is pressed. */
export interface EscapeState {
  /** The key is being held and this is one of its repeats. */
  repeat: boolean;
  /** A menu, popover or dialog is open. */
  overlay: boolean;
  /** A pointer button is down: a stroke, a pan, an outline or any other drag is under way. */
  dragging: boolean;
  /** A fill preview is waiting for a yes or a no. */
  preview: boolean;
  maximised: boolean;
  /** An edit tool is in hand. */
  editTool: boolean;
}

/**
 * The one rule for an Esc press that reaches the app's own key handler, that is, one no text
 * field, menu, popover or dialog stopped on the way. While one of those is still open the press
 * is theirs, and a drag keeps it for itself. Only a press that none of them
 * took reaches the views, where it cancels a fill preview, or else restores a maximised view,
 * or else puts an edit tool down. A held key counts once.
 */
export function escapeGoesTo(s: EscapeState): 'nothing' | 'preview' | 'maximise' | 'tool' {
  if (s.repeat || s.overlay || s.dragging) return 'nothing';
  if (s.preview) return 'preview';
  if (s.maximised) return 'maximise';
  return s.editTool ? 'tool' : 'nothing';
}

/**
 * Whether Show or hide case details acts: only with a dataset open, and never while a pointer
 * button is down, so a slip in the middle of a stroke, pan or drag does not resize the views.
 */
export function casePanelKeyActs(s: { dataset: boolean; dragging: boolean }): boolean {
  return s.dataset && !s.dragging;
}

export function isReserved(combo: string): boolean {
  return RESERVED.has(combo);
}

export function actionFor(bindings: Bindings, combo: string): ActionId | null {
  for (const a of ACTIONS) if (bindings[a.id] === combo) return a.id;
  return null;
}

/**
 * Gives `combo` to `id`. If another action had it, that action is left without
 * a key and its id is returned so the caller can say so.
 */
export function rebind(bindings: Bindings, id: ActionId, combo: string): { bindings: Bindings; displaced: ActionId | null } {
  const next = { ...bindings };
  const displaced = actionFor(bindings, combo);
  if (displaced && displaced !== id) next[displaced] = '';
  next[id] = combo;
  return { bindings: next, displaced: displaced && displaced !== id ? displaced : null };
}

const NAMES: Record<string, string> = {
  space: 'Space',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  pageup: 'Page Up',
  pagedown: 'Page Down',
  backspace: 'Backspace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
};

export function formatCombo(combo: string, mac: boolean): string {
  if (!combo) return '—';
  return combo
    .split('+')
    .map((part, i, all) => {
      if (part === '' && i === all.length - 1) return '+';
      if (part === 'mod') return mac ? '⌘' : 'Ctrl';
      if (part === 'alt') return mac ? '⌥' : 'Alt';
      if (part === 'shift') return 'Shift';
      return NAMES[part] ?? (part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1));
    })
    .join(mac ? ' ' : '+');
}

/** Key names as `aria-keyshortcuts` spells them (UI Events `key` values). */
const ARIA_NAMES: Record<string, string> = {
  mod: 'Control',
  alt: 'Alt',
  shift: 'Shift',
  space: 'Space',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  backspace: 'Backspace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  enter: 'Enter',
};

/** A combo as `aria-keyshortcuts` wants it, e.g. "Control+Shift+L"; '' when the action has no key. */
export function ariaKeys(combo: string, mac: boolean): string {
  if (!combo) return '';
  return combo
    .split('+')
    .map((part, i, all) => {
      if (part === '' && i === all.length - 1) return 'Plus';
      if (part === 'mod' && mac) return 'Meta';
      return ARIA_NAMES[part] ?? (part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1));
    })
    .join('+');
}

function load(): Bindings {
  const base = defaultBindings();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    for (const a of ACTIONS) {
      const v = saved[a.id];
      if (typeof v === 'string') base[a.id] = v;
    }
  } catch {
    /* no saved shortcuts, or storage is unavailable */
  }
  return base;
}

function save(bindings: Bindings): void {
  try {
    const changed: Record<string, string> = {};
    for (const a of ACTIONS) if (bindings[a.id] !== a.key) changed[a.id] = bindings[a.id];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(changed));
  } catch {
    /* the change still applies for this session */
  }
}

export const useShortcuts = create<{ bindings: Bindings }>(() => ({
  bindings: typeof localStorage === 'undefined' ? defaultBindings() : load(),
}));

export function setShortcut(id: ActionId, combo: string): ActionId | null {
  const { bindings, displaced } = rebind(useShortcuts.getState().bindings, id, combo);
  useShortcuts.setState({ bindings });
  save(bindings);
  return displaced;
}

/** Replaces every binding at once, for undoing a change. */
export function setShortcuts(bindings: Bindings): void {
  const next = { ...bindings };
  useShortcuts.setState({ bindings: next });
  save(next);
}

/** What to tell the user after `combo` went to `id` and `displaced` lost it. Empty when nothing was displaced. */
export function rebindNote(id: ActionId, combo: string, displaced: ActionId | null, mac: boolean): string {
  if (!displaced) return '';
  const verb = id.startsWith('tool.') && id !== 'tool.last' ? 'now selects' : 'is now';
  return `${formatCombo(combo, mac)} ${verb} ${labelOf(id)}. ${labelOf(displaced)} has no shortcut.`;
}

export function resetShortcuts(): void {
  const bindings = defaultBindings();
  useShortcuts.setState({ bindings });
  save(bindings);
}

export function labelOf(id: ActionId): string {
  return ACTIONS.find((a) => a.id === id)?.label ?? id;
}
