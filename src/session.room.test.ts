import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeVolume } from './io';
import type { VolumeData } from './io/types';
import { FrameKind, type FrameHeader, type Meta } from './collab/protocol';
import type { RoomEvents, SendOptions, TextMessage } from './collab/client';
import { decodePatch, encodePatch, type Patch } from './mask/patch';

/*
 * The session in a room, with the room server stood in for: a client that records what the
 * session sends and lets the test say what the room server and the others send. The viewer
 * (Cornerstone needs WebGL) is stood in for too. Volumes are tiny synthetic ones built here.
 */

// The viewer tells the session which slices a tool wrote; the tests write the mask and say so themselves.
const viewer = vi.hoisted(() => ({ edited: null as ((slices: number[]) => void) | null }));
vi.mock('./viewer/engine', () =>
  new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === 'then') return undefined;
        // No views on screen, so a guest asks the host for no slices.
        if (key === 'ORTHO_IDS') return [];
        if (key === 'onMaskEdited') {
          return (fn: (slices: number[]) => void) => {
            viewer.edited = fn;
            return () => undefined;
          };
        }
        return () => undefined;
      },
      has: () => true,
    },
  ),
);

interface Sent {
  kind: FrameKind;
  meta: Meta;
  body?: Uint8Array;
  opts: SendOptions;
}

const relay = vi.hoisted(() => ({ clients: [] as { events: RoomEvents; sent: Sent[]; texts: unknown[] }[] }));

vi.mock('./collab/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('./collab/client')>();
  class FakeClient {
    open = true;
    sent: Sent[] = [];
    epoch = 1;
    constructor(
      readonly server: string,
      readonly room: string,
      _seed: Uint8Array,
      _mode: unknown,
      _key: Uint8Array | null,
      readonly events: RoomEvents,
    ) {
      relay.clients.push(this);
    }
    /** Text messages sent to the room server, kept so a test can look through them. */
    texts: unknown[] = [];
    connect(): void {}
    setKey(): void {}
    send(msg: unknown): void {
      this.texts.push(msg);
    }
    request(msg: unknown): Promise<TextMessage> {
      this.texts.push(msg);
      return Promise.resolve({ t: 'error', code: 'offline' });
    }
    sendFrame(kind: FrameKind, meta: Meta, body?: Uint8Array, opts: SendOptions = {}): boolean {
      this.sent.push({ kind, meta, body, opts });
      return true;
    }
    close(): void {
      this.open = false;
    }
    leaveAsMisfit(): void {}
    reconnectNow(): void {}
  }
  return { ...real, RoomClient: FakeClient };
});

vi.mock('./platform', async (importOriginal) => {
  const real = await importOriginal<typeof import('./platform')>();
  return { ...real, relayServer: () => 'ws://relay.test' };
});

globalThis.requestAnimationFrame ??= ((fn: FrameRequestCallback) => setTimeout(() => fn(0), 0) as unknown as number) as typeof requestAnimationFrame;

const storage = () => {
  const memory = new Map<string, string>();
  return {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  };
};
Object.assign(globalThis, { sessionStorage: storage(), localStorage: storage() });

type Session = typeof import('./session');
let session: Session;

beforeEach(async () => {
  vi.resetModules();
  relay.clients = [];
  session = await import('./session');
});

afterEach(() => {
  vi.useRealTimers();
});

const N = 64;
const HOST = 11;
const GUEST = 22;
const VIEWER = 33;

function scan(): Uint8Array {
  const vol: VolumeData = { name: 'v', dims: [N, N, N], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], data: new Int16Array(N * N * N).fill(40) };
  return writeVolume(vol, 'nii');
}

const member = (id: number, role: 'host' | 'editor' | 'viewer') => ({ id, key: `key${id}`, xkey: null, role, online: true });

function welcome(self: number, role: 'host' | 'editor' | 'viewer', type: 'shared' | 'host-view') {
  return {
    t: 'welcome' as const,
    self: { id: self, role },
    room: { id: 'room', type, state: 'active' as const, proto: 2, epoch: 1, head: 0, logFloor: 0, session: 's1' },
    roster: [member(HOST, 'host'), member(GUEST, 'editor'), member(VIEWER, 'viewer')],
  };
}

const header = (kind: FrameKind, from: number, seq = 0): FrameHeader => ({ version: 2, kind, flags: 0, from, to: 0, seq, epoch: 1 });

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

