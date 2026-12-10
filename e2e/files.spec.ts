import { expect, test, type Page } from '@playwright/test';
import { SEGMENT_1, drag, jumpToVoxel, maskVoxels, openPhantom, pixelAt, isTinted, skipTour } from './helpers';

/** A 48³ NIfTI label volume with one ball, built in the page like the phantom. */
async function ballFile(page: Page, _name: string, centre: [number, number, number], radius: number, label = 1): Promise<number[]> {
  return page.evaluate(
    ({ centre, radius, label }) => {
      const n = 48;
      const data = new Uint8Array(n * n * n);
      for (let z = 0; z < n; z++)
        for (let y = 0; y < n; y++)
          for (let x = 0; x < n; x++) if (Math.hypot(x - centre[0], y - centre[1], z - centre[2]) < radius) data[z * n * n + y * n + x] = label;
      const buf = new ArrayBuffer(352 + data.byteLength);
      const v = new DataView(buf);
      v.setInt32(0, 348, true);
      v.setInt16(40, 3, true);
      [n, n, n].forEach((d, i) => v.setInt16(42 + i * 2, d, true));
      v.setInt16(70, 2, true);
      v.setInt16(72, 8, true);
      v.setFloat32(76, 1, true);
      [1, 1, 1].forEach((s, i) => v.setFloat32(80 + i * 4, s, true));
      v.setFloat32(108, 352, true);
      v.setFloat32(112, 1, true);
      v.setInt16(254, 1, true);
      [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
      ].forEach((row, r) => row.forEach((x, c) => v.setFloat32(280 + r * 16 + c * 4, x, true)));
      new Uint8Array(buf, 344, 4).set([0x6e, 0x2b, 0x31, 0]);
      new Uint8Array(buf, 352).set(data);
      return Array.from(new Uint8Array(buf));
    },
    { centre, radius, label },
  );
}

/** Opens a ball mask the way Open mask does. */
async function openBall(page: Page, name: string, centre: [number, number, number], radius: number): Promise<void> {
  const bytes = await ballFile(page, name, centre, radius);
  await page.evaluate(
    async ({ name, bytes }) => {
      await window.__w.session.openFiles([{ name, bytes: new Uint8Array(bytes) }], 'mask');
    },
    { name, bytes },
  );
  await page.waitForTimeout(500);
}

/** Pixels of a view that are close to white: the outline of a comparison mask once the image is windowed to grey. */
async function whitePixels(page: Page, view: string): Promise<number> {
  return page.evaluate((view) => {
    const canvas = document.querySelector(`[data-view="${view}"] canvas`) as HTMLCanvasElement;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0);
    const px = ctx.getImageData(0, 0, copy.width, copy.height).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (Math.min(px[i], px[i + 1], px[i + 2]) > 235) n++;
    return n;
  }, view);
}

/** The brightest the image gets is mid grey, so nothing of it counts as white. */
async function greyWindow(page: Page): Promise<void> {
  await page.evaluate(() => window.__w.session.setVoi(-1000, 2000));
  await page.waitForTimeout(300);
}

const rows = (page: Page) => page.locator('.filerow');
const row = (page: Page, label: string) => page.locator('.filerow', { hasText: label });
const radio = (page: Page, label: string) => page.getByRole('radio', { name: `Edit ${label}` });

test('the Files section lists the image and its mask', async ({ page }) => {
  await openPhantom(page);
  const files = page.getByRole('region', { name: 'Files' });
  await expect(files).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0)).toHaveAttribute('data-kind', 'image');
  await expect(rows(page).nth(0)).toContainText('phantom_ct');
  await expect(rows(page).nth(1)).toContainText('phantom_seg');
  await expect(radio(page, 'phantom_seg')).toBeChecked();
  // Full name and size are in the tooltip.
  await expect(rows(page).nth(0).locator('.name')).toHaveAttribute('title', 'phantom_ct.nii\n48 × 48 × 48');

  // The section folds away and comes back.
  await page.getByRole('button', { name: 'Files' }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Files' })).toContainText('2');
  await page.getByRole('button', { name: 'Files' }).click();
  await expect(rows(page)).toHaveCount(2);
});

