import { errors, expect, test, type FileChooser, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drag, skipTour } from './helpers';
import { formatVoxels } from '../src/mask/ops';

// Opening a folder has hung now and then in WebKit on CI, with nothing to show where.
// On CI a failing test here keeps its trace (test-results/), which is uploaded. Not
// locally: recording slows the first page of a cold dev server past the time limit.
test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

const N = 24;

/** A MetaImage file: a header and the voxels after it. `names` go in the line the app writes segment names in. */
function mha(data: Int16Array | Uint8Array, names?: Record<number, string>): Buffer {
  const type = data instanceof Int16Array ? 'MET_SHORT' : 'MET_UCHAR';
  const named = names ? `WAnnotatorLabels = ${JSON.stringify(names)}\n` : '';
  const header = `ObjectType = Image\nNDims = 3\nTransformMatrix = 1 0 0 0 1 0 0 0 1\nOffset = 0 0 0\nDimSize = ${N} ${N} ${N}\nElementSpacing = 1 1 1\nElementType = ${type}\n${named}ElementDataFile = LOCAL\n`;
  return Buffer.concat([Buffer.from(header, 'latin1'), Buffer.from(data.buffer)]);
}

const scan = () => {
  const d = new Int16Array(N * N * N);
  for (let i = 0; i < d.length; i++) d[i] = 100 + (i % 97) * 9;
  return mha(d);
};

/** A ball of one label value, so the test can tell which label file was opened. */
const ball = (value: number) => {
  const d = new Uint8Array(N * N * N);
  for (let z = 0; z < N; z++)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (Math.hypot(x - 12, y - 12, z - 12) < 5) d[z * N * N + y * N + x] = value;
  return mha(d);
};

/**
 * A small dataset in the PANTHER layout: patient p1 has two scans, each with its
 * own label (values 1 and 2); patient p2 has one scan and no label.
 */
function makeDataset(): string {
  const root = mkdtempSync(join(tmpdir(), 'w-dataset-'));
  const ds = join(root, 'task1');
  for (const d of ['ImagesTr', 'ImagesTr_unlabeled', 'LabelsTr']) mkdirSync(join(ds, d), { recursive: true });
  writeFileSync(join(ds, 'ImagesTr', 'p1_0001_0000.mha'), scan());
  writeFileSync(join(ds, 'ImagesTr_unlabeled', 'p1_0002_0000.mha'), scan());
  writeFileSync(join(ds, 'ImagesTr', 'p2_0001_0000.mha'), scan());
  writeFileSync(join(ds, 'LabelsTr', 'p1_0001.mha'), ball(1));
  writeFileSync(join(ds, 'LabelsTr', 'p1_0002.mha'), ball(2));
  writeFileSync(join(ds, 'dataset.json'), '{}');
  return ds;
}

let folder = '';
test.beforeAll(() => {
  folder = makeDataset();
});
test.afterAll(() => {
  rmSync(join(folder, '..'), { recursive: true, force: true });
});

const rows = (page: Page) => page.locator('.filerow');

/**
 * Hands a folder to the picker. In WebKit, Playwright's folder upload now and
 * then never returns: it waits for the input's `input` event but starts
 * listening without waiting for the listener to be in place, so an early event
 * is missed (playwright-core 1.63, `_setInputFiles`). The wait is cut short
 * here; the checks after it then show whether the app got the folder.
 */
async function setFolder(chooser: FileChooser, path: string): Promise<void> {
  await chooser.setFiles(path, { timeout: 10_000 }).catch((err: unknown) => {
    if (!(err instanceof errors.TimeoutError)) throw err;
  });
}

/**
 * Voxels of `label` (any label when not given) in the mask on screen, or -1
 * while there is no mask yet: a case's label loads after its image, and a
 * slow browser can be asked before it is there.
 */
const voxels = (page: Page, label?: number) =>
  page.evaluate((label) => {
    const mask = window.__w.session.getMask() as { data: Uint8Array } | null;
    if (!mask) return -1;
    let n = 0;
    for (const v of mask.data) if (label === undefined ? v !== 0 : v === label) n++;
    return n;
  }, label);
const dataset = (page: Page) => page.getByRole('region', { name: 'Dataset' });
const caseRow = (page: Page, name: string) => page.getByRole('option', { name, exact: true });

/** Opens the app and hands it the test dataset (or the one at `path`), without answering what it asks next. */
async function pickTestFolder(page: Page, path = folder): Promise<void> {
  await skipTour(page);
  await page.goto('/');
  await page.waitForFunction(() => '__w' in window);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a dataset folder' }).click();
  await setFolder(await chooser, path);
}

const askWhere = (page: Page) => page.getByRole('dialog', { name: 'Where should the masks go?' });

/**
 * Opens the test dataset. A browser that can save into a folder then asks where
 * the masks go, and `then` answers ('look' by default); one that cannot (WebKit
 * without the fake picker) asks nothing. `first` is the image of the case that opens.
 */
async function openFolder(
  page: Page,
  { then = 'look', first = 'p1_0001_0000', path = folder }: { then?: 'look' | 'choose'; first?: string; path?: string } = {},
): Promise<void> {
  await pickTestFolder(page, path);
  if (await page.evaluate(() => 'showDirectoryPicker' in window)) {
    await askWhere(page)
      .getByRole('button', { name: then === 'choose' ? 'Choose folder…' : 'Only look' })
      .click();
  }
  await expect(rows(page).nth(0)).toContainText(first);
}

