# W Annotator — Design Spec

Desktop (Tauri + React), dark-first, built on Cornerstone3D. This document is the source of truth for layout, tokens, components, motion and copy. `Mod` means ⌘ on macOS and Ctrl elsewhere.

Assumptions to confirm with engineering are marked **[assumption]**.

---

## 1. Principles

1. **The image is the interface.** Viewports take every pixel that chrome does not strictly need. Viewport backgrounds are pure black; chrome is quieter than the image.
2. **One thing at a time.** Only the active tool's options are visible. Everything else is one click or one key away, never on screen by default.
3. **Nothing moves unless you moved it.** Tool changes, toasts and presence never reflow or resize a viewport. The image is never animated, faded, or scaled by the UI.
4. **Colour belongs to the data.** Chrome is neutral grey with a single accent. Saturated colour is reserved for segments and collaborators.
5. **Say it plainly.** Short labels, real units (HU, mm, %), no jargon the reader did not bring with them.

---

## 2. Layout

Minimum window 1024 × 640 for the web build. The desktop window can be made as small as 960 × 600 (`tauri.conf.json`), and the layout is checked there too. All sizes in CSS px.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ TOP BAR  44                                                                  │
├────┬─────────────────────────────────────────────────────────┬───────────────┤
│    │ TOOL OPTIONS STRIP  40 (spans the case details column)  │               │
│ T  ├──────────┬────────────────────────┬─────────────────────┤  RIGHT PANEL  │
│ O  │ CASE     │ Axial                  │ Sagittal            │  264          │
│ O  │ DETAILS  │                        │                     │  Segments     │
│ L  │ 240      ├────────────────────────┼─────────────────────┤               │
│ 48 │ (dataset │ Coronal                │ 3D                  │               │
│    │  only)   │                        │                     │               │
├────┴──────────┴────────────────────────┴─────────────────────┴───────────────┤
│ STATUS BAR  26                                                               │
└──────────────────────────────────────────────────────────────────────────────┘
```

CSS grid on the app shell:

```css
.app {
  display: grid;
  grid-template-columns: var(--rail-w) var(--case-w) minmax(0, 1fr) var(--panel-w);
  grid-template-rows: var(--topbar-h) var(--strip-h) minmax(0, 1fr) var(--status-h);
  grid-template-areas:
    "top   top   top   top"
    "rail  strip strip panel"
    "rail  case  view  panel"
    "stat  stat  stat  stat";
  height: 100vh; background: var(--bg-app);
}
.app[data-panel="closed"] { --panel-w: 0px; }
.app:not([data-case="open"]) { --case-w: 0px; }
/* With a recovery or room-review bar: 'rail strip strip panel' 'rail case recover panel' 'rail case view panel' */
```

`data-case="open"` when a dataset is open and the case details are not folded; whether an image is open is not a condition, so the column is in the grid before the first case is fitted. Space for the views with both panels open: 472 px at 1024 wide, 408 at 960.

### 2.1 Top bar — 44 high, `--bg-surface`, bottom border

Left to right. The bar is the window drag region (`data-tauri-drag-region`); every control inside opts out. On macOS with overlay title bar, pad left 78 for the traffic lights.

| Slot | Content | Size |
|---|---|---|
| Left | While a dataset is open: the **case details toggle** first, an icon button with `PanelLeft` 16, 8 before the File name (see 2.8). Then the **File name** button: `chest_ct_014.nii.gz` + unsaved dot (6px, `--text-2`). Opens the File menu. Mask name follows in `--text-3` after a `·`. Truncate middle, max 320 wide; with the toggle there, at most `calc(50vw - 84px - 8px - var(--topbar-lead))`, so it stops 8 short of the centred layout switcher (`--topbar-lead` is the 44 px taken before it). | 28 high |
| Centre | **Layout switcher**: 5-option segmented icon control — 2 × 2, 1 large + 3 stacked, 3 side by side, 2 side by side, Single. Each icon is the layout drawn small. Centred on the bar, whatever is to its left and right. `Mod+1` … `Mod+5`, rebindable. | 28 high, 32 per segment |
| Right | **Avatar stack** (only when in a room) → **Room button** → **Panel toggle** (icon). | 28 high, 8 gap |

Room button: outside a room it is a secondary button labelled `Share`. In a room it becomes a tinted pill `● KDR-482` (green 6px dot = connected, amber = reconnecting) that opens the room popover.

File menu items: Open image… (Mod+O), Open mask… (Mod+Shift+O), Save mask (Mod+S), Save mask as… (Mod+Shift+S), Keyboard shortcuts (?), Appearance, Close.

Appearance is a row in the menu, not an item: the label `Appearance` and a three-way segmented control `Light` / `Dark` / `System`. Choosing one applies at once and leaves the menu open. Default is System, which follows the operating system live. See 3.2.

### 2.2 Tool rail — 48 wide, `--bg-surface`, right border

Icon buttons 36 × 36, 6px inset, 2px gap, icons 18px with 1.5px stroke. Three groups separated by a 1px divider with 6px margin. Tooltip opens to the right after 400 ms (immediately if another tooltip was shown within the last 300 ms).

| Group | Tool | Key |
|---|---|---|
| Navigate | Crosshair | C |
| | Pan | H |
| | Zoom | Z |
| | Window / Level | W |
| Edit | Brush | B |
| | Eraser | E |
| | Threshold brush | T |
| | Scissors | S |
| | Fill | F |
| Bottom (pinned) | Undo | Mod+Z |
| | Redo | Mod+Shift+Z |

Edit tools are disabled until a mask exists (opening an image with no mask creates an empty mask on first use of `Add segment`).

### 2.3 Tool options strip — 40 high, `--bg-surface`, bottom border

Always present at a fixed height so switching tools never resizes a viewport. Left: tool name in `--text-2` (13/500), then a 1px divider, then that tool's controls with 16 gap. Tools without options show a one-line hint in `--text-3` instead.

| Tool | Controls (left to right) |
|---|---|
| Crosshair | Hint: `Click to move all views to a point.` |
| Pan | Hint: `Drag to move the image.` |
| Zoom | Hint: `Drag up or down to zoom.` + `Fit` button |
| Window / Level | Preset select (the same list as the window menu in the status bar, 2.6; `Custom` when the window is no preset) · `W` number · `L` number · `Reset` (the Auto window) · hint `Ctrl-drag a box to set the window from it.` (`⌘-drag` on a Mac; the hint is shown whole or not at all: where it has no room it becomes the tooltip of the `W` and `L` fields, shown on hover and while either field has the focus). Ctrl-drag (⌘-drag) on a slice view draws a box, a dashed white line with a dark edge in the layer the scissors outline uses; on release the window becomes the 1st–99th percentile of the values under it on that slice. Esc drops the box. Nothing is written. On a trackpad a two-finger scroll changes the level (up and down) or the width (sideways) instead of the slice; Shift+scroll changes slice. |
| Brush | Size slider 1–100 px + number · Shape segmented `Circle / Sphere` · Paint over segmented `Everything / Empty only / Only…` (default Everything on each launch; with Empty only a stroke never takes voxels from another segment; `Only…` is a list of the other segments set into the control as its third choice, and with one chosen a stroke stays inside that segment). The choice holds while its segment is listed and is not the one being painted; otherwise it goes back to Everything with a toast. Opening a dataset case (a pick, Next or Previous, Done and next, Skip) keeps it when the new case lists that segment and does not open on it, so `Only Parenchyma` stays from case to case. Erasing is never limited. Hint `Right-drag erases.` Below 1440 wide the hint gives way, then the field labels, then Paint over becomes one list with the same choices, so nothing is cut off. The size slider stays at every width, 64 wide below 1440. · `Fill between slices` button, with that one name at every width. |
| Fill preview (any tool) | While a fill between slices is shown and not yet done, the strip holds only: `Preview: 1.2 mL between axial slices.` · primary `Apply` · secondary `Cancel`. The proposal is drawn on the slice views as diagonal stripes of the segment colour at two strengths, with no outline, from a buffer that is not the mask. Enter applies, Esc cancels; choosing another tool or segment, painting, undo, redo or saving cancels with a toast. Scrolling, zoom and window work as usual. |
| Eraser | Size slider + number · Shape `Circle / Sphere` · Checkbox `Active segment only` |
| Threshold brush | Range dual slider + two numbers (image units) · Size slider + number · Paint over select (`Everything`, `Empty only`, `Only <segment>` for each other segment) · hint `Ctrl-drag a box to set the range from it.` (`⌘-drag` on a Mac; shown whole or not at all: where it has no room it joins the tooltip of the Range field). Ctrl-drag (⌘-drag) on a slice view draws a box, the same outline as the window box with no fill; on release the range becomes the 5th–95th percentile of the values under it on that slice, and the two numbers show it at once. A box with fewer than 20 values, or one that misses the image, is refused with a toast and the range stays. Nothing is painted and no undo step is made. A CT opens on −20 to 250 HU; the next CT keeps the range last used, clamped to its values. Other images start as before. |
| Scissors | Shape `Rectangle / Circle / Freehand / Sphere` · Action `Erase inside / Erase outside / Fill inside` (no Erase outside for Sphere) · Depth `This slice / All slices` (not for Sphere) · Paint over select, only with Fill inside. Freehand: drag a loop, release to close it; where it crosses itself the even-odd rule decides. The outline being drawn is a dashed white line with a dark edge, in a layer over the view. Esc while dragging drops it. Erasing changes the active segment only. A cut that changed something not on screen answers with a toast and Undo: a cut through all slices, and Erase outside on one slice when part of what it erased was beyond the edge of the view. |
| Fill | Action `Fill area / Remove island / Keep island` · Paint over select, only with Fill area · hint for the action. An island is a piece of the active segment joined through voxel faces, in 3D. |

**When the strip is tight.** The strip never scrolls, wraps or cuts a control off, and it never shortens a word: one control has one name at every width. It tightens in steps, each tried before the frame is painted, until its controls fit:

| Step | What gives way |
|---|---|
| 1 | Hints and field labels. A hint that names a gesture (Window / Level) becomes a tooltip instead of going. |
| 2 | Gaps close to 8, units go, and a segmented control with three or more options (Scissors shape and action, Fill action, the brush's Paint over) becomes a list: a `select` with the same accessible name and the same options in full. |
| 3 | Every segmented control becomes a list, sliders go (the number fields stay; the brush keeps its size slider, 64 wide), and the chip keeps only its swatch. |

A list made this way shows the option in use, is at most 132 wide, and gives the keyboard back to the tool shortcuts after a choice. At 1024 wide the scissors strip reads `Freehand ▾ · Erase outside ▾ · This slice / All slices`. Do not add a control to the brush strip without removing one.

The chip names the paint over limit for tools that add voxels: `Tumour, inside Liver` or `Tumour, empty only`.

Alt-click on a slice view, with any tool, makes the segment under the cursor the active one. Its row scrolls into view and is tinted once (`--accent-soft`, 600 ms, as a new row). Hidden segments are not picked; nothing is painted.

Right edge of the strip, always: active segment chip (swatch + name), so the user always knows what they are painting. Click focuses the segment list.

### 2.4 Viewport grid — fills the rest, `--bg-app`

- 2 × 2, equal cells, 2px gap showing `--bg-app`. Each cell is `#000`.
- Order: Axial (top-left), Sagittal (top-right), Coronal (bottom-left), 3D (bottom-right).
- Active viewport: 1px inset outline `--accent`. Hovered: 1px inset `--border-strong`. Otherwise none.
- Corner overlays, 8px inset, 11px mono, `--text-2` with a 1px black text shadow, `pointer-events: none`. The view name and the slice counter each sit on a chip of `--bg-label`, 20 high, 4px padding left and right, radius 4, so they stay readable over a bright or noisy image: `--text-2` keeps 4.5:1 on it even over a white pixel. The chip is no larger than its text needs, is the same in both themes, and never fades or moves:
  - top-left: orientation name (`Axial`) — coloured dot matches the reference line colour for that plane. It is a button: it opens the view picker (Axial, Sagittal, Coronal, 3D), and dragging it onto another pane swaps the two
  - top-right: maximise button (24 × 24, appears on viewport hover or focus only)
  - bottom-left: `Slice 84 / 212`
  - edge midpoints: orientation letters `A P R L S I`, `--text-3`
