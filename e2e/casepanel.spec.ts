import { expect, test, type Locator, type Page } from '@playwright/test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { drag, maskVoxels, openPhantom, skipTour } from './helpers';
import { CASES_CSV, fakeOutputFolder, makeDataset, scan, setFolder } from './datasetFixture';

// The case details panel: every state of the dataset's own table, the flag without a Save to
// folder, folding, privacy and fit. The tables are synthetic; nothing here comes from a patient.

test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

const PROGRESS = 'w-annotator-progress.json';
const HELP = 'Saved with your progress and sent with Zip for email. Leave out names and dates of birth.';

/** Folders made for one test, removed after the file. */
const made: string[] = [];
test.afterAll(() => {
  for (const path of made.splice(0)) rmSync(join(path, '..'), { recursive: true, force: true });
});
/** The test dataset with `table` as its cases.csv (null for none); `more` adds files to it. */
const datasetWith = (table: string | Buffer | null, more?: (ds: string) => void) => {
  const path = makeDataset(table);
  more?.(path);
  made.push(path);
  return path;
};

const caseDetails = (page: Page) => page.getByRole('complementary', { name: 'Case details' });
const flagButton = (page: Page) => caseDetails(page).getByRole('button', { name: 'Flag for discussion' });
const noteField = (page: Page) => caseDetails(page).getByRole('textbox', { name: 'Note for the discussion' });
const caseHead = (page: Page) => caseDetails(page).locator('.caseid');
const caseStatus = (page: Page) => caseDetails(page).locator('.case-status');
const listedNames = (page: Page) => caseDetails(page).locator('dt');
const dataset = (page: Page) => page.getByRole('region', { name: 'Dataset' });
const caseRow = (page: Page, name: string) => page.getByRole('option', { name, exact: true });
const hideToggle = (page: Page) => page.getByRole('button', { name: 'Hide case details' });
const showToggle = (page: Page) => page.getByRole('button', { name: 'Show case details' });

/** What the Save to folder's progress file says, or null while there is none. */
const progressFile = (page: Page) =>
  page.evaluate((file) => {
    const bytes = (window as unknown as { __out?: { files: Record<string, Uint8Array> } }).__out?.files[file];
    return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as { flags?: Record<string, { at: string; note?: string }> }) : null;
  }, PROGRESS);

/** Hands `path` to Open a dataset folder; `then` answers where the masks go, when it is asked. */
async function pickFolder(page: Page, path: string, then: 'look' | 'choose' = 'look'): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  if (await page.getByRole('button', { name: 'Open a dataset folder' }).isVisible()) {
    await page.getByRole('button', { name: 'Open a dataset folder' }).click();
  } else {
    await page.locator('.filebtn').click();
    await page.getByRole('menuitem', { name: 'Open dataset folder…' }).click();
  }
  await setFolder(await chooser, path);
  if (await page.evaluate(() => 'showDirectoryPicker' in window)) {
    await page
      .getByRole('dialog', { name: 'Where should the masks go?' })
      .getByRole('button', { name: then === 'choose' ? 'Choose folder…' : 'Only look' })
      .click();
  }
}

/** Starts the app and opens the dataset at `path`; `first` is the case that opens first. */
async function openDataset(page: Page, path: string, { then = 'look', first = 'p1_0001' }: { then?: 'look' | 'choose'; first?: string } = {}): Promise<void> {
  await skipTour(page);
  await page.goto('/');
  await page.waitForFunction(() => '__w' in window);
  await pickFolder(page, path, then);
  await expect(caseHead(page)).toHaveText(first);
}

/** The panel's lines of text in the body, as shown. */
const bodyLines = (page: Page) => caseDetails(page).locator('.casepanel-body p').allInnerTexts();

