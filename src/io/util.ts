import { AsyncGunzip, Decompress, Gunzip, Inflate, gzip as gzipOffThread, type DeflateOptions } from 'fflate';
import { leafName } from './names';
import type { InputFile, ScalarArray } from './types';

/** An error whose message is safe to show to the user as is. */
export class IoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IoError';
  }
}

/** Element types found in files. 64-bit integers are read into Float64Array. */
export type ScalarType =
  | 'uint8'
  | 'int8'
  | 'uint16'
  | 'int16'
  | 'uint32'
  | 'int32'
  | 'float32'
  | 'float64'
  | 'int64'
  | 'uint64';

export const BYTES: Record<ScalarType, number> = {
  uint8: 1,
  int8: 1,
  uint16: 2,
  int16: 2,
  uint32: 4,
  int32: 4,
  float32: 4,
  float64: 8,
  int64: 8,
  uint64: 8,
};

export const HOST_LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** Reverses the byte order of every `size`-byte element in place. `bytes` must be aligned to `size`. */
export function swapBytes(bytes: Uint8Array, size: number): void {
  if (size === 2) {
    const a = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      a[i] = ((v & 0xff) << 8) | (v >> 8);
    }
  } else if (size === 4) {
    const a = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2);
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      a[i] = (v << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24);
    }
  } else if (size === 8) {
    const a = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2);
    for (let i = 0; i + 1 < a.length; i += 2) {
      const lo = a[i];
      const hi = a[i + 1];
      a[i] = (hi << 24) | ((hi & 0xff00) << 8) | ((hi >>> 8) & 0xff00) | (hi >>> 24);
      a[i + 1] = (lo << 24) | ((lo & 0xff00) << 8) | ((lo >>> 8) & 0xff00) | (lo >>> 24);
    }
  }
}

/**
 * Interprets `bytes` as `count` elements of `type`. Zero-copy (a view on the
 * same buffer) when the byte order matches the host and the offset is aligned;
 * otherwise one copy.
 */
export function decodeScalars(bytes: Uint8Array, type: ScalarType, count: number, littleEndian: boolean): ScalarArray {
  const size = BYTES[type];
  const need = count * size;
  if (bytes.byteLength < need) {
    throw new IoError(
      `This file is incomplete or damaged: it should hold ${need} bytes of image data but has ${bytes.byteLength}.`,
    );
  }
  if (type === 'uint8') return bytes.subarray(0, count);
  if (type === 'int8') return new Int8Array(bytes.buffer, bytes.byteOffset, count);
  const swap = littleEndian !== HOST_LE;
  let src = bytes;
  if (swap || bytes.byteOffset % size !== 0) {
    src = bytes.slice(0, need);
    if (swap) swapBytes(src, size);
  }
  const { buffer, byteOffset } = src;
  switch (type) {
    case 'uint16':
      return new Uint16Array(buffer, byteOffset, count);
    case 'int16':
      return new Int16Array(buffer, byteOffset, count);
    case 'uint32':
      return new Uint32Array(buffer, byteOffset, count);
    case 'int32':
      return new Int32Array(buffer, byteOffset, count);
    case 'float32':
      return new Float32Array(buffer, byteOffset, count);
    case 'float64':
      return new Float64Array(buffer, byteOffset, count);
    case 'int64':
    case 'uint64': {
      const big =
        type === 'int64' ? new BigInt64Array(buffer, byteOffset, count) : new BigUint64Array(buffer, byteOffset, count);
      const out = new Float64Array(count);
      for (let i = 0; i < count; i++) out[i] = Number(big[i]);
      return out;
    }
  }
}

export type WritableType = Exclude<ScalarType, 'int64' | 'uint64'>;

export function typeOf(data: ScalarArray): WritableType {
  if (data instanceof Uint8Array) return 'uint8';
  if (data instanceof Int8Array) return 'int8';
  if (data instanceof Uint16Array) return 'uint16';
  if (data instanceof Int16Array) return 'int16';
  if (data instanceof Uint32Array) return 'uint32';
  if (data instanceof Int32Array) return 'int32';
  if (data instanceof Float32Array) return 'float32';
  return 'float64';
}

/** The voxel values as little-endian bytes. A view, not a copy, on little-endian hosts. */
export function littleEndianBytes(data: ScalarArray): Uint8Array {
  const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (HOST_LE || data.BYTES_PER_ELEMENT === 1) return view;
  const copy = view.slice();
  swapBytes(copy, data.BYTES_PER_ELEMENT);
  return copy;
}

const DAMAGED = 'This file could not be unpacked. It may be damaged or incomplete.';

export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * The most a file may unpack to. Generous: an image this size is already far more than the
 * viewer can show, and it keeps a small file from asking for gigabytes it does not hold.
 */
export const MAX_UNPACKED = 2 ** 31;

