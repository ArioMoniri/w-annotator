import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writeVolume } from './io';
import type { VolumeData } from './io/types';
import type { FolderFile, OutputFolder } from './platform';

/*
 * The session wired up as the app runs it, with the edges stood in for: the viewer
 * (Cornerstone needs WebGL), the folder picker and the frame clock. Volumes are tiny
 * synthetic ones built here.
 */

vi.mock('./viewer/engine', () => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => undefined), has: () => true }));

const picker = vi.hoisted(() => ({ next: null as OutputFolder | null, copied: '', saveAs: null as string | null, saved: null as { name: string; bytes: Uint8Array } | null }));
vi.mock('./platform', async (importOriginal) => {
  const real = await importOriginal<typeof import('./platform')>();
  return {
    ...real,
    canPickOutputFolder: () => true,
    pickOutputFolder: async () => picker.next,
    copyText: async (text: string) => {
      picker.copied = text;
      return true;
    },
    // The save dialog: the name typed in it is `picker.saveAs`, or the one suggested.
    saveBytes: async (suggested: string, make: (name: string) => Uint8Array) => {
      const name = picker.saveAs ?? suggested;
      picker.saved = { name, bytes: make(name) };
      return name;
    },
    lastSavedPath: () => null,
  };
});

// The real fflate, with the gzip that runs off the main thread counted.
const packer = vi.hoisted(() => ({ offThread: 0 }));
vi.mock('fflate', async (importOriginal) => {
  const real = await importOriginal<typeof import('fflate')>();
  const gzip = ((...args: Parameters<typeof real.gzip>) => {
    packer.offThread++;
    return real.gzip(...args);
  }) as typeof real.gzip;
  return { ...real, gzip };
});

globalThis.requestAnimationFrame ??= ((fn: FrameRequestCallback) => setTimeout(() => fn(0), 0) as unknown as number) as typeof requestAnimationFrame;

type Session = typeof import('./session');
type Store = typeof import('./state/store');
let session: Session;
let store: Store;

/** sessionStorage, where the open dataset is remembered for a reload. */
const memory = new Map<string, string>();
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  },
});

beforeEach(async () => {
  vi.resetModules();
  memory.clear();
  session = await import('./session');
  store = await import('./state/store');
  picker.next = null;
  picker.saveAs = null;
  picker.saved = null;
  packer.offThread = 0;
});

const N = 8;
const at = (x: number, y: number, z: number) => x + N * (y + N * z);

function volume(data: VolumeData['data'], labels?: Record<number, string>): VolumeData {
  return { name: 'v', dims: [N, N, N], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], data, labels };
}

/** A CT-like scan in HU: air in one corner, bone in another, soft tissue elsewhere. */
function ctScan(): Uint8Array {
  const d = new Int16Array(N * N * N).fill(40);
  d[0] = -1000;
  d[d.length - 1] = 1200;
  return writeVolume(volume(d), 'nii');
}

/** A scan that is not CT: values 0 to 500. */
function mrScan(): Uint8Array {
  const d = new Int16Array(N * N * N);
  for (let i = 0; i < d.length; i++) d[i] = i % 501;
  return writeVolume(volume(d), 'nii');
}

/** A label with the given values at the given voxels. */
function label(voxels: [number, number][], labels?: Record<number, string>): Uint8Array {
  const d = new Uint8Array(N * N * N);
  for (const [i, v] of voxels) d[i] = v;
  return writeVolume(volume(d, labels), 'nii');
}

/** A PANTHER-like label: PDAC (1) at two voxels, pancreas (2) at five. */
const PANTHER: [number, number][] = [
  [at(1, 1, 1), 1],
  [at(1, 2, 1), 1],
  [at(3, 3, 3), 2],
  [at(3, 4, 3), 2],
  [at(4, 3, 3), 2],
  [at(4, 4, 3), 2],
  [at(4, 4, 4), 2],
];

const file = (path: string, bytes: Uint8Array): FolderFile => ({ path, onDisk: false, read: async () => bytes });

/** A dataset in the nnU-Net layout: each case is an image and maybe a label. */
function dataset(cases: { id: string; label?: Uint8Array; image?: Uint8Array }[]): FolderFile[] {
  return cases.flatMap((c) => [
    file(`task/imagesTr/${c.id}_0000.nii`, c.image ?? ctScan()),
    ...(c.label ? [file(`task/labelsTr/${c.id}.nii`, c.label)] : []),
  ]);
}

/** A folder to save into, kept in memory. */
function folder(files: Record<string, string | Uint8Array> = {}): OutputFolder & { files: string[]; data: Map<string, Uint8Array> } {
  const data = new Map(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]));
  return {
    name: 'out',
    files: [...data.keys()],
    data,
    read: async (name) => data.get(name) ?? null,
    write: async (name, bytes) => void data.set(name, bytes),
  };
}

const progressIn = (out: ReturnType<typeof folder>) => JSON.parse(new TextDecoder().decode(out.data.get('w-annotator-progress.json')!)) as Record<string, unknown> & { cases: Record<string, Record<string, unknown>> };

/** Lets every pending step of the session run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

/** Opens a dataset, answers the folder question with `out` (or Only look), and waits for the first case. */
async function openDataset(files: FolderFile[], out: ReturnType<typeof folder> | null = null): Promise<void> {
  picker.next = out;
  await session.openDataset(files);
  await vi.waitFor(() => expect(store.get().confirm).not.toBeNull());
  const ask = store.get().confirm!;
  store.set({ confirm: null });
  if (out) ask.run();
  else ask.cancel!.run();
  await vi.waitFor(() => expect(store.get().dataset?.current).toBeTruthy());
  await settle();
}