test.describe('what the panel says about the table', () => {
  test('a tab-separated table with Windows line ends, named in capitals, reads the same; an empty report says so', async ({ page }) => {
    const tabs = [
      'group\tfile\tstudy\tpatient\tsource\tlabel\tlevel\tscanner\tsize_mb\treport',
      'g1\tp1_0001_0000.mha\tp1_0001\tp1\tSYNTH\tPDAC\tpathology\tSynth A\t1.0\t',
      'g1\tp1_0002_0000.mha\tp1_0002\tp1\tSYNTH\tnon-PDAC\tradiology\tSynth B\t1.1\t"Two\r\nlines\rand three"',
      '',
    ].join('\r\n');
    const path = datasetWith(null, (ds) => writeFileSync(join(ds, 'CASES.csv'), tabs));
    await openDataset(page, path);
    await expect(caseDetails(page)).toContainText('From CASES.csv');
    await expect(caseStatus(page).locator('span').first()).toHaveText('PDAC');
    await expect(caseStatus(page).locator('.level')).toHaveText('level: pathology');
    await expect(listedNames(page)).toHaveText(['scanner']);
    await expect(caseDetails(page).locator('dd')).toHaveText(['Synth A']);
    await expect(caseDetails(page).getByRole('region', { name: 'Report' })).toContainText('No report for this case.');

    await caseRow(page, 'p1_0002').click();
    await expect(caseHead(page)).toHaveText('p1_0002');
    await expect(caseStatus(page).locator('span').first()).toHaveText('non-PDAC');
    // Windows and old Mac line ends inside the report are line breaks; no two lines run together.
    expect(await caseDetails(page).locator('.case-report').innerText()).toBe('Two\nlines\nand three');
  });

  test('a table without a report column has no Report section, and a one-row table hides no column for being the same', async ({ page }) => {
    const path = datasetWith('study,label,group\np1_0001,PDAC,g1\n');
    await openDataset(page, path);
    await expect(caseStatus(page).locator('span').first()).toHaveText('PDAC');
    await expect(listedNames(page)).toHaveText(['group']);
    await expect(caseDetails(page).getByRole('region', { name: 'Report' })).toHaveCount(0);
    await expect(caseDetails(page).getByRole('heading', { name: 'Report' })).toHaveCount(0);
  });

  const broken: { name: string; table: Buffer; lines: string[] }[] = [
    {
      name: 'saved in a Windows code page',
      // "Hastanın raporu" in Windows-1254: ı is 0xFD, not UTF-8.
      table: Buffer.concat([Buffer.from('study,label,report\np1_0001,PDAC,Hastan'), Buffer.from([0xfd]), Buffer.from('n raporu\n')]),
      lines: ["Couldn't read cases.csv.", 'Save it as CSV UTF-8, then open the folder again.'],
    },
    {
      name: 'with a quote that is never closed',
      table: Buffer.from('study,label,report\np1_0001,PDAC,fine\np1_0002,non-PDAC,"never closed\nand on\n'),
      lines: ["Couldn't read cases.csv. The quote on line 3 is not closed.", 'Fix it, then open the folder again.'],
    },
    {
      name: 'with a header and no rows',
      table: Buffer.from('﻿study,label,report\r\n\r\n'),
      lines: ['cases.csv has no rows.', 'Add a row for each case, then open the folder again.'],
    },
    {
      name: 'over 5 MB',
      table: Buffer.concat([Buffer.from(`${CASES_CSV}`), Buffer.alloc(5 * 1024 * 1024, '#')]),
      lines: ["cases.csv is over 5 MB, so it isn't shown.", 'Make it smaller, then open the folder again.'],
    },
  ];
  for (const { name, table, lines } of broken) {
    test(`a table ${name} says what happened and what to do, and shows no value`, async ({ page }) => {
      const errors: string[] = [];
      page.on('console', (m) => errors.push(m.text()));
      await openDataset(page, datasetWith(table));
      await expect.poll(() => bodyLines(page)).toEqual(lines);
      await expect(caseStatus(page)).toHaveCount(0);
      await expect(listedNames(page)).toHaveCount(0);
      // Nothing of it pops up or goes to the console.
      await expect(page.locator('.toast').filter({ hasText: 'cases.csv' })).toHaveCount(0);
      expect(errors.filter((e) => /PDAC|raporu|never closed/.test(e))).toEqual([]);
      // The flag still works.
      await expect(flagButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    });
  }

  test('with the image folder picked on its own, the table in the folder above is out of reach and the panel says where it is', async ({ page }) => {
    const path = datasetWith(CASES_CSV);
    await openDataset(page, join(path, 'ImagesTr'));
    await expect.poll(() => bodyLines(page)).toEqual(['No case table in this folder.', 'If cases.csv is in the folder above, open that folder instead.']);

    // A table in that image folder is the one read.
    const inside = datasetWith(null, (ds) => writeFileSync(join(ds, 'ImagesTr', 'cases.csv'), 'study,label\np1_0001,PDAC\n'));
    await pickFolder(page, join(inside, 'ImagesTr'));
    await expect(caseDetails(page)).toContainText('From cases.csv');
    await expect(caseStatus(page)).toHaveText(/^PDAC/);
  });

  test('long values and a long case id wrap or cut inside the panel, and the values can be selected', async ({ page }) => {
    const long = 'pancreas_research_study_case_000123_0001';
    const url = `https://example.org/${'segment_without_spaces_'.repeat(8)}end`;
    const table = [
      'file,label,a_very_long_column_name_without_any_spaces,link,report',
      `p1_0001_0000.mha,PDAC,x1,short,"Line one"`,
      `${long}_0000.mha,non-PDAC,x2,${url},"${'word'.repeat(40)}"`,
      '',
    ].join('\n');
    const path = datasetWith(table, (ds) => writeFileSync(join(ds, 'ImagesTr', `${long}_0000.mha`), scan()));
    await openDataset(page, path);
    await caseRow(page, `${long}, no label`).click();
    await expect(caseHead(page)).toHaveAttribute('title', long);
    await expect(caseDetails(page).locator('dd').nth(1)).toHaveText(url);

    const fit = await caseDetails(page).evaluate((panel) => {
      const p = panel.getBoundingClientRect();
      const outside = Array.from(panel.querySelectorAll('*'))
        .filter((el) => !el.closest('.sr') && (el as HTMLElement).offsetParent !== null)
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.left < p.left - 0.5 || r.right > p.right + 0.5);
        })
        .map((el) => `${el.tagName}.${el.className}`);
      const head = panel.querySelector('.caseid')!;
      const start = head.querySelector('.start') as HTMLElement;
      const end = head.querySelector('.end')!.getBoundingClientRect();
      const flag = panel.querySelector('.casepanel-head .iconbtn')!.getBoundingClientRect();
      const body = panel.querySelector('.casepanel-body')!;
      return {
        width: p.width,
        outside,
        cut: start.scrollWidth > start.clientWidth,
        endBeforeFlag: end.right <= flag.left,
        bodyScrollsSideways: body.scrollWidth > body.clientWidth,
      };
    });
    expect(fit).toEqual({ width: 240, outside: [], cut: true, endBeforeFlag: true, bodyScrollsSideways: false });
    await expect(caseHead(page).locator('.end')).toHaveText('_0001');

    const select = (selector: string) => caseDetails(page).locator(selector).first().evaluate((el) => getComputedStyle(el).userSelect);
    for (const selector of ['dd', '.case-status', '.case-report']) expect(await select(selector), selector).toBe('text');
    expect(await select('dt')).not.toBe('text');
  });
});

