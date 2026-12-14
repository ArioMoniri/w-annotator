/** What the mouse and trackpad do, for the shortcuts list: what it does, then how. */
export function mouseRows(mac: boolean): [string, string][] {
  const mod = mac ? '⌘' : 'Ctrl';
  const alt = mac ? '⌥' : 'Alt';
  return [
    ['Change slice', 'Scroll'],
    ['Change slice, five at a time', 'Shift+Scroll'],
    ['Zoom', `${mod}+Scroll or pinch`],
    ['Zoom the 3D view', 'Scroll or pinch'],
    ['Brush size, with a brush tool', `${alt}+Scroll`],
    ['Pan', 'Middle-drag'],
    ['Window / Level, except with a brush tool', 'Right-drag'],
    ['Brightness and contrast, with the Window / Level tool', 'Two-finger scroll'],
    ['Window from a box, with the Window / Level tool', `${mod}-drag`],
    ['Range from a box, with the Threshold brush', `${mod}-drag`],
    ['Erase with the brush', 'Right-drag or Shift-drag'],
    ['Select the segment under the cursor', `${alt}-click`],
    ['Apply a fill preview', 'Enter'],
    ['Cancel a fill preview or an outline being drawn', 'Esc'],
    ['Maximise a view', 'Double-click'],
    ['Change the view in a pane', 'Click its name'],
    ['Swap two panes', 'Drag a name onto another pane'],
    ['Scroll another view', 'Drag its reference line'],
    ['Select segment 1–9', '1 – 9'],
  ];
}