const values = () => {
  const d = session.getMask()!.data as Uint8Array;
  const count: Record<number, number> = {};
  for (const v of d) if (v) count[v] = (count[v] ?? 0) + 1;
  return count;
};
const rows = () => store.get().segments.map((s) => `${s.index} ${s.name}`);
const toasts = () => store.get().toasts.map((t) => t.text + (t.action ? ` · ${t.action.label}` : ''));

describe('a dataset case', () => {
  it('opens with its own label, one row per value, from the files by default', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));
    expect(values()).toEqual({ 1: 2, 2: 5 });
    expect(rows()).toEqual(['1 Segment 1', '2 Segment 2']);
    expect(store.get().dirty).toBe(false);
  });
});

const PRESET = '{"version":1,"dataset":"task","labels":"pancreas","cases":{}}';
const PANCREAS_ROWS = ['1 PDAC', '2 Pancreas', '3 Parenchyma', '4 Duct'];

describe('segment names for a dataset', () => {
  it('come from the files until the pancreas set is chosen', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));
    expect(store.get().dataset?.labels).toBe('files');
  });

  it('opens the case again with the pancreas rows when the set is chosen', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));
    session.setSegmentNames('pancreas');
    await settle();
    expect(store.get().dataset?.labels).toBe('pancreas');
    expect(rows()).toEqual(PANCREAS_ROWS);
    expect(values()).toEqual({ 1: 2, 3: 5 });
  });

  it('gives each row the colour of its value', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));
    expect(store.get().segments.map((s) => s.color)).toEqual(store.SEGMENT_COLORS.slice(0, 4));
  });

  it('is taken from the Save to folder chosen for the group', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));
    expect(store.get().dataset?.labels).toBe('pancreas');
    expect(rows()).toEqual(PANCREAS_ROWS);
  });

  it('is taken from a Save to folder chosen later, for the case on screen too', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));
    expect(rows()).toEqual(['1 Segment 1', '2 Segment 2']);
    picker.next = folder({ 'w-annotator-progress.json': PRESET });
    await session.chooseOutputFolder();
    await settle();
    expect(rows()).toEqual(PANCREAS_ROWS);
    expect(values()).toEqual({ 1: 2, 3: 5 });
  });

  it('is taken from a folder chosen on Done, which saves the case as it is', async () => {
    await openDataset(dataset([
      { id: 'p1_0001', label: label(PANTHER) },
      { id: 'p2_0001', label: label(PANTHER) },
    ]));
    const out = folder({ 'w-annotator-progress.json': PRESET });
    // A folder on a slow disk, so that anything started while saving has time to run.
    const write = out.write;
    out.write = async (name, bytes) => {
      await new Promise((r) => setTimeout(r, 300));
      await write(name, bytes);
    };
    picker.next = out;
    await session.finishCase();
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    await settle();
    expect(progressIn(out).cases.p1_0001).toMatchObject({ status: 'done', changed: false });
    expect(progressIn(out).cases.p1_0001.parenchyma).toBeUndefined();
    expect(rows()).toEqual(PANCREAS_ROWS);
  });

  it('is taken from a folder chosen on Skip, which goes on to the next case', async () => {
    const files = dataset([
      { id: 'p1_0001', label: label(PANTHER) },
      { id: 'p2_0001', label: label(PANTHER) },
    ]);
    // The first scan reads slowly after its first opening, so that opening it again would end last.
    const first = files[0];
    let reads = 0;
    const read = first.read;
    first.read = async () => {
      if (++reads > 1) await new Promise((r) => setTimeout(r, 300));
      return read();
    };
    await openDataset(files);
    const out = folder({ 'w-annotator-progress.json': PRESET });
    picker.next = out;
    await session.skipCase();
    await new Promise((r) => setTimeout(r, 400));
    await settle();
    expect(progressIn(out).cases.p1_0001.status).toBe('skipped');
    expect(store.get().dataset?.current).toBe('p2_0001');
    expect(rows()).toEqual(PANCREAS_ROWS);
  });

  it('is written to the Save to folder at once when chosen there', async () => {
    const out = folder();
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), out);
    session.setSegmentNames('pancreas');
    await settle();
    expect(progressIn(out).labels).toBe('pancreas');
  });

  it('is remembered for a reload', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));
    session.setSegmentNames('pancreas');
    await settle();
    const { loadResume } = await import('./dataset/resume');
    expect(loadResume()?.labels).toBe('pancreas');
  });

  it('opens with the names remembered for a reload', async () => {
    picker.next = null;
    await session.openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), { output: null, case: null, start: 'own', labels: 'pancreas' });
    await vi.waitFor(() => expect(store.get().dataset?.current).toBeTruthy());
    await settle();
    expect(rows()).toEqual(PANCREAS_ROWS);
  });
});