test('a dataset folder lists its cases by patient and opens the first one with its label', async ({ page }) => {
  await openFolder(page);
  await expect(dataset(page)).toContainText('task1');
  await expect(dataset(page).getByRole('group', { name: 'Patient p1' }).getByRole('option')).toHaveCount(2);
  await expect(caseRow(page, 'p2_0001, no label')).toBeVisible();
  await expect(caseRow(page, 'p1_0001')).toHaveAttribute('aria-selected', 'true');
  await expect(dataset(page).getByLabel('Case 1 of 3')).toBeVisible();
  // The case's own label is the mask, named after the case.
  await expect(rows(page).nth(1)).toContainText('p1_0001');
  await expect.poll(() => voxels(page, 1)).toBeGreaterThan(0);
  expect(await voxels(page, 2)).toBe(0);
});

test('the next case opens by click, button or shortcut, and a case without a label gets an empty mask', async ({ page }) => {
  await openFolder(page);
  await caseRow(page, 'p1_0002').click();
  await expect(rows(page).nth(0)).toContainText('p1_0002_0000');
  // The image shows first; its label follows.
  await expect.poll(() => voxels(page, 2)).toBeGreaterThan(0);

  await page.keyboard.press('Alt+ArrowDown');
  await expect(rows(page).nth(0)).toContainText('p2_0001_0000');
  await expect(caseRow(page, 'p2_0001, no label')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => voxels(page)).toBe(0);
  // Saving suggests the label name the case would have.
  await expect(page.locator('.filebtn')).toContainText('p2_0001.mha');

  await page.getByRole('button', { name: 'Next case' }).click();
  await expect(page.getByText('This is the last case.')).toBeVisible();
  await page.getByRole('button', { name: 'Previous case' }).click();
  await expect(rows(page).nth(0)).toContainText('p1_0002_0000');
});

test('a case can start from the label of its patient’s first scan', async ({ page }) => {
  await openFolder(page);
  await dataset(page).getByLabel('Start from').selectOption({ label: 'First scan’s label' });
  await caseRow(page, 'p1_0002').click();
  await expect(rows(page).nth(0)).toContainText('p1_0002_0000');
  // The ball of scan 0001's label, under the name of this case.
  await expect.poll(() => voxels(page, 1)).toBeGreaterThan(0);
  expect(await voxels(page, 2)).toBe(0);
  await expect(rows(page).nth(1)).toContainText('p1_0002');
  await expect(page.getByText('Started from the label of p1_0001. Check that it fits this scan.')).toBeVisible();

  // It is not saved for this case yet, so moving on asks.
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.getByRole('heading', { name: 'Save changes to p1_0002.mha?' })).toBeVisible();
  await page.getByRole('button', { name: "Don't save" }).click();
  await expect(rows(page).nth(0)).toContainText('p2_0001_0000');
});

test('a folder that is not an nnU-Net dataset says so and opens nothing', async ({ page }) => {
  await skipTour(page);
  await page.goto('/');
  await page.waitForFunction(() => '__w' in window);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open a dataset folder' }).click();
  await setFolder(await chooser, join(folder, 'LabelsTr'));
  await expect(page.getByText('No images named like nnU-Net cases (case_0000.nii.gz) were found in this folder.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Drop an image and a mask' })).toBeVisible();
});

test('closing the dataset keeps the case on screen', async ({ page }) => {
  await openFolder(page);
  await page.getByRole('button', { name: 'Close dataset' }).click();
  await expect(dataset(page)).toHaveCount(0);
  // The case on screen stays open.
  await expect(rows(page).nth(0)).toContainText('p1_0001_0000');
});

/**
 * Stands in for the browser's folder picker (File System Access API), which a
 * test cannot click through. The folder lives in `window.__out`: its name, its
 * files, and whether the next pick is cancelled.
 */
async function fakeOutputFolder(page: Page, name = 'labels_corrected', files: Record<string, number[]> = {}): Promise<void> {
  await page.addInitScript(
    ({ name, files }) => {
      const st = { name, cancel: false, files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(v)])) as Record<string, Uint8Array> };
      (window as unknown as { __out: typeof st }).__out = st;
      (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => {
        if (st.cancel) throw new DOMException('cancelled', 'AbortError');
        return {
          name: st.name,
          async *values() {
            for (const n of Object.keys(st.files)) yield { kind: 'file', name: n };
          },
          async getFileHandle(n: string, opts?: { create?: boolean }) {
            if (!(n in st.files) && !opts?.create) throw new DOMException('not found', 'NotFoundError');
            return {
              getFile: async () => new File([st.files[n] as BlobPart], n),
              createWritable: async () => {
                const parts: BlobPart[] = [];
                return {
                  write: async (b: BlobPart) => void parts.push(b),
                  close: async () => {
                    st.files[n] = new Uint8Array(await new Blob(parts).arrayBuffer());
                  },
                };
              },
            };
          },
        };
      };
    },
    { name, files },
  );
}

const written = (page: Page) => page.evaluate(() => Object.keys((window as unknown as { __out: { files: Record<string, Uint8Array> } }).__out.files).sort());
const progress = (page: Page) =>
  page.evaluate(() => JSON.parse(new TextDecoder().decode((window as unknown as { __out: { files: Record<string, Uint8Array> } }).__out.files['w-annotator-progress.json'])) as { cases: Record<string, { status: string; changed?: boolean; start?: string; sequence?: string }> });