export const TOO_LARGE = 'This image is too large to open.';
/** Deflate never packs better than about 1032 to 1, so a gzip trailer claiming more is false. */
const BEST_RATIO = 1032;
/** Input is fed to the unpacker in steps this big, so one step unpacks to some 16 MB at most. */
const STEP = 16 << 10;

/** The unpacked size a gzip trailer states, if the data could really hold it and it is within `max`. */
function statedSize(bytes: Uint8Array, max: number): number | undefined {
  if (bytes.length < 18) return undefined;
  const size = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 4, 4).getUint32(0, true);
  return size > 0 && size <= max && size <= bytes.length * BEST_RATIO ? size : undefined;
}

/** fflate's code for a gzip header it cannot read: after a whole member, that is bytes that are not gzip. */
const BAD_GZIP_HEADER = 6;

/**
 * True when an unpacker's error only means that bytes which are not gzip follow the data: a
 * header it cannot read, after some data came out. gzip itself ignores such bytes with a warning.
 */
function trailingBytes(e: unknown, out: number): boolean {
  return out > 0 && badHeader(e);
}

/** True when an unpacker's error is a gzip header it cannot read. */
function badHeader(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === BAD_GZIP_HEADER;
}

/**
 * Feeds `bytes` to a streaming unpacker in steps, until all is in or `enough()` says to stop.
 * `out()` is how much has come out so far: data followed by bytes that are not gzip is kept.
 */
function feed(stream: Gunzip | Decompress | Inflate, bytes: Uint8Array, enough: () => boolean, out: () => number): void {
  try {
    for (let o = 0; o < bytes.length && !enough(); o += STEP) {
      stream.push(bytes.subarray(o, Math.min(bytes.length, o + STEP)), o + STEP >= bytes.length);
    }
  } catch (e) {
    if (e instanceof IoError) throw e;
    if (enough() || trailingBytes(e, out())) return;
    throw new IoError(DAMAGED);
  }
}

/** A buffer that grows as unpacked data comes in, up to `max` bytes. */
function grower(first: number, max: number) {
  let out = new Uint8Array(Math.min(max, first));
  let n = 0;
  return {
    size: () => n,
    add(chunk: Uint8Array) {
      if (n + chunk.length > out.length) {
        if (n + chunk.length > max) throw new IoError(TOO_LARGE);
        const grown = new Uint8Array(Math.min(max, Math.max(out.length * 2, n + chunk.length)));
        grown.set(out.subarray(0, n));
        out = grown;
      }
      out.set(chunk, n);
      n += chunk.length;
    },
    result: () => (n === out.length ? out : out.slice(0, n)),
    /** Lets go of what it holds, when its contents will not be used. */
    drop() {
      out = new Uint8Array(0);
      n = 0;
    },
  };
}

/**
 * Unpacks gzip data, every member of it. The size in the gzip trailer is only a hint, because a
 * file can state any size: the buffer grows as the data really unpacks, up to `max` bytes.
 */
export function gunzip(bytes: Uint8Array, max = MAX_UNPACKED): Uint8Array {
  const buf = grower(statedSize(bytes, max) ?? Math.max(1024, bytes.length * 4), max);
  feed(new Gunzip((chunk) => buf.add(chunk)), bytes, () => false, buf.size);
  return buf.result();
}

/** Unpacks raw deflate data, as in deflated DICOM. The buffer grows as the data really unpacks, up to `max` bytes. */
export function inflateRaw(bytes: Uint8Array, max = MAX_UNPACKED): Uint8Array {
  const buf = grower(Math.max(1024, bytes.length * 4), max);
  feed(new Inflate((chunk) => buf.add(chunk)), bytes, () => false, buf.size);
  return buf.result();
}

/**
 * Unpacks zlib, gzip or raw deflate data (gzip only, if `gzipOnly`) into a buffer of exactly
 * `size` bytes, and stops once it is full, however much more the data would give. Shorter
 * when the data ends early.
 */
export function inflateUpTo(bytes: Uint8Array, size: number, gzipOnly = false): Uint8Array {
  const out = new Uint8Array(size);
  let n = 0;
  const take = (chunk: Uint8Array) => {
    const m = Math.min(chunk.length, size - n);
    out.set(m === chunk.length ? chunk : chunk.subarray(0, m), n);
    n += m;
  };
  feed(gzipOnly ? new Gunzip(take) : new Decompress(take), bytes, () => n >= size, () => n);
  return n === size ? out : out.subarray(0, n);
}

/** Input is handed to the worker in copies this big; the worker takes ownership of each. */
const WORKER_STEP = 1 << 20;

/**
 * Like `gunzip`, in a worker, so that the window stays responsive while a large file unpacks.
 * A trailer that states a size the data cannot hold is not trusted: such data is unpacked
 * here, step by step, as `gunzip` does.
 */
