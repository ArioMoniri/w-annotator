import type { KeyboardEvent } from 'react';

/** Keys that move focus through a menu's items. */
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

/**
 * Which of `count` items a key moves focus to, from item `at` (-1 when focus is outside):
 * ↑ ↓ step and wrap, Home and End go to the ends. Null for any other key or an empty menu.
 */
export function menuTarget(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = STEPS[key];
  if (step === undefined) return null;
  if (at < 0) return step > 0 ? 0 : count - 1;
  return (at + step + count) % count;
}

/** Arrow keys move through a menu's items. Keys pressed in a menu are not tool shortcuts. */
export function menuKeys(e: KeyboardEvent<HTMLElement>): void {
  if (e.ctrlKey || e.metaKey) return;
  // Esc is handled where the menu is dismissed; everything else stays in the menu.
  if (e.key !== 'Escape') e.stopPropagation();
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)'));
  const next = menuTarget(e.key, items.indexOf(document.activeElement as HTMLElement), items.length);
  if (next === null) return;
  e.preventDefault();
  items[next].focus();
}
