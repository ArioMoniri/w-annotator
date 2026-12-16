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

const picker = vi.hoisted(() => ({ next: null as OutputFolder | null, canPick: true, copied: '', saveAs: null as string | null, saved: null as { name: string; bytes: Uint8Array } | null }));
vi.mock('./platform', async (importOriginal) => {
  const real = await importOriginal<typeof import('./platform')>();
  return {
    ...real,
    canPickOutputFolder: () => picker.canPick,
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
  picker.canPick = true;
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

/*
 * The case table and flags for discussion. Every table here is made up; a marker word in a cell
 * or note makes it easy to tell that none of it went anywhere it should not.
 */
const MARKER = 'ZQXMARKER';
const NOTE_MARKER = 'ZQXNOTE';
const TABLE_CSV = [
  'group,file,study,patient,source,label,level,scanner,size_mb,report',
  `g1,p1_0001_0000.nii,p1_0001,p1,SYNTH,PDAC,pathology,${MARKER} A,1.0,"Line one, with comma`,
  'line two"',
  'g1,p1_0002_0000.nii,p1_0002,p1,SYNTH,non-PDAC,radiology,Synth B,1.1,',
  'g1,p3_0001_0000.nii,p3_0001,p3,OTHER,non-PDAC,radiology,Synth C,0.9,',
  '',
].join('\n');

/** A dataset of the given cases with a `cases.csv` beside the image folder; `reads` counts how often it was read. */
function withTable(cases: Parameters<typeof dataset>[0], csv: string | Uint8Array = TABLE_CSV) {
  const reads = { count: 0 };
  const bytes = typeof csv === 'string' ? new TextEncoder().encode(csv) : csv;
  const table: FolderFile = {
    path: 'task/cases.csv',
    onDisk: false,
    read: async () => {
      reads.count++;
      return bytes;
    },
  };
  return { files: [...dataset(cases), table], reads };
}

const TWO = [{ id: 'p1_0001', label: label(PANTHER) }, { id: 'p1_0002', label: label(PANTHER) }];
const details = async () => (await import('./dataset/table')).detailsOf(store.get().dataset, store.get().image?.name);
/** Every write of the progress file, as parsed JSON. */
function counted(out: ReturnType<typeof folder>) {
  const writes: string[] = [];
  const write = out.write;
  out.write = async (name, bytes) => {
    if (name === 'w-annotator-progress.json') writes.push(new TextDecoder().decode(bytes));
    await write(name, bytes);
  };
  return writes;
}

describe('the case table', () => {
  it('is read once, when the dataset opens, and shows the open case’s row', async () => {
    const { files, reads } = withTable(TWO);
    await openDataset(files);
    expect(reads.count).toBe(1);
    expect(store.get().dataset?.table).toMatchObject({ state: 'ok', name: 'cases.csv' });
    expect(await details()).toMatchObject({ state: 'ok', name: 'cases.csv', status: { label: 'PDAC', level: { name: 'level', value: 'pathology' } } });
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    expect(reads.count).toBe(1);
    expect(await details()).toMatchObject({ status: { label: 'non-PDAC' } });
  });

  it('is none for a dataset without one, which opens as before', async () => {
    await openDataset(dataset(TWO));
    expect(store.get().dataset?.table).toEqual({ state: 'none', top: false });
    expect(store.get().dataset?.current).toBe('p1_0001');
  });

  it('says what went wrong with no toast and nothing from the table in the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k));
    const bad = new Uint8Array([...new TextEncoder().encode(`study,note\np1_0001,${MARKER} `), 0xfe, 0xf0, 0x0a]);
    await openDataset(withTable(TWO, bad).files);
    expect(store.get().dataset?.table).toEqual({ state: 'error', name: 'cases.csv', error: 'encoding' });
    expect(toasts()).toEqual([]);
    const said = spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(' ')));
    expect(said.some((line) => line.includes(MARKER) || line.includes('cases.csv'))).toBe(false);
    for (const spy of spies) spy.mockRestore();
  });

  it('says it could not be read when reading fails, and names the line of an unclosed quote', async () => {
    const { files } = withTable(TWO);
    files[files.length - 1].read = async () => {
      throw new Error('gone');
    };
    await openDataset(files);
    expect(store.get().dataset?.table).toEqual({ state: 'error', name: 'cases.csv', error: 'read' });
    expect(toasts()).toEqual([]);
    store.set({ dataset: null });
    await openDataset(withTable(TWO, 'study,report\np1_0001,"open\n').files);
    expect(store.get().dataset?.table).toEqual({ state: 'error', name: 'cases.csv', error: 'quote', line: 2 });
  });

  it('is let go of when the dataset or the image closes, and is never remembered for a reload', async () => {
    await openDataset(withTable(TWO).files);
    expect([...memory.values()].some((v) => v.includes(MARKER) || v.includes('PDAC'))).toBe(false);
    session.closeDataset();
    expect(store.get().dataset).toBeNull();
    await openDataset(withTable(TWO).files);
    session.closeImage(true);
    expect(store.get().dataset).toBeNull();
    expect([...memory.values()].some((v) => v.includes(MARKER))).toBe(false);
  });
});