test('a case whose label cannot be read leaves the panel with no case: nothing of the case before, and the flag unavailable', async ({ page }) => {
  const path = datasetWith(CASES_CSV, (ds) => writeFileSync(join(ds, 'LabelsTr', 'p1_0002.mha'), 'ObjectType = Image\nNDims = 3\nnot a label'));
  await fakeOutputFolder(page);
  await openDataset(page, path, { then: 'choose' });
  await expect(caseStatus(page)).toContainText('PDAC');

  await caseRow(page, 'p1_0002').click();
  await expect(caseHead(page)).toHaveText('No case open');
  await expect(caseStatus(page)).toHaveCount(0);
  await expect(listedNames(page)).toHaveCount(0);
  await expect(caseDetails(page)).not.toContainText('Synth A');
  await expect(caseDetails(page)).not.toContainText('Line one');
  await expect(flagButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(flagButton(page)).toHaveAttribute('data-tip', 'Open a case from the dataset to flag it.');
  await flagButton(page).click({ force: true });
  await page.keyboard.press('Shift+F');
  await expect(flagButton(page)).toHaveAttribute('aria-pressed', 'false');
  expect(await progressFile(page)).toBeNull();

  // The next case that opens fills the panel again.
  await caseRow(page, 'p2_0001, no label').click();
  await expect(caseHead(page)).toHaveText('p2_0001');
  await expect(flagButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(caseDetails(page)).toContainText('cases.csv has no row for this case.');
});

test('folded case details stay folded from case to case and for the next dataset, and slide in only when unfolded', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  // Opening a dataset does not slide the panel in.
  await expect(caseDetails(page)).not.toHaveAttribute('data-slide', 'true');
  await expect(hideToggle(page)).toHaveAttribute('aria-pressed', 'true');
  // The key as this system writes it: "Ctrl+Shift+L", or "⌘ Shift L" on a Mac.
  await expect(hideToggle(page)).toHaveAttribute('data-tip', `Hide case details  ${process.platform === 'darwin' ? '⌘ Shift L' : 'Ctrl+Shift+L'}`);

  await page.keyboard.press('Control+Shift+L');
  await expect(caseDetails(page)).toHaveCount(0);
  await expect(page.locator('.app')).toHaveAttribute('data-case', 'closed');
  await expect(showToggle(page)).toHaveAttribute('aria-pressed', 'false');
  // The flag key works with the panel folded: the case row and the count show it.
  await page.keyboard.press('Alt+ArrowDown');
  await expect(caseRow(page, 'p1_0002')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.filebtn')).toContainText('p1_0002');
  await expect.poll(() => page.evaluate(() => window.__w.store.getState().dataset?.current ?? null)).toBe('p1_0002');
  await page.keyboard.press('Shift+F');
  await expect(caseRow(page, 'p1_0002, flagged')).toBeVisible();
  await expect(dataset(page)).toContainText('· 1 flagged');
  await expect(caseDetails(page)).toHaveCount(0);

  await pickFolder(page, datasetWith(null));
  await expect(caseRow(page, 'p1_0001')).toHaveAttribute('aria-selected', 'true');
  await expect(caseDetails(page)).toHaveCount(0);
  await expect(showToggle(page)).toBeVisible();

  await showToggle(page).click();
  await expect(caseDetails(page)).toHaveAttribute('data-slide', 'true');
  await expect(caseDetails(page)).toContainText('No case table in this folder.');
  // A case change after that does not slide it in again.
  await page.keyboard.press('Alt+ArrowDown');
  await expect(caseHead(page)).toHaveText('p1_0002');
  await expect
    .poll(() => caseDetails(page).evaluate((el) => el.getAnimations().filter((a) => (a as CSSAnimation).animationName === 'case-in' && a.playState === 'running').length))
    .toBe(0);
});

test('with an image open on its own, the fold key does nothing, and closing the dataset takes the panel and its toggle away', async ({ page }) => {
  await openPhantom(page);
  await page.keyboard.press('Control+Shift+L');
  await page.keyboard.press('Shift+F');
  await expect(caseDetails(page)).toHaveCount(0);
  await expect(page.locator('.app')).toHaveAttribute('data-case', 'closed');
  await expect(page.getByRole('button', { name: /case details/ })).toHaveCount(0);

  await openDataset(page, datasetWith(CASES_CSV));
  await expect(page.locator('.app')).toHaveAttribute('data-case', 'open');
  await dataset(page).getByRole('button', { name: 'Close dataset' }).click();
  await expect(dataset(page)).toHaveCount(0);
  await expect(caseDetails(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /case details/ })).toHaveCount(0);
  await expect(page.locator('.app')).toHaveAttribute('data-case', 'closed');
});

test('flagging while only looking asks for a Save to folder first; cancelling leaves the case unflagged', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV));
  await expect(dataset(page).getByRole('button', { name: 'Choose folder…' })).toBeVisible();

  await page.evaluate(() => ((window as unknown as { __out: { cancel: boolean } }).__out.cancel = true));
  await page.keyboard.press('Shift+F');
  await expect.poll(() => page.evaluate(() => window.__w.store.getState().dataset?.output ?? null)).toBeNull();
  await expect(flagButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(caseRow(page, 'p1_0001')).toBeVisible();
  expect(await progressFile(page)).toBeNull();

  await page.evaluate(() => ((window as unknown as { __out: { cancel: boolean } }).__out.cancel = false));
  await flagButton(page).click();
  await expect(flagButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(caseRow(page, 'p1_0001, flagged')).toBeVisible();
  await expect.poll(async () => Object.keys((await progressFile(page))?.flags ?? {})).toEqual(['p1_0001']);
  // The pressed flag is filled, not told by colour alone.
  await expect(flagButton(page).locator('svg')).toHaveAttribute('fill', 'currentColor');

  // A line break pasted into the note is a space; the note is one line.
  await noteField(page).fill('Duct\nor vessel?');
  await expect(noteField(page)).toHaveValue('Duct or vessel?');
  await noteField(page).blur();
  await expect.poll(async () => (await progressFile(page))?.flags?.p1_0001.note).toBe('Duct or vessel?');
});

