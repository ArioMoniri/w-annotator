import { describe, expect, it } from 'vitest';
import { deflateSync, gzipSync, zlibSync } from 'fflate';
import { checkFrames, gunzip, gunzipAsync, gzipAsync, inflateRaw, inflateUpTo, IoError } from './util';

const data = Uint8Array.from({ length: 50_000 }, (_, i) => (i * 7) % 251);

/** Two gzip members back to back, as pgzip, mgzip or `gzip -c >>` write them. */
const twoMembers = () => concat(gzipSync(data.subarray(0, 40_000)), gzipSync(data.subarray(40_000)));

/** Gzip data followed by bytes that are not gzip, which gzip itself ignores with a warning. */
const padded = (bytes: Uint8Array, pad: Uint8Array) => concat(bytes, pad);
/** Padding that ends in the true size, so the trailer read from the end of the file is believed. */
const sizedPad = () => {
  const pad = new Uint8Array(8).fill(0x0a);
  new DataView(pad.buffer).setUint32(4, data.length, true);
  return pad;
};

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Gzip whose trailer states `size` as the unpacked length, whatever the data really is. */
function withTrailer(bytes: Uint8Array, size: number): Uint8Array {
  const out = bytes.slice();
  new DataView(out.buffer).setUint32(out.length - 4, size >>> 0, true);
  return out;
}

describe('gunzip', () => {
  it('unpacks gzip data', () => {
    expect(gunzip(gzipSync(data))).toEqual(data);
  });

  it('ignores a trailer that states too small a size', () => {
    expect(gunzip(withTrailer(gzipSync(data), 10))).toEqual(data);
  });

  it('ignores a trailer that states a huge size, and allocates only what the data needs', () => {
    const out = gunzip(withTrailer(gzipSync(data), 0xffffffff));
    expect(out).toEqual(data);
    expect(out.buffer.byteLength).toBe(data.length);
  });

  it('stops at the most it may unpack', () => {
    expect(() => gunzip(gzipSync(new Uint8Array(1 << 20)), 1000)).toThrow('This image is too large to open.');
  });

  it('unpacks every member of a file written as several', () => {
    expect(gunzip(twoMembers())).toEqual(data);
  });

  it('keeps the data when bytes that are not gzip follow it', () => {
    for (const n of [4, 8, 512]) expect(gunzip(padded(gzipSync(data), new Uint8Array(n).fill(0x0a)))).toEqual(data);
  });

  it('reports damaged data', () => {
    expect(() => gunzip(gzipSync(data).subarray(0, 200))).toThrow(IoError);
    expect(() => gunzip(Uint8Array.of(0x1f, 0x8b, 1, 2, 3))).toThrow(/could not be unpacked/);
  });
});

describe('inflateUpTo', () => {
  it('unpacks zlib, gzip and raw deflate data', () => {
    for (const packed of [zlibSync(data), gzipSync(data), deflateSync(data)]) expect(inflateUpTo(packed, data.length)).toEqual(data);
  });

  it('keeps only the bytes asked for, in a buffer of exactly that size', () => {
    // A few kilobytes that would unpack to 16 MB.
    const bomb = zlibSync(new Uint8Array(16 << 20), { level: 9 });
    const out = inflateUpTo(bomb, 12);
    expect(out.length).toBe(12);
    expect(out.buffer.byteLength).toBe(12);
    expect(inflateUpTo(gzipSync(data), 100)).toEqual(data.subarray(0, 100));
  });

  it('returns what there is when the data ends early', () => {
    expect(inflateUpTo(zlibSync(data), data.length + 10)).toEqual(data);
  });

  it('keeps the data when bytes that are not gzip follow it', () => {
    const gz = padded(gzipSync(data), new Uint8Array(512).fill(0x0a));
    expect(inflateUpTo(gz, data.length, true)).toEqual(data);
    expect(inflateUpTo(gz, 100, true)).toEqual(data.subarray(0, 100));
  });

  it('reports damaged data', () => {
    expect(() => inflateUpTo(zlibSync(data).subarray(0, 300), data.length)).toThrow(/could not be unpacked/);
  });
});

describe('inflateRaw', () => {
  it('unpacks raw deflate data', () => {
    expect(inflateRaw(deflateSync(data))).toEqual(data);
  });

  it('stops at the most it may unpack', () => {
    expect(() => inflateRaw(deflateSync(new Uint8Array(1 << 20)), 1000)).toThrow('This image is too large to open.');
  });

  it('reports damaged data', () => {
    expect(() => inflateRaw(deflateSync(data).subarray(0, 200))).toThrow(/could not be unpacked/);
  });
});

describe('gunzipAsync and gzipAsync', () => {
  it('unpack and pack off the main thread with the same result as the synchronous calls', async () => {
    expect(await gunzipAsync(gzipSync(data))).toEqual(data);
    expect(await gzipAsync(data)).toEqual(gzipSync(data, { level: 4, mtime: 0 }));
    expect(await gzipAsync(data, 1)).toEqual(gzipSync(data, { level: 1, mtime: 0 }));
  });

  it('leave the input untouched', async () => {
    const copy = data.slice();
    await gzipAsync(copy);
    expect(copy).toEqual(data);
  });

  it('do not trust a trailer that states a size the data cannot hold', async () => {
    expect(await gunzipAsync(withTrailer(gzipSync(data), 0xffffffff))).toEqual(data);
    await expect(gunzipAsync(gzipSync(new Uint8Array(1 << 20)), 1000)).rejects.toThrow('This image is too large to open.');
  });

  it('stop at the most they may unpack when the trailer states a small last member', async () => {
    const gz = concat(gzipSync(new Uint8Array(1 << 20)), gzipSync(data.subarray(0, 10)));
    await expect(gunzipAsync(gz, 100_000)).rejects.toThrow('This image is too large to open.');
  });

  it('unpack every member of a file written as several, as gunzip does', async () => {
    const gz = twoMembers();
    expect(await gunzipAsync(gz)).toEqual(gunzip(gz));
    expect(await gunzipAsync(gz)).toEqual(data);
  });

  it('keep the data when bytes that are not gzip follow it', async () => {
    expect(await gunzipAsync(padded(gzipSync(data), sizedPad()))).toEqual(data);
    expect(await gunzipAsync(padded(gzipSync(data), new Uint8Array(512).fill(0x0a)))).toEqual(data);
  });

  it('report damaged data', async () => {
    await expect(gunzipAsync(gzipSync(data).subarray(0, 200))).rejects.toThrow(/could not be unpacked/);
  });
});

describe('checkFrames', () => {
  it('accepts large real multi-frame files and multi-segment segmentations', () => {
    expect(() => checkFrames(1, 1, 1)).not.toThrow();
    expect(() => checkFrames(65_536, 1, 1)).not.toThrow();
    // 300 segments on 400 slices of 512 x 512.
    expect(() => checkFrames(120_000, 512, 512)).not.toThrow();
  });

  it('rejects more frames than the frame size can account for', () => {
    expect(() => checkFrames(65_537, 1, 1)).toThrow('This DICOM file has too many frames to open. It may be damaged.');
    expect(() => checkFrames(80_000_000, 16, 16)).toThrow(IoError);
  });
});