describe('the Parenchyma start', () => {
  const pancreas = async (cases: Parameters<typeof dataset>[0], files: Record<string, string | Uint8Array> = {}) => {
    const out = folder({ 'w-annotator-progress.json': PRESET, ...files });
    await openDataset(dataset(cases), out);
    return out;
  };

  it('moves Pancreas to Parenchyma, starts on Duct and leaves the case unsaved', async () => {
    await pancreas([{ id: 'p1_0001', label: label(PANTHER) }]);
    expect(values()).toEqual({ 1: 2, 3: 5 });
    expect(store.get().activeSegment).toBe(4);
    expect(store.get().dirty).toBe(true);
  });

  it('is one step that Undo takes back to the file', async () => {
    await pancreas([{ id: 'p1_0001', label: label(PANTHER) }]);
    session.undo();
    expect(values()).toEqual({ 1: 2, 2: 5 });
    expect(rows()).toEqual(PANCREAS_ROWS);
    expect(store.get().canUndo).toBe(false);
  });

  it('says so with Undo on the first case of the session only', async () => {
    await pancreas([
      { id: 'p1_0001', label: label(PANTHER) },
      { id: 'p2_0001', label: label(PANTHER) },
    ]);
    expect(toasts()).toContain('Moved Pancreas to Parenchyma, 5 mm³ · Undo');
    store.set({ toasts: [] });
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    await settle();
    expect(values()).toEqual({ 1: 2, 3: 5 });
    expect(toasts().some((t) => t.startsWith('Moved Pancreas'))).toBe(false);
  });

  it('is recorded on Done, with the segment names, and is not counted as a change', async () => {
    const out = await pancreas([{ id: 'p1_0001', label: label(PANTHER) }]);
    await session.finishCase();
    const p = progressIn(out);
    expect(p.labels).toBe('pancreas');
    expect(p.cases.p1_0001).toMatchObject({ status: 'done', changed: false, start: 'own', parenchyma: true });
  });

  it('keeps the numbers and names of a label numbered another way', async () => {
    const other = label([
      [at(1, 1, 1), 2],
      [at(2, 1, 1), 3],
      [at(3, 1, 1), 4],
      [at(4, 1, 1), 5],
      [at(5, 1, 1), 6],
    ]);
    const out = await pancreas([{ id: 'p1_0001', label: other }]);
    expect(values()).toEqual({ 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 });
    expect(rows()).toEqual(['2 Segment 2', '3 Segment 3', '4 Segment 4', '5 Segment 5', '6 Segment 6']);
    expect(store.get().dirty).toBe(false);
    expect(toasts()).toContain('This label uses other numbers, so its own names are kept.');
    await session.finishCase();
    expect(progressIn(out).cases.p1_0001.parenchyma).toBeUndefined();
  });

  it('says a label is numbered another way on the first such case of the dataset only', async () => {
    const OTHER = 'This label uses other numbers, so its own names are kept.';
    const other = () =>
      label([
        [at(1, 1, 1), 2],
        [at(2, 1, 1), 5],
      ]);
    await pancreas([
      { id: 'p1_0001', label: other() },
      { id: 'p2_0001', label: other() },
    ]);
    expect(toasts().filter((t) => t === OTHER)).toHaveLength(1);
    store.set({ toasts: [] });
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    await settle();
    expect(rows()).toEqual(['2 Segment 2', '5 Segment 5']);
    expect(toasts()).not.toContain(OTHER);
    // A dataset opened after it says so again.
    await openDataset(dataset([{ id: 'k1_0001', label: other() }]), folder({ 'w-annotator-progress.json': PRESET }));
    expect(toasts().filter((t) => t === OTHER)).toHaveLength(1);
  });

  it('keeps the numbers of a label numbered another way that the app saved with the files names', async () => {
    const saved = label(
      [
        [at(1, 1, 1), 2],
        [at(2, 1, 1), 3],
        [at(3, 1, 1), 4],
        [at(4, 1, 1), 5],
        [at(5, 1, 1), 6],
      ],
      { 2: 'Segment 2', 3: 'Segment 3', 4: 'Segment 4', 5: 'Segment 5', 6: 'Segment 6' },
    );
    await pancreas([{ id: 'p1_0001', label: saved }]);
    expect(values()).toEqual({ 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 });
    expect(rows()).toEqual(['2 Segment 2', '3 Segment 3', '4 Segment 4', '5 Segment 5', '6 Segment 6']);
    expect(store.get().pancreasSet).toBe(false);
    expect(toasts()).toContain('This label uses other numbers, so its own names are kept.');
  });

  it('runs on pass-1 output used as the labels, which carries the names', async () => {
    await pancreas([{ id: 'p1_0001', label: label(PANTHER, { 1: 'PDAC', 2: 'Pancreas' }) }]);
    expect(values()).toEqual({ 1: 2, 3: 5 });
    expect(rows()).toEqual(PANCREAS_ROWS);
  });

  it('does not run on a label that already has Parenchyma, and starts on Duct', async () => {
    const named = label(
      [
        [at(1, 1, 1), 1],
        [at(2, 2, 2), 3],
        [at(3, 3, 3), 4],
      ],
      { 1: 'PDAC', 3: 'Parenchyma', 4: 'Duct' },
    );
    await pancreas([{ id: 'p1_0001', label: named }]);
    expect(values()).toEqual({ 1: 1, 3: 1, 4: 1 });
    expect(rows()).toEqual(PANCREAS_ROWS);
    expect(store.get().activeSegment).toBe(4);
    expect(store.get().dirty).toBe(false);
  });

  it('keeps a name the file gives', async () => {
    await pancreas([{ id: 'p1_0001', label: label(PANTHER, { 1: 'Tumour', 2: 'Pancreas' }) }]);
    expect(rows()).toEqual(['1 Tumour', '2 Pancreas', '3 Parenchyma', '4 Duct']);
  });

  it('runs on pass-1 output that also holds a lesion type, and leaves the lesion as it is', async () => {
    const lesion: [number, number][] = [
      [at(6, 6, 6), 6],
      [at(6, 6, 5), 6],
    ];
    await pancreas([{ id: 'p1_0001', label: label([...PANTHER, ...lesion], { 1: 'PDAC', 2: 'Pancreas', 6: 'IPMN' }) }]);
    expect(values()).toEqual({ 1: 2, 3: 5, 6: 2 });
    expect(rows()).toEqual([...PANCREAS_ROWS, '6 IPMN']);
    expect(store.get().activeSegment).toBe(4);
    expect(store.get().dirty).toBe(true);
    expect(toasts()).toContain('Moved Pancreas to Parenchyma, 5 mm³ · Undo');
    session.undo();
    expect(values()).toEqual({ 1: 2, 2: 5, 6: 2 });
    expect(store.get().canUndo).toBe(false);
  });

  it('lists a lesion type only when it is in the file', async () => {
    await pancreas([{ id: 'p1_0001', label: label([...PANTHER, [at(6, 6, 6), 6]], { 6: 'IPMN' }) }]);
    expect(rows()).toEqual([...PANCREAS_ROWS, '6 IPMN']);
  });

  it('gives a case with no label the four rows, empty, on Pancreas and saved', async () => {
    await pancreas([{ id: 'p1_0001' }]);
    expect(values()).toEqual({});
    expect(rows()).toEqual(PANCREAS_ROWS);
    expect(store.get().activeSegment).toBe(2);
    expect(store.get().dirty).toBe(false);
  });

  it('never runs on a case reopened from the mask saved for it', async () => {
    const saved = label(PANTHER, { 1: 'PDAC', 2: 'Pancreas' });
    const done = '{"version":1,"dataset":"task","labels":"pancreas","cases":{"p1_0001":{"status":"done","at":"2026-12-13T10:00:00.000Z"}}}';
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': done, 'p1_0001.nii': saved }));
    expect(values()).toEqual({ 1: 2, 2: 5 });
    expect(rows()).toEqual(PANCREAS_ROWS);
    expect(store.get().dirty).toBe(false);
  });

  it('is not part of the files names', async () => {
    await openDataset(dataset([{ id: 'p1_0001' }]));
    expect(rows()).toEqual([]);
  });
});