test('a browser that cannot save into a folder says so, and the case is not flagged', async ({ page }) => {
  await page.addInitScript(() => delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker);
  await openDataset(page, datasetWith(CASES_CSV));
  await page.keyboard.press('Shift+F');
  await expect(page.getByText("This browser can't save into a folder. Use the desktop app, or Edge or Chrome.")).toBeVisible();
  await expect(flagButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(noteField(page)).toHaveCount(0);
});

test('the flag key can be cleared: the tip then has no key and the button no key shortcut', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('w-annotator:shortcuts', JSON.stringify({ 'dataset.flag': '' })));
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  await expect(flagButton(page)).toHaveAttribute('data-tip', 'Flag for discussion');
  expect(await flagButton(page).evaluate((el) => el.hasAttribute('aria-keyshortcuts'))).toBe(false);
  await page.keyboard.press('Shift+F');
  await expect(flagButton(page)).toHaveAttribute('aria-pressed', 'false');
});

test('the flag button names its key while it is bound', async ({ page }) => {
  await openDataset(page, datasetWith(CASES_CSV));
  await expect(flagButton(page)).toHaveAttribute('data-tip', `Flag for discussion  ${process.platform === 'darwin' ? 'Shift F' : 'Shift+F'}`);
  await expect(flagButton(page)).toHaveAttribute('aria-keyshortcuts', 'Shift+F');
});