export function gunzipAsync(bytes: Uint8Array, max = MAX_UNPACKED): Promise<Uint8Array> {
  const stated = statedSize(bytes, max);
  if (stated === undefined) {
    try {
      return Promise.resolve(gunzip(bytes, max));
    } catch (e) {
      return Promise.reject(e instanceof IoError ? e : new IoError(DAMAGED));
    }
  }
  return new Promise((resolve, reject) => {
    // The trailer states only the last member's size: the buffer grows if there are more.
    const buf = grower(stated, max);
    let settled = false;
    const stream = new AsyncGunzip((err, chunk, final) => {
      if (settled) return;
      if (err) {
        settled = true;
        // A header it cannot read may be bytes that are not gzip after the data. Under Node's
        // worker threads that error can arrive before the data sent ahead of it, so unpack it all
        // here: `gunzip` keeps the data and still reports a file that is not gzip at all.
        if (!badHeader(err)) reject(new IoError(DAMAGED));
        else {
          buf.drop();
          try {
            resolve(gunzip(bytes, max));
          } catch (e) {
            reject(e instanceof IoError ? e : new IoError(DAMAGED));
          }
        }
        return;
      }
      try {
        buf.add(chunk);
      } catch (e) {
        settled = true;
        stream.terminate();
        reject(e);
        return;
      }
      if (final) {
        settled = true;
        resolve(buf.result());
      }
    });
    // Copies, as the worker takes over each buffer it is given: the file stays as it was.
    for (let o = 0; o < bytes.length; o += WORKER_STEP) stream.push(bytes.slice(o, o + WORKER_STEP), o + WORKER_STEP >= bytes.length);
  });
}

/** Packs data as gzip in a worker. The same bytes as `gzipSync` with the same level and `mtime: 0`. */
export function gzipAsync(data: Uint8Array, level: DeflateOptions['level'] = 4): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    gzipOffThread(data, { level, mtime: 0 }, (err, out) => (err ? reject(err) : resolve(out))),
  );
}

export function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let s = '';
  for (let i = start; i < end; i += 8192) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(end, i + 8192)) as unknown as number[]);
  }
  return s;
}

export function asciiBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface Geometry {
  spacing: [number, number, number];
  origin: [number, number, number];
  direction: number[];
}

/**
 * Splits three voxel-step vectors (world displacement for one step along i, j
 * and k, laid out one after the other) into unit directions and spacings.
 * A zero or invalid step becomes spacing 1 along that axis' own world axis.
 */
export function geometryFromSteps(steps: ArrayLike<number>, origin: ArrayLike<number>): Geometry {
  const spacing: [number, number, number] = [1, 1, 1];
  const direction = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let a = 0; a < 3; a++) {
    const x = steps[a * 3];
    const y = steps[a * 3 + 1];
    const z = steps[a * 3 + 2];
    const norm = Math.sqrt(x * x + y * y + z * z);
    if (!(norm > 0) || !Number.isFinite(norm)) continue;
    spacing[a] = norm;
    // "+ 0" turns -0 into 0 so that geometry compares cleanly.
    direction[a * 3] = x / norm + 0;
    direction[a * 3 + 1] = y / norm + 0;
    direction[a * 3 + 2] = z / norm + 0;
  }
  return {
    spacing,
    origin: [finite(origin[0]) + 0, finite(origin[1]) + 0, finite(origin[2]) + 0],
    direction,
  };
}

function finite(v: number): number {
  return Number.isFinite(v) ? v : 0;
}

/** Checks dims are positive integers and the voxel count is sane; returns the count. */
export function voxelCount(dims: number[]): number {
  let n = 1;
  for (const d of dims) {
    if (!Number.isInteger(d) || d < 1) throw new IoError('This file has an invalid image size and cannot be read.');
    n *= d;
  }
  if (n > 2 ** 32) throw new IoError(TOO_LARGE);
  return n;
}

/** Frames a file may hold whatever its frame size: plenty for real multi-frame images and segmentations. */
const FRAMES_ANY_SIZE = 65_536;

/**
 * Rejects a frame count that the frame size cannot account for. Every frame costs some memory
 * of its own, so a file of tiny frames could otherwise grow into gigabytes as it is read. Real
 * files with more frames than the floor have large frames: one frame per pixel of a frame is allowed.
 */
export function checkFrames(frames: number, rows: number, cols: number): void {
  if (frames > Math.max(FRAMES_ANY_SIZE, rows * cols)) {
    throw new IoError('This DICOM file has too many frames to open. It may be damaged.');
  }
}

export function parseNumbers(text: string): number[] {
  const parts = text.trim().split(/[\s,]+/);
  const out: number[] = [];
  for (const p of parts) if (p !== '') out.push(Number(p));
  return out;
}

/** Finds the separate data file a header refers to among the files the user picked. */
export function findDataFile(files: InputFile[], header: InputFile, reference: string): InputFile {
  const wanted = leafName(reference.trim());
  const others = files.filter((f) => f !== header);
  const match = others.find((f) => leafName(f.name) === wanted) ?? (others.length === 1 ? others[0] : undefined);
  if (!match) {
    throw new IoError(
      `The data file "${reference.trim()}" that this header points to is missing. Select it together with the header.`,
    );
  }
  return match;
}
