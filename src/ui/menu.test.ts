import { describe, expect, it } from 'vitest';
import { menuTarget } from './menu';

describe('moving through a menu by keyboard', () => {
  it('goes down and up one item, wrapping at both ends', () => {
    expect(menuTarget('ArrowDown', 0, 4)).toBe(1);
    expect(menuTarget('ArrowDown', 3, 4)).toBe(0);
    expect(menuTarget('ArrowUp', 0, 4)).toBe(3);
    expect(menuTarget('ArrowUp', 2, 4)).toBe(1);
  });

  it('jumps to the first and last item with Home and End', () => {
    expect(menuTarget('Home', 2, 4)).toBe(0);
    expect(menuTarget('End', 1, 4)).toBe(3);
  });

  it('starts at the first item going down, and the last going up, when focus is outside', () => {
    expect(menuTarget('ArrowDown', -1, 4)).toBe(0);
    expect(menuTarget('ArrowUp', -1, 4)).toBe(3);
  });

  it('leaves other keys and empty menus alone', () => {
    expect(menuTarget('Enter', 1, 4)).toBeNull();
    expect(menuTarget('a', 1, 4)).toBeNull();
    expect(menuTarget('ArrowDown', -1, 0)).toBeNull();
  });
});