test('the table and the note never go into the browser’s storage or the console', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', (m) => logged.push(m.text()));
  const marked = CASES_CSV.replace('Synth A', 'ZQXTABLE');
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(marked), { then: 'choose' });
  await expect(caseDetails(page)).toContainText('ZQXTABLE');
  await flagButton(page).click();
  await noteField(page).fill('ZQXNOTE duct');
  await noteField(page).press('Enter');
  await expect.poll(async () => (await progressFile(page))?.flags?.p1_0001.note).toBe('ZQXNOTE duct');
  // Unflagged, the note is kept in memory only.
  await page.keyboard.press('Shift+F');
  await expect(noteField(page)).toHaveCount(0);
  await page.keyboard.press('Alt+ArrowDown');
  await expect(caseHead(page)).toHaveText('p1_0002');

  const stored = await page.evaluate(() => {
    const all: string[] = [];
    for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) all.push(`${s.key(i)}=${s.getItem(s.key(i)!)}`);
    return all.join('\n');
  });
  for (const marker of ['ZQXTABLE', 'ZQXNOTE', 'PDAC', 'pathology', 'Line one']) {
    expect(stored, marker).not.toContain(marker);
    expect(logged.join('\n'), marker).not.toContain(marker);
  }
});

/* ── Fit at the smaller windows, in the system font and in a wide one ── */

const TOOLS = ['crosshair', 'pan', 'zoom', 'window', 'measure', 'brush', 'eraser', 'threshold', 'scissors', 'fill'];