/** Opens a scan here and starts a room of `type` as its host. */
async function hostRoom(type: 'shared' | 'host-view') {
  await session.openFiles([{ name: 'scan.nii', bytes: scan() }], 'image');
  await settle();
  const started = session.startRoom('Ann', type);
  const client = relay.clients[0];
  client.events.onWelcome(welcome(HOST, 'host', type), true);
  await started;
  client.sent = [];
  return client;
}

/** Joins a view-through-host room as an editor guest, and is shown the host's room. */
async function guestRoom() {
  await session.openFiles([{ name: 'scan.nii', bytes: scan() }], 'image');
  await settle();
  const started = session.startRoom('Bo', 'host-view');
  const client = relay.clients[0];
  client.events.onWelcome(welcome(GUEST, 'editor', 'host-view'), true);
  await started;
  client.events.onFrame(header(FrameKind.Slice, HOST), { t: 'room', dims: [N, N, N], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], segments: [], head: 0 }, new Uint8Array(0));
  await settle();
  expect(session.isGuestView()).toBe(true);
  client.sent = [];
  return client;
}

describe('a sync request', () => {
  it('is answered with the number it was asked under', async () => {
    const client = await hostRoom('shared');
    client.events.onFrame(header(FrameKind.SyncRequest, VIEWER), { rid: 7, fp: 'another image' }, new Uint8Array(0));
    await settle();
    expect(client.sent).toEqual([expect.objectContaining({ kind: FrameKind.SyncSlab, meta: { rid: 7, t: 'different' }, opts: { to: VIEWER } })]);
  });

  it('is not answered when its number is not one the app makes, so nobody can make the answer too large to send', async () => {
    const client = await hostRoom('shared');
    for (const rid of ['x'.repeat(100_000), { big: 'x'.repeat(1000) }, 1.5, -1, Number.MAX_SAFE_INTEGER + 2, undefined]) {
      client.events.onFrame(header(FrameKind.SyncRequest, VIEWER), { rid, fp: 'another image' } as Meta, new Uint8Array(0));
    }
    await settle();
    expect(client.sent.filter((f) => f.kind === FrameKind.SyncSlab || f.kind === FrameKind.ImageSlab)).toEqual([]);
  });
});

describe("the host of a view-through-host room passing on a guest's edit", () => {
  /** Every other voxel of the first `n`: one run per voxel, about 9 bytes each on the wire. */
  function sparsePatch(n: number): Patch {
    const runs = n / 2;
    const starts = Uint32Array.from({ length: runs }, (_, i) => i * 2);
    return { starts, lengths: new Uint32Array(runs).fill(1), before: new Uint8Array(0), after: new Uint8Array(runs).fill(1) };
  }

  it('sends it on in parts no larger than its own edits, and marks only the last as the guest’s', async () => {
    const client = await hostRoom('host-view');
    const patch = sparsePatch(N * N * N);
    const body = encodePatch(patch);
    expect(body.length).toBeGreaterThan(1 << 20);
    client.events.onFrame(header(FrameKind.Patch, GUEST, 5), {}, body);
    const parts = client.sent.filter((f) => f.kind === FrameKind.Patch);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.body!.length).toBeLessThanOrEqual(1 << 20);
    expect(parts.map((p) => p.meta.o ?? null)).toEqual([...parts.slice(1).map(() => null), [GUEST, 5]]);
    // Applied in order, the parts are the guest's edit.
    const voxels = parts.flatMap((p) => Array.from(decodePatch(p.body!).starts));
    expect(voxels).toEqual(Array.from(patch.starts));
    const d = session.getMask()!.data as Uint8Array;
    expect(d[0]).toBe(1);
    expect(d[N * N * N - 2]).toBe(1);
    expect(d[1]).toBe(0);
  });

  it('sends a small edit on in one frame, marked as the guest’s', async () => {
    const client = await hostRoom('host-view');
    client.events.onFrame(header(FrameKind.Patch, GUEST, 5), {}, encodePatch(sparsePatch(8)));
    const parts = client.sent.filter((f) => f.kind === FrameKind.Patch);
    expect(parts).toHaveLength(1);
    expect(parts[0].meta.o).toEqual([GUEST, 5]);
  });
});