describe('a case tied to its image', () => {
  it('shows nothing of the case before, and flags no case, when the next case fails to open', async () => {
    const files = withTable(TWO).files;
    const broken = files.find((f) => f.path === 'task/labelsTr/p1_0002.nii')!;
    broken.read = async () => {
      throw new Error('gone');
    };
    const out = folder();
    await openDataset(files, out);
    expect(await details()).toMatchObject({ status: { label: 'PDAC' } });
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().busy).toBeNull());
    await settle();
    expect(store.get().dataset?.current).toBeNull();
    expect(store.get().dataset?.opening).toBe(false);
    expect(await details()).toBeNull();
    await session.toggleFlag();
    expect(store.get().dataset?.flags).toEqual({});
    expect(out.data.has('w-annotator-progress.json')).toBe(false);
  });

  it('shows nothing and flags nothing while a case is opening', async () => {
    const files = withTable(TWO).files;
    const next = files.find((f) => f.path === 'task/imagesTr/p1_0002_0000.nii')!;
    let release: (() => void) | null = null;
    const read = next.read;
    next.read = () => new Promise((done) => (release = () => void read().then(done)));
    const out = folder();
    await openDataset(files, out);
    session.stepCase(1);
    await vi.waitFor(() => expect(release).not.toBeNull());
    expect(store.get().dataset?.opening).toBe(true);
    expect(await details()).toBeNull();
    await session.toggleFlag();
    expect(store.get().dataset?.flags).toEqual({});
    release!();
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    expect(store.get().dataset?.opening).toBe(false);
    expect(await details()).toMatchObject({ status: { label: 'non-PDAC' } });
  });
  it('ends on the case opened last when a second case is opened before the first is in', async () => {
    const files = withTable([...TWO, { id: 'p2_0001' }]).files;
    // The label of p1_0002 is slow to read (a big file, a slow disk).
    const slow = files.find((f) => f.path === 'task/labelsTr/p1_0002.nii')!;
    let release: (() => void) | null = null;
    const read = slow.read;
    slow.read = () => new Promise((done) => (release = () => void read().then(done)));
    await openDataset(files, folder());
    void session.openCase('p1_0002');
    await vi.waitFor(() => expect(release).not.toBeNull());
    void session.openCase('p2_0001');
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    expect(store.get().dataset?.opening).toBe(false);
    expect(store.get().busy).toBeNull();
    release!();
    await settle();
    expect(store.get().image?.name).toBe('p2_0001_0000.nii');
    expect(store.get().dataset?.current).toBe('p2_0001');
    expect(store.get().dataset?.opening).toBe(false);
    // p2_0001 has no label and no row: the mask of p1_0002 is not put on it, nor its row beside it.
    expect(values()).toEqual({});
    expect(await details()).toMatchObject({ state: 'missing' });
  });
});

