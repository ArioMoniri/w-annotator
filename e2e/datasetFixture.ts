/**
 * Synthetic dataset folders for the tests: small MetaImage scans and labels in the nnU-Net
 * layout, with a synthetic case table. Nothing here comes from a patient.
 */
import { errors, type FileChooser, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const N = 24;

/** A MetaImage file: a header and the voxels after it. `names` go in the line the app writes segment names in. */
export function mha(data: Int16Array | Uint8Array, names?: Record<number, string>): Buffer {
  const type = data instanceof Int16Array ? 'MET_SHORT' : 'MET_UCHAR';
  const named = names ? `WAnnotatorLabels = ${JSON.stringify(names)}\n` : '';
  const header = `ObjectType = Image\nNDims = 3\nTransformMatrix = 1 0 0 0 1 0 0 0 1\nOffset = 0 0 0\nDimSize = ${N} ${N} ${N}\nElementSpacing = 1 1 1\nElementType = ${type}\n${named}ElementDataFile = LOCAL\n`;
  return Buffer.concat([Buffer.from(header, 'latin1'), Buffer.from(data.buffer)]);
}

export const scan = (): Buffer => {
  const d = new Int16Array(N * N * N);
  for (let i = 0; i < d.length; i++) d[i] = 100 + (i % 97) * 9;
  return mha(d);
};

/** A ball of one label value, so the test can tell which label file was opened. */
export const ball = (value: number): Buffer => {
  const d = new Uint8Array(N * N * N);
  for (let z = 0; z < N; z++)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (Math.hypot(x - 12, y - 12, z - 12) < 5) d[z * N * N + y * N + x] = value;
  return mha(d);
};

/**
 * The synthetic case table of the test dataset. p2_0001 has no row on purpose; p9_0001 is not in
 * the folder, so `patient` and `source` differ between rows and are listed, while `group` never does.
 */
export const CASES_CSV = [
  'group,file,study,patient,source,label,level,scanner,size_mb,report',
  'g1,p1_0001_0000.mha,p1_0001,p1,SYNTH,PDAC,pathology,Synth A,1.0,"Line one, with comma',
  'line two"',
  'g1,p1_0002_0000.mha,p1_0002,p1,SYNTH,non-PDAC,radiology / 3yFU,Synth B,1.1,"<b>x</b> <img src=x onerror=alert(1)>"',
  'g1,p9_0001_0000.mha,p9_0001,p9,OTHER,non-PDAC,radiology,Synth C,0.9,',
  '',
].join('\n');

/**
 * A small dataset in the PANTHER layout: patient p1 has two scans, each with its own label
 * (values 1 and 2); patient p2 has one scan and no label. `table` is the text of its
 * `cases.csv` (bytes as given), or null for none. A `cases.csv` in the labels folder,
 * which the app must ignore, says otherwise.
 */
export function makeDataset(table: string | Buffer | null = CASES_CSV): string {
  const root = mkdtempSync(join(tmpdir(), 'w-dataset-'));
  const ds = join(root, 'task1');
  for (const d of ['ImagesTr', 'ImagesTr_unlabeled', 'LabelsTr']) mkdirSync(join(ds, d), { recursive: true });
  writeFileSync(join(ds, 'ImagesTr', 'p1_0001_0000.mha'), scan());
  writeFileSync(join(ds, 'ImagesTr_unlabeled', 'p1_0002_0000.mha'), scan());
  writeFileSync(join(ds, 'ImagesTr', 'p2_0001_0000.mha'), scan());
  writeFileSync(join(ds, 'LabelsTr', 'p1_0001.mha'), ball(1));
  writeFileSync(join(ds, 'LabelsTr', 'p1_0002.mha'), ball(2));
  writeFileSync(join(ds, 'dataset.json'), '{}');
  if (table !== null) {
    writeFileSync(join(ds, 'cases.csv'), table);
    writeFileSync(join(ds, 'LabelsTr', 'cases.csv'), 'study,label\np1_0001,FROM-LABELS-FOLDER\n');
  }
  return ds;
}

/**
 * Hands a folder to the picker. In WebKit, Playwright's folder upload now and
 * then never returns: it waits for the input's `input` event but starts
 * listening without waiting for the listener to be in place, so an early event
 * is missed (playwright-core 1.63, `_setInputFiles`). The wait is cut short
 * here; the checks after it then show whether the app got the folder.
 */
export async function setFolder(chooser: FileChooser, path: string): Promise<void> {
  await chooser.setFiles(path, { timeout: 10_000 }).catch((err: unknown) => {
    if (!(err instanceof errors.TimeoutError)) throw err;
  });
}

/**
 * Stands in for the browser's folder picker (File System Access API), which a
 * test cannot click through. The folder lives in `window.__out`: its name, its
 * files, and whether the next pick is cancelled.
 */
export async function fakeOutputFolder(page: Page, name = 'labels_corrected', files: Record<string, number[]> = {}): Promise<void> {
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