describe('a guest of a view-through-host room whose edit the room server refused', () => {
  it('sends it again after a pause when the host’s connection was busy', async () => {
    const client = await guestRoom();
    session.addSegment();
    const first = client.sent.filter((f) => f.kind === FrameKind.SegOp);
    expect(first).toHaveLength(1);
    vi.useFakeTimers();
    client.sent = [];
    client.events.onText({ t: 'error', code: 'busy', kind: FrameKind.SegOp, cid: first[0].opts.seq, to: HOST });
    vi.advanceTimersByTime(1000);
    const again = client.sent.filter((f) => f.kind === FrameKind.SegOp);
    expect(again).toHaveLength(1);
    const { c: _c, ...op } = again[0].meta;
    const { c: _c0, ...was } = first[0].meta;
    expect(op).toEqual(was);
  });
});

describe('a guest of a view-through-host room with a refused edit and later ones that got through', () => {
  /** Paints voxels `from` to `to` (not included) with `value`, as a tool would, and returns the frame it went out in. */
  async function paint(client: { sent: Sent[] }, from: number, to: number, value: number): Promise<Sent> {
    client.sent = [];
    (session.getMask()!.data as Uint8Array).fill(value, from, to);
    viewer.edited!([Math.floor(from / (N * N))]);
    await settle();
    const frames = client.sent.filter((f) => f.kind === FrameKind.Patch);
    expect(frames).toHaveLength(1);
    return frames[0];
  }

  it('sends again the refused edit, and of a later one only the part over it, so what others painted since stays', async () => {
    const client = await guestRoom();
    // Only the mouse is followed through the window; no mouse is used here.
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    session.attachEditTracking();
    vi.unstubAllGlobals();
    const x = await paint(client, 0, 10, 1);
    await paint(client, 5, 15, 2);
    await paint(client, 20, 25, 3);
    vi.useFakeTimers();
    client.sent = [];
    client.events.onText({ t: 'error', code: 'busy', kind: FrameKind.Patch, cid: x.opts.seq, to: HOST });
    vi.advanceTimersByTime(1000);
    const again = client.sent.filter((f) => f.kind === FrameKind.Patch).map((f) => decodePatch(f.body!));
    expect(again.map((p) => [Array.from(p.starts), Array.from(p.lengths), Array.from(p.after)])).toEqual([
      [[0], [10], new Array(10).fill(1)],
      // Voxels 10 to 14 of the second edit reached the host already, and may have been painted over since.
      [[5], [5], new Array(5).fill(2)],
    ]);
  });
});

describe('a dataset case opened by the host of a room', () => {
  const S = 8;
  const at = (x: number, y: number, z: number) => x + S * (y + S * z);
  const small = (data: VolumeData['data'], labels?: Record<number, string>): VolumeData => ({ name: 'v', dims: [S, S, S], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], data, labels });
  /** A PANTHER-like label: PDAC (1) at two voxels, Pancreas (2) at five. */
  function panther(): Uint8Array {
    const d = new Uint8Array(S * S * S);
    for (const i of [at(1, 1, 1), at(1, 2, 1)]) d[i] = 1;
    for (const i of [at(3, 3, 3), at(3, 4, 3), at(4, 3, 3), at(4, 4, 3), at(4, 4, 4)]) d[i] = 2;
    return writeVolume(small(d), 'nii');
  }
  const file = (path: string, bytes: Uint8Array) => ({ path, onDisk: false, read: async () => bytes });

  it.each(['shared', 'host-view'] as const)('in a %s room keeps Pancreas: the move to Parenchyma never runs in a room', async (type) => {
    const store = await import('./state/store');
    const ct = () => writeVolume(small(new Int16Array(S * S * S).fill(40)), 'nii');
    const files = [file('task/imagesTr/p1_0001_0000.nii', ct()), file('task/imagesTr/p2_0001_0000.nii', ct()), file('task/labelsTr/p2_0001.nii', panther())];
    await session.openDataset(files, { output: null, case: 'p1_0001', start: 'own', labels: 'pancreas' });
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0001'));
    await settle();
    const started = session.startRoom('Ann', type);
    relay.clients[0].events.onWelcome(welcome(HOST, 'host', type), true);
    await started;
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p2_0001'));
    await settle();
    const count: Record<number, number> = {};
    for (const v of session.getMask()!.data as Uint8Array) if (v) count[v] = (count[v] ?? 0) + 1;
    expect(count).toEqual({ 1: 2, 2: 5 });
    expect(store.get().toasts.some((t) => t.text.startsWith('Moved Pancreas'))).toBe(false);
  });
});