describe('the pancreas set and other masks', () => {
  const pancreasCase = () => openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));

  it('does not reach a mask opened over the case', async () => {
    await pancreasCase();
    expect(store.get().pancreasSet).toBe(true);
    await session.openFiles([{ name: 'other.nii', bytes: label([[at(2, 2, 2), 3]]) }], 'mask');
    await settle();
    expect(store.get().masks).toHaveLength(2);
    expect(store.get().pancreasSet).toBe(false);
  });

  it('comes back with the case mask when it is chosen again, and leaves with the other', async () => {
    await pancreasCase();
    const caseMask = store.get().activeMask!;
    await session.openFiles([{ name: 'other.nii', bytes: label([[at(2, 2, 2), 3]]) }], 'mask');
    await settle();
    const other = store.get().activeMask!;
    session.setActiveMask(caseMask);
    expect(store.get().pancreasSet).toBe(true);
    session.setActiveMask(other);
    expect(store.get().pancreasSet).toBe(false);
  });

  it('does not reach the empty mask left when the case mask is closed', async () => {
    await pancreasCase();
    store.set({ dirty: false });
    session.closeMask(store.get().activeMask!);
    await settle();
    expect(store.get().pancreasSet).toBe(false);
  });
});

describe('a change of segment names with an edited mask open over the case', () => {
  /** A case as it opened, with another mask opened over it and edited, then the case mask chosen again. */
  const editedOther = async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));
    const caseMask = store.get().activeMask!;
    await session.openFiles([{ name: 'other.nii', bytes: label([[at(2, 2, 2), 3]]) }], 'mask');
    await settle();
    session.clearSegment(3);
    session.setActiveMask(caseMask);
    expect(store.get().masks.find((m) => m.id !== caseMask)?.dirty).toBe(true);
  };

  it('asks before opening the case again, so the other mask is not lost', async () => {
    await editedOther();
    session.setSegmentNames('pancreas');
    await settle();
    expect(store.get().confirm?.title).toMatch(/^Save changes to/);
    expect(store.get().masks).toHaveLength(2);
  });

  it('from a Save to folder leaves the case as it is', async () => {
    await editedOther();
    picker.next = folder({ 'w-annotator-progress.json': PRESET });
    await session.chooseOutputFolder();
    await settle();
    expect(store.get().masks).toHaveLength(2);
    expect(rows()).toEqual(['1 Segment 1', '2 Segment 2']);
  });
});

describe('a dataset opened after another', () => {
  it('starts from the files names, whatever the one before used', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));
    expect(store.get().dataset?.labels).toBe('pancreas');
    store.set({ dirty: false });
    await openDataset(dataset([{ id: 'k1_0001', label: label(PANTHER) }]));
    expect(store.get().dataset?.labels).toBe('files');
    expect(rows()).toEqual(['1 Segment 1', '2 Segment 2']);
    expect(values()).toEqual({ 1: 2, 2: 5 });
  });

  it('takes the pancreas set from its own Save to folder, and says so of the move again', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));
    store.set({ dirty: false, toasts: [] });
    await openDataset(dataset([{ id: 'k1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));
    expect(store.get().dataset?.labels).toBe('pancreas');
    expect(toasts()).toContain('Moved Pancreas to Parenchyma, 5 mm³ · Undo');
  });
});

describe('Done with the pancreas set', () => {
  it('points out a mask with both Pancreas and Parenchyma painted, naming the case saved', async () => {
    const both = label(
      [
        [at(1, 1, 1), 2],
        [at(2, 2, 2), 3],
      ],
      { 2: 'Pancreas', 3: 'Parenchyma' },
    );
    await openDataset(dataset([{ id: 'p1_0001', label: both }, { id: 'p2_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));
    await session.finishCase();
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    await settle();
    expect(toasts()).toContain('p1_0001: Pancreas and Parenchyma are both painted. Move one into the other if that was not meant.');
  });

  it('says nothing when only one of them is painted', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]), folder({ 'w-annotator-progress.json': PRESET }));
    await session.finishCase();
    expect(toasts().some((t) => t.includes('Pancreas and Parenchyma are both painted'))).toBe(false);
  });
});