describe('flags for discussion', () => {
  it('writes the progress file at once, and unflagging takes the entry out', async () => {
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    await session.toggleFlag();
    expect(store.get().dataset?.flags.p1_0001.at).toEqual(expect.any(String));
    expect(progressIn(out).flags).toEqual({ p1_0001: { at: store.get().dataset!.flags.p1_0001.at } });
    expect(progressIn(out).cases).toEqual({});
    await session.toggleFlag();
    expect(store.get().dataset?.flags).toEqual({});
    expect('flags' in progressIn(out)).toBe(false);
  });

  it('writes a note at once, cleaned, and nothing for an unchanged note', async () => {
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    await session.toggleFlag();
    const at = store.get().dataset!.flags.p1_0001.at;
    const writes = counted(out);
    session.setFlagNote('  Duct or vessel\nat the tail? ');
    await settle();
    expect(progressIn(out).flags).toEqual({ p1_0001: { at, note: 'Duct or vessel at the tail?' } });
    expect(writes).toHaveLength(1);
    session.setFlagNote('Duct or vessel at the tail?');
    await settle();
    expect(writes).toHaveLength(1);
  });

  it('keeps a note for the case it was written for, not the one on screen', async () => {
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    await session.toggleFlag();
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    session.setFlagNote('written on the first case', 'p1_0001');
    await settle();
    expect(progressIn(out).flags).toEqual({ p1_0001: { at: expect.any(String), note: 'written on the first case' } });
    // Without a flag there is no note to keep.
    session.setFlagNote('nothing to keep');
    await settle();
    expect(Object.keys(progressIn(out).flags as object)).toEqual(['p1_0001']);
  });

  it('brings a note back when the same case is flagged again in the same dataset', async () => {
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    await session.toggleFlag();
    session.setFlagNote(`tail ${NOTE_MARKER}`);
    await session.toggleFlag();
    expect('flags' in progressIn(out)).toBe(false);
    await session.toggleFlag();
    expect(progressIn(out).flags).toEqual({ p1_0001: { at: expect.any(String), note: `tail ${NOTE_MARKER}` } });
    // A note taken off is kept in memory only.
    expect([...memory.values()].some((v) => v.includes(NOTE_MARKER))).toBe(false);
  });

  it('stays through Done, Skip, a sequence type and a change of segment names', async () => {
    const out = folder();
    await openDataset(withTable([...TWO, { id: 'p2_0001', label: label(PANTHER) }]).files, out);
    await session.toggleFlag();
    session.setFlagNote('first');
    await session.finishCase();
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    await session.toggleFlag();
    await session.skipCase(true);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    await settle();
    session.setSequence('T2');
    session.setSegmentNames('pancreas');
    await settle();
    const p = progressIn(out);
    expect(p.cases.p1_0001.status).toBe('done');
    expect(p.cases.p1_0002.status).toBe('skipped');
    expect(p.labels).toBe('pancreas');
    expect(p.flags).toEqual({ p1_0001: { at: expect.any(String), note: 'first' }, p1_0002: { at: expect.any(String) } });
    expect(Object.keys(p)).toEqual(['version', 'dataset', 'labels', 'flags', 'cases']);
  });

  it('leaves a flagged case with no status to do for Done and next', async () => {
    const out = folder();
    const three = [...TWO, { id: 'p2_0001', label: label(PANTHER) }];
    await openDataset(withTable(three).files, out);
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    await session.toggleFlag();
    session.stepCase(-1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0001'));
    await settle();
    await session.finishCase();
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
  });

  it('keeps the case done in the file when it is flagged while Done is writing', async () => {
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    const write = out.write;
    let release: (() => void) | null = null;
    out.write = async (name, bytes) => {
      // The first write of the progress file, Done's, waits until the flag is set.
      if (name === 'w-annotator-progress.json' && !release) await new Promise<void>((done) => (release = done));
      await write(name, bytes);
    };
    const done = session.finishCase();
    await vi.waitFor(() => expect(release).not.toBeNull());
    expect(store.get().dataset?.current).toBe('p1_0001');
    const flagged = session.toggleFlag();
    await settle();
    release!();
    await Promise.all([done, flagged]);
    await settle();
    const p = progressIn(out);
    expect(p.cases.p1_0001?.status).toBe('done');
    expect(Object.keys(p.flags as object)).toEqual(['p1_0001']);
  });

  it('keeps the flags in memory and says so when the file cannot be written', async () => {
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    out.write = async () => {
      throw new Error('read only');
    };
    await session.toggleFlag();
    await settle();
    expect(store.get().dataset?.flags.p1_0001).toBeTruthy();
    expect(toasts()).toContain("Couldn't write to out. Check that the folder is writable.");
  });
});

describe('flags and the Save to folder', () => {
  it('asks for a Save to folder with Only look; Cancel leaves the case unflagged', async () => {
    await openDataset(withTable(TWO).files);
    picker.next = null;
    await session.toggleFlag();
    expect(store.get().dataset?.flags).toEqual({});
    const out = folder();
    picker.next = out;
    await session.toggleFlag();
    expect(store.get().dataset?.output).toBe('out');
    expect(Object.keys(progressIn(out).flags as object)).toEqual(['p1_0001']);
  });

  it('flags the case when the folder picked already has it flagged', async () => {
    await openDataset(withTable(TWO).files);
    const out = folder({ 'w-annotator-progress.json': JSON.stringify({ version: 1, dataset: 'task', flags: { p1_0001: { at: AT_EARLIER, note: 'kept' } }, cases: {} }) });
    picker.next = out;
    await session.toggleFlag();
    expect(store.get().dataset?.flags).toEqual({ p1_0001: { at: AT_EARLIER, note: 'kept' } });
  });

  it('does not flag in a browser that cannot save into a folder, and says so', async () => {
    await openDataset(withTable(TWO).files);
    picker.canPick = false;
    await session.toggleFlag();
    expect(store.get().dataset?.flags).toEqual({});
    expect(toasts()).toContain("This browser can't save into a folder. Use the desktop app, or Edge or Chrome.");
  });

  it('takes the flags of a folder picked, names them, and replaces them with another folder’s', async () => {
    const earlier = folder({
      'w-annotator-progress.json': JSON.stringify({ version: 1, dataset: 'task', flags: { p1_0002: { at: AT_EARLIER, note: 'look' } }, cases: { p1_0001: { status: 'done', at: AT_EARLIER } } }),
    });
    await openDataset(withTable(TWO).files, earlier);
    expect(store.get().dataset?.flags).toEqual({ p1_0002: { at: AT_EARLIER, note: 'look' } });
    expect(toasts()).toContain('out already has 1 done, 0 skipped and 1 flagged. They keep their status.');
    const other = folder({ 'w-annotator-progress.json': JSON.stringify({ version: 1, dataset: 'task', flags: { p1_0001: { at: AT_EARLIER } }, cases: {} }) });
    other.name = 'other';
    picker.next = other;
    await session.chooseOutputFolder();
    expect(store.get().dataset?.flags).toEqual({ p1_0001: { at: AT_EARLIER } });
    expect(toasts()).toContain('other already has 0 done, 0 skipped and 1 flagged. They keep their status.');
    picker.next = folder();
    await session.chooseOutputFolder();
    expect(store.get().dataset?.flags).toEqual({});
  });

  it('keeps the words of the toast as they were with nothing flagged', async () => {
    await openDataset(withTable(TWO).files, folder({ 'w-annotator-progress.json': JSON.stringify({ version: 1, dataset: 'task', cases: { p1_0001: { status: 'skipped', at: AT_EARLIER } } }) }));
    expect(toasts()).toContain('out already has 0 done and 1 skipped. They keep their status.');
  });

  it('comes back from the Save to folder after a reload', async () => {
    const out = folder({ 'w-annotator-progress.json': JSON.stringify({ version: 1, dataset: 'task', flags: { p1_0002: { at: AT_EARLIER } }, cases: {} }) });
    await session.openDataset(withTable(TWO).files, { output: out, case: 'p1_0002', start: 'own' });
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    expect(store.get().dataset?.flags).toEqual({ p1_0002: { at: AT_EARLIER } });
  });
  it('gives the case on screen the names of a folder picked to flag it, as Choose folder does', async () => {
    await openDataset(dataset([{ id: 'p1_0001', label: label(PANTHER) }]));
    expect(rows()).toEqual(['1 Segment 1', '2 Segment 2']);
    const out = folder({ 'w-annotator-progress.json': PRESET });
    picker.next = out;
    await session.toggleFlag();
    await settle();
    expect(store.get().dataset?.labels).toBe('pancreas');
    expect(rows()).toEqual(PANCREAS_ROWS);
    expect(values()).toEqual({ 1: 2, 3: 5 });
    expect(Object.keys(store.get().dataset!.flags)).toEqual(['p1_0001']);
    expect(Object.keys(progressIn(out).flags as object)).toEqual(['p1_0001']);
  });

  it('does not carry a note taken off in one Save to folder into another', async () => {
    const a = folder();
    await openDataset(withTable(TWO).files, a);
    await session.toggleFlag();
    session.setFlagNote(`written for folder A ${NOTE_MARKER}`);
    await session.toggleFlag();
    const b = folder();
    b.name = 'b';
    picker.next = b;
    await session.chooseOutputFolder();
    await session.toggleFlag();
    await settle();
    expect(progressIn(b).flags).toEqual({ p1_0001: { at: expect.any(String) } });
    expect(store.get().dataset?.flags.p1_0001.note).toBeUndefined();
  });
});

const AT_EARLIER = '2026-12-01T08:00:00.000Z';

describe('Zip for email with flags', () => {
  it('sends the flags and notes in the progress file, and never the case table', async () => {
    const { unzipSync } = await import('fflate');
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    await session.toggleFlag();
    session.setFlagNote(`tail ${NOTE_MARKER}`);
    await settle();
    await session.zipOutput();
    await vi.waitFor(() => expect(picker.saved).not.toBeNull());
    const entries = unzipSync(picker.saved!.bytes);
    const names = Object.keys(entries);
    expect(names.some((n) => /cases\.csv$/i.test(n))).toBe(false);
    const progress = JSON.parse(new TextDecoder().decode(entries[names.find((n) => n.endsWith('w-annotator-progress.json'))!]));
    expect(progress.flags).toEqual({ p1_0001: { at: expect.any(String), note: `tail ${NOTE_MARKER}` } });
    for (const bytes of Object.values(entries)) {
      const text = new TextDecoder().decode(bytes);
      expect(text.includes(MARKER) || text.includes('PDAC') || text.includes('Line one')).toBe(false);
    }
  });

  it('waits for a note or flag still being written, so the zip holds it', async () => {
    const { unzipSync } = await import('fflate');
    const out = folder();
    await openDataset(withTable(TWO).files, out);
    // A slow disk: each write takes a moment.
    const write = out.write;
    out.write = async (name, bytes) => {
      await new Promise((r) => setTimeout(r, 30));
      await write(name, bytes);
    };
    await session.toggleFlag();
    // Leaving the note by a click on Zip for email keeps the note, then zips.
    session.setFlagNote(`tail ${NOTE_MARKER}`);
    await session.zipOutput();
    await vi.waitFor(() => expect(picker.saved).not.toBeNull());
    const entries = unzipSync(picker.saved!.bytes);
    const progress = JSON.parse(new TextDecoder().decode(entries[Object.keys(entries).find((n) => n.endsWith('w-annotator-progress.json'))!]));
    expect(progress.flags).toEqual({ p1_0001: { at: expect.any(String), note: `tail ${NOTE_MARKER}` } });
  });
});