for (const size of [
  { width: 1024, height: 640 },
  { width: 960, height: 600 },
]) {
  for (const wide of [false, true]) {
    test(`at ${size.width}×${size.height}${wide ? ' in a wide font' : ''}, the case details, the top bar and the options strip all fit with a flagged case`, async ({ page }) => {
      await page.setViewportSize(size);
      await fakeOutputFolder(page);
      await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
      // Verdana stands in for the wider fonts of Linux.
      if (wide) await page.addStyleTag({ content: ':root { --font-ui: Verdana, sans-serif; }' });
      await page.keyboard.press('Shift+F');
      await expect(dataset(page)).toContainText('1 flagged');
      await noteField(page).fill('Duct or vessel at the tail? Look at the arterial phase too.');
      await noteField(page).press('Enter');

      // The panel: 240 wide, nothing past its edges, the flag beside the case id.
      const panel = await caseDetails(page).evaluate((el) => {
        const p = el.getBoundingClientRect();
        const outside = Array.from(el.querySelectorAll('*'))
          .filter((c) => !c.closest('.sr') && (c as HTMLElement).offsetParent !== null)
          .filter((c) => {
            const r = c.getBoundingClientRect();
            return r.width > 0 && (r.left < p.left - 0.5 || r.right > p.right + 0.5);
          })
          .map((c) => `${c.tagName}.${c.className}`);
        const id = el.querySelector('.caseid')!.getBoundingClientRect();
        const flag = el.querySelector('.casepanel-head .iconbtn')!.getBoundingClientRect();
        const views = document.querySelector('.views')!.getBoundingClientRect();
        return { width: Math.round(p.width), outside, idBeforeFlag: id.right <= flag.left, flagSize: [flag.width, flag.height], viewsAfter: views.left >= p.right - 0.5 };
      });
      expect(panel).toEqual({ width: 240, outside: [], idBeforeFlag: true, flagSize: [28, 28], viewsAfter: true });
      await expect(caseStatus(page)).toBeInViewport({ ratio: 1 });

      // The top bar: the toggle first, and a long File name stops 8 px before the layout switcher.
      await page.evaluate(() => {
        const s = window.__w.store.getState();
        window.__w.store.setState({ image: { ...s.image, name: `${'a_very_long_case_name_'.repeat(6)}0000.nii.gz` } });
      });
      const toggle = (await hideToggle(page).boundingBox())!;
      const file = (await page.locator('.filebtn').boundingBox())!;
      const layouts = (await page.locator('.topbar .layouts').boundingBox())!;
      expect(toggle.x + toggle.width).toBeLessThanOrEqual(file.x);
      expect(file.x + file.width).toBeLessThanOrEqual(layouts.x - 8);
      for (const b of await page.locator('.topbar .layouts button').all()) await expect(b).toBeInViewport({ ratio: 1 });

      // The orientation letters and the slice line stay inside every pane.
      for (const view of ['axial', 'sagittal', 'coronal']) {
        const cell = (await page.locator(`[data-view="${view}"]`).boundingBox())!;
        for (const part of ['.orient.l', '.orient.r', '.overlay.bl']) {
          const box = (await page.locator(`[data-view="${view}"] ${part}`).boundingBox())!;
          expect(box.x, `${view} ${part}`).toBeGreaterThanOrEqual(cell.x);
          expect(box.x + box.width, `${view} ${part}`).toBeLessThanOrEqual(cell.x + cell.width);
        }
      }

      // Every tool's options fit in the strip, which spans the case details column.
      for (const tool of TOOLS) {
        await page.locator(`[data-tool="${tool}"]`).click();
        await expect(page.locator(`.strip[data-strip="${tool}"]`)).toBeVisible();
        await page.waitForTimeout(50);
        const fit = await page.locator('.strip').evaluate((strip) => {
          const edge = strip.getBoundingClientRect().right - 12;
          const chip = strip.querySelector('.chip')!.getBoundingClientRect();
          const options = strip.querySelector('.options')!;
          const controls = Array.from(options.querySelectorAll('button, input, select')).filter((el) => (el as HTMLElement).offsetParent);
          const cut = controls.filter((el) => el.getBoundingClientRect().right > chip.left - 4).map((el) => el.getAttribute('aria-label') ?? el.textContent);
          return { chipInside: chip.right <= edge + 0.5, cut, overflow: Math.max(0, strip.scrollWidth - strip.clientWidth) };
        });
        expect(fit, tool).toEqual({ chipInside: true, cut: [], overflow: 0 });
      }

      // The Dataset section keeps the flagged case, its actions and counts in sight.
      await expect(caseRow(page, 'p1_0001, flagged')).toBeInViewport({ ratio: 1 });
      await expect(dataset(page).getByRole('button', { name: 'Done and next' })).toBeInViewport({ ratio: 1 });
      await expect(dataset(page).getByRole('button', { name: 'Zip for email…' })).toBeInViewport({ ratio: 1 });
      await expect(dataset(page).getByText('1 flagged')).toBeInViewport({ ratio: 1 });
    });
  }
}

