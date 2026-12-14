import type { ToolId } from '../state/store';

/**
 * What a box drawn on a slice view with the main modifier (⌘ on a Mac, Ctrl elsewhere) is for:
 * the window with the Window / Level tool, the threshold range with the threshold brush.
 * Nothing is written to the mask either way. Null when the press is not a box.
 */
export function boxUse(tool: ToolId, keys: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, mac: boolean): 'window' | 'range' | null {
  if (!(mac ? keys.metaKey : keys.ctrlKey) || keys.shiftKey) return null;
  if (tool === 'window') return 'window';
  if (tool === 'threshold') return 'range';
  return null;
}