- **Double-click** a viewport (or press `M`) to maximise; same again, or `Esc`, restores. With an edit tool active, double-click is still maximise — strokes start on pointer move, not on click.
- Scroll = slice. Mod+scroll = zoom. Middle-drag = pan. Right-drag = window/level. These work regardless of the active tool, except that with the brush or threshold brush right-drag erases, as Shift-drag does. With the Window / Level tool only: a two-finger trackpad scroll is the window, and Mod-drag is a box to take the window from. With the threshold brush, Mod-drag is a box to take the range from.
- Trackpad: two-finger scroll = slice, in proportion to distance (or pan, by a setting); pinch = zoom about the pointer. Shift+scroll = five slices at a time. Alt+scroll = brush size while a brush tool is active. In the 3D view scroll and pinch zoom. A sideways swipe does nothing. The window itself never scrolls or zooms.
- The brush cursor is a 1px ring in the active segment colour with a 1px black halo.
- Focus layout: the first pane takes the left 3/4; the other three stack in the right 1/4.

**Layouts.** Five layouts: 2 × 2 (default), 1 large + 3 stacked, 3 side by side, 2 side by side, single. The view order (default Axial, Sagittal, Coronal, 3D) fills the panes in reading order; a layout with fewer panes leaves the last views off screen. Any pane can show any view: picking a view that is on screen elsewhere swaps the two, so a view is never shown twice. Maximise shows one view alone and restores the layout afterwards; picking a layout also leaves maximise. The layout and the order are kept between launches; maximise is not.

- Panes are rectangles in whole pixels, computed in `src/viewer/layout.ts` and set on each pane by script. No pane is sized by CSS grid or flex: webviews resolve those differently (in WebKit the old maximise, a spanning grid cell beside hidden ones, came out as a strip).
- Changing layout, swapping and resizing never change what a view shows: same slice, same window, same **millimetres per screen pixel**, same point at the centre. A larger pane shows more around the image, not a bigger image. `Fit` is the way to fill a pane.
- Two views are the exception, because a bigger image is what they are for: the view in the large pane of 1 large + 3 stacked, and a maximised view. The image grows by as much as an image fitted to the pane would: a fitted image stays fitted, a zoomed one stays as far zoomed in. Slice, window and the point at the centre stay. Leaving shrinks it by the same amount, so a view that was not touched comes back exactly as it was. The large pane enlarges from the pane the view has in 2 × 2, and the three stacked views are sized as in 2 × 2; swapping a view into the large pane enlarges it and the one swapped out shrinks back. Maximise goes on top of the large pane. An image opened in any layout ends up as if it had been opened in 2 × 2 and moved there. While a view is enlarged, resizing the window or the panel keeps millimetres per pixel as everywhere else.
- A view that is off screen is not drawn. It keeps its slice and zoom and follows jumps made meanwhile.

**Reference lines.** Each plane shows two thin lines, one for each of the other planes on screen, in that plane's colour. They leave a 24 px gap around the point where they would cross and stop 28 px short of the pane's edge, clear of the orientation letters. Dragging a line scrolls the plane it stands for. The planes stay orthogonal: there is no rotation handle and no oblique reslice (rotating a plane makes left and right easy to mistake).

- Setting `Show reference lines`: `Always` / `On hover` (default: while the pointer is over the views) / `With crosshair tool only`. The crosshair tool always shows them.
- With the crosshair, pan, zoom or window tool a line can be dragged. With the ruler or an edit tool the lines are display only, so a stroke that starts on a line is still a stroke.

### 2.5 Right panel — 264 wide, `--bg-surface`, left border, collapsible (Mod+\\)

Above Segments sits **Files**, a section that folds to its 36 px heading: one 28 px row for the image, then one per mask. A mask row starts with a radio mark (filled: the mask being edited), then a type icon, the short name (full name and size in the tooltip, an accent dot when unsaved), and on hover an eye and a `…` menu. Masks that are not being edited are drawn as 2 px outlines in one neutral colour each (white, pale blue, pale pink); the row's icon shows that colour on black. The `…` menu of the mask being edited ends with `Erase all…`, after `Save…` (not on other masks or the image row). It asks first (`danger` confirm, copy in 6.7), then empties every segment as one undo step; locked segments keep their voxels and every row stays. In a room everyone gets it as one edit. It is disabled, with the reason as its tooltip, when the mask is empty or for a guest viewing through the host.

The image row always carries a **sequence type** chip at its right end, before the row's buttons: an 11 px mono chip with a 1 px outline. Until a type is set it reads `Type`, with a dashed `--border` outline and `--text-3` text, so it stays quiet; once set it shows the type with a solid `--border` outline and `--text-2` text, and the tooltip adds `Sequence: {type}`. Hover and an open list raise it to `--border-strong` and `--text-1`. A click opens a menu below the row listing T1, T1 post-contrast, T2, FLAIR, PD, DWI, ADC, SWI, STIR, T2*, CT and PET (the one in use marked with `--bg-active`), then `Other…` and, when a type is set, `Clear`. The menu scrolls when the window is short. `Other…` opens a field in place of the name, starting from the type in use, for any text up to 32 characters; Enter or leaving the field keeps it, Escape leaves it as it was, empty text clears it. The app never guesses the type from the file, and it never changes the image or its window.

```
┌ Segments                        [+] ┐  header 40
├─────────────────────────────────────┤
│ ■ 1  Liver                    👁 🔒 │  rows 32
│ ■ 2  Tumour                   👁 🔒 │
│ ■ 3  Segment 3                👁 🔒 │
│  …scrolls                           │
├─────────────────────────────────────┤
│ Opacity            ━━━━━●━━━   60%  │  footer 96, pinned
│ ☐ Outline only                      │
└─────────────────────────────────────┘
```

- Header: title `Segments` (13/600) and an `Add segment` icon button.
- List scrolls; footer is pinned and holds the two mask-wide display settings: Opacity (0–100 %, default 60) and `Outline only`.
- Row context menu (right-click or `⋯` on hover): Rename, Change colour, Show only this, Go to segment · group `Refine`: Grow…, Shrink…, Smooth…, Fill holes, Keep largest island, Remove small islands…, Split into separate segments · Combine…, Measurements · Clear, Delete. Items ending in `…` swap the menu for a small popover with the segment name, one number field (mm, or mm³ for islands; the last value is remembered), `Cancel` and `Apply`. Combine shows a segment picker and `Add`.
- Each row shows the segment's volume at the right in 11px mono `--text-2` (`12.4 mL`; `320 mm³` under 0.5 mL; nothing when empty). It updates shortly after edits stop and gives way to the row actions on hover and focus.
- Measurements sheet (wide modal): table of Segment, Volume, Voxels, Mean ± SD, Min, Max for every segment, a one-line note, `Copy as CSV` and `Done`. On a CT (as decided in 2.6) the header reads `Mean ± SD (HU)`, the note says HU, and the CSV columns are `Mean (HU)`, `SD (HU)`, `Min (HU)`, `Max (HU)`. Otherwise intensities carry no unit.
- Empty: `No segments yet.` + text button `Add segment`.

**Segment names in a dataset.** The Dataset section has a `Segment names` select under `Start from`: `From the files` (default) or `Pancreas and lesions`. It applies to dataset cases only, is kept in the Save to folder's progress file, and changing it reopens the case on screen as `Start from` does. With `Pancreas and lesions`, and only when every value in the case's mask has a name in the file or is 1 or 2:

- Values are fixed: 1 PDAC, 2 Pancreas, 3 Parenchyma, 4 Duct, then lesion types 5 PanNET, 6 IPMN, 7 MCN, 8 SCN, 9 SPN, 10 Other cyst, 11 Other lesion. Colour is the palette by value (3.1); no new tokens. A name in the file wins over the set's name; the `Segment N` the app writes for an unnamed row is not a name.
- Rows 1–4 are always listed, so keys `1`–`4` match the values. Lesion types are listed when present or added. The case opens on Duct when Parenchyma has voxels, otherwise on Pancreas. A row named as the set names it has the set's definition as its tooltip.
- A label holding Pancreas and neither Parenchyma nor Duct has Pancreas moved to Parenchyma on opening, as one undo step; the unsaved dot shows. PDAC, lesion types and New segments may be there too, and only Pancreas voxels change. The first case of each dataset opened says so in a toast with Undo. A mask saved for a case marked done is never moved, nor a case opened in a room.
- `Add segment` (and `N`) opens a menu below the button instead of adding at once (same box as the window menu: `--bg-raised`, `--shadow-2`, 13px, scrolls when short): the missing rows among 1–4, a divider, the group title `Lesion types` with the lesion types not yet listed, a divider, then `New segment` (the lowest free value from 12 whose colour is not one of rows 1–4). Each item has its value at the right in 11px mono `--text-3`, as the window menu's numbers. The button carries `aria-haspopup="menu"` and `aria-expanded`; focus goes to the first item; ↑ ↓ Home End move, Enter chooses, Esc closes and Tab leaves, and focus goes back to `+`. Each item's accessible name is its name and its full term (`PanNET, Pancreatic neuroendocrine tumour`).
- A mask numbered otherwise keeps its own names, is not moved, and says so once.
- In a dataset, moving on from a case still as it opened (no edits, no other mask unsaved) does not ask to save, and Skip does not ask. A case started from another scan's label still asks, because that label is new for this case.
- With the Dataset section open on a short window, the case list gives way first, down to 52 px (it scrolls), so Segments keeps its four rows and the footer in sight from 720 px tall up. Below 720 the segment list gives way too, so no section overlaps another down to the desktop window’s least height of 600.

**Flags in the Dataset section.**

- A case flagged for discussion ends its row with `Flag` 12 in `--text-2`, pushed right (8 after `no label` when both are there). The row has `data-flagged="true"`; its accessible name adds `flagged` last (`p1_0002, done, flagged`) and its tooltip a second line, `Flagged` or `Flagged: {note}`. Rows not flagged keep their name exactly.
- The counts line adds ` · {f} flagged` only when f > 0. Each `{n} word` pair never wraps inside; the line may take a second line, and the extra height comes from the case list first.
- `Zip for email…` is enabled when done + skipped + flagged > 0.
- No filter, no sort by flag, no menu item.

### 2.6 Status bar — 26 high, `--bg-surface`, top border

11px mono, tabular numerals, `--text-2`, items 16 apart. Values update live under the pointer; show `—` when the pointer is outside a viewport. Each item has a fixed min-width so the bar does not jitter.

Left: `Slice 84 / 212` · `X 212  Y 148  Z 84` · `Value −412 HU` · `Segment Liver`
Right: `W 400  L 40  Soft tissue` · `Zoom 125%` · sync status (`Saved`, `Unsaved changes`, or in a room `Synced` / `Reconnecting…`)

**Window and zoom are buttons.** Each is the read-out itself with a 10 px chevron: 20 high, `--bg-hover` on hover and while open, the bar's inset focus ring. A click, Enter or Space opens a menu (`--bg-raised`, `--shadow-2`, 13px UI font) above the bar with its right edge on the button's; it fades in from 4px below, scrolls inside itself when taller than the room above the bar, and closes on a choice, Esc or a click elsewhere. Focus goes to the item in use; ↑ ↓ Home End move through the items; Esc gives the focus back to the button. Both work with any tool.