test('the note’s helper line shows while the note has focus and says where the note goes', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  await flagButton(page).click();
  const help = caseDetails(page).getByText(HELP);
  await expect(help).toBeHidden();
  await noteField(page).focus();
  await expect(help).toBeVisible();
  await expect(help).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Tab');
  await expect(help).toBeHidden();
});

test('two case rows clicked one after the other leave the panel, the image and the mask on the case clicked last', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  // The second click comes while the first case is still opening: here in the same moment.
  await page.evaluate(() => {
    const row = (name: string) => document.querySelector<HTMLElement>(`[role="option"][aria-label="${name}"]`)!;
    row('p1_0002').click();
    row('p2_0001, no label').click();
  });
  await expect.poll(() => page.evaluate(() => window.__w.store.getState().busy)).toBeNull();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__w.store.getState().image?.name)).toBe('p2_0001_0000.mha');
  await expect(caseHead(page)).toHaveText('p2_0001');
  await expect(caseDetails(page)).toContainText('cases.csv has no row for this case.');
  await expect(caseStatus(page)).toHaveCount(0);
  await expect(page.locator('.filebtn')).not.toContainText('p1_0002');
  // p2_0001 has no label: the label of p1_0002 is not put on its image.
  expect(await maskVoxels(page)).toBe(0);
});

test('Enter and Esc that end a word in an input method stay with the word: the note keeps focus and is not kept yet', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  await flagButton(page).click();
  await noteField(page).click();
  await page.keyboard.type('kist');
  // What a Turkish, Japanese or Chinese input method sends: isComposing in Chromium, keyCode 229 in WebKit.
  const imeKey = (key: string, how: 'composing' | '229', ctrlKey = false) =>
    noteField(page).evaluate(
      (el, [key, how, ctrlKey]) => {
        const e = new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true, isComposing: how === 'composing' });
        if (how === '229') Object.defineProperty(e, 'keyCode', { value: 229 });
        el.dispatchEvent(e);
      },
      [key, how, ctrlKey] as const,
    );
  for (const how of ['composing', '229'] as const) {
    await imeKey('Enter', how);
    await imeKey('Escape', how);
    // Nor does Ctrl+Enter go to the next case.
    await imeKey('Enter', how, true);
  }
  await page.waitForTimeout(400);
  await expect(noteField(page)).toBeFocused();
  await expect(noteField(page)).toHaveValue('kist');
  expect((await progressFile(page))?.flags?.p1_0001?.note).toBeUndefined();
  await expect(caseHead(page)).toHaveText('p1_0001');
  // The Enter after the word keeps the note.
  await noteField(page).press('Enter');
  await expect(noteField(page)).not.toBeFocused();
  await expect.poll(async () => (await progressFile(page))?.flags?.p1_0001?.note).toBe('kist');
});

test('keys typed in the note stay in the note: Ctrl+Z does not undo the last brush stroke', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  await page.keyboard.press('b');
  const before = await maskVoxels(page);
  await drag(page, 'axial', [-60, 40], [-20, 70]);
  const painted = await maskVoxels(page);
  expect(painted).toBeGreaterThan(before);
  const layout = () => page.locator('.views').getAttribute('data-layout');
  const laidOut = await layout();
  await flagButton(page).click();
  await noteField(page).click();
  await page.keyboard.type('abc');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(400);
  expect(await maskVoxels(page)).toBe(painted);
  // Nor do the layout keys act from the note.
  await page.keyboard.press('Control+2');
  await page.waitForTimeout(400);
  expect(await layout()).toBe(laidOut);
  await expect(noteField(page)).toBeFocused();
});

test('the fold key does nothing while the note is typed, and a note in the field is kept when the field goes away', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  await flagButton(page).click();
  await noteField(page).click();
  await page.keyboard.type('typed then folded');
  await page.keyboard.press('Control+Shift+L');
  await expect(caseDetails(page)).toBeVisible();
  await expect(noteField(page)).toBeFocused();
  await expect(noteField(page)).toHaveValue('typed then folded');

  // Any other way the field goes away while it has focus, here the panel folded from elsewhere.
  await page.keyboard.type(', then gone');
  await page.evaluate(() => window.__w.store.setState({ casePanelOpen: false }));
  await expect(caseDetails(page)).toHaveCount(0);
  await expect.poll(async () => (await progressFile(page))?.flags?.p1_0001?.note).toBe('typed then folded, then gone');
  await showToggle(page).click();
  await expect(noteField(page)).toHaveValue('typed then folded, then gone');
});