test('opening a dataset asks where the masks go, and Esc only looks', async ({ page }) => {
  await fakeOutputFolder(page);
  await pickTestFolder(page);
  await expect(askWhere(page)).toContainText('Choose the folder for the corrected masks. To carry on earlier work, pick the folder you used then.');
  // Nothing opens behind the question.
  await expect(rows(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(rows(page).nth(0)).toContainText('p1_0001_0000');
  await expect(dataset(page).getByRole('button', { name: 'Choose folder…' })).toBeVisible();
  expect(await written(page)).toEqual([]);
});

test('changing Start from opens the case on screen again from that label, asking first about edits', async ({ page }) => {
  await openFolder(page);
  await caseRow(page, 'p1_0002').click();
  await expect.poll(() => voxels(page, 2)).toBeGreaterThan(0);
  const start = dataset(page).getByLabel('Start from');

  await start.selectOption({ label: 'First scan’s label' });
  await expect.poll(() => voxels(page, 1)).toBeGreaterThan(0);
  expect(await voxels(page, 2)).toBe(0);
  await expect(page.getByText('Started from the label of p1_0001. Check that it fits this scan.')).toBeVisible();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');

  // Not changed since it opened: back to its own label without asking.
  await start.selectOption({ label: 'This scan’s label' });
  await expect.poll(() => voxels(page, 2)).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: /^Save changes/ })).toHaveCount(0);

  // After an edit it asks first; Cancel keeps the case and the choice as they were.
  await page.evaluate(() => window.__w.session.clearSegment(2));
  await start.selectOption({ label: 'First scan’s label' });
  await expect(page.getByRole('heading', { name: 'Save changes to p1_0002.mha?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(start).toHaveValue('own');
  expect(await voxels(page)).toBe(0);
  await start.selectOption({ label: 'First scan’s label' });
  await page.getByRole('button', { name: "Don't save" }).click();
  await expect.poll(() => voxels(page, 1)).toBeGreaterThan(0);
  await expect(start).toHaveValue('first');
});

test('after a reload, a browser says to open the dataset folder again', async ({ page }) => {
  await openFolder(page);
  await page.reload();
  await expect(page.getByText('Open the dataset folder again to carry on with task1.')).toBeVisible();
});

test('Done and next saves the case into the chosen folder, marks it and opens the next one', async ({ page }) => {
  await fakeOutputFolder(page);
  await openFolder(page);
  await expect(dataset(page).getByRole('button', { name: 'Choose folder…' })).toBeVisible();
  await dataset(page).getByRole('button', { name: 'Choose folder…' }).click();
  await expect(dataset(page)).toContainText('labels_corrected');
  await expect(dataset(page)).toContainText('0 done · 0 skipped · 3 left');

  await dataset(page).getByRole('button', { name: 'Done and next' }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  expect(await written(page)).toEqual(['p1_0001.mha', 'w-annotator-progress.json']);
  const first = await progress(page);
  expect(first.cases.p1_0001).toMatchObject({ status: 'done', changed: false, start: 'own' });
  await expect(caseRow(page, 'p1_0001, done')).toBeVisible();
  await expect(dataset(page)).toContainText('1 done · 0 skipped · 2 left');
  // The saved file is a compressed MetaImage on the image's grid.
  const header = await page.evaluate(() => new TextDecoder('latin1').decode((window as unknown as { __out: { files: Record<string, Uint8Array> } }).__out.files['p1_0001.mha'].slice(0, 400)));
  expect(header).toContain('CompressedData = True');
  expect(header).toContain('DimSize = 24 24 24');

  // An edit is recorded as a change; the shortcut does the same as the button.
  await expect.poll(() => voxels(page, 2)).toBeGreaterThan(0);
  await page.evaluate(() => window.__w.session.clearSegment(2));
  await page.keyboard.press('Control+Enter');
  await expect(caseRow(page, 'p2_0001, no label')).toHaveAttribute('aria-selected', 'true');
  expect((await progress(page)).cases.p1_0002).toMatchObject({ status: 'done', changed: true, start: 'own' });
});

test('the sequence type written for a case is kept in the progress file and shown again', async ({ page }) => {
  await fakeOutputFolder(page);
  await openFolder(page, { then: 'choose' });
  const sequence = () => rows(page).nth(0).getByTestId('sequence');
  const menu = page.getByRole('menu', { name: 'Sequence type' });
  const pickSequence = async (type: string) => {
    await sequence().click();
    await menu.getByRole('menuitemradio', { name: type, exact: true }).click();
  };
  const writeSequence = async (text: string) => {
    await sequence().click();
    await menu.getByRole('menuitem', { name: 'Other…' }).click();
    await page.getByRole('textbox', { name: 'Sequence type' }).fill(text);
    await page.getByRole('textbox', { name: 'Sequence type' }).press('Enter');
  };

  await pickSequence('T2');
  await dataset(page).getByRole('button', { name: 'Done and next' }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  expect((await progress(page)).cases.p1_0001).toMatchObject({ status: 'done', sequence: 'T2' });
  // Each case has its own.
  await expect(sequence()).toHaveText('Type');

  // Written but not yet marked: kept while the dataset is open, and written when the case is skipped.
  await pickSequence('FLAIR');
  await caseRow(page, 'p1_0001, done').click();
  await expect(sequence()).toHaveText('T2');
  await caseRow(page, 'p1_0002').click();
  await expect(sequence()).toHaveText('FLAIR');
  await dataset(page).getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(caseRow(page, 'p2_0001, no label')).toHaveAttribute('aria-selected', 'true');
  expect((await progress(page)).cases.p1_0002).toMatchObject({ status: 'skipped', sequence: 'FLAIR' });

  // Changing it on a case already marked writes the progress file at once.
  await caseRow(page, 'p1_0001, done').click();
  await expect(sequence()).toHaveText('T2');
  await writeSequence('T1 post-gadolinium');
  await expect.poll(async () => (await progress(page)).cases.p1_0001.sequence).toBe('T1 post-gadolinium');
  expect((await progress(page)).cases.p1_0001.status).toBe('done');
});

test('Skip marks a case without saving a mask, asking first about unsaved edits', async ({ page }) => {
  await fakeOutputFolder(page);
  await openFolder(page);
  await expect.poll(() => voxels(page, 1)).toBeGreaterThan(0);
  await page.evaluate(() => window.__w.session.clearSegment(1));
  // No folder yet: Skip asks for one first.
  await dataset(page).getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Skip p1_0001?' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).last().click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  expect(await written(page)).toEqual(['w-annotator-progress.json']);
  expect((await progress(page)).cases.p1_0001.status).toBe('skipped');
  await expect(caseRow(page, 'p1_0001, skipped')).toBeVisible();
});

test('a folder with earlier progress picks up where the work stopped', async ({ page }) => {
  const earlier = {
    version: 1,
    dataset: 'task1',
    cases: { p1_0001: { status: 'done', at: '2026-11-22T10:00:00.000Z', changed: true, start: 'own' } },
  };
  // The mask saved for p1_0001 earlier is a ball of label 2, unlike its original label 1.
  await fakeOutputFolder(page, 'labels_corrected', {
    'p1_0001.mha': Array.from(ball(2)),
    'w-annotator-progress.json': Array.from(Buffer.from(JSON.stringify(earlier))),
  });
  // Chosen as the dataset opens: the done case is marked at once, and the first case still to do opens.
  await openFolder(page, { then: 'choose', first: 'p1_0002_0000' });
  await expect(page.getByText('labels_corrected already has 1 done and 0 skipped. They keep their status.')).toBeVisible();
  await expect(caseRow(page, 'p1_0001, done')).toBeVisible();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');

  // A done case opens with the mask saved for it.
  await caseRow(page, 'p1_0001, done').click();
  await expect(rows(page).nth(0)).toContainText('p1_0001_0000');
  await expect.poll(() => voxels(page, 2)).toBeGreaterThan(0);
  expect(await voxels(page, 1)).toBe(0);

  // Done and next goes on to the next case not yet handled.
  await dataset(page).getByRole('button', { name: 'Done and next' }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
});

test('the dataset’s own labels folder cannot be the output folder', async ({ page }) => {
  await fakeOutputFolder(page, 'LabelsTr', { 'p1_0001.mha': [1], 'p1_0002.mha': [1] });
  await openFolder(page, { then: 'choose' });
  await expect(page.getByText("LabelsTr holds the dataset's own labels. Choose or make another folder, so the originals stay as they are.")).toBeVisible();
  await expect(dataset(page).getByRole('button', { name: 'Choose folder…' })).toBeVisible();
});

test('moving on with unsaved edits saves into the output folder when there is one', async ({ page }) => {
  await fakeOutputFolder(page);
  await openFolder(page, { then: 'choose' });
  await expect(dataset(page)).toContainText('labels_corrected');
  await expect.poll(() => voxels(page, 1)).toBeGreaterThan(0);
  await page.evaluate(() => window.__w.session.clearSegment(1));
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.getByText('It is saved to labels_corrected and marked done.')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  expect(await written(page)).toEqual(['p1_0001.mha', 'w-annotator-progress.json']);
  expect((await progress(page)).cases.p1_0001).toMatchObject({ status: 'done', changed: true });
});

const outFile = (page: Page, name: string) =>
  page.evaluate((n) => Array.from((window as unknown as { __out: { files: Record<string, Uint8Array> } }).__out.files[n]), name);

async function zipNow(page: Page): Promise<{ name: string; files: Record<string, Uint8Array> }> {
  const [download] = await Promise.all([page.waitForEvent('download'), dataset(page).getByRole('button', { name: 'Zip for email…' }).click()]);
  return { name: download.suggestedFilename(), files: unzipSync(new Uint8Array(readFileSync((await download.path())!))) };
}

test('the output folder zips into one file for email: the masks of done cases and the progress', async ({ page }) => {
  await fakeOutputFolder(page);
  await openFolder(page, { then: 'choose' });
  // Nothing done or skipped yet: nothing to send.
  await expect(dataset(page).getByRole('button', { name: 'Zip for email…' })).toBeDisabled();

  await dataset(page).getByRole('button', { name: 'Done and next' }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  await dataset(page).getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(caseRow(page, 'p2_0001, no label')).toHaveAttribute('aria-selected', 'true');

  const zip = await zipNow(page);
  expect(zip.name).toMatch(/^labels_corrected-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(Object.keys(zip.files).sort()).toEqual(['labels_corrected/p1_0001.mha', 'labels_corrected/w-annotator-progress.json']);
  expect(Array.from(zip.files['labels_corrected/p1_0001.mha'])).toEqual(await outFile(page, 'p1_0001.mha'));
  const sent = JSON.parse(new TextDecoder().decode(zip.files['labels_corrected/w-annotator-progress.json'])) as { cases: Record<string, { status: string }> };
  expect(sent.cases.p1_0001.status).toBe('done');
  expect(sent.cases.p1_0002.status).toBe('skipped');
  await expect(page.getByText(/^Saved labels_corrected-[\d-]+\.zip: 1 mask, \d+ KB\. Attach it to an email\.$/)).toBeVisible();
  // The output folder itself is left as it was.
  expect(await written(page)).toEqual(['p1_0001.mha', 'w-annotator-progress.json']);
});

test('a case marked done whose mask is not in the folder is left out of the zip, and said so', async ({ page }) => {
  const earlier = {
    version: 1,
    dataset: 'task1',
    cases: {
      p1_0001: { status: 'done', at: '2026-11-22T10:00:00.000Z', changed: false, start: 'own' },
      p1_0002: { status: 'done', at: '2026-11-22T10:05:00.000Z', changed: true, start: 'own' },
    },
  };
  await fakeOutputFolder(page, 'labels_corrected', {
    'p1_0001.mha': Array.from(ball(1)),
    'w-annotator-progress.json': Array.from(Buffer.from(JSON.stringify(earlier))),
  });
  await openFolder(page, { then: 'choose', first: 'p2_0001_0000' });
  await expect(caseRow(page, 'p1_0002, done')).toBeVisible();

  const zip = await zipNow(page);
  expect(Object.keys(zip.files).sort()).toEqual(['labels_corrected/p1_0001.mha', 'labels_corrected/w-annotator-progress.json']);
  await expect(page.getByText(/1 case marked done has no mask in labels_corrected and is left out: p1_0002\./)).toBeVisible();
});

/* ───────────────────────── Pancreas and lesions ───────────────────────── */

/** A label volume of the test grid, filled by `value(x, y, z)` (0 is background). */
const labelOf = (value: (x: number, y: number, z: number) => number) => {
  const d = new Uint8Array(N * N * N);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) d[z * N * N + y * N + x] = value(x, y, z);
  return d;
};

/** A PANTHER label: the pancreas (2) as a ball, a PDAC (1) inside it. */
const pantherLabel = labelOf((x, y, z) => (Math.hypot(x - 14, y - 12, z - 12) < 2.5 ? 1 : Math.hypot(x - 12, y - 12, z - 12) < 7 ? 2 : 0));

/** Another numbering, as an automatic labelling might use: values 2 to 6 side by side, with no names. */
const otherLabel = labelOf((x, y, z) => (x < 20 && y >= 8 && y < 16 && z >= 8 && z < 16 ? 2 + Math.floor(x / 4) : 0));

const countOf = (d: Uint8Array, value: number) => d.reduce((n, v) => n + (v === value ? 1 : 0), 0);

/** How a toast writes a number of voxels of the test grid, whose voxels are 1 mm each way. */
const size = (voxels: number) => formatVoxels(voxels, [1, 1, 1]);

/**
 * A dataset folder named `name`, PANTHER layout: one scan per case in ImagesTr, and the
 * labels given in LabelsTr. A case missing from `labels` has no label.
 */
function makeGroup(name: string, cases: string[], labels: Record<string, Uint8Array | Buffer>): string {
  const ds = join(mkdtempSync(join(tmpdir(), 'w-dataset-')), name);
  for (const d of ['ImagesTr', 'LabelsTr']) mkdirSync(join(ds, d), { recursive: true });
  for (const c of cases) writeFileSync(join(ds, 'ImagesTr', `${c}_0000.mha`), scan());
  for (const [c, label] of Object.entries(labels)) writeFileSync(join(ds, 'LabelsTr', `${c}.mha`), label instanceof Buffer ? label : mha(label));
  writeFileSync(join(ds, 'dataset.json'), '{}');
  return ds;
}

/**
 * p1 has two scans whose labels are PANTHER's (1 PDAC, 2 Pancreas), p2's label is numbered
 * some other way, and p3 has no label.
 */
let pancreasFolder = '';
const groups: string[] = [];
test.beforeAll(() => {
  pancreasFolder = makeGroup('pancreas', ['p1_0001', 'p1_0002', 'p2_0001', 'p3_0001'], { p1_0001: pantherLabel, p1_0002: pantherLabel, p2_0001: otherLabel });
  groups.push(pancreasFolder);
});
test.afterAll(() => {
  for (const g of groups.splice(0)) rmSync(join(g, '..'), { recursive: true, force: true });
});

const PROGRESS = 'w-annotator-progress.json';
/** The progress file shipped in a group's empty Save to folder: the group uses the pancreas and lesions names. */
const presetFor = (name: string) => ({ [PROGRESS]: Array.from(Buffer.from(JSON.stringify({ version: 1, dataset: name, labels: 'pancreas', cases: {} }))) });

type Entry = { status: string; changed?: boolean; start?: string; parenchyma?: boolean };
const progressOf = (page: Page) =>
  page.evaluate(
    (file) => JSON.parse(new TextDecoder().decode((window as unknown as { __out: { files: Record<string, Uint8Array> } }).__out.files[file])),
    PROGRESS,
  ) as Promise<{ labels?: string; cases: Record<string, Entry> }>;

const segmentNames = (page: Page) => page.locator('.segrow .name');
const PANCREAS_ROWS = ['PDAC', 'Pancreas', 'Parenchyma', 'Duct'];
const toastSaying = (page: Page, text: string) => page.locator('.toast').filter({ hasText: text });
const activeSegment = (page: Page) => page.evaluate(() => window.__w.store.getState().activeSegment as number);
const unsaved = (page: Page) => rows(page).nth(1).getByRole('img', { name: 'Unsaved changes' });

test('with Pancreas and lesions, a PANTHER label opens on the four rows with Pancreas moved to Parenchyma, told once and undone in one step', async ({ page }) => {
  const pancreas = countOf(pantherLabel, 2);
  const pdac = countOf(pantherLabel, 1);
  await openFolder(page, { path: pancreasFolder });
  // From the files, the default: the label as it is.
  await expect.poll(() => voxels(page, 2)).toBe(pancreas);
  await expect(segmentNames(page)).toHaveCount(2);

  // The case on screen, not yet changed, opens again with the set's names, and nothing is asked.
  await dataset(page).getByLabel('Segment names').selectOption({ label: 'Pancreas and lesions' });
  await expect.poll(() => voxels(page, 3)).toBe(pancreas);
  await expect(page.getByRole('heading', { name: /^Save changes/ })).toHaveCount(0);
  expect(await voxels(page, 2)).toBe(0);
  expect(await voxels(page, 1)).toBe(pdac);
  await expect(segmentNames(page)).toHaveText(PANCREAS_ROWS);
  // Parenchyma has voxels, so the duct is what is left to draw.
  expect(await activeSegment(page)).toBe(4);
  // The move is an edit not yet saved, told with a way back.
  await expect(unsaved(page)).toBeVisible();
  const moved = toastSaying(page, `Moved Pancreas to Parenchyma, ${size(pancreas)}`);
  await expect(moved).toBeVisible();
  await moved.getByRole('button', { name: 'Undo' }).click();
  // One step back is exactly the file.
  await expect.poll(() => voxels(page, 2)).toBe(pancreas);
  expect(await voxels(page, 3)).toBe(0);
  expect(await voxels(page, 1)).toBe(pdac);

  // Undone, the case is no longer as it opened, so moving on asks.
  await page.getByRole('button', { name: 'Next case' }).click();
  await expect(page.getByRole('heading', { name: 'Save changes to p1_0001.mha?' })).toBeVisible();
  await page.getByRole('button', { name: "Don't save" }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  // The next case is moved too, and not told again: the unsaved dot and Undo cover it.
  await expect.poll(() => voxels(page, 3)).toBe(pancreas);
  expect(await voxels(page, 2)).toBe(0);
  await expect(unsaved(page)).toBeVisible();
  await expect(toastSaying(page, 'Moved Pancreas to Parenchyma')).toHaveCount(0);

  // Still as it opened: moving on asks nothing.
  await page.getByRole('button', { name: 'Next case' }).click();
  await expect(caseRow(page, 'p2_0001')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: /^Save changes/ })).toHaveCount(0);
});

test('a Save to folder made for the group brings the names; Done writes them and the move, and Skip on an untouched case asks nothing', async ({ page }) => {
  await fakeOutputFolder(page, 'labels_corrected', presetFor('pancreas'));
  await openFolder(page, { path: pancreasFolder, then: 'choose' });
  await expect(dataset(page).getByLabel('Segment names')).toHaveValue('pancreas');
  await expect(segmentNames(page)).toHaveText(PANCREAS_ROWS);
  await expect.poll(() => voxels(page, 3)).toBe(countOf(pantherLabel, 2));
  expect(await voxels(page, 2)).toBe(0);

  await dataset(page).getByRole('button', { name: 'Done and next' }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  const after = await progressOf(page);
  expect(after.labels).toBe('pancreas');
  // Not changed by the annotator: the move happened as it opened.
  expect(after.cases.p1_0001).toMatchObject({ status: 'done', changed: false, start: 'own', parenchyma: true });
  // The mask carries the names of its values.
  const header = await page.evaluate(() => new TextDecoder('latin1').decode((window as unknown as { __out: { files: Record<string, Uint8Array> } }).__out.files['p1_0001.mha'].slice(0, 600)));
  expect(header).toContain('WAnnotatorLabels = {"1":"PDAC","2":"Pancreas","3":"Parenchyma","4":"Duct"}');

  // Moved as it opened and not touched since: Skip goes on without asking.
  await expect.poll(() => voxels(page, 3)).toBe(countOf(pantherLabel, 2));
  await expect(unsaved(page)).toBeVisible();
  await dataset(page).getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(caseRow(page, 'p2_0001')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: /^Skip / })).toHaveCount(0);
  expect((await progressOf(page)).cases.p1_0002.status).toBe('skipped');
});

test('Paint over set to Only Parenchyma stays on the next case after Done and next, with nothing said', async ({ page }) => {
  await fakeOutputFolder(page, 'labels_corrected', presetFor('pancreas'));
  await openFolder(page, { path: pancreasFolder, then: 'choose' });
  await expect.poll(() => voxels(page, 3)).toBe(countOf(pantherLabel, 2));
  // On Duct, painting only inside Parenchyma leaves PDAC and the lesions as they are. A tight strip
  // (a narrow window or a wide system font) shows Paint over as one list instead of buttons and `Only…`.
  await page.keyboard.press('b');
  const paintOver = page.getByLabel('Paint only inside a segment').or(page.getByLabel('Paint over', { exact: true }).locator('xpath=self::select'));
  await paintOver.selectOption({ label: 'Only Parenchyma' });
  const chip = page.locator('.strip .chip');
  await expect(chip).toHaveText('Duct, inside Parenchyma');

  await dataset(page).getByRole('button', { name: 'Done and next' }).click();
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => voxels(page, 3)).toBe(countOf(pantherLabel, 2));
  // A new image opens on Crosshair; back on the brush, the choice is still there.
  await page.keyboard.press('b');
  await expect(chip).toHaveText('Duct, inside Parenchyma');
  await expect(paintOver).toHaveValue('3');
  await expect(toastSaying(page, 'Paint over is back to Everything.')).toHaveCount(0);
});

test('a label numbered some other way keeps its own names and is not moved', async ({ page }) => {
  await fakeOutputFolder(page, 'labels_corrected', presetFor('pancreas'));
  await openFolder(page, { path: pancreasFolder, then: 'choose' });
  await expect.poll(() => voxels(page, 3)).toBeGreaterThan(0);
  // The first case was moved and says so. Close that, so what follows is about the second case
  // (a slow browser still shows it when the second case opens).
  const firstMoved = toastSaying(page, 'Moved Pancreas to Parenchyma');
  await expect(firstMoved).toBeVisible();
  await firstMoved.getByRole('button', { name: 'Dismiss' }).click();
  await expect(firstMoved).toHaveCount(0);
  await caseRow(page, 'p2_0001').click();
  await expect(rows(page).nth(0)).toContainText('p2_0001_0000');
  await expect(toastSaying(page, 'This label uses other numbers, so its own names are kept.')).toBeVisible();
  await expect(segmentNames(page)).toHaveText(['Segment 2', 'Segment 3', 'Segment 4', 'Segment 5', 'Segment 6']);
  for (const v of [2, 3, 4, 5, 6]) expect(await voxels(page, v)).toBe(countOf(otherLabel, v));
  await expect(unsaved(page)).toHaveCount(0);
  await expect(toastSaying(page, 'Moved Pancreas to Parenchyma')).toHaveCount(0);
});

test('a case with no label opens on the four rows, empty, on Pancreas; n adds a lesion type from a menu', async ({ page }) => {
  await fakeOutputFolder(page, 'labels_corrected', presetFor('pancreas'));
  await openFolder(page, { path: pancreasFolder, then: 'choose' });
  await expect.poll(() => voxels(page, 3)).toBeGreaterThan(0);
  await caseRow(page, 'p3_0001, no label').click();
  await expect(rows(page).nth(0)).toContainText('p3_0001_0000');
  // The image shows first; its empty mask follows.
  await expect.poll(() => voxels(page)).toBe(0);
  await expect(segmentNames(page)).toHaveText(PANCREAS_ROWS);
  expect(await activeSegment(page)).toBe(2);
  await expect(page.locator('.segrow[data-segment="2"]')).toHaveAttribute('aria-selected', 'true');
  await expect(unsaved(page)).toHaveCount(0);

  const add = page.getByRole('button', { name: 'Add segment', exact: true });
  const menu = page.getByRole('menu', { name: 'Add segment' });
  await expect(add).toHaveAttribute('aria-haspopup', 'menu');
  await expect(add).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('n');
  await expect(menu).toBeVisible();
  await expect(add).toHaveAttribute('aria-expanded', 'true');
  // Rows 1 to 4 are listed already, so it offers the lesion types, then a new segment, each with its value.
  await expect(menu.getByRole('group', { name: 'Lesion types' }).getByRole('menuitem')).toHaveCount(7);
  await expect(menu.getByRole('menuitem', { name: 'New segment' })).toContainText('12');
  const pannet = menu.getByRole('menuitem', { name: 'PanNET, Pancreatic neuroendocrine tumour' });
  await expect(pannet).toContainText('5');
  await expect(pannet).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'IPMN, Intraductal papillary mucinous neoplasm' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(pannet).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(add).toHaveAttribute('aria-expanded', 'false');
  await expect(segmentNames(page)).toHaveText([...PANCREAS_ROWS, 'PanNET']);
  // A row named as the set names it has the set's definition as its tip.
  await expect(page.locator('.segrow[data-segment="5"] .name')).toHaveAttribute('title', 'Pancreatic neuroendocrine tumour');
  expect(await activeSegment(page)).toBe(5);

  // PanNET is listed now, so it is no longer offered; Esc closes and gives focus back.
  await page.keyboard.press('n');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^PanNET/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('pass 2: masks saved in pass 1, used as the labels of a new group, open with Pancreas moved to Parenchyma', async ({ page, browser }) => {
  // Two whole app loads, a paint and a save in one test: more than one test's time.
  test.slow();
  // Pass 1: an empty case is drawn as Pancreas and PDAC, then marked done.
  await fakeOutputFolder(page, 'labels_pass1', presetFor('pancreas'));
  await openFolder(page, { path: pancreasFolder, then: 'choose' });
  await expect.poll(() => voxels(page, 3)).toBeGreaterThan(0);
  await caseRow(page, 'p3_0001, no label').click();
  await expect(rows(page).nth(0)).toContainText('p3_0001_0000');
  await expect.poll(() => voxels(page)).toBe(0);
  await page.keyboard.press('b');
  await drag(page, 'axial', [-40, -10], [40, 10]);
  await page.keyboard.press('1');
  await drag(page, 'axial', [-10, 40], [10, 40]);
  const pancreas = await voxels(page, 2);
  const pdac = await voxels(page, 1);
  expect(pancreas).toBeGreaterThan(0);
  expect(pdac).toBeGreaterThan(0);
  expect(await voxels(page, 3)).toBe(0);
  await dataset(page).getByRole('button', { name: 'Done and next' }).click();
  await expect.poll(() => written(page)).toContain('p3_0001.mha');
  expect((await progressOf(page)).cases.p3_0001).toMatchObject({ status: 'done', start: 'empty' });
  expect((await progressOf(page)).cases.p3_0001.parenchyma).toBeUndefined();
  const pass1 = Buffer.from(await outFile(page, 'p3_0001.mha'));

  // Pass 2: a new group whose labels folder holds the pass-1 masks, with a new Save to folder made for it.
  const pass2 = makeGroup('pass2', ['p3_0001'], { p3_0001: pass1 });
  groups.push(pass2);
  const context = await browser.newContext();
  try {
    const next = await context.newPage();
    await fakeOutputFolder(next, 'labels_pass2', presetFor('pass2'));
    await openFolder(next, { path: pass2, then: 'choose', first: 'p3_0001_0000' });
    await expect.poll(() => voxels(next, 3)).toBe(pancreas);
    expect(await voxels(next, 2)).toBe(0);
    expect(await voxels(next, 1)).toBe(pdac);
    await expect(segmentNames(next)).toHaveText(PANCREAS_ROWS);
    await expect(toastSaying(next, `Moved Pancreas to Parenchyma, ${size(pancreas)}`)).toBeVisible();
  } finally {
    await context.close();
  }
});

test('pass 2: a pass-1 mask that also holds a lesion type opens with Pancreas moved to Parenchyma, and the lesion as it was', async ({ page }) => {
  // Pass-1 output as the app writes it: PDAC and Pancreas, an IPMN beside them, and the names.
  const withIpmn = labelOf((x, y, z) => (Math.hypot(x - 4, y - 4, z - 12) < 2.5 ? 6 : pantherLabel[z * N * N + y * N + x]));
  const pancreas = countOf(withIpmn, 2);
  const pdac = countOf(withIpmn, 1);
  const ipmn = countOf(withIpmn, 6);
  expect(pancreas * pdac * ipmn).toBeGreaterThan(0);
  const lesion = makeGroup('lesion', ['l1_0001'], { l1_0001: mha(withIpmn, { 1: 'PDAC', 2: 'Pancreas', 6: 'IPMN' }) });
  groups.push(lesion);
  await fakeOutputFolder(page, 'labels_pass2', presetFor('lesion'));
  await openFolder(page, { path: lesion, then: 'choose', first: 'l1_0001_0000' });
  await expect.poll(() => voxels(page, 3)).toBe(pancreas);
  expect(await voxels(page, 2)).toBe(0);
  expect(await voxels(page, 1)).toBe(pdac);
  expect(await voxels(page, 6)).toBe(ipmn);
  await expect(segmentNames(page)).toHaveText([...PANCREAS_ROWS, 'IPMN']);
  expect(await activeSegment(page)).toBe(4);
  await expect(unsaved(page)).toBeVisible();
  const moved = toastSaying(page, `Moved Pancreas to Parenchyma, ${size(pancreas)}`);
  await expect(moved).toBeVisible();
  // One step back is exactly the file.
  await moved.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => voxels(page, 2)).toBe(pancreas);
  expect(await voxels(page, 3)).toBe(0);
  expect(await voxels(page, 1)).toBe(pdac);
  expect(await voxels(page, 6)).toBe(ipmn);
});

test('on a 1280 × 720 window, a group of many cases leaves Dataset, Files and the four rows in sight, and the add menu shows whole', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const cases = Array.from({ length: 12 }, (_, i) => `p${i + 1}_0001`);
  const many = makeGroup('many', cases, Object.fromEntries(cases.map((c) => [c, pantherLabel])));
  groups.push(many);
  await fakeOutputFolder(page, 'labels_corrected', presetFor('many'));
  await openFolder(page, { path: many, then: 'choose' });
  await expect(segmentNames(page)).toHaveText(PANCREAS_ROWS);

  // Every row shows whole, with nothing to scroll: the case list gives way instead.
  const list = page.locator('.seglist');
  expect(await list.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  const shown = (await list.boundingBox())!;
  for (const row of await page.locator('.segrow').all()) {
    const r = (await row.boundingBox())!;
    expect(r.y).toBeGreaterThanOrEqual(shown.y);
    expect(r.y + r.height).toBeLessThanOrEqual(shown.y + shown.height + 0.5);
  }
  // The rest of the panel stays in sight too: the case open, its actions, the mask row and the footer.
  await expect(caseRow(page, 'p1_0001')).toBeInViewport({ ratio: 1 });
  await expect(dataset(page).getByRole('button', { name: 'Done and next' })).toBeInViewport({ ratio: 1 });
  await expect(rows(page).nth(1)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('checkbox', { name: 'Outline only' })).toBeInViewport({ ratio: 1 });
  // The case list still scrolls to every case.
  await caseRow(page, 'p12_0001').scrollIntoViewIfNeeded();
  await expect(caseRow(page, 'p12_0001')).toBeInViewport({ ratio: 1 });

  // The add menu, opened low in the panel, keeps every item above the status bar.
  await page.getByRole('button', { name: 'Add segment', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Add segment' });
  await expect(menu.getByRole('menuitem')).toHaveCount(8);
  const status = (await page.locator('.status').boundingBox())!;
  const box = (await menu.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(status.y);
  for (const item of await menu.getByRole('menuitem').all()) await expect(item).toBeInViewport({ ratio: 1 });
});