describe('Paint over between dataset cases', () => {
  const BACK = 'Paint over is back to Everything.';
  const said = () => toasts().filter((t) => t === BACK).length;
  const pantherCases = (n = 3) => dataset(Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}_0001`, label: label(PANTHER) })));
  const opened = async (id: string) => {
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe(id));
    await settle();
  };

  it('keeps Only Parenchyma on Done and next, and says nothing', async () => {
    await openDataset(pantherCases(), folder({ 'w-annotator-progress.json': PRESET }));
    session.setPaintOver(3);
    expect(store.get().paintOver).toBe(3);
    store.set({ toasts: [] });
    await session.finishCase();
    await opened('p2_0001');
    expect(store.get().activeSegment).toBe(4);
    expect(store.get().paintOver).toBe(3);
    expect(said()).toBe(0);
  });

  it('keeps it on Skip, on the next and previous case, and on a case picked from the list', async () => {
    await openDataset(pantherCases(), folder({ 'w-annotator-progress.json': PRESET }));
    session.setPaintOver(3);
    store.set({ toasts: [] });
    await session.skipCase();
    await opened('p2_0001');
    expect(store.get().paintOver).toBe(3);
    session.stepCase(1);
    await opened('p3_0001');
    expect(store.get().paintOver).toBe(3);
    session.stepCase(-1);
    await opened('p2_0001');
    expect(store.get().paintOver).toBe(3);
    await session.openCase('p1_0001');
    await opened('p1_0001');
    expect(store.get().paintOver).toBe(3);
    expect(said()).toBe(0);
  });

  it('goes back to Everything, said once, when the next case opens on that row', async () => {
    // A case with no label opens on Pancreas, so Only Pancreas cannot stay.
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }, { id: 'p2_0001' }]), folder({ 'w-annotator-progress.json': PRESET }));
    session.setPaintOver(2);
    expect(store.get().paintOver).toBe(2);
    store.set({ toasts: [] });
    await session.finishCase();
    await opened('p2_0001');
    expect(store.get().activeSegment).toBe(2);
    expect(store.get().paintOver).toBe('all');
    expect(said()).toBe(1);
  });

  it('goes back to Everything, said once, when the next case has no such row', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }, { id: 'p2_0001' }]));
    expect(store.get().activeSegment).toBe(1);
    session.setPaintOver(2);
    expect(store.get().paintOver).toBe(2);
    store.set({ toasts: [] });
    session.stepCase(1);
    await opened('p2_0001');
    expect(rows()).toEqual([]);
    expect(store.get().paintOver).toBe('all');
    expect(said()).toBe(1);
  });

  it('still goes back to Everything on a case when its row is deleted or becomes the active one', async () => {
    await openDataset(pantherCases(), folder({ 'w-annotator-progress.json': PRESET }));
    session.setPaintOver(3);
    store.set({ toasts: [] });
    session.selectSegment(3);
    expect(store.get().paintOver).toBe('all');
    expect(said()).toBe(1);
    session.selectSegment(4);
    session.setPaintOver(1);
    store.set({ toasts: [] });
    session.deleteSegment(1);
    expect(store.get().paintOver).toBe('all');
    expect(said()).toBe(1);
  });
});

describe('a done case with a New segment, opened again', () => {
  it('keeps the pancreas rows, as the app wrote the mask under the set', async () => {
    const out = folder({ 'w-annotator-progress.json': PRESET });
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }, { id: 'p2_0001', label: label(PANTHER) }]), out);
    session.addSegmentFromSet(12);
    (session.getMask()!.data as Uint8Array)[at(6, 6, 6)] = 12;
    await session.finishCase();
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    await settle();
    store.set({ toasts: [] });
    await session.openCase('p1_0001', true);
    await settle();
    expect(store.get().pancreasSet).toBe(true);
    expect(rows()).toEqual([...PANCREAS_ROWS, '12 Segment 12']);
    expect(toasts()).not.toContain('This label uses other numbers, so its own names are kept.');
  });
});

describe('Add segment on a dataset under the pancreas set, for a label numbered another way', () => {
  it('takes a value from 12 up, never one the set gives a meaning to', async () => {
    // Values 5 and 6 without names: the set does not apply to this label.
    const other = label([
      [at(1, 1, 1), 1],
      [at(2, 2, 2), 5],
      [at(3, 3, 3), 6],
    ]);
    await openDataset(dataset([{ id: 'p1_0001', label: other }]), folder({ 'w-annotator-progress.json': PRESET }));
    expect(store.get().pancreasSet).toBe(false);
    session.addSegment();
    expect(rows()).toEqual(['1 Segment 1', '5 Segment 5', '6 Segment 6', '12 Segment 12']);
  });
});

describe('Done on a slow folder', () => {
  /** A Save to folder that takes a while to write, and counts what it writes. */
  const slow = () => {
    const out = folder();
    const writes: string[] = [];
    const write = out.write;
    out.write = async (name, bytes) => {
      writes.push(name);
      await new Promise((r) => setTimeout(r, 200));
      await write(name, bytes);
    };
    return { out, writes };
  };
  const cases = () => dataset([{ id: 'p1_0001', label: label(PANTHER) }, { id: 'p2_0001', label: label(PANTHER) }, { id: 'p3_0001', label: label(PANTHER) }]);

  it('keeps edits made while saving, unsaved and on screen, and stays on the case', async () => {
    const { out, writes } = slow();
    await openDataset(cases(), out);
    session.clearSegment(1);
    const done = session.finishCase();
    await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0));
    session.clearSegment(2);
    await done;
    await settle();
    expect(store.get().dataset?.current).toBe('p1_0001');
    expect(store.get().dirty).toBe(true);
    expect(values()).toEqual({});
    expect(toasts()).toContain('Edits made while saving are not in the file yet. Press Done again to save them.');
  });

  it('saves once when pressed twice', async () => {
    const { out, writes } = slow();
    await openDataset(cases(), out);
    await Promise.all([session.finishCase(), session.finishCase()]);
    await settle();
    expect(writes.filter((n) => n.startsWith('p1_0001'))).toHaveLength(1);
    expect(store.get().dataset?.current).toBe('p2_0001');
  });
});

describe('an untouched case', () => {
  const twoCases = () =>
    dataset([
      { id: 'p1_0001', label: label(PANTHER) },
      { id: 'p2_0001', label: label(PANTHER) },
    ]);

  it('is skipped without asking, even after the Parenchyma start', async () => {
    const out = folder({ 'w-annotator-progress.json': PRESET });
    await openDataset(twoCases(), out);
    await session.skipCase();
    expect(store.get().confirm).toBeNull();
    expect(progressIn(out).cases.p1_0001.status).toBe('skipped');
  });

  it('asks again on Skip once the start is undone', async () => {
    await openDataset(twoCases(), folder({ 'w-annotator-progress.json': PRESET }));
    session.undo();
    await session.skipCase();
    expect(store.get().confirm?.title).toBe('Skip p1_0001?');
  });

  it('is left for the next case without asking to save', async () => {
    await openDataset(twoCases(), folder({ 'w-annotator-progress.json': PRESET }));
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    expect(store.get().confirm).toBeNull();
  });

  it('asks to save once it is edited', async () => {
    await openDataset(twoCases(), folder({ 'w-annotator-progress.json': PRESET }));
    session.undo();
    session.stepCase(1);
    expect(store.get().confirm?.title).toMatch(/^Save changes to/);
  });

  it('started from another scan’s label is new for this case, so moving on or Skip still asks', async () => {
    const files = dataset([{ id: 'p1_0001', label: label(PANTHER) }, { id: 'p1_0002' }, { id: 'p2_0001' }]);
    await openDataset(files, folder());
    session.setStartFrom('first');
    await session.openCase('p1_0002');
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    expect(store.get().dirty).toBe(true);
    session.stepCase(1);
    expect(store.get().confirm?.title).toBe('Save changes to p1_0002.nii?');
    store.set({ confirm: null });
    await session.skipCase();
    expect(store.get().confirm?.title).toBe('Skip p1_0002?');
  });
});

describe('adding a segment from the pancreas set', () => {
  it('adds a lesion type by its value, with its name and colour, and makes it active', async () => {
    await openDataset(dataset([{ id: 'p1_0001' }]), folder({ 'w-annotator-progress.json': PRESET }));
    session.addSegmentFromSet(5);
    const seg = store.get().segments.find((s) => s.index === 5);
    expect(seg).toMatchObject({ name: 'PanNET', color: store.SEGMENT_COLORS[4], visible: true, locked: false });
    expect(store.get().activeSegment).toBe(5);
    expect(rows()).toEqual([...PANCREAS_ROWS, '5 PanNET']);
  });

  it('names a value outside the set as a new segment', async () => {
    await openDataset(dataset([{ id: 'p1_0001' }]), folder({ 'w-annotator-progress.json': PRESET }));
    session.addSegmentFromSet(17);
    expect(rows()).toContain('17 Segment 17');
  });

  it('does not add a row twice', async () => {
    await openDataset(dataset([{ id: 'p1_0001' }]), folder({ 'w-annotator-progress.json': PRESET }));
    session.addSegmentFromSet(2);
    expect(rows()).toEqual(PANCREAS_ROWS);
  });

  it('tells the add menu whether the set applies to the mask', async () => {
    await openDataset(dataset([{ id: 'p1_0001' }]), folder({ 'w-annotator-progress.json': PRESET }));
    expect(store.get().pancreasSet).toBe(true);
    session.setSegmentNames('files');
    await settle();
    expect(store.get().pancreasSet).toBe(false);
  });
});

describe('Erase all', () => {
  const open = () => openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));

  it('asks first, then empties every segment and keeps the rows', async () => {
    await open();
    session.eraseAllMask();
    const ask = store.get().confirm!;
    expect(ask).toMatchObject({ title: 'Erase the whole mask?', body: 'Every segment is emptied. The segments stay in the list.', confirm: 'Erase', danger: true });
    store.set({ confirm: null });
    ask.run();
    await settle();
    expect(values()).toEqual({});
    expect(rows()).toEqual(['1 Segment 1', '2 Segment 2']);
    expect(toasts()).toContain('Mask erased · Undo');
    expect(store.get().dirty).toBe(true);
  });

  it('is one step that Undo takes back', async () => {
    await open();
    session.eraseAllMask();
    store.get().confirm!.run();
    await settle();
    session.undo();
    expect(values()).toEqual({ 1: 2, 2: 5 });
  });

  it('keeps the voxels of a locked segment and says which', async () => {
    await open();
    session.patchSegment(1, { locked: true });
    session.eraseAllMask();
    const ask = store.get().confirm!;
    expect(ask.body).toBe('Every segment is emptied. The segments stay in the list. Locked segments keep their voxels.');
    ask.run();
    await settle();
    expect(values()).toEqual({ 1: 2 });
    expect(toasts()).toContain('Erased the mask except Segment 1, which is locked · Undo');
  });

  it('names every locked segment', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label([...PANTHER, [at(6, 6, 6), 3]]) }]));
    session.patchSegment(1, { locked: true });
    session.patchSegment(2, { locked: true });
    session.eraseAllMask();
    store.get().confirm!.run();
    await settle();
    expect(values()).toEqual({ 1: 2, 2: 5 });
    expect(toasts()).toContain('Erased the mask except Segment 1 and Segment 2, which are locked · Undo');
  });

  it('keeps a segment locked while the question was open, as someone in a room can do, and names it', async () => {
    await open();
    session.eraseAllMask();
    const ask = store.get().confirm!;
    store.set({ confirm: null });
    session.patchSegment(1, { locked: true });
    ask.run();
    await settle();
    expect(values()).toEqual({ 1: 2 });
    expect(toasts()).toContain('Erased the mask except Segment 1, which is locked · Undo');
  });

  it('empties a segment unlocked while the question was open', async () => {
    await open();
    session.patchSegment(1, { locked: true });
    session.eraseAllMask();
    const ask = store.get().confirm!;
    store.set({ confirm: null });
    session.patchSegment(1, { locked: false });
    ask.run();
    await settle();
    expect(values()).toEqual({});
    expect(toasts()).toContain('Mask erased · Undo');
  });

  it('asks nothing when every painted segment is locked', async () => {
    await open();
    session.patchSegment(1, { locked: true });
    session.patchSegment(2, { locked: true });
    session.eraseAllMask();
    expect(store.get().confirm).toBeNull();
    expect(toasts()).toContain('Every painted segment is locked. Unlock one to erase it.');
    expect(values()).toEqual({ 1: 2, 2: 5 });
  });

  it('asks nothing of an empty mask', async () => {
    await openDataset(dataset([{ id: 'p1_0001' }]));
    session.eraseAllMask();
    expect(store.get().confirm).toBeNull();
    expect(toasts()).toContain('The mask is empty.');
  });
});

describe('a threshold range from a box', () => {
  it('is the 5th to 95th percentile of the values under it', async () => {
    await session.openFiles([{ name: 'ct.nii', bytes: ctScan() }], 'image');
    session.thresholdFromValues(Float64Array.from({ length: 101 }, (_, i) => i));
    expect(store.get().threshold).toEqual([5, 95]);
  });

  it('is refused for a box too small, and the range stays', async () => {
    await session.openFiles([{ name: 'ct.nii', bytes: ctScan() }], 'image');
    const before = store.get().threshold;
    session.thresholdFromValues(new Float64Array(19).fill(30));
    expect(store.get().threshold).toEqual(before);
    expect(toasts()).toContain('Drag a larger box over the image to set the range from it.');
  });

  it('is refused for a box off the image', async () => {
    await session.openFiles([{ name: 'ct.nii', bytes: ctScan() }], 'image');
    session.thresholdFromValues(new Float64Array(0));
    expect(toasts()).toContain('Drag the box over the image to set the range from it.');
  });
});

describe('the threshold range and window between images', () => {
  const openImage = async (bytes: Uint8Array) => {
    await session.openFiles([{ name: 'scan.nii', bytes }], 'image');
    await settle();
  };

  it('starts a CT at -20 to 250 HU on a soft-tissue window', async () => {
    await openImage(ctScan());
    expect(store.get().threshold).toEqual([-20, 250]);
    expect(store.get().voi).toEqual({ lower: -160, upper: 240 });
  });

  it('keeps both from one CT to the next', async () => {
    await openImage(ctScan());
    session.setToolOption({ threshold: [10, 90] });
    session.setVoi(-100, 200);
    await openImage(ctScan());
    expect(store.get().threshold).toEqual([10, 90]);
    expect(store.get().voi).toEqual({ lower: -100, upper: 200 });
  });

  it('keeps the range inside the values of the next CT', async () => {
    await openImage(ctScan());
    session.setToolOption({ threshold: [150, 1500] });
    await openImage(ctScan());
    expect(store.get().threshold).toEqual([150, 1200]);
  });

  it('follows the preset list chosen over the guess', async () => {
    await openImage(ctScan());
    session.setToolOption({ threshold: [10, 90] });
    store.set({ windowSet: 'mr' });
    await openImage(ctScan());
    expect(store.get().threshold).toEqual([-20, 250]);
    expect(store.get().voi).toEqual({ lower: -160, upper: 240 });
  });

  it('starts an image that is not CT as before', async () => {
    await openImage(ctScan());
    await openImage(mrScan());
    const { auto, range } = store.get().image!;
    expect(store.get().threshold).toEqual([Math.round((auto.lower + auto.upper) / 2), Math.round(range[1])]);
    expect(store.get().voi).toEqual(auto);
  });
});

describe('measurements copied as CSV', () => {
  const copy = async (bytes: Uint8Array, windowSet: 'ct' | 'mr' | null = null) => {
    await session.openFiles([{ name: 'scan.nii', bytes }], 'image');
    await session.openFiles([{ name: 'mask.nii', bytes: label(PANTHER) }], 'mask');
    store.set({ windowSet });
    session.refreshStats();
    await session.copyMeasurements();
    return picker.copied.split('\n')[0];
  };

  it('give the values in HU for a CT', async () => {
    expect(await copy(ctScan())).toBe('Segment,Label,Volume (mL),Voxels,Mean (HU),SD (HU),Min (HU),Max (HU)');
  });

  it('give no unit for other images', async () => {
    expect(await copy(mrScan())).toBe('Segment,Label,Volume (mL),Voxels,Mean,SD,Min,Max');
  });

  it('follow the preset list chosen over the guess', async () => {
    expect(await copy(ctScan(), 'mr')).toBe('Segment,Label,Volume (mL),Voxels,Mean,SD,Min,Max');
    expect(await copy(mrScan(), 'ct')).toBe('Segment,Label,Volume (mL),Voxels,Mean (HU),SD (HU),Min (HU),Max (HU)');
  });
});

/** A MetaImage with its data in the same file, as `.mha` is, under any name. */
function metaImage(data: VolumeData['data']): Uint8Array {
  return writeVolume(volume(data), 'mha');
}

const text = (bytes: Uint8Array, n: number) => new TextDecoder().decode(bytes.subarray(0, n));
const isGzip = (bytes: Uint8Array) => bytes[0] === 0x1f && bytes[1] === 0x8b;

describe('the format a mask is saved in', () => {
  const openMask = async (name: string, bytes: Uint8Array) => {
    await session.openFiles([{ name: 'scan.nii', bytes: ctScan() }], 'image');
    await session.openFiles([{ name, bytes }], 'mask');
    await settle();
  };

  it('follows the name typed in the save dialog, .mhd and .nhdr included', async () => {
    await openMask('mask.nii', label(PANTHER));
    for (const [name, head] of [
      ['a.mhd', 'ObjectType'],
      ['a.mha', 'ObjectType'],
      ['a.nhdr', 'NRRD'],
      ['a.nrrd', 'NRRD'],
      ['a.seg.nrrd', 'NRRD'],
    ] as const) {
      picker.saveAs = name;
      await session.saveMask();
      expect(picker.saved?.name).toBe(name);
      expect(text(picker.saved!.bytes, head.length)).toBe(head);
    }
    picker.saveAs = 'a.nii.gz';
    await session.saveMask();
    expect(isGzip(picker.saved!.bytes)).toBe(true);
  });

  it('is suggested as one the app writes, for a mask opened from a header file', async () => {
    const d = new Uint8Array(N * N * N);
    d[at(1, 1, 1)] = 1;
    await openMask('liver.mhd', metaImage(d));
    expect(session.defaultMaskName()).toBe('liver.mha');
  });

  it('keeps a name the app writes as it is', async () => {
    const d = new Uint8Array(N * N * N);
    d[at(1, 1, 1)] = 1;
    await openMask('liver.seg.nrrd', writeVolume(volume(d), 'nrrd'));
    expect(session.defaultMaskName()).toBe('liver.seg.nrrd');
  });

  it('is MetaImage for a dataset of .mhd scans, saved as .mha', async () => {
    const out = folder();
    const d = new Int16Array(N * N * N).fill(40);
    await openDataset([file('task/imagesTr/c1_0000.mhd', metaImage(d))], out);
    await session.finishCase();
    expect([...out.data.keys()]).toContain('c1.mha');
    expect(text(out.data.get('c1.mha')!, 10)).toBe('ObjectType');
  });
});

describe('Done on a case saved as .nii.gz', () => {
  it('packs the mask off the main thread, into the same bytes, and leaves the mask open as it was', async () => {
    const out = folder();
    const { gzipSync, gunzipSync } = await import('fflate');
    await openDataset([file('task/imagesTr/p1_0001_0000.nii.gz', gzipSync(ctScan())), file('task/labelsTr/p1_0001.nii.gz', gzipSync(label(PANTHER)))], out);
    const before = values();
    packer.offThread = 0;
    await session.finishCase();
    expect(packer.offThread).toBe(1);
    const saved = out.data.get('p1_0001.nii.gz')!;
    expect(isGzip(saved)).toBe(true);
    const { readVolume } = await import('./io');
    const back = readVolume([{ name: 'p1_0001.nii', bytes: gunzipSync(saved) }]);
    const count: Record<number, number> = {};
    for (const v of back.data as Uint8Array) if (v) count[v] = (count[v] ?? 0) + 1;
    expect(count).toEqual(before);
    expect(values()).toEqual(before);
    expect(store.get().dirty).toBe(false);
    expect(store.get().maskName).toBe('p1_0001.nii.gz');
  });
});

describe('measurements', () => {
  const open = async () => {
    await session.openFiles([{ name: 'scan.nii', bytes: ctScan() }], 'image');
    await session.openFiles([{ name: 'mask.nii', bytes: label(PANTHER) }], 'mask');
    await settle();
  };

  it('give each segment its volume after an edit, without reading the image while the sheet is closed', async () => {
    await open();
    const [first] = session.refreshStats();
    expect(first).toMatchObject({ label: 1, voxels: 2 });
    expect(first.volumeMl).toBeCloseTo(0.002);
    expect(first.mean).toBeNaN();
    expect(store.get().stats[2].voxels).toBe(5);
  });

  it('read the image once the sheet is open', async () => {
    await open();
    session.openMeasurements();
    expect(store.get().measurementsOpen).toBe(true);
    expect(store.get().stats[1]).toMatchObject({ voxels: 2, mean: 40, min: 40, max: 40 });
    expect(session.refreshStats()[1]).toMatchObject({ voxels: 5, mean: 40 });
  });

  it('still find the centre of a segment for Go to segment while the sheet is closed', async () => {
    await open();
    session.goToSegment(2);
    expect(store.get().stats[2].centre).toEqual([3.5, 3.5, 3.5]);
  });
});