- **Window menu.** Row `Presets for` with a segmented `CT / MR` (set from the image's values; the user can overrule it). Then the presets as radio items, each with its `W … L …` at the right in 11px mono `--text-3` (`--text-2` on the item in use, focused or pointed at, where `--text-3` is under 4.5:1), the one in use on `--bg-active`. CT list: Soft tissue, Abdomen, Liver, Pancreas (W 350 L 40, the soft-tissue window published pancreas CT studies use; there is no dedicated standard), Pancreas, narrow (W 150 L 65, chosen by the project for low-attenuation lesions on a contrast-enhanced scan, not a published preset), Lung, Bone, Brain, Stroke, Subdural · saved presets · Auto, Full range. MR list: Auto, Full range · Mid range, Bright fluid, Dark detail (worked out from the image; none shares a name with a CT preset) · saved presets. A saved preset has a 20 px `×` at the end of its row (`Remove preset <name>`); removing keeps the menu open. Last item: `Save current as preset…`.
- **Save dialog.** Small modal `Save window as preset`: the window in mono (`W 1600 L −550`), one `Name` field (24 characters), `Cancel`, primary `Save`. Enter saves. A name in use, an empty name or a full list (12) shows the reason in `--danger` under the field.
- **Zoom menu.** `Zoom in`, `Zoom out` (the menu stays open for these), divider, `Fit`, `Actual size`, each with its key at the right. They act on the active view, about its centre. Actual size is one voxel on one screen pixel and is disabled for the 3D view.
- A CT opens on Soft tissue (W 400 L 40). When the image before was a CT too, the window last used is kept instead. Display only: voxels never change. Whether an image counts as CT follows `Presets for`: the choice made, or else the guess from its values. The same rule decides HU in the status bar, the Measurements sheet and its CSV, and the threshold brush's start range.
- The read-out shows the name of the preset in use in `--text-1`, and no name when the window is none of them. On a narrow bar the name is the first thing to leave; the window itself never leaves.

### 2.7 Empty state (no image open)

Rail, strip, right panel and status bar are hidden; only the top bar (app name, no switcher) and one centred block remain.

```
            ┌─────────────────────────────────────────────┐
            │                                             │
            │                  [ icon 32 ]                │
            │                                             │
            │         Drop an image and a mask            │   20/600
            │   MHA, NIfTI, NRRD or a DICOM folder.       │   13, --text-2
            │   The mask is optional.                     │
            │                                             │
            │      [ Open image ]   [ Open mask ]         │
            │                                             │
            └─────────────────────────────────────────────┘
               Join a room · Open the sample · Settings      text buttons
                      Recent                                 up to 5 rows, if any
```

- Drop zone: 560 × 320 max (shrinks to 80 % of width), 1px dashed `--border-strong`, radius `--radius-lg`, centred.
- `Open image` is the primary button, `Open mask` secondary and disabled until an image is loaded.
- `Open the sample` opens the scan the welcome tour uses, without the tour, so someone who skipped the tour can still find it.
- Appearance: the same three-way control, icons only (sun, moon, monitor; 28 × 24 each), in the bottom-right corner, 12 from the edges. Tooltips: `Light appearance`, `Dark appearance`, `Match system appearance`.
- The whole window is the real drop target; the box is the affordance. Once an image is open, dragging a file over the app shows a full-window overlay: `Drop to add as mask` or `Drop to replace image`, decided by file type and dimensions.

---

### 2.8 Case details (left) — 240 wide, `--bg-surface`, right border, foldable (Mod+Shift+L)

Shown only while a dataset folder is open: what the dataset's own `cases.csv` says about the case on screen, its flag for discussion and note. `<aside class="casepanel" aria-label="Case details">`, grid-area `case`, under the options strip and left of the views; never the class `panel` (that is the right panel). `z-index: 19`, one below the rail. Folded means unmounted at width 0, as the right panel. The fold lasts for the run of the app, across cases and datasets, and is not saved.

```
┌ 100000_00001                 [⚑] ┐  header 40, pinned, the only rule
│ [ Add a note                  ]  │  only while flagged, 28–88 high
│ Saved with your progress and…    │  helper, only while the note has focus
│ From cases.csv                   │  caption 12/16 500 --text-3
│ PDAC                             │  15/22 600 --text-1
│ level: pathology                 │  12/16 --text-2
│ patient   p1                     │  dl 88 | 8 | 1fr: key 12/16 --text-3, value 13/20 --text-1
│ scanner   Synth A                │
│ Report                           │  h3 13/20 600
│ Line one, with comma             │  13/20 --text-1, pre-wrap, selectable
└──────────────────────────────────┘
```

- **Header** 40 high, `padding: 0 6px 0 12px`, gap 8, bottom border. The case id (13/20 600, cut in the middle so its end stays in sight, full id in `title`), or `No case open` in `--text-3` 400 when a dataset is open with no case on screen. At the right the **flag**: `.iconbtn` 28 with `Flag` 16, name `Flag for discussion` in both states, state in `aria-pressed`; tooltip with the key chip (`Shift+F`) and `aria-keyshortcuts` only while a key is bound. Pressed: `--accent-soft` background, `--accent` icon filled, hover keeps it. After a mouse click it gives focus back. Its tooltip is end-aligned (`data-tip-align="end"`), so it grows to the left over the panel and is never cut off; the panel itself clips nothing (only the body scrolls). With no case open: `aria-disabled`, `--text-disabled`, tooltip `Open a case from the dataset to flag it.`
- **While a case opens** the header id and the body are blank, the flag keeps its rest look and does nothing, and nothing slides. The panel takes its case only from the case on screen, and shows it only while that case's own image is the one shown, so one case's values never sit beside another case's image. When a second case is picked before the first is in, the one picked last is the one that opens.
- **Body** scrolls, padding 12, gap 16, groups separated by spacing alone. First the **note** (only while flagged): a textarea of one line growing to four (28–88, then it scrolls), 200 characters, `--bg-raised`, 1px `--border-control`, radius `--radius-sm`, `--accent` border and focus ring on `:focus-visible`, placeholder `Add a note`, name `Note for the discussion`. While it has focus a helper line (12/16 `--text-3`, linked with `aria-describedby`) says where the note goes. Enter or leaving keeps it and writes the file; Enter never adds a line break; Esc puts it back. Pasted line breaks become spaces. Mod+Enter keeps it, then Done and next. Every other key stays in the field, as in the app's other text fields: Ctrl+Z (⌘Z), the layout keys and the fold key do nothing to the app while typing. Text not yet kept is kept when the field goes away by any other path. The field belongs to one case and one Save to folder: after another Save to folder is chosen it shows that folder's note.
- **Table block**, when the table has the case: caption `From {table}`, then the status (the `label` cell as written, then `{level header}: {value}`, with a hidden `. ` between), then the other columns in file order as a `dl`. Hidden: empty cells, cells equal to the case id or image name, `label`, `report`, `level` while a status shows, columns with one value in every row of a table of 2 or more rows, and `size_mb`. No colour coding.
- **Report**, when the table has a `report` column: a section labelled by its `h3` `Report`, the cell as written with its line breaks, or `No report for this case.` in `--text-3`.
- Values, status and report are selectable (`user-select: text`); keys, values and report wrap anywhere, so nothing widens the panel. Everything renders as text, never as HTML.
- **Empty and error states** (6.13): a first line 13/20 `--text-2`, a second 12/16 `--text-3` 4 below. No icon, no dialog; the header and flag still work.
- **Toggle** in the top bar (2.1): `Hide case details` / `Show case details`, `aria-pressed`, `aria-keyshortcuts`. At the window's left edge, so its tooltip is start-aligned (`data-tip-align="start"`, new) and grows to the right. Key `Mod+Shift+L`, ignored while a pointer button is down (a stroke, pan or drag), and with no dataset open.
- The update note and the progress note sit at `calc(var(--rail-w) + var(--case-w) + 12px)`, never on the panel.

## 3. Design tokens

```css
:root {
  color-scheme: dark;

  /* ── Neutrals (dark) ─────────────────────────── */
  --bg-viewport:   #000000;   /* image background, always */
  --bg-app:        #0A0B0D;   /* gaps, window */
  --bg-surface:    #121417;   /* bars, rail, panel */
  --bg-raised:     #1A1D21;   /* inputs, menus, modals, toasts */
  --bg-hover:      #22262B;
  --bg-active:     #2A2F36;
  --bg-scrim:      rgba(0, 0, 0, 0.56);
  --bg-label:      rgba(0, 0, 0, 0.78);  /* behind text on the image; both themes */

  --border:        #24282E;
  --border-strong: #363C45;

  --text-1:        #E7E9EC;   /* primary */
  --text-2:        #A6ADB7;   /* secondary, icons at rest */
  --text-3:        #808894;   /* hints, placeholders */
  --text-disabled: #555C66;
  --text-on-accent:#0A0B0D;

  /* ── Accent (one) ─────────────────────────────── */
  --accent:        #5B9DFF;
  --accent-hover:  #7AB0FF;
  --accent-press:  #4A86E0;
  --accent-soft:   rgba(91, 157, 255, 0.14);  /* selected fills */
  --accent-ring:   rgba(91, 157, 255, 0.55);

  /* ── Status ───────────────────────────────────── */
  --ok:            #4CC38A;
  --warn:          #E5B454;
  --danger:        #F2716B;
  --danger-soft:   rgba(242, 113, 107, 0.14);

  /* ── Segment palette (see 3.1) ────────────────── */
  --seg-1:  #E69F00;  --seg-2:  #56B4E9;  --seg-3:  #F0E442;
  --seg-4:  #EE3377;  --seg-5:  #009E73;  --seg-6:  #B58CFF;
  --seg-7:  #D55E00;  --seg-8:  #00D5C8;  --seg-9:  #FFAABB;
  --seg-10: #3D85F0;  --seg-11: #BBCC33;  --seg-12: #CC79A7;

  /* ── Presence palette (collaborators) ─────────── */
  --user-1: #7AB0FF;  --user-2: #F29E6B;  --user-3: #6FD3A3;
  --user-4: #E38BD0;  --user-5: #E5C45A;  --user-6: #8FD4E8;
  --user-7: #B9A2FF;  --user-8: #F28B8B;

  /* ── Type ─────────────────────────────────────── */
  --font-ui:   system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", sans-serif;
  --font-mono: ui-monospace, "SF Mono", "Cascadia Mono", "Segoe UI Mono", Menlo, Consolas, monospace;

  --text-xs:   11px;  --lh-xs:   16px;   /* status bar, viewport overlays, kbd */
  --text-sm:   12px;  --lh-sm:   16px;   /* tooltips, captions, field labels */
  --text-md:   13px;  --lh-md:   20px;   /* default UI text */
  --text-lg:   15px;  --lh-lg:   22px;   /* modal titles */
  --text-xl:   20px;  --lh-xl:   28px;   /* empty-state heading */
  --weight-regular: 400;  --weight-medium: 500;  --weight-semibold: 600;

  /* ── Spacing (4px base) ───────────────────────── */
  --space-1: 2px;   --space-2: 4px;   --space-3: 6px;   --space-4: 8px;
  --space-5: 12px;  --space-6: 16px;  --space-7: 24px;  --space-8: 32px;  --space-9: 48px;

  /* ── Layout ───────────────────────────────────── */
  --topbar-h: 44px;  --strip-h: 40px;  --status-h: 26px;
  --rail-w:   48px;  --panel-w: 264px; --case-w: 240px; --view-gap: 2px;
  /* --case-w is 0 when no dataset is open or the case details are folded. 240 is to be looked at again when report text arrives. */
  --control-h: 28px; --control-h-lg: 36px; --row-h: 32px;

  /* ── Radii ────────────────────────────────────── */
  --radius-xs: 3px;   /* swatches, kbd */
  --radius-sm: 6px;   /* buttons, inputs, rows */
  --radius-md: 8px;   /* menus, toasts, tooltips */
  --radius-lg: 12px;  /* modals, drop zone */
  --radius-full: 999px;

  /* ── Shadows (dark: mostly border + deep drop) ── */
  --shadow-1: 0 1px 2px rgba(0,0,0,.4);
  --shadow-2: 0 0 0 1px var(--border-strong), 0 8px 24px rgba(0,0,0,.5);          /* menus, toasts */
  --shadow-3: 0 0 0 1px var(--border-strong), 0 24px 64px rgba(0,0,0,.6);         /* modals */
  --focus-ring: 0 0 0 2px var(--bg-surface), 0 0 0 4px var(--accent);

  /* ── Z-index ──────────────────────────────────── */
  --z-viewport: 0;   --z-overlay: 10;  /* viewport labels, remote cursors */
  --z-chrome: 20;    --z-drop: 30;     --z-menu: 40;
  --z-modal: 50;     --z-toast: 60;    --z-tooltip: 70;

  /* ── Motion (see section 5) ───────────────────── */
  --dur-instant: 80ms;  --dur-fast: 120ms;  --dur-base: 160ms;  --dur-slow: 220ms;
  --ease-out:    cubic-bezier(0.2, 0, 0, 1);     /* things arriving */
  --ease-in:     cubic-bezier(0.4, 0, 1, 1);     /* things leaving */
  --ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);   /* things moving */
}

/* Light theme. Viewports stay black: see 3.2. */
:root[data-theme="light"] {
  color-scheme: light;
  --bg-app: #E9EBEE;  --bg-surface: #F7F8F9;  --bg-raised: #FFFFFF;
  --bg-hover: #ECEEF1; --bg-active: #E1E4E8;  --bg-scrim: rgba(15,17,20,.32);
  --border: #DDE0E5;   --border-strong: #C4C9D1; --border-control: #7A828E;
  --text-1: #16181C;   --text-2: #4D545E;     --text-3: #5E6570;  --text-disabled: #A9AFB8;
  --text-on-accent: #FFFFFF;
  --accent: #1D58D8;   --accent-hover: #194BBA; --accent-press: #153F9C;
  --accent-soft: rgba(29,88,216,.10);
  --ok: #157A4C; --warn: #8F5B00; --danger: #C2332D; --danger-soft: rgba(194,51,45,.10);
  --shadow-1: 0 1px 2px rgba(16,18,22,.24);
  --shadow-2: 0 0 0 1px var(--border-strong), 0 8px 24px rgba(16,18,22,.14);
  --shadow-3: 0 0 0 1px var(--border-strong), 0 24px 64px rgba(16,18,22,.22);
}

body { font: var(--weight-regular) var(--text-md)/var(--lh-md) var(--font-ui); color: var(--text-1); }
.num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
```

Approximate contrast on `--bg-surface` (dark): `--text-1` 15:1, `--text-2` 8:1, `--text-3` 5:1, `--accent` 7:1. `--text-disabled` is intentionally below 4.5:1. Re-measure if any value changes.

### 3.1 Segment palette

Built from the Okabe–Ito and Paul Tol colour-blind-safe sets, with greys, near-whites and near-blacks removed because they vanish against greyscale anatomy. The order alternates hue and lightness so that neighbouring indices (the ones most often used together) differ on both.

| # | Token | Hex | Name | # | Token | Hex | Name |
|---|---|---|---|---|---|---|---|
| 1 | `--seg-1` | `#E69F00` | Orange | 7 | `--seg-7` | `#D55E00` | Vermilion |
| 2 | `--seg-2` | `#56B4E9` | Sky | 8 | `--seg-8` | `#00D5C8` | Aqua |
| 3 | `--seg-3` | `#F0E442` | Yellow | 9 | `--seg-9` | `#FFAABB` | Pink |
| 4 | `--seg-4` | `#EE3377` | Magenta | 10 | `--seg-10` | `#3D85F0` | Blue |
| 5 | `--seg-5` | `#009E73` | Green | 11 | `--seg-11` | `#BBCC33` | Lime |
| 6 | `--seg-6` | `#B58CFF` | Violet | 12 | `--seg-12` | `#CC79A7` | Mauve |

Rules:
- New segments take the lowest unused index; after 12, cycle. Users can pick any colour from the 12 (no free colour picker in v1).
- Render fill at the mask opacity plus a 1px outline at 100 % in the same colour. The outline is what keeps a segment readable on bright bone or dark lung, and it is the cue that does not depend on hue.
- Colour is never the only identifier: every segment shows its index and name in the list, the strip chip and the status bar.
- This palette was chosen from published CVD-safe sets, not simulated against real scans. Run it through a deuteranopia/protanopia simulator on CT and MR samples before release; 12 categories is past the point where any palette is perfectly separable, which is why the outline and labels matter.

### 3.2 Appearance: light, dark, system

- Three modes: Light, Dark, System. System is the default and follows `prefers-color-scheme` live. The mode is kept in localStorage under `w-annotator:theme`; the resolved theme is `data-theme="light"` or `"dark"` on `<html>`, set by an inline script before first paint so the wrong theme never flashes. Logic lives in `src/state/theme.ts`.
- **The image is always on black.** `--bg-viewport` does not change, the 2px gaps between viewports stay dark (`--bg-view-gap`), and each viewport cell takes the dark tokens back, so orientation letters, corner text, the hover buttons and remote cursors keep their dark-image styling in both themes.
- Collaborator colours are light in both themes, so text on them uses the fixed `--text-on-user` (`#0A0B0D`), not `--text-on-accent`.
- In light, borders that mark a control (inputs, secondary buttons, slider tracks, the drop zone) use `--border-control` so they reach 3:1; `--border` and `--border-strong` are for dividers and shadows only. Swatches get a faint inner ring so pale segment colours do not vanish on white.
- Measured contrast in light (WCAG 2.x): `--text-1` 13.9–17.8:1, `--text-2` 6.0–7.7:1 and `--text-3` 4.6–5.9:1 across `--bg-app`, `--bg-surface`, `--bg-raised`, `--bg-hover` and `--bg-active`; `--accent` text 5.0–6.1:1 (including on `--accent-soft`); white on `--accent` 6.1:1; `--ok` 4.6–5.4:1, `--warn` 4.9–5.7:1, `--danger` 4.7–5.5:1; `--border-control` 3.0–3.9:1; focus ring 5.1–6.1:1. Re-measure if any value changes.
- In the desktop app the native window theme follows the mode (`setTheme`), so the title bar matches.

---

## 4. Component specs

Shared: every interactive element gets `:focus-visible { box-shadow: var(--focus-ring); outline: none; }`. Transitions on colour/background use `--dur-instant`.

### 4.1 Tool button (rail)

36 × 36, radius `--radius-sm`, icon 18px.

| State | Background | Icon | Other |
|---|---|---|---|
| Rest | transparent | `--text-2` | |
| Hover | `--bg-hover` | `--text-1` | |
| Pressed | `--bg-active` | `--text-1` | |
| Active tool | `--accent-soft` | `--accent` | 2 × 16 accent bar on the rail's left edge, radius 1 |
| Focus-visible | as current state | | `--focus-ring` |
| Disabled | transparent | `--text-disabled` | `aria-disabled`, tooltip still shows with the reason |

`role="radio"` inside a `role="radiogroup" aria-label="Tools"` (Undo/Redo are plain buttons). Tooltip: `--bg-raised`, `--shadow-2`, radius `--radius-md`, padding 6 × 8, 12px text, with the hotkey in a `kbd` chip (`--bg-active`, radius `--radius-xs`, 11px mono, padding 0 × 4).

Icon buttons elsewhere (top bar, panel header, segment row) are 28 × 28 with a 16px icon and the same states, minus the active bar.

### 4.2 Buttons

Height 28 (36 in modals and empty state), padding 0 × 12, radius `--radius-sm`, 13/500.

- Primary: `--accent` bg, `--text-on-accent`; hover `--accent-hover`; press `--accent-press`.
- Secondary: `--bg-raised` bg, 1px `--border-strong`, `--text-1`; hover `--bg-hover`.
- Text: no bg, `--text-2`; hover `--text-1`, underline.
- Danger (Delete, Leave room confirm): `--danger-soft` bg, `--danger` text.
- Disabled: `--bg-raised`, `--text-disabled`, no hover.

### 4.3 Slider

- Track: 4 high, radius full, `--bg-active`; filled part `--accent`.
- Thumb: 14 × 14 circle, `--text-1` fill, `--shadow-1`. Hover: 4px `--accent-soft` halo. Dragging: halo 6px. Hit area 28 high.
- Width: 120 in the strip, fills the row in the panel.
- Always paired with a number field (48 wide, 28 high, right-aligned mono, unit suffix in `--text-3`). Typing a value and Enter commits; Up/Down ±1, Shift ±10.
- Keyboard on thumb: ←/→ ±1, Shift ±10, Home/End min/max. `[` and `]` change brush size globally.
- Dual (threshold range): two thumbs; the fill sits between them; thumbs cannot cross. Each has its own `aria-label` (`Lower threshold`, `Upper threshold`).
- No value bubble; the number field is the read-out.

### 4.4 Segment row

32 high, padding 0 × 8, radius `--radius-sm`, 8 gap.

`[swatch 12×12, radius xs] [index, 11 mono, --text-3 (--text-2 on a hovered or active row, where --text-3 is under 4.5:1), 16 wide] [name, 13, truncates] ······ [presence dot] [eye 24×24] [lock 24×24]`

| State | Treatment |
|---|---|
| Rest | transparent; eye and lock icons hidden unless set (hidden / locked) |
| Hover | `--bg-hover`; eye, lock and `⋯` appear |
| Active (paint target) | `--accent-soft` bg, name `--text-1` 500, 2px accent bar on the left |
| Hidden | swatch hollow (1px ring), name `--text-3`, eye-off icon always visible |
| Locked | lock icon always visible in `--text-2`; painting on it does nothing and the cursor shows not-allowed |
| Renaming | name becomes an inline input, same metrics; Enter commits, Esc cancels |
| Remote editing | 8px dot in that collaborator's colour before the eye; tooltip `Mina is editing` |

The name's tooltip is the name; with `Pancreas and lesions` (2.5) a row named as the set names it shows the set's definition instead. Click selects. Double-click the name or press F2 renames. Click the swatch opens a 4 × 3 popover of the 12 colours. Keys `1`–`9` select segments 1–9. The list is `role="listbox"`; each row is `role="option"` with `aria-selected`; eye and lock are `aria-pressed` toggle buttons.

### 4.5 Toast

- Position: bottom-centre, 12 above the status bar. Newest at the bottom, max 3; older ones collapse out.
- Box: `--bg-raised`, `--shadow-2`, radius `--radius-md`, padding 8 × 12, min 240, max 420 wide, 13px. Layout: `[icon 16] message [action] [×]`.
- Icon colour carries the type: info `--text-2`, success `--ok`, warning `--warn`, error `--danger`. No coloured backgrounds.
- One optional action as a text button in `--accent` (`Undo`, `Retry`).
- Lifetime: 4 s; 6 s with an action; errors stay until dismissed. Timer pauses on hover and focus, and goes on with the time that was left.
- Amounts of mask are written as a volume, in mL, or mm³ under half a millilitre, as in the measurements. Toasts do not count voxels.
- `Undo` on a toast means the step that toast describes. A newer edit, an undo or a redo takes the button off older toasts; the message stays for its time.
- Info/success: `role="status"`. Errors: `role="alert"`.
- Routine feedback that has a home elsewhere (saved, synced) goes to the status bar, not a toast.

### 4.6 Modal — Room

420 wide, `--bg-raised`, `--shadow-3`, radius `--radius-lg`, padding 24. Scrim `--bg-scrim`. Title 15/600; close button top-right; footer buttons right-aligned, 36 high.

One modal, two tabs (segmented control at the top): **Start a room** · **Join a room**. Opened from `Share` it lands on Start; from the empty state's `Join a room` it lands on Join. The close button sits in the row of the tabs (or of the title, on the second step), never on top of content.

```
Start a room                              Join a room
─────────────────────────────             ─────────────────────────────
Your name                                 Your name
[ Mina                         ]          [ Mina                         ]
(•) Shared copy                           Invite link
    Everyone gets the image and           [ Paste the invite link        ]
    the mask and keeps a copy. …
( ) View through my computer              Rooms you have joined on this device
    Others see and edit the mask          Mina's room  last opened …  Rejoin  Forget
    through your computer. …
                  [Cancel] [Start]                          [Cancel] [Join]
```

- Name: max 24 characters, the display name from Settings, prefilled and saved back. It is the only thing a room asks of anyone. Focus starts on the first empty field. Enter submits.
- Kind of room: two radio cards, 1px `--border-control`, radius `--radius-sm`, padding 10 × 12; the chosen one has an `--accent` border on `--bg-surface`. Title 13/500, description 12px `--text-3`. The wording is fixed by `ROOMS.md` B: the second card always shows "This limits what leaves your computer; it can't stop someone photographing or recording their screen." Never "secure", "protected" or "cannot be copied".
- Invite link: the whole link, including the part after `#`. There are no room codes.
- Rooms you have joined: shared-copy rooms this device is a member of, with `Rejoin` and `Forget` as text buttons. Shown only when there are any.
- One 12px line above the footer: not for diagnosis or treatment; de-identify before sharing.
- Validation is inline under the field in `--danger` 12px, shown on submit, cleared on edit.
- Submitting: primary button shows a 14px spinner and `Starting…` / `Joining…`; fields are disabled.
- After Start succeeds, the modal content swaps to: title `Room started`, one line saying that each link works for one person and stops working after 24 hours, the link in 12px mono, then `Done`, `Link for another person` (secondary) and `Copy invite link` (primary).

**Room pill**: status dot, `Room`, and `Connecting…` or `Offline` when not connected.

**Room popover** (from the room pill once connected): 300 wide menu surface, or the width of the segments panel when it is open. The kind of room as its title; when offline, one line and `Reconnect now`; for the host `New invite link` and the unused links (`Link 1 · expires in 24 h`, `Copy`, `Switch off`); the list of people (avatar, name, `You` tag on self, `Host` tag, click a person to jump to their view; for the host a `Remove` text button per person and, in a view-through-host room, how many slices each has seen); at the bottom `Leave room`, and for the host `Delete room` (shared copy) or `End room` (view through host). Remove, Delete and End ask first, in a confirm dialog that says what the other person keeps.

**Room bar** (same place and look as the recovery bar, above the views): for a guest of a view-through-host room, "Viewing through Mina's computer. Nothing is saved on this device." for as long as they are in it; after a merge that left differences, the count of slices and voxels with `Use mine` (primary) and `Keep the room's` (secondary).

**Blank view**: while a guest of a view-through-host room cannot reach the host, an opaque black layer covers the views with one line, "Waiting for Mina…". It is a layer above the views; the image itself is never animated or altered.

### 4.7 Avatar stack

- Avatar: 24 × 24 circle, user colour fill, initials (1–2 letters) in `--text-on-accent` 11/600, 2px ring in `--bg-surface`.
- Stack: overlap 6, newest on the left, max 4 then `+N` chip (same size, `--bg-active`, `--text-2`). Self is not in the stack.
- Hover: tooltip with the full name. Click: jump your viewports to their slice and orientation, once (no continuous follow in v1).
- Idle for 60 s: avatar drops to 50 % opacity.

### 4.8 Remote cursor

- Shown only inside the viewport of the same orientation the collaborator's pointer is in. Positioned in image coordinates so it tracks pan and zoom.
- Glyph: 14px arrow, user colour fill, 1px white stroke, 1px black outer halo — the stroke pair keeps it visible on any tissue and marks it as a person, not a segment.
- Label: name chip offset 12 right / 12 down of the tip; user colour bg, `--text-on-accent`, 11/500, padding 1 × 6, radius `--radius-xs`, max 120 wide.
- Same slice: 100 % opacity. Different slice: 40 % opacity and the label gains the offset, e.g. `Mina  +3`. More than 10 slices away: hidden.
- While they paint: the arrow is replaced by their brush ring in their user colour (dashed 1px), so their stroke is not mistaken for yours.
- Label hides after 3 s without movement, glyph stays; the cursor disappears when their pointer leaves the viewport.
- `pointer-events: none`, `aria-hidden`. Presence is exposed to assistive tech through the avatar stack and room popover.

### 4.9 Update banner

Small card, bottom-left, 12 from the rail and 12 above the status bar; 280 wide, toast surface styling. It never covers a viewport centre and never blocks work.

`Version 1.4.0 is ready.` / `Restart to update. Your work is saved first.` / `[Restart] [Later]`

- Appears only after the update has downloaded, and never while a stroke is in progress or a modal is open.
- `Later` dismisses until the next launch; a 6px accent dot then stays on the File menu button with a `Restart to update` item in the menu.
- While downloading there is no UI at all.

---

## 5. Motion spec

Motion explains where something came from or went. It is short, mostly opacity, and it never touches image pixels.

### 5.1 Tokens

| Token | Value | Use |
|---|---|---|
| `--dur-instant` | 80 ms | hover, press, colour changes |
| `--dur-fast` | 120 ms | exits, tooltips, strip swap |
| `--dur-base` | 160 ms | entrances, menus, toasts |
| `--dur-slow` | 220 ms | panel slide, modal — the ceiling |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | entering |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | leaving |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | moving on screen |

Exits are always one step faster than entrances. Travel distances stay at or under 8px except the panel slide. No springs, bounces or overshoot. Only `opacity` and `transform` are animated.

### 5.2 Hard rules for the image

- Never animate, fade, scale, blur or tween a viewport canvas. Slice changes, window/level, zoom and pan apply on the frame they are requested.
- Never resize a canvas continuously. Any layout change resizes each affected canvas exactly once, in the same frame as its pane, so an image is never shown stretched. While a window is dragged larger or smaller that is once per frame the pane changes; the image itself stays the same size on screen.
- The scrim behind a modal is the only thing allowed to dim a viewport, and it is a separate layer above it.
- No loading shimmer over an image. Loading is a 2px determinate bar at the top of the viewport cell plus `Loading… 42%` in the corner label.

### 5.3 Transitions

| Event | What animates | Duration / easing |
|---|---|---|
| **Right panel collapse** | Panel is taken out of grid flow and slides `translateX(0 → 100%)` with opacity 1 → 0. On `transitionend`, set `--panel-w: 0` and resize the canvases once. | `--dur-slow`, `--ease-in` |
| **Right panel expand** | Set `--panel-w` and resize canvases first (one frame), then slide the panel in `translateX(16px → 0)`, opacity 0 → 1. | `--dur-slow`, `--ease-out` |
| **Case panel expand** | Only when unfolded by the toggle or the key: `--case-w` is set and the canvases resize once (every view keeps its mm per pixel and centre), then the panel slides in `case-in`, `translateX(-16px → 0)`, opacity 0 → 1, from under the rail. Never when a dataset opens, on a case change, or while a case is opening. The image is never animated. | `--dur-slow`, `--ease-out` |
| **Case panel collapse** | Instant: unmounted, `--case-w: 0`, canvases resize once. | — |
| **Tool option strip swap** | Outgoing controls fade out; incoming fade in with `translateY(4px → 0)`. Strip height and tool name position do not change. Rapid hotkey presses cancel in-flight swaps and show the latest immediately. | out `--dur-instant` `--ease-in`, then in `--dur-fast` `--ease-out` |
| **Active tool indicator** | The 2px accent bar slides vertically between buttons (`transform`). | `--dur-fast`, `--ease-in-out` |
| **Viewport maximise / restore** | Layout swaps instantly; canvases resize once. Then the active viewport's 1px accent outline fades from 100 % to its resting state and corner labels fade in. No scaling of the cell. | outline `--dur-slow` `--ease-out`; labels `--dur-fast` |
| **Layout switcher** | Same as maximise. The switcher's selected-pill slides between options. | pill `--dur-fast`, `--ease-in-out` |
| **Toast in** | opacity 0 → 1, `translateY(8px → 0)`. Existing toasts shift up with `transform`. | `--dur-base`, `--ease-out` |
| **Toast out** | opacity 1 → 0, no movement. | `--dur-fast`, `--ease-in` |
| **Modal in** | Scrim opacity 0 → 1. Dialog opacity 0 → 1 and `scale(0.98 → 1)`. | scrim `--dur-base` linear; dialog `--dur-slow` `--ease-out` |
| **Modal out** | Dialog and scrim fade together, no scale. | `--dur-fast`, `--ease-in` |
| **Modal tab / success swap** | Crossfade content; dialog height animates. | `--dur-base`, `--ease-in-out` |
| **Menus, popovers, tooltips** | opacity 0 → 1, 4px offset from the trigger side. Out: opacity only. | in `--dur-fast` `--ease-out`; out `--dur-instant` |
| **Drop-zone hover (empty state)** | Border dashed `--border-strong` → solid `--accent`; background → `--accent-soft`; icon `translateY(0 → -2px)`; heading changes to `Drop to open`. | `--dur-fast`, `--ease-out` |
| **Drop overlay (image open)** | Full-window scrim + centred label fade in on dragenter, out on dragleave/drop. | in `--dur-fast`; out `--dur-instant` |
| **Segment add** | Row height 0 → 32 and opacity 0 → 1; the list scrolls it into view; the row holds `--accent-soft` for 600 ms then settles to its normal active state. | `--dur-base`, `--ease-out` |
| **Segment remove** | Row opacity → 0, then height → 0. The mask voxels disappear immediately. | `--dur-fast`, `--ease-in` |
| **Segment visibility / lock** | Icon swap, no transition. The overlay toggles on the same frame. | — |
| **Presence join** | Avatar `scale(0.8 → 1)`, opacity 0 → 1; the stack makes room with `transform`. Remote cursor fades in. | `--dur-base`, `--ease-out` |
| **Presence leave** | Avatar opacity → 0, then the stack closes. Cursor fades out. | `--dur-fast`, `--ease-in` |
| **Remote cursor movement** | Position is interpolated between network updates. This is the cursor glyph only, never the image. | 80 ms linear |
| **Update banner** | Same as toast in / out. | |
| **Buttons, rows, slider halo** | Background and colour. | `--dur-instant` linear |
| **Settings switch** | Knob slides `translateX(0 → 16px)`; track colour changes. | knob `--dur-fast` `--ease-in-out`; colour `--dur-instant` |
| **Welcome tour: cut-out and card** | The dimming layer is four panels and four corner pieces above the app; each moves with `transform` only, so the hole travels and resizes without animating layout. The card moves with `transform`; its content fades in. Nothing under the layer is animated, the image included. | move `--dur-slow` `--ease-in-out`; content `--dur-base` |
| **Welcome tour: hints** | Small inline SVG drawings in the card (scroll, brush stroke, fill between slices, two cursors) loop with `transform` and `opacity`. The one place a decorative loop is allowed; it is inside the tour card only. | 2 s loop |
| **Connection dot** | Colour change only. Reconnecting: opacity 1 ↔ 0.4 pulse. | 1.2 s loop, `--ease-in-out` |

### 5.4 Reduced motion

```css
@media (prefers-reduced-motion: reduce) {
  :root { --dur-instant: 0ms; --dur-fast: 0ms; --dur-base: 0ms; --dur-slow: 0ms; }
  *, *::before, *::after { animation-iteration-count: 1 !important; scroll-behavior: auto !important; }
}
```

- All transforms, slides and scales are removed; state changes are immediate.
- The reconnecting pulse becomes a static amber dot; spinners become static `…` text.
- Remote cursor interpolation is off; cursors jump to each reported position.
- Tour hints stand still in their finished state; the cut-out and card cut to their place.
- Also offered as an in-app setting (`Reduce motion`, Settings → Appearance; sets `data-reduce-motion` on `<html>` with the same overrides) for shared reading-room machines where the OS setting is not the user's to change.

---

## 6. UX copy

Sentence case. No exclamation marks, no "please", no "oops", no "successfully". Errors say what happened and what to do next. Numbers carry units.

### 6.1 Top bar

| Element | Copy |
|---|---|
| App name (empty state) | W Annotator |
| File name, nothing open | No image |
| Unsaved dot tooltip | Unsaved changes |
| File menu | Open image… · Open mask… · Save mask · Save mask as… · Close |
| Layout switcher tooltips | 2 × 2 · 1 large and 3 stacked · 3 side by side · 2 side by side · Single view (each followed by its key) |
| Room button, not in a room | Share |
| Room button tooltip | Start or join a room |
| Room pill tooltip | Room KDR-482 · 3 people |
| Panel toggle tooltip | Hide segments `Mod+\` / Show segments `Mod+\` |
| Case details toggle (dataset open) | Hide case details `Mod+Shift+L` / Show case details `Mod+Shift+L` (also the accessible name, without the key) |

### 6.2 Tool tooltips (name + key)

Crosshair `C` · Pan `H` · Zoom `Z` · Window / Level `W` · Brush `B` · Eraser `E` · Threshold brush `T` · Scissors `S` · Fill `F` · Undo `Mod+Z` · Redo `Mod+Shift+Z`

Disabled edit tool tooltip: `Add a segment to start editing.`

### 6.3 Tool options strip

| Tool | Labels |
|---|---|
| Crosshair | Click to move all views to a point. |
| Pan | Drag to move the image. |
| Zoom | Drag up or down to zoom. · Fit |
| Window / Level | Preset · Custom · Soft tissue · Abdomen · Liver · Pancreas · Pancreas, narrow · Lung · Bone · Brain · Stroke · Subdural · Auto · Full range · Mid range · Bright fluid · Dark detail · W · L · Reset · Ctrl-drag a box to set the window from it. (⌘-drag on a Mac) · toast when the box misses the image: Drag the box over the image to set the window from it. |
| Brush | Size · px · Shape · Circle · Sphere · Paint over · Everything · Empty only · Only… · Only Liver · Fill between slices |
| Paint over tooltip | Empty only keeps other segments as they are. (select: … Only paints inside one segment.) · list tooltip: Paint only inside one segment |
| Fill preview | Preview: 1.2 mL between axial slices. · Apply · Cancel · tooltips: Apply `Enter` · Cancel `Esc` |
| Eraser | Size · px · Shape · Circle · Sphere · Active segment only |
| Threshold brush | Range · to · Size · px · Ctrl-drag a box to set the range from it. (`⌘-drag a box to set the range from it.` on a Mac) |
| Threshold brush tooltip | Paints only where the image value is inside the range. (where the hint has no room: Paints only where the image value is inside the range. Ctrl-drag a box to set the range from it.) |
| Threshold box refused (toasts) | Drag the box over the image to set the range from it. · Drag a larger box over the image to set the range from it. |
| Scissors | Shape · Rectangle · Circle · Freehand · Sphere · Action · Erase inside · Erase outside · Fill inside · Depth · This slice · All slices · Paint over |
| Depth tooltip | All slices cuts through the whole stack of this view. |
| Fill | Action · Fill area · Remove island · Keep island · Paint over |
| Fill hints | Click an enclosed area to fill it on this slice. / Click a piece of the segment to remove it. A segment in one piece is removed whole. / Click the piece of the segment to keep. The rest is removed. |
| Size tooltip | Brush size `[` `]` |
| Active segment chip tooltip | Painting on Liver |
| No segment chip | No segment |

### 6.4 Viewports

| Element | Copy |
|---|---|
| Labels | Axial · Sagittal · Coronal · 3D |
| Slice | Slice 84 / 212 |
| Maximise tooltip | Maximise `M` / Restore `M` |
| View picker | Axial · Sagittal · Coronal · 3D. Label tooltip: Change view, or drag onto another pane to swap |
| View menu, slice views | Below the four views, after a divider: checkable item `Smooth pixels` (on by default, remembered, applies to all three slice views). Off draws each voxel as a flat block. Tooltip: Off shows each voxel as a flat block. The image values are the same either way. |
| Reference lines setting | Show reference lines — Always · On hover · With crosshair tool only. Help: Lines in each view that mark where the other two views cut it. Drag one to scroll that view. |
| Loading | Loading… 42% |
| 3D, no mask | Add a segment to see it in 3D. |
| 3D, building | Building 3D view… |
| 3D unavailable | 3D view is not available on this device. |
| Locked segment, on paint attempt (toast) | Liver is locked. Unlock it to edit. |
| Hidden segment, on paint attempt (toast) | Liver is hidden. Show it to edit. |

### 6.5 Right panel

| Element | Copy |
|---|---|
| Title | Segments |
| Add button tooltip | Add segment |
| Add menu (Pancreas and lesions) | PDAC · Pancreas · Parenchyma · Duct · Lesion types · PanNET · IPMN · MCN · SCN · SPN · Other cyst · Other lesion · New segment, each with its value at the right. Menu name: Add segment |
| Set names, tooltips and accessible names (`{name}, {term}`) | PDAC: Pancreatic ductal adenocarcinoma · Pancreas: The whole gland outside the lesions · Parenchyma: The gland without duct and lesions. Not fat, SMV, splenic vein or bile duct · Duct: Main pancreatic duct lumen (Wirsung, Santorini if seen). Not the common bile duct or splenic vein · PanNET: Pancreatic neuroendocrine tumour · IPMN: Intraductal papillary mucinous neoplasm · MCN: Mucinous cystic neoplasm · SCN: Serous cystic neoplasm · SPN: Solid pseudopapillary neoplasm · Other cyst: Pseudocyst, simple or retention cyst · Other lesion: Metastasis, lymphoma, other |
| Default name | Segment 3 |
| Empty | No segments yet. · Add segment |
| Eye tooltip | Hide / Show |
| Lock tooltip | Lock / Unlock |
| Row menu | Rename · Change colour · Show only this · Go to segment · Refine · Grow… · Shrink… · Smooth… · Fill holes · Keep largest island · Remove small islands… · Split into separate segments · Combine… · Measurements · Clear · Delete |
| Split, many islands (confirm) | Split Liver into 21 segments? · Liver has 8 islands. Each becomes a segment of its own. / Liver has 240 islands. The 21 largest become segments of their own; the rest stay in Liver. · Split · Cancel. Asked when more than 5 new segments would be made; never more than 20. New segments are named `Liver 2`, `Liver 3`, … |
| Refine popovers | Grow by · Shrink by · Smooth by · mm · Remove islands under · mm³ · Cancel · Apply |
| Combine popover | Add · Its voxels become part of Liver. · Cancel · Add |
| Measurements | Measurements · Segment · Volume · Voxels · Mean ± SD · Min · Max · Mean, SD, min and max are the image values inside each segment. · Copy as CSV · Done |
| Measurements, CT | Mean ± SD (HU) · Mean, SD, min and max are in HU (CT units) inside each segment. · CSV columns: Mean (HU) · SD (HU) · Min (HU) · Max (HU) |
| Footer | Opacity · Outline only |
| Remote editing tooltip | Mina is editing |
| Delete confirm (only if segment has voxels) | Delete Liver? · This removes the segment from the mask. · Cancel · Delete |

### 6.6 Status bar

`Slice 84 / 212` · `X 212  Y 148  Z 84` · `Value −412 HU` (plain `Value 1280` when the modality has no unit) · `Segment Liver` / `Segment none` · `W 400  L 40  Soft tissue` (button, tooltip `Change the window`) · `Zoom 125%` (button, tooltip `Change the zoom`) · `Saved` · `Unsaved changes` · `Saving…` · `Synced` · `Reconnecting…` · `Offline`

| Element | Copy |
|---|---|
| Window menu | Presets for · CT · MR · (presets) · Auto · Full range · Save current as preset… · Remove preset Site lung |
| Save dialog | Save window as preset · Name · Cancel · Save · Give the preset a name. · There is already a preset called Lung. Choose another name. · You can keep 12 presets. Remove one to save another. |
| Zoom menu | Zoom in · Zoom out · Fit · Actual size (tooltip: One image pixel on one screen pixel) |
| Shortcut list | Next window preset · Previous window preset · Brighter · Darker · More contrast · Less contrast · Zoom in · Zoom out · Fit to view · mouse: Brightness and contrast, with the Window / Level tool — Two-finger scroll · Window from a box, with the Window / Level tool — Ctrl-drag (⌘-drag) · Range from a box, with the Threshold brush — Ctrl-drag (⌘-drag) · Erase all (Segments, no key until one is chosen, shown as —) · Show or hide case details `Mod+Shift+L` · Flag for discussion `Shift+F` (View and file) |
| Two-finger scroll setting, help | On a trackpad. When it pans, hold Shift to change slice. With the Window / Level tool it changes brightness and contrast, and Shift changes slice. |

### 6.7 Empty state and drag-drop

| Element | Copy |
|---|---|
| Heading | Drop an image and a mask |
| Body | MHA, NIfTI, NRRD or a DICOM folder. The mask is optional. |
| Buttons | Open image · Open mask |
| Open mask disabled tooltip | Open an image first. |
| Links | Open a dataset folder · Join a room · Open the sample · Settings |
| Recent heading | Recent |
| Dragging over (empty) | Drop to open |
| Dragging over (image open, mask file: named like a mask, or the nnU-Net label of the open image) | Drop to add as mask |
| Dragging over (image open, image file) | Drop to replace image |
| Dragging over (image open, kind not known: a folder, DICOM, or a browser that hides names) | Drop to add |
| Replace confirm (nothing unsaved, dropped image) | Replace the current image? · follow_up.mha will open in place of ct.nii. · Add as mask (only when its values could be labels) · Cancel · Replace |
| Mask confirm (Open image picked a file of segment labels while an image is open) | Add 10000_0001.mha as a mask? · Its values are segment labels. It can also open in place of 10000_0001_0000.mha. (unsaved: Its values are segment labels. Replacing the image instead loses unsaved mask changes.) · Replace image (not in a room) · Cancel · Add as mask |
| Labels opened as the image | 10000_0001.mha holds segment labels. To edit them, open them on their scan. · Pick scan |
| Files section | Files · New mask · Edit {name} · Hide / Show · Dim image / Show image at full brightness · Make active · Save… · Erase all… (mask being edited only; disabled tooltip: The mask is empty. / This works on the whole mask, which stays on the host's computer.) · Sequence type chip (image row; `Type` until set, tooltip `Set the sequence type` / `Sequence: {type}`; list ends with `Other…` and `Clear`; field `Sequence type`, placeholder `Any sequence`) · Use as mask on a scan… (image row, when it holds segment labels) · Show in Finder / Explorer / folder · Close · Close image |
| Dataset section (above Files, while a dataset folder is open) | Dataset · {n} / {total} · {folder name} · Previous case / Next case (Alt+↑ / Alt+↓) · Close dataset · Start from: This scan’s label / First scan’s label · Segment names: From the files / Pancreas and lesions · Save to: Choose folder… / {folder} Change… · {d} done · {s} skipped · {l} left (then ` · {f} flagged` when f > 0) · Zip for email… (tip: One file of the saved masks and the progress, to attach to an email) · Skip · Done and next (Mod+Enter; tip: Save to the folder and open the next case) · patient ids, each with its scan numbers and ✓ done or – skipped · {case}, no label · {case}, flagged (name, last) · tooltip second line `Flagged` / `Flagged: {note}` · On opening a dataset, before the first case: desktop folder dialog `Choose where to save the masks, or Cancel to only look`; in a browser a dialog `Where should the masks go?` / `Choose the folder for the corrected masks. To carry on earlier work, pick the folder you used then.` / `Only look` · `Choose folder…` · After a reload in a browser: `Open the dataset folder again to carry on with {dataset}.` |
| Dataset messages | No images named like nnU-Net cases (case_0000.nii.gz) were found in this folder. · Started from the label of 10000_0001. Check that it fits this scan. · {case} has 4 channels. The first one is shown. · This is the first case. · This is the last case. · Leave the room to open a dataset folder. · {folder} already has {d} done and {s} skipped. They keep their status. · {folder} already has {d} done, {s} skipped and {f} flagged. They keep their status. (when f > 0) · {folder} holds the dataset's own labels. Choose or make another folder, so the originals stay as they are. · This browser can't save into a folder. Use the desktop app, or Edge or Chrome. · Couldn't save {file} to {folder}. Check that the folder is writable. · Every case is done or skipped. The masks are in {folder}. [Zip for email] · Zipping the masks… · Saved {file}: {n} masks, {size}. Attach it to an email. · {n} cases marked done have no mask in {folder} and are left out: {cases} (up to five, then "and {m} more"). · That is more than most email services accept. Share it through a file link instead. · Moved Pancreas to Parenchyma, 42.3 mL · Undo (first case of each dataset opened only; mm³ under 0.5 mL) · This label uses other numbers, so its own names are kept. · {case}: Pancreas and Parenchyma are both painted. Move one into the other if that was not meant. (on Done, no dialog; names the case saved, as the next one is open by then) · Edits made while saving are not in the file yet. Press Done again to save them. (an edit landed while Done was saving; the case stays open and unsaved) |
| Erase all confirm | Erase the whole mask? · Every segment is emptied. The segments stay in the list. (in a room, add: Everyone in the room sees it.) (with a locked segment that has voxels, add: Locked segments keep their voxels.) · Cancel · Erase (danger) |
| Dataset confirms | Skip {case}? · Your edits to this case are not saved. · Cancel · Skip — Save changes to {case}.mha? · It is saved to {folder} and marked done. · Don't save · Cancel · Save |
| Too many masks | Up to 4 masks can be open at once. Close one in Files to add another. |
| Replace confirm (unsaved) | Replace the current image? · Unsaved mask changes will be lost. · Cancel · Save and replace · Replace |
| Loading | Opening chest_ct_014.nii.gz… |

### 6.8 Room

| Element | Copy |
|---|---|
| Tabs | Start a room · Join a room |
| Name label / placeholder | Your name / How others will see you |
| Kind of room | Shared copy · Everyone gets the image and the mask and keeps a copy. They can keep working without you. / View through my computer · Others see and edit the mask through your computer. They don't receive the files and can't save. The room ends when you close the app. · This limits what leaves your computer; it can't stop someone photographing or recording their screen. |
| Invite label / placeholder | Invite link / Paste the invite link |
| Join helper | Rooms you have joined on this device |
| Start helper (no image) | Open an image first, then start a room. |
| Buttons | Cancel · Start · Join · Starting… · Joining… |
| Started | Room started · Each link works for one person and stops working after 24 hours. · Copy invite link · Another link · Done |
| Started, hosted here | This room runs on your computer, so others need to be on the same network or VPN. It stops when you close the app. / No network was found, so this link only works on this computer. Connect to a network and start the room again to invite others. |
| Popover | Shared copy or View through my computer · New invite link · Link 1 · expires in 23 h · Copy · Switch off · People · You · host · Remove · Leave room · Delete room (shared copy) or End room (view through my computer) |
| Popover, offline | Offline. Your changes are merged when you reconnect. (shared copy) / Offline. Reconnecting… (view through the host) · Reconnect now |
| Person row tooltip | Go to Mina's view |
| Leave confirm (host, shared copy) | Leave the room? · Others can keep working. Nobody can invite or remove people until you come back. Your copy of the mask stays open here. · Cancel · Leave |
| Remove confirm | Remove Ben? · Ben keeps the copy already on their computer. They won't get further changes, and the link they joined with stops working. (shared copy) / Ben stops seeing the image at once and can't come back with the same link. (view through the host) · Cancel · Remove |
| Delete / End confirm | Delete this room? · The room closes for everyone and its links stop working. People keep the copies already on their computers. · Delete room / End the room? · Everyone is disconnected at once. Nothing stays on their devices. · End room |
| Joining with no image | Getting the image from the room… |
| Guest of view through the host: views covered | Waiting for Mina… (the host is unreachable) / Offline. Reconnecting… (the guest's own connection is down) / Offline. Reconnecting… What you were shown has been cleared from this device. (after 15 seconds) |
| Guest of view through the host: status bar | Host's window W 1500 L −600 (or Window set by the host) · Grey 84 |
| Guest of view through the host: 3D pane | The 3D view stays on the host's computer. |

There are no room codes: a room is joined with an invite link (4.6).

### 6.9 Toasts

| Trigger | Copy |
|---|---|
| Link copied | Invite link copied |
| Someone joined | Mina joined |
| Someone left | Mina left |
| The host of a shared-copy room left | Mina, the host, left. You can keep working. Nobody can invite or remove people until they come back. |
| You left | You left the room |
| Reconnected | Back online. Changes are synced. |
| Mask saved to new file | Saved to liver_mask.nii.gz |
| Segment deleted | Liver deleted · Undo |
| Segment cleared | Liver cleared · Undo |
| Erase all | Erasing… (while it runs) · Mask erased · Undo / Erased the mask except Duct, which is locked · Undo / Erased the mask except Duct and PDAC, which are locked · Undo / The mask is empty. / Every painted segment is locked. Unlock one to erase it. (nothing to erase, no confirm) |
| Large operation done (fill, whole volume) | Filled 18.2 mL · Undo |
| Nothing to fill | Nothing to fill here. |
| Grow, shrink, smooth | Grew Liver by 2 mm · Undo / Shrank Liver by 2 mm · Undo / Smoothed Liver by 2 mm · Undo |
| Fill holes | Filled 1.2 mL in Liver · Undo / No holes in Liver. |
| Islands | Removed 310 mm³ outside the largest island of Liver · Undo / Liver is already one island. / Removed 310 mm³ in small islands of Liver · Undo / No islands under 10 mm³ in Liver. |
| Combine | Added Tumour to Liver, 1.2 mL · Undo |
| Scissors, all slices | Erased 1.2 mL of Liver on all axial slices · Undo / Filled 1.2 mL of Liver on all axial slices · Undo |
| Scissors, Erase outside on this slice, when part of what it erased was out of view | Erased 320 mm³ of Liver on this slice, some of it outside the view · Undo |
| Clicked island | Removed an island of Liver, 320 mm³ · Undo / Removed all of Liver, 1,480 mL. It was one island. · Undo / Removed 1.2 mL of Liver outside this island · Undo / Liver is already one island. / Click a part of Liver. |
| Split | Split Liver into 3 segments. · Undo / Split Liver into 21 segments. The 12 smallest islands stay in Liver. · Undo / Liver is already one island. |
| Fill between slices | Filled 1.2 mL between axial slices · Undo / Fill preview cancelled. / There was nothing left to fill. / Paint Liver on two axial slices with a gap between them, then fill. |
| Paint over limit | Nothing was painted: Paint over is set to Only Liver. / Nothing was painted: Paint over is set to Empty only. (once per choice) / Paint over is back to Everything. (its segment was deleted or became the active one, or the dataset case just opened does not list it or opens on it) |
| Operation changed nothing | Liver did not change. |
| Go to an empty segment | Liver is empty. |
| Measurements copied | Measurements copied |
| Threshold matched nothing | No voxels in this range under the brush. |

### 6.10 Errors

| Situation | Copy |
|---|---|
| Unsupported file | Can't open scan.xyz. Use MHA, NIfTI, NRRD or DICOM. |
| Corrupt / unreadable | Can't read chest_ct_014.nii.gz. The file may be damaged or incomplete. |
| DICOM folder has no series | No image series found in this folder. |
| DICOM folder has several series | This folder has 3 series. Choose one to open. |
| Mask before image | Open an image first, then add the mask. |
| Mask size mismatch | This mask is 512 × 512 × 180 but the image is 512 × 512 × 212. They need to match. |
| Mask spacing/orientation differs | This mask doesn't line up with the image. Open it anyway? · Cancel · Open anyway |
| Not enough memory | This image is too large to open on this device. |
| Save failed | Couldn't save the mask. Check that the folder is writable. · Retry |
| Unsaved on close | Save changes to liver_mask.nii.gz? · Don't save · Cancel · Save |
| Name empty | Enter a name. |
| Invite empty | Paste the invite link. |
| Invite malformed | Paste the whole invite link, including the part after #. |
| Room not found | No room at that link. Check the link and try again. |
| Invite expired, used, switched off or not valid | This invite link has expired. Ask the host for a new one. (or: was already used · was switched off · is not valid) |
| Removed | Mina removed you from this room. Your copy stays on this computer. (shared copy) / Nothing was saved on this device. (view through the host) |
| Room ended | Mina deleted this room. Your copy stays on this computer. / The host ended the session. Nothing was saved on this device. |
| Room server says something that cannot be true | The room server sent something that does not fit this room, so you left it. |
| App too old / host too old | Update W Annotator to join this room / The host is on an older version |
| Room closed | This room has ended. |
| Can't reach server | Can't connect. Check your network and try again. · Retry |
| Connection lost mid-session | Connection lost. Reconnecting… You can keep working; changes will sync. |
| Reconnect gave up | Still offline. Your changes are kept on this device. · Try again |
| Update failed | Couldn't install the update. It will try again next time. |

### 6.11 Update banner

`Version 1.4.0 is ready.` · `Restart to update. Your work is saved first.` · `Restart` · `Later` · File menu item: `Restart to update`

Settings › Help, desktop app only, after Report a problem: `Check for updates` (secondary button), with a status beside it in 12px `--text-2`. While it runs the button reads `Checking…` and is disabled. Status: `Checking for updates…` · `Downloading version 1.4.0…` · `You have the latest version.` · `Version 1.4.0 is ready.` (the button becomes `Restart to update`, and the banner shows even after Later) · `Couldn't check for updates. Check your connection and try again.`

### 6.12 Report a problem

| Element | Copy |
|---|---|
| File menu item, empty state link | Report a problem… · Report a problem |
| Error toast action (unexpected errors only) | Report |
| Titles and switch | Report a problem · Suggest an idea · Bug · Idea |
| Bug fields | Title · What happened · What you expected · Steps to reproduce |
| Idea fields | Title · Problem · Proposal |
| Checkbox and preview | Include technical details · What will be sent · No file names or paths. Only what is listed here. |
| Notes | Do not include patient names or screenshots of patient data. · GitHub opens in your browser. You review the report and submit it there with your GitHub account. |
| Buttons | Cancel · Copy report · Continue on GitHub |
| Missing text | Add a short title. · Say what happened. · Describe the problem. · Say what you would like the app to do. |
| Browser did not open | Couldn't open the browser. Use Copy report and paste it into a new issue on GitHub. |
| Copied (toast) | Report copied |
| Log shortened (in the report) | Older log lines were left out to keep the report short. |

---

### 6.13 Case details

| Element | Copy |
|---|---|
| Panel landmark | Case details |
| Header, no case | No case open |
| Flag button | Flag for discussion, kbd `Shift+F` · unavailable: Open a case from the dataset to flag it. |
| Note field | placeholder `Add a note` · name `Note for the discussion` · helper on focus `Saved with your progress and sent with Zip for email. Leave out names and dates of birth.` |
| Table caption | From {table} |
| Status second line | {level header}: {value} (as written) |
| Report | Report · No report for this case. |
| No table in the dataset folder | No case table in this folder. / Put a cases.csv in {dataset} to see each case's details here. |
| No table, the image folder was the pick | No case table in this folder. / If cases.csv is in the folder above, open that folder instead. |
| Case not in the table | {table} has no row for this case. |
| Rows that differ | {table} has {n} rows for this case that differ. / Fix the table, then open the folder again. |
| Not UTF-8 | Couldn't read {table}. / Save it as CSV UTF-8, then open the folder again. |
| The file could not be read | Couldn't read {table}. / Open the folder again. |
| Over 5 MB | {table} is over 5 MB, so it isn't shown. / Make it smaller, then open the folder again. |
| Unclosed quote | Couldn't read {table}. The quote on line {n} is not closed. / Fix it, then open the folder again. |
| Header only, or empty | {table} has no rows. / Add a row for each case, then open the folder again. |

Column names and values are shown as written. "Then open the folder again" also says that edits to the table show only after reopening.

## 7. Accessibility

**Contrast**
- Text and icons meet 4.5:1 against their surface (see ratios in section 3); disabled text is the only exception.
- Control boundaries that convey state (input borders, slider track, toggles) use `--border-strong` or stronger to reach 3:1 against the surface.
- Viewport overlay text sits on unpredictable pixels: always `--text-2` or brighter with a 1px black shadow. Offer `Hide overlays` in View settings for uninterrupted reading.
- Segment colours cannot guarantee contrast against arbitrary anatomy; the 100 % outline, the opacity control and `Outline only` are the mitigations. Never signal state with segment colour alone.

**Focus**
- `:focus-visible` everywhere: 2px gap in the surface colour + 2px `--accent` ring (`--focus-ring`). Never removed, never replaced by a colour change only.
- A focused viewport shows the accent outline at 2px.
- Modals and popovers trap focus and return it to the trigger on close. `Esc` closes the topmost layer: tooltip → menu → modal → maximised viewport. One press closes one layer: a held key does not go on to the next, and Esc during a drag (a stroke, a pan, an outline) belongs to the drag. The segment popovers (Grow, Combine and the like) hold Tab as modals do.

**Hit sizes**
- Rail buttons 36 × 36; top-bar and strip controls 28 high with at least 28 wide; row icons 24 × 24 with 4px spacing (WCAG 2.2 target size 24 minimum is met everywhere).
- Slider thumb is 14 visible, 28 hit. Segment rows are full-width targets.

**Keyboard**
- `F6` / `Shift+F6` cycles regions: top bar → tool rail → options strip → case details (while a dataset is open) → viewports → right panel → status bar. Each region is a landmark with an `aria-label`. (F6 itself is not built yet; Tab follows this order.)
- Case details: Tab reaches the flag, then the note (when flagged). Selectable text is not focusable. The flag's name stays `Flag for discussion`; `aria-pressed` carries the state and the case row name says `flagged`; nothing else is announced. Key and value rows are a `dl`; the report is a section labelled by its heading.
- Tool rail and segmented controls use roving tabindex with arrow keys; Tab moves between groups.
- Viewport focused: ↑/↓ slice ±1, PageUp/PageDown ±10, Home/End first/last, `+`/`−` zoom, `0` fit, `M` maximise, `Tab` to next viewport.
- Segment list: ↑/↓ move, Enter selects, F2 renames, `V` toggles visibility, `L` toggles lock, Delete deletes (with confirm when non-empty).
- Single-letter hotkeys are ignored while focus is in a text or number field, and can be turned off in settings (WCAG 2.1.4).
- Painting itself needs a pointer; this is a known limit. All non-drawing functions — navigation, segment management, room, save — are fully keyboard operable.

**Screen readers and status**
- Icon-only buttons have `aria-label` matching the tooltip; the hotkey goes in `aria-keyshortcuts`.
- Toasts: `role="status"` (polite); errors `role="alert"`. Presence join/leave is announced politely at most once every 5 s.
- Status bar values under the pointer are not live regions (too noisy). Slice changes made by keyboard are announced: `Slice 85 of 212`.
- Canvas elements get `role="img"` and a label such as `Axial view, slice 84 of 212`.

**Other**
- Respects `prefers-reduced-motion` (5.4) and `prefers-contrast: more` (swap `--border` → `--border-strong`, `--text-3` → `--text-2`).
- UI text scales with a root font-size setting of 100 / 115 / 130 %; bar heights grow with it, viewport overlays do not shrink.
- No information is given by sound. Nothing flashes.

---

## 8. References (Mobbin)

Screens reviewed through the Mobbin connector and what each contributed.

| Screen | Borrowed |
|---|---|
| [Spline — 3D editor with collaborators](https://mobbin.com/screens/f92a4ab3-c72e-4864-9c8c-5ba5952a51b4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Near-black panels framing a large canvas; presence markers drawn on the canvas itself; avatar + `Share` grouped top-right; compact `Yes / No` segmented controls, reused for Shape, Action and Scope in the options strip. |
| [Spline — object selected](https://mobbin.com/screens/f38d828d-45e6-4d1d-b1c2-6bdede15b89e?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Object list rows: icon, name, trailing lock icon that only shows when set, full-row accent selection. Model for the segment row. Also the right panel changing its contents to match the selection, which became the contextual options strip. |
| [Spline — processing state](https://mobbin.com/screens/f64b1492-b360-4dc6-a2cf-2a3e2650b25d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Small quiet status pill instead of a blocking loader; informed the in-cell `Loading… 42%` label and the no-shimmer rule. |
| [Figma — canvas with comment and toolbar](https://mobbin.com/screens/feef6518-d698-4e0e-b4eb-b44301dfeb38?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | File name as the top-left anchor that opens the file menu; single-accent active tool state; avatar next to a prominent `Share` button; zoom shown as a plain percentage. |
| [Figma — layers and properties](https://mobbin.com/screens/fc462349-4feb-49ed-81bc-188538edd8e1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Dense 32px list rows with hover-revealed actions; opacity as slider-plus-number; eye icon for visibility. A warning too: its right panel shows everything at once, which this app deliberately avoids. |
| [Figma Slides — "Done · Try again" toast](https://mobbin.com/screens/eb6d7b23-72b8-4e7a-b6e5-16c57e0bdb16?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Bottom-centre dark toast: icon, short message, one text action, close. Adopted as the toast pattern, including `Undo` actions. |
| [Luma — Share board dialog](https://mobbin.com/screens/7a2aa956-b7f4-4657-af63-32109b1cd276?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Small centred share modal over a dimmed neutral canvas; two link-copy buttons side by side (`Copy code`, `Copy invite link`); people list with a `(You)` tag. Permissions and email invite were dropped because rooms need only a name. |
| [VEED — Invite collaborators](https://mobbin.com/screens/dedee753-195a-4498-a0ee-a1d94a56c043?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | `Copy project link` as a plain text action; member row layout. Also a counter-example: the promotional card inside the dialog is the kind of noise this spec excludes. |
| [SoundCloud — dark upload empty state](https://mobbin.com/screens/da0e50b2-25b1-4420-a3e1-aa744c5365e2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Dashed drop zone on a dark surface with one icon, one sentence, one button, and a secondary route beneath it. Direct model for the empty state. |
| [WeTransfer — drag and drop to sign](https://mobbin.com/screens/0a2975be-f594-447a-a42e-48ad295a3521?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Accepted formats stated in one quiet line under the button (`Only supports PDFs.`), reused for the format line. |
| [Square — image library drop zone](https://mobbin.com/screens/a3919f0c-a620-4a40-b9d1-3aff457372cb?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Heading that is the instruction itself (`Drag and drop images here, or`) followed directly by the button. |
| [Linear — issue list with "What's new" card](https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Small bottom-left card for product news that never interrupts; the placement and scale of the update banner. Also row density and the restrained use of one accent. |
| [Linear — issue detail](https://mobbin.com/screens/f00cc4fb-4083-43fc-a0fb-703a6c4ef771?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Right-side properties grouped under small quiet headings; 13px base type with secondary grey for metadata. |
| [Base44 — "URL updated" toast](https://mobbin.com/screens/4a18bfd3-4480-4beb-8b5f-8227ee274532?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) | Two-line card (title + one sentence) with a status icon; the structure of the update banner. |

Not found on Mobbin and specified from domain practice instead: the 2 × 2 MPR grid with orientation markers, window/level presets, slice-aware remote cursors, the segment palette, and the rule that the image is never animated (conventions from 3D Slicer, ITK-SNAP, OHIF and radiology reading-room guidance).

---

## 9. Changelog

Started on 2026-12-13; earlier changes are in `docs/process/DECISIONS.md` and `CHANGELOG.md`.

| Date | What changed | Why |
|---|---|---|
| 2026-12-15 | 2.8: the flag's tooltip grows to the left (`data-tip-align="end"`) and the panel clips nothing; the top-bar toggle's tooltip grows to the right (new `data-tip-align="start"`). Keys typed in the note stay in it; text in the note is kept when the field goes away; the note field shows the note of the Save to folder in use. The panel shows a case only while its own image is on screen, and the case picked last is the one that opens. | The flag's tip was cut at the panel edge and the toggle's ran off the window; Ctrl+Z in the note undid a mask edit; the fold key lost a typed note; fast case picks put one case's details beside another's image. |
| 2026-12-14 | 2, 2.1, 2.8, 3: a **Case details** panel on the left (`--case-w: 240px`, grid column `case` under the options strip) while a dataset is open, with the dataset's `cases.csv` row for the case on screen, a flag for discussion and a one-line note; folds with a top-bar toggle and `Mod+Shift+L`. File name capped before the layout switcher. 2.5: flag mark on case rows, ` · {f} flagged` in the counts, Zip enabled by a flag. 5.3: case panel expand and collapse. 6.1, 6.6, 6.7, 6.13: the copy. 7: region order and the panel's keyboard and names. | The annotator needs the PDAC status and, later, the report beside the image without leaving the app, and a way to mark cases to discuss. The strip spans the new column so it keeps its width and every fit rule; the panel is blank while a case opens so one case's values never sit beside another case's image. |
| 2026-12-13 | 2.5: `Segment names` in the Dataset section (`From the files` / `Pancreas and lesions`), its fixed values 1–11, rows 1–4 always listed, the Parenchyma start, and an `Add segment` menu with that set. 4.4: set definitions as row tooltips. 6.5, 6.7, 6.9: their copy. No new tokens: the menu reuses the window menu's box and number style, and colours stay the palette by value. | A pancreas dataset needs the same numbers and names on every case, and annotators should not type them. The menu replaces typing with a choice and keeps `+` as it was for every other dataset. |
| 2026-12-13 | 2.5, 6.7, 6.9: `Erase all…` in the `…` menu of the mask being edited, with a danger confirm and an Undo toast; disabled with a reason when empty or for a guest viewing through the host. Added the toast `Every painted segment is locked. Unlock one to erase it.` (no confirm when nothing can be erased). | Starting a case from scratch took one Clear per segment. Kept off the segment rows and the rail, where it would be one click from a stroke. |
| 2026-12-13 | 2.3, 2.4, 6.3, 6.6: Ctrl-drag (⌘-drag) a box with the threshold brush sets the range; a CT starts on −20 to 250 HU and the next CT keeps the range. 2.6: the next CT keeps the window. 2.5, 6.5: HU in the Measurements header, note and CSV on a CT. CT follows `Presets for`. | Setting a range by typing numbers is slow; the box reuses the window box gesture people already know. Whether an image is CT is only guessed from its values, so the user's choice wins. |
| 2026-12-13 | 6.3: the threshold hint follows the window hint's pattern, `Ctrl-drag a box to set the range from it.` with `⌘` on a Mac, rather than appending "(⌘-drag on a Mac)". | One pattern for both box hints, and each platform sees only its own key. |
| 2026-12-13 | 2.3, 6.9: Paint over stays from one dataset case to the next when the new case lists its segment and does not open on it; otherwise it goes back to Everything with the toast, as before. 2.5: a label with Pancreas and neither Parenchyma nor Duct gets the Parenchyma start even when it also holds PDAC, lesion types or New segments. | In pass 2 the annotator paints the duct with `Only Parenchyma` and had to set it again on every one of about 240 cases. A pass-1 mask with a lesion kept Pancreas with no notice, so pass 2 saved no Parenchyma. |
| 2026-12-13 | 2.5: with the Dataset section open on a short window, the case list gives way first (down to 52 px), then the segment list below 720 px tall. 6.7: added `Edits made while saving are not in the file yet. Press Done again to save them.` | At 1280 × 720 a group of a dozen cases pushed the four segment rows out of sight, and `Done` could clear the unsaved mark over strokes made while it was saving. |