test('the image row takes the sequence type the annotator picks from a list or writes', async ({ page }) => {
  await openPhantom(page);
  const image = rows(page).nth(0);
  const chip = image.getByTestId('sequence');
  // Always on the row, quiet until a type is set.
  await page.mouse.move(0, 0);
  await expect(chip).toBeVisible();
  await expect(chip).toHaveText('Type');
  await expect(chip).toHaveAttribute('data-set', 'false');
  await expect(chip).toHaveAccessibleName('Sequence type');

  // A click lists the usual types, with Other… for any text.
  await chip.click();
  const menu = page.getByRole('menu', { name: 'Sequence type' });
  await expect(menu.getByRole('menuitemradio')).toHaveText(['T1', 'T1 post-contrast', 'T2', 'FLAIR', 'PD', 'DWI', 'ADC', 'SWI', 'STIR', 'T2*', 'CT', 'PET']);
  await expect(menu.getByRole('menuitem', { name: 'Other…' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Clear' })).toHaveCount(0);
  await menu.getByRole('menuitemradio', { name: 'FLAIR', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(chip).toHaveText('FLAIR');
  await expect(chip).toHaveAttribute('data-set', 'true');
  await expect(chip).toHaveAccessibleName('Sequence type: FLAIR');
  await expect(image.locator('.name')).toHaveText('phantom_ct');
  await expect(image.locator('.name')).toHaveAttribute('title', 'phantom_ct.nii\nSequence: FLAIR\n48 × 48 × 48');
  expect(await page.evaluate(() => window.__w.store.getState().image?.sequence)).toBe('FLAIR');

  // The list marks the type in use; Escape closes it and changes nothing.
  await chip.click();
  await expect(menu.getByRole('menuitemradio', { name: 'FLAIR', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('menuitemradio', { name: 'T2', exact: true })).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(chip).toHaveText('FLAIR');

  // Other… takes any text, starting from the type in use.
  await chip.click();
  await menu.getByRole('menuitem', { name: 'Other…' }).click();
  const field = page.getByRole('textbox', { name: 'Sequence type' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('FLAIR');
  await field.fill('  T2   FLAIR ');
  await field.press('Enter');
  await expect(chip).toHaveText('T2 FLAIR');
  expect(await page.evaluate(() => window.__w.store.getState().image?.sequence)).toBe('T2 FLAIR');

  // Typing in the field does not reach the tools' shortcuts, and Escape leaves it as it was.
  const tool = await page.evaluate(() => window.__w.store.getState().tool);
  await chip.click();
  await menu.getByRole('menuitem', { name: 'Other…' }).click();
  await field.press('b');
  await expect(field).toHaveValue('b');
  expect(await page.evaluate(() => window.__w.store.getState().tool)).toBe(tool);
  await field.press('Escape');
  await expect(chip).toHaveText('T2 FLAIR');

  // Clear, or empty text, takes it away.
  await chip.click();
  await menu.getByRole('menuitem', { name: 'Clear' }).click();
  await expect(chip).toHaveText('Type');
  expect(await page.evaluate(() => window.__w.store.getState().image?.sequence)).toBeUndefined();
  await chip.click();
  await menu.getByRole('menuitem', { name: 'Other…' }).click();
  await field.fill('PD');
  await field.blur();
  await expect(chip).toHaveText('PD');
  await chip.click();
  await menu.getByRole('menuitem', { name: 'Other…' }).click();
  await field.fill('');
  await field.press('Enter');
  await expect(chip).toHaveText('Type');

  // The row's … menu no longer holds it.
  await image.hover();
  await image.getByRole('button', { name: 'More for phantom_ct' }).click();
  await expect(page.getByRole('menuitem', { name: /Sequence type/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // A new image starts without one.
  await chip.click();
  await menu.getByRole('menuitemradio', { name: 'T1', exact: true }).click();
  await expect(chip).toHaveText('T1');
  await openPhantom(page);
  await expect(rows(page).nth(0).getByTestId('sequence')).toHaveText('Type');
});

test('an image without a mask lists a new, empty mask to paint on', async ({ page }) => {
  await openPhantom(page, false);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(1)).toContainText('New mask');
  await expect(radio(page, 'New mask')).toBeChecked();
  // Opening a mask file takes the place of the untouched empty one.
  await openBall(page, 'liver_seg.nii', [24, 24, 24], 6);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(1)).toContainText('liver_seg');
});

test('a second mask is edited while the first stays as an outline for comparison', async ({ page }) => {
  await openPhantom(page);
  await greyWindow(page);
  await jumpToVoxel(page, SEGMENT_1);
  await page.waitForTimeout(400);
  expect(await whitePixels(page, 'axial')).toBe(0);
  expect(isTinted(await pixelAt(page, 'axial', SEGMENT_1))).toBe(true);

  await openBall(page, 'corrected_seg.nii', [24, 34, 24], 5);
  await expect(rows(page)).toHaveCount(3);
  await expect(radio(page, 'corrected_seg')).toBeChecked();
  await expect(radio(page, 'phantom_seg')).not.toBeChecked();
  await expect(page.locator('.segrow')).toHaveCount(1);

  // The first mask is now a white outline with no fill: its middle shows the grey image.
  expect(await whitePixels(page, 'axial')).toBeGreaterThan(20);
  expect(isTinted(await pixelAt(page, 'axial', SEGMENT_1))).toBe(false);
  // The mask being edited is filled in its segment colour.
  await jumpToVoxel(page, [24, 34, 24]);
  await page.waitForTimeout(400);
  expect(isTinted(await pixelAt(page, 'axial', [24, 34, 24]))).toBe(true);
});

test('hiding a comparison mask removes its outline and showing it brings it back', async ({ page }) => {
  await openPhantom(page);
  await greyWindow(page);
  await openBall(page, 'corrected_seg.nii', [24, 34, 24], 5);
  await jumpToVoxel(page, SEGMENT_1);
  await page.waitForTimeout(400);
  const shown = await whitePixels(page, 'axial');
  expect(shown).toBeGreaterThan(20);

  await row(page, 'phantom_seg').hover();
  await row(page, 'phantom_seg').getByRole('button', { name: 'Hide' }).click();
  await page.waitForTimeout(400);
  expect(await whitePixels(page, 'axial')).toBe(0);
  await expect(row(page, 'phantom_seg')).toHaveAttribute('data-hidden', 'true');

  await row(page, 'phantom_seg').getByRole('button', { name: 'Show' }).click();
  await page.waitForTimeout(400);
  expect(await whitePixels(page, 'axial')).toBe(shown);

  // The eye on the active mask is the same switch as the shortcut (X).
  await jumpToVoxel(page, [24, 34, 24]);
  await page.waitForTimeout(300);
  await row(page, 'corrected_seg').hover();
  await row(page, 'corrected_seg').getByRole('button', { name: 'Hide' }).click();
  await page.waitForTimeout(400);
  expect(isTinted(await pixelAt(page, 'axial', [24, 34, 24]))).toBe(false);
  await page.keyboard.press('x');
  await page.waitForTimeout(400);
  expect(isTinted(await pixelAt(page, 'axial', [24, 34, 24]))).toBe(true);
});

/** Where a slice view is: its slice, its zoom as mm per screen pixel, and the world point at its centre. */
async function place(page: Page, view: string): Promise<{ slice: number; mmPerPx: number; centre: number[] }> {
  return page.evaluate((view) => {
    const w = window.__w;
    const r = document.querySelector(`[data-view="${view}"]`)!.getBoundingClientRect();
    const a = w.engine.canvasToWorld(view, 0, 0) as number[];
    const b = w.engine.canvasToWorld(view, 100, 0) as number[];
    return {
      slice: w.engine.getSlice(view).index as number,
      mmPerPx: Math.round((Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 100) * 1e5) / 1e5,
      centre: (w.engine.canvasToWorld(view, r.width / 2, r.height / 2) as number[]).map((v) => Math.round(v * 1e3) / 1e3),
    };
  }, view);
}

test('showing, hiding and adding comparison masks leaves every view where it was', async ({ page }) => {
  await openPhantom(page, false);
  // Every view away from its middle slice, and zoomed and panned by hand.
  await jumpToVoxel(page, [31, 20, 14]);
  for (const view of ['axial', 'sagittal', 'coronal']) {
    await page.keyboard.press('z');
    await drag(page, view, [0, 40], [0, 15]);
    await page.keyboard.press('h');
    await drag(page, view, [0, 0], [14, -9]);
  }
  await page.keyboard.press('c');
  const views = ['axial', 'sagittal', 'coronal'];
  const places = async () => Object.fromEntries(await Promise.all(views.map(async (v) => [v, await place(page, v)])));
  const before = await places();
  for (const v of views) expect(Math.abs(before[v].slice - 23.5), v).toBeGreaterThan(3);
  const settled = async (what: string) => {
    // Long enough for the labelmap to reach the views and for anything that follows it.
    await page.waitForTimeout(900);
    expect(await places(), what).toEqual(before);
  };

  // The first mask takes the place of the empty one; the second makes the first a comparison.
  await openBall(page, 'phantom_seg.nii', [30, 22, 24], 5);
  await expect(rows(page)).toHaveCount(2);
  await settled('a mask opened');
  await openBall(page, 'corrected_seg.nii', [24, 34, 24], 5);
  await expect(rows(page)).toHaveCount(3);
  await settled('a second mask opened');
  await row(page, 'phantom_seg').hover();
  await row(page, 'phantom_seg').getByRole('button', { name: 'Hide' }).click();
  await settled('comparison hidden');
  await row(page, 'phantom_seg').getByRole('button', { name: 'Show' }).click();
  await settled('comparison shown');
  // A third mask: two comparisons at once.
  await openBall(page, 'third_seg.nii', [20, 20, 20], 4);
  await expect(rows(page)).toHaveCount(4);
  await settled('another mask opened');
  // Editing another one swaps which masks are outlines.
  await radio(page, 'phantom_seg').check();
  await settled('another mask made active');
});

test('the image cannot be hidden, only dimmed', async ({ page }) => {
  await openPhantom(page, false);
  await greyWindow(page);
  const centre: [number, number, number] = [24, 24, 24];
  await jumpToVoxel(page, centre);
  await page.waitForTimeout(400);
  const full = (await pixelAt(page, 'axial', centre))[0];
  const imageRow = rows(page).nth(0);
  await imageRow.hover();
  await expect(imageRow.getByRole('button', { name: 'Hide' })).toHaveCount(0);
  await imageRow.getByRole('button', { name: 'Dim image' }).click();
  await page.waitForTimeout(400);
  const dimmed = (await pixelAt(page, 'axial', centre))[0];
  expect(dimmed).toBeLessThan(full * 0.7);
  expect(dimmed).toBeGreaterThan(0);
  await imageRow.getByRole('button', { name: 'Show image at full brightness' }).click();
  await page.waitForTimeout(400);
  expect((await pixelAt(page, 'axial', centre))[0]).toBe(full);
});

test('switching the active mask swaps the segments list and the undo history', async ({ page }) => {
  await openPhantom(page);
  const phantomVoxels = await maskVoxels(page);
  expect(phantomVoxels).toBeGreaterThan(0);
  await openBall(page, 'corrected_seg.nii', [24, 34, 24], 5);
  await expect(page.locator('.segrow')).toHaveCount(1);
  const undo = page.getByRole('button', { name: /^Undo/ });

  // Paint on the mask being edited.
  await jumpToVoxel(page, [24, 24, 24]);
  await page.keyboard.press('b');
  const before = await maskVoxels(page);
  await drag(page, 'axial', [-30, 60], [30, 60]);
  const painted = await maskVoxels(page);
  expect(painted).toBeGreaterThan(before);
  await expect(undo).toBeEnabled();
  await expect(row(page, 'corrected_seg').getByRole('img', { name: 'Unsaved changes' })).toBeVisible();

  // The other mask has its own two segments, nothing to undo, and no unsaved edits.
  await radio(page, 'phantom_seg').click();
  await page.waitForTimeout(500);
  await expect(radio(page, 'phantom_seg')).toBeChecked();
  await expect(page.locator('.segrow')).toHaveCount(2);
  await expect(undo).toBeDisabled();
  expect(await maskVoxels(page)).toBe(phantomVoxels);
  // Undo does nothing to this mask, and nothing to the one left behind.
  await page.keyboard.press('Control+z');
  expect(await maskVoxels(page)).toBe(phantomVoxels);
  // The painted mask still shows as unsaved in the list.
  await expect(row(page, 'corrected_seg').getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
  await expect(row(page, 'phantom_seg').getByRole('img', { name: 'Unsaved changes' })).toHaveCount(0);

  // Back on the first: its stroke is still there and can be undone.
  await row(page, 'corrected_seg').hover();
  await row(page, 'corrected_seg').getByRole('button', { name: 'More for corrected_seg' }).click();
  await page.getByRole('menuitem', { name: 'Make active' }).click();
  await page.waitForTimeout(500);
  await expect(page.locator('.segrow')).toHaveCount(1);
  expect(await maskVoxels(page)).toBe(painted);
  await expect(undo).toBeEnabled();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  expect(await maskVoxels(page)).toBe(before);
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(300);
  expect(await maskVoxels(page)).toBe(painted);
});

test('closing a mask asks about unsaved edits and always leaves one to edit', async ({ page }) => {
  await openPhantom(page);
  await openBall(page, 'corrected_seg.nii', [24, 34, 24], 5);
  // Make an unsaved edit on the active mask.
  await page.evaluate(() => window.__w.session.clearSegment(1));
  await expect(row(page, 'corrected_seg').getByRole('img', { name: 'Unsaved changes' })).toBeVisible();

  await row(page, 'corrected_seg').hover();
  await row(page, 'corrected_seg').getByRole('button', { name: 'More for corrected_seg' }).click();
  await page.getByRole('menuitem', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Save changes to corrected_seg.nii?' })).toBeVisible();
  await page.getByRole('button', { name: "Don't save" }).click();
  await page.waitForTimeout(400);

  // The other mask takes over.
  await expect(rows(page)).toHaveCount(2);
  await expect(radio(page, 'phantom_seg')).toBeChecked();
  await expect(page.locator('.segrow')).toHaveCount(2);

  // Closing the last mask leaves a new, empty one.
  await row(page, 'phantom_seg').hover();
  await row(page, 'phantom_seg').getByRole('button', { name: 'More for phantom_seg' }).click();
  await page.getByRole('menuitem', { name: 'Close', exact: true }).click();
  await page.waitForTimeout(400);
  await expect(rows(page)).toHaveCount(2);
  await expect(radio(page, 'New mask')).toBeChecked();
  await expect(page.locator('.segrow')).toHaveCount(0);
  expect(await maskVoxels(page)).toBe(0);
});

test('a comparison mask can be saved from its row', async ({ page }) => {
  await openPhantom(page);
  await openBall(page, 'corrected_seg.nii', [24, 34, 24], 5);
  await row(page, 'phantom_seg').hover();
  await row(page, 'phantom_seg').getByRole('button', { name: 'More for phantom_seg' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Save…' }).click();
  expect((await download).suggestedFilename()).toBe('phantom_seg.nii');
  // The mask being edited was not the one saved.
  await expect(radio(page, 'corrected_seg')).toBeChecked();
});

test('no more than four masks are open at once', async ({ page }) => {
  await openPhantom(page);
  for (const n of [2, 3, 4]) await openBall(page, `m${n}_seg.nii`, [10 + n * 5, 34, 24], 3);
  await expect(rows(page)).toHaveCount(5);
  await openBall(page, 'm5_seg.nii', [24, 10, 24], 3);
  await expect(page.getByText('Up to 4 masks can be open at once. Close one in Files to add another.')).toBeVisible();
  await expect(rows(page)).toHaveCount(5);
  await expect(radio(page, 'm4_seg')).toBeChecked();
});

test('an image and its mask opened together become a pair, whatever the order', async ({ page }) => {
  await skipTour(page);
  await page.goto('/');
  await page.waitForFunction(() => '__w' in window);
  const seg = await ballFile(page, 'liver_seg.nii', [24, 24, 24], 6);
  await page.evaluate(async (seg) => {
    const n = 48;
    const img = new Int16Array(n * n * n).fill(-1000);
    for (let i = 0; i < img.length; i += 7) img[i] = 40;
    // A MetaImage header in front of the voxels.
    const header = `ObjectType = Image\nNDims = 3\nTransformMatrix = -1 0 0 0 -1 0 0 0 1\nOffset = 0 0 0\nDimSize = ${n} ${n} ${n}\nElementSpacing = 1 1 1\nElementType = MET_SHORT\nElementDataFile = LOCAL\n`;
    const head = new TextEncoder().encode(header);
    const bytes = new Uint8Array(head.length + img.byteLength);
    bytes.set(head);
    bytes.set(new Uint8Array(img.buffer), head.length);
    // The mask comes first, as it may when two files are chosen and opened with the app.
    await window.__w.session.openFiles([
      { name: 'liver_seg.nii', bytes: new Uint8Array(seg) },
      { name: 'liver ct.mha', bytes },
    ]);
  }, seg);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0)).toHaveAttribute('data-kind', 'image');
  await expect(rows(page).nth(0)).toContainText('liver ct');
  await expect(rows(page).nth(1)).toContainText('liver_seg');
  await expect(radio(page, 'liver_seg')).toBeChecked();
  expect(await maskVoxels(page)).toBeGreaterThan(0);
});

/** Drags a file over the window and, with `drop`, lets it go: a synthetic HTML5 drag, as a browser makes it. */
async function dragFile(page: Page, name: string, bytes: number[], steps: ('enter' | 'drop' | 'leave')[]): Promise<void> {
  await page.evaluate(
    ({ name, bytes, steps }) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], name));
      const fire = (type: string) => window.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
      for (const step of steps) {
        if (step === 'enter') {
          fire('dragenter');
          fire('dragover');
        } else if (step === 'drop') fire('drop');
        else fire('dragleave');
      }
    },
    { name, bytes, steps },
  );
}

test('the drop overlay says what a drop will do', async ({ page }) => {
  await skipTour(page);
  await page.goto('/');
  await page.waitForFunction(() => '__w' in window);
  const seg = await ballFile(page, 'x', [24, 34, 24], 5);
  // Nothing open: the drop zone itself says it.
  await dragFile(page, 'ct_seg.nii', seg, ['enter']);
  await expect(page.getByRole('heading', { name: 'Drop to open' })).toBeVisible();
  await dragFile(page, 'ct_seg.nii', seg, ['leave']);
  await expect(page.getByRole('heading', { name: 'Drop an image and a mask' })).toBeVisible();

  // An image is open. A browser does not tell file names before the drop, so the overlay stays neutral.
  await openPhantom(page);
  await dragFile(page, 'second_seg.nii', seg, ['enter']);
  await expect(page.locator('.dropveil')).toHaveText('Drop to add');
  await dragFile(page, 'second_seg.nii', seg, ['leave']);
  await expect(page.locator('.dropveil')).toHaveCount(0);
});

test('a mask dropped on an open image is added as a mask', async ({ page }) => {
  await openPhantom(page, false);
  const seg = await ballFile(page, 'x', [24, 34, 24], 5);
  await dragFile(page, 'dropped_seg.nii', seg, ['enter', 'drop']);
  await expect(page.locator('.dropveil')).toHaveCount(0);
  await expect(row(page, 'dropped_seg')).toBeVisible();
  await expect(radio(page, 'dropped_seg')).toBeChecked();
  await expect(rows(page).nth(0)).toContainText('phantom_ct');
  expect(await maskVoxels(page)).toBeGreaterThan(0);
});

test('a second image dropped on an open one asks before replacing', async ({ page }) => {
  await openPhantom(page);
  const second = await page.evaluate(() => {
    const n = 48;
    const img = new Int16Array(n * n * n).fill(-1000);
    const header = `ObjectType = Image\nNDims = 3\nTransformMatrix = -1 0 0 0 -1 0 0 0 1\nOffset = 0 0 0\nDimSize = ${n} ${n} ${n}\nElementSpacing = 1 1 1\nElementType = MET_SHORT\nElementDataFile = LOCAL\n`;
    const head = new TextEncoder().encode(header);
    const bytes = new Uint8Array(head.length + img.byteLength);
    bytes.set(head);
    bytes.set(new Uint8Array(img.buffer), head.length);
    return Array.from(bytes);
  });
  await dragFile(page, 'follow_up.mha', second, ['enter', 'drop']);
  await expect(page.getByRole('heading', { name: 'Replace the current image?' })).toBeVisible();
  await expect(page.getByText('follow_up.mha will open in place of phantom_ct.nii.')).toBeVisible();
  // Cancel keeps everything as it was.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows(page).nth(0)).toContainText('phantom_ct');
  await expect(rows(page)).toHaveCount(2);

  await dragFile(page, 'follow_up.mha', second, ['enter', 'drop']);
  await page.getByRole('button', { name: 'Replace' }).click();
  await expect(rows(page).nth(0)).toContainText('follow_up');
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(1)).toContainText('New mask');
});

/** A 48³ 16-bit NIfTI scan: a bright ball on dark, so its values are no labels. */
async function scanFile(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const n = 48;
    const data = new Int16Array(n * n * n);
    for (let z = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) data[z * n * n + y * n + x] = Math.hypot(x - 24, y - 24, z - 24) < 20 ? 300 - x : -1000;
    const buf = new ArrayBuffer(352 + data.byteLength);
    const v = new DataView(buf);
    v.setInt32(0, 348, true);
    v.setInt16(40, 3, true);
    [n, n, n].forEach((d, i) => v.setInt16(42 + i * 2, d, true));
    v.setInt16(70, 4, true);
    v.setInt16(72, 16, true);
    v.setFloat32(76, 1, true);
    [1, 1, 1].forEach((s, i) => v.setFloat32(80 + i * 4, s, true));
    v.setFloat32(108, 352, true);
    v.setFloat32(112, 1, true);
    v.setInt16(254, 1, true);
    [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ].forEach((row, r) => row.forEach((x, c) => v.setFloat32(280 + r * 16 + c * 4, x, true)));
    new Uint8Array(buf, 344, 4).set([0x6e, 0x2b, 0x31, 0]);
    new Uint8Array(buf, 352).set(new Uint8Array(data.buffer));
    return Array.from(new Uint8Array(buf));
  });
}

test('a file of labels picked with Open image is offered as a mask first', async ({ page }) => {
  await openPhantom(page, false);
  const ball = await ballFile(page, 'x', [24, 34, 24], 5);
  // nnU-Net names a label like this: no "seg" or "mask" in it.
  const open = (name: string) =>
    page.evaluate(
      async ({ name, bytes }) => {
        await window.__w.session.openFiles([{ name, bytes: new Uint8Array(bytes) }], 'image');
      },
      { name, bytes: ball },
    );
  await open('10000_0001.nii');
  await expect(page.getByRole('heading', { name: 'Add 10000_0001.nii as a mask?' })).toBeVisible();
  await page.getByRole('button', { name: 'Add as mask', exact: true }).click();
  await expect(rows(page).nth(0)).toContainText('phantom_ct');
  await expect(radio(page, '10000_0001')).toBeChecked();
  expect(await maskVoxels(page)).toBeGreaterThan(0);

  // The other choice still opens it in place of the image.
  await open('labels_as_image.nii');
  await page.getByRole('button', { name: 'Replace image' }).click();
  await expect(rows(page).nth(0)).toContainText('labels_as_image');
  await expect(rows(page).nth(0)).toHaveAttribute('data-kind', 'image');
});

test('a label volume opened as the image can be used as a mask on its scan', async ({ page }) => {
  await skipTour(page);
  await page.goto('/');
  await page.waitForFunction(() => '__w' in window);
  const ball = await ballFile(page, 'x', [24, 34, 24], 5);
  const scan = await scanFile(page);
  // Opened alone, a label volume can only be the image.
  await page.evaluate(async (bytes) => {
    await window.__w.session.openFiles([{ name: '10000_0001.nii', bytes: new Uint8Array(bytes) }]);
  }, ball);
  await expect(rows(page).nth(0)).toHaveAttribute('data-kind', 'image');
  await expect(rows(page).nth(0)).toContainText('10000_0001');
  // The app says what it is and offers the way out at once.
  await expect(page.getByText('10000_0001.nii holds segment labels. To edit them, open them on their scan.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pick scan' })).toBeVisible();

  // The same step is in the image's row menu.
  await rows(page).nth(0).hover();
  await rows(page).nth(0).getByRole('button', { name: /^More for/ }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Use as mask on a scan…' }).click();
  await (await chooser).setFiles({ name: '10000_0001_0000.nii', mimeType: 'application/octet-stream', buffer: Buffer.from(scan) });

  await expect(rows(page).nth(0)).toContainText('10000_0001_0000');
  await expect(rows(page)).toHaveCount(2);
  await expect(radio(page, '10000_0001')).toBeChecked();
  expect(await maskVoxels(page, 1)).toBeGreaterThan(0);

  // A real scan has no such entry.
  await rows(page).nth(0).hover();
  await rows(page).nth(0).getByRole('button', { name: /^More for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Close image' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Use as mask on a scan…' })).toHaveCount(0);
});
