import { describe, expect, it } from 'vitest';
import { mouseRows } from './mouse';

describe('the mouse and trackpad list', () => {
  it('lists the range from a box with the threshold brush, after the window from a box', () => {
    const rows = mouseRows(false);
    const at = rows.findIndex(([label]) => label === 'Range from a box, with the Threshold brush');
    expect(rows[at]).toEqual(['Range from a box, with the Threshold brush', 'Ctrl-drag']);
    expect(rows[at - 1]).toEqual(['Window from a box, with the Window / Level tool', 'Ctrl-drag']);
  });

  it('names the Mac keys on a Mac', () => {
    const rows = new Map(mouseRows(true));
    expect(rows.get('Range from a box, with the Threshold brush')).toBe('⌘-drag');
    expect(rows.get('Select the segment under the cursor')).toBe('⌥-click');
    expect(rows.get('Zoom')).toBe('⌘+Scroll or pinch');
  });

  it('keeps the rows it had', () => {
    const rows = new Map(mouseRows(false));
    expect(rows.get('Change slice')).toBe('Scroll');
    expect(rows.get('Brush size, with a brush tool')).toBe('Alt+Scroll');
    expect(rows.get('Select segment 1–9')).toBe('1 – 9');
    expect(rows.size).toBe(19);
  });
});
