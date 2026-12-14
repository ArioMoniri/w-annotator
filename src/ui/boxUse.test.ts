import { describe, expect, it } from 'vitest';
import { boxUse } from './boxUse';

const keys = (over: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => ({ ctrlKey: false, metaKey: false, shiftKey: false, ...over });

describe('a box drawn with the main modifier', () => {
  it('sets the threshold range with the threshold brush', () => {
    expect(boxUse('threshold', keys({ ctrlKey: true }), false)).toBe('range');
    expect(boxUse('threshold', keys({ metaKey: true }), true)).toBe('range');
  });

  it('still sets the window with the Window / Level tool', () => {
    expect(boxUse('window', keys({ ctrlKey: true }), false)).toBe('window');
    expect(boxUse('window', keys({ metaKey: true }), true)).toBe('window');
  });

  it('uses Cmd on a Mac and Ctrl elsewhere', () => {
    expect(boxUse('threshold', keys({ ctrlKey: true }), true)).toBeNull();
    expect(boxUse('threshold', keys({ metaKey: true }), false)).toBeNull();
  });

  it('is not drawn with Shift held, with no modifier, or with any other tool', () => {
    expect(boxUse('threshold', keys({ ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(boxUse('threshold', keys(), false)).toBeNull();
    for (const tool of ['brush', 'eraser', 'scissors', 'fill', 'crosshair'] as const) expect(boxUse(tool, keys({ ctrlKey: true }), false), tool).toBeNull();
  });
});