test('another Save to folder shows its own note in the field, and leaving the field keeps it', async ({ page }) => {
  await fakeOutputFolder(page);
  await openDataset(page, datasetWith(CASES_CSV), { then: 'choose' });
  await flagButton(page).click();
  await noteField(page).click();
  await page.keyboard.type('note in folder A');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await progressFile(page))?.flags?.p1_0001?.note).toBe('note in folder A');

  // Folder B has p1_0001 flagged with its own note.
  const other = JSON.stringify({ version: 1, dataset: 'task1', flags: { p1_0001: { at: '2026-12-01T00:00:00.000Z', note: 'note in folder B' } }, cases: {} });
  await page.evaluate((text) => {
    const out = (window as unknown as { __out: { name: string; files: Record<string, Uint8Array> } }).__out;
    out.name = 'folder_b';
    out.files = { [`w-annotator-progress.json`]: new TextEncoder().encode(text) };
  }, other);
  await dataset(page).getByRole('button', { name: 'Change…' }).click();
  await expect(dataset(page)).toContainText('folder_b');
  await expect(noteField(page)).toHaveValue('note in folder B');
  await noteField(page).click();
  await page.keyboard.press('Tab');
  await page.waitForTimeout(400);
  expect((await progressFile(page))?.flags?.p1_0001?.note).toBe('note in folder B');
});

/**
 * Where a control's tip is drawn, across: its left and right edges, whether it is inside the
 * window, and the boxes around the control that cut it off.
 */
const tipOf = (control: Locator) =>
  control.evaluate((el) => {
    const s = getComputedStyle(el, '::after');
    const b = el.getBoundingClientRect();
    const width = parseFloat(s.width) + (s.boxSizing === 'border-box' ? 0 : parseFloat(s.paddingLeft) + parseFloat(s.paddingRight));
    const shift = s.transform === 'none' ? 0 : new DOMMatrix(s.transform).m41;
    const left = b.left + el.clientLeft + parseFloat(s.left) + shift;
    const right = left + width;
    const cutBy: string[] = [];
    for (let a = el.parentElement; a; a = a.parentElement) {
      const st = getComputedStyle(a);
      if (st.overflowX === 'visible') continue;
      const r = a.getBoundingClientRect();
      if (left < r.left - 0.5 || right > r.right + 0.5) cutBy.push(a.className || a.tagName);
    }
    return { left: Math.round(left), right: Math.round(right), width: innerWidth, cutBy };
  });

test('the tips of the flag and of the case details toggle are seen whole, with a wide font too', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const path = datasetWith(CASES_CSV, (ds) => writeFileSync(join(ds, 'LabelsTr', 'p1_0002.mha'), 'ObjectType = Image\nNDims = 3\nnot a label'));
  await fakeOutputFolder(page);
  await openDataset(page, path, { then: 'choose' });
  for (const font of ['', ':root { --font-ui: Verdana, sans-serif; }']) {
    if (font) await page.addStyleTag({ content: font });
    for (const control of [flagButton(page), hideToggle(page)]) {
      const tip = await tipOf(control);
      expect(tip.left, `${font} ${await control.getAttribute('data-tip')}`).toBeGreaterThanOrEqual(0);
      expect(tip.right).toBeLessThanOrEqual(tip.width);
      expect(tip.cutBy).toEqual([]);
    }
  }
  // With no case open, the flag's tip says why, and it is seen whole too.
  await caseRow(page, 'p1_0002').click();
  await expect(flagButton(page)).toHaveAttribute('aria-disabled', 'true');
  const tip = await tipOf(flagButton(page));
  expect(tip.left).toBeGreaterThanOrEqual(0);
  expect(tip.right).toBeLessThanOrEqual(tip.width);
  expect(tip.cutBy).toEqual([]);
});