describe('a host of a room with a dataset, its case table and a flagged case', () => {
  /*
   * Made-up table and note, each with a marker word: none of it may be in anything the room is sent.
   * Pictures of slices for view-through-host guests are built from voxels, so the panel is never in them.
   */
  const TABLE_MARKER = 'ZQXTABLE';
  const NOTE_MARKER = 'ZQXNOTE';
  const S = 8;
  const ct = () => writeVolume({ name: 'v', dims: [S, S, S], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], data: new Int16Array(S * S * S).fill(40) }, 'nii');
  const file = (path: string, bytes: Uint8Array) => ({ path, onDisk: false, read: async () => bytes });
  const csv = [
    'file,study,patient,label,level,scanner,report',
    `p1_0001_0000.nii,p1_0001,p1,PDAC,pathology,${TABLE_MARKER} A,"${TABLE_MARKER} report`,
    'line two"',
    `p1_0002_0000.nii,p1_0002,p1,non-PDAC,radiology,${TABLE_MARKER} B,`,
    '',
  ].join('\n');
  function outFolder() {
    const data = new Map<string, Uint8Array>();
    return { name: 'out', files: [] as string[], data, read: async (name: string) => data.get(name) ?? null, write: async (name: string, bytes: Uint8Array) => void data.set(name, bytes) };
  }
  /** Everything sent to the room, as text: frame metadata, frame bodies byte for byte, and text messages. */
  const everything = (c: (typeof relay.clients)[number]) =>
    [...c.sent.flatMap((f) => [JSON.stringify(f.meta), f.body ? new TextDecoder('latin1').decode(f.body) : '']), ...c.texts.map((m) => JSON.stringify(m))].join('\n');

  it.each(['shared', 'host-view'] as const)('in a %s room sends nothing of the table or the note', async (type) => {
    const store = await import('./state/store');
    const out = outFolder();
    const files = [file('task/imagesTr/p1_0001_0000.nii', ct()), file('task/imagesTr/p1_0002_0000.nii', ct()), file('task/cases.csv', new TextEncoder().encode(csv))];
    await session.openDataset(files, { output: out, case: 'p1_0001', start: 'own' });
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0001'));
    await settle();
    expect(store.get().dataset?.table).toMatchObject({ state: 'ok' });
    await session.toggleFlag();
    session.setFlagNote(`tail ${NOTE_MARKER}`);
    await settle();
    expect(new TextDecoder().decode(out.data.get('w-annotator-progress.json'))).toContain(NOTE_MARKER);

    const started = session.startRoom('Ann', type);
    const client = relay.clients[0];
    client.events.onWelcome(welcome(HOST, 'host', type), true);
    await started;
    await settle();
    const ask = async () => {
      client.events.onFrame(header(FrameKind.SyncRequest, VIEWER), { rid: 3, fp: 'another image' }, new Uint8Array(0));
      if (type === 'host-view') {
        client.events.onFrame(header(FrameKind.SliceRequest, GUEST), { t: 'describe', q: 1 }, new Uint8Array(0));
        for (const axis of [0, 1, 2]) client.events.onFrame(header(FrameKind.SliceRequest, GUEST), { axis, index: 3, q: 2 }, new Uint8Array(0));
      }
      await settle();
    };
    await ask();
    session.stepCase(1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0002'));
    await settle();
    await session.toggleFlag();
    session.setFlagNote(`second ${NOTE_MARKER}`);
    await settle();
    await ask();
    session.stepCase(-1);
    await vi.waitFor(() => expect(store.get().dataset?.current).toBe('p1_0001'));
    await settle();
    await ask();

    expect(store.get().dataset?.flags.p1_0002.note).toBe(`second ${NOTE_MARKER}`);
    if (type === 'host-view') expect(client.sent.filter((f) => f.kind === FrameKind.Slice && f.meta.t === 'slice').length).toBeGreaterThan(0);
    const sent = everything(client);
    expect(sent.length).toBeGreaterThan(0);
    for (const word of [TABLE_MARKER, NOTE_MARKER, 'PDAC', 'pathology', 'cases.csv']) expect(sent, word).not.toContain(word);
  });
});
