import { describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'fflate';
import { gunzipAsync } from './util';

// fflate's worker can report an error on its own channel, apart from the data it sent before
// the error (Node's worker threads do), so the error can arrive first. This stand-in runs the
// real streaming gunzip and always hands over the error before the data of the same step.
vi.mock('fflate', async (importOriginal) => {
  const real = await importOriginal<typeof import('fflate')>();
  type Handler = (err: unknown, chunk: Uint8Array, final: boolean) => void;
  class ErrorFirstGunzip {
    private held: [Uint8Array, boolean][] = [];
    private inner = new real.Gunzip((chunk, final) => this.held.push([chunk, final]));
    private failed = false;
    private handler: Handler;
    // As fflate's own: options first when given, then the handler.
    constructor(first: Handler | object, second?: Handler) {
      this.handler = typeof first === 'function' ? (first as Handler) : (second as Handler);
    }
    push(chunk: Uint8Array, final = false) {
      if (this.failed) return;
      try {
        this.inner.push(chunk, final);
      } catch (e) {
        this.failed = true;
        this.handler(e, new Uint8Array(0), false);
      }
      for (const [c, f] of this.held.splice(0)) this.handler(null, c, f);
    }
    terminate() {}
  }
  return { ...real, AsyncGunzip: ErrorFirstGunzip };
});

/** Bytes that do not pack, so the gzip data is as large as the data itself. */
function noise(length: number): Uint8Array {
  const out = new Uint8Array(length);
  let x = 0x9e3779b9;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

/** Gzip data followed by 8 bytes that are not gzip, ending in the true size so the trailer is believed. */
function withSizedPad(gz: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(gz.length + 8);
  out.set(gz);
  out.fill(0x0a, gz.length);
  new DataView(out.buffer).setUint32(out.length - 4, size, true);
  return out;
}

describe('gunzipAsync when the worker reports an error before its data', () => {
  it('keeps the data when bytes that are not gzip follow it', async () => {
    const data = Uint8Array.from({ length: 50_000 }, (_, i) => (i * 7) % 251);
    expect(await gunzipAsync(withSizedPad(gzipSync(data), data.length))).toEqual(data);
  });

  it('keeps all of it when the file goes to the worker in several steps', async () => {
    const data = noise(1_500_000);
    const result = await gunzipAsync(withSizedPad(gzipSync(data, { level: 0 }), data.length));
    expect(result.length).toBe(data.length);
    expect(result).toEqual(data);
  });

  it('still reports data that is not gzip at all', async () => {
    const bytes = noise(4096);
    new DataView(bytes.buffer).setUint32(bytes.length - 4, 8192, true);
    await expect(gunzipAsync(bytes)).rejects.toThrow(/could not be unpacked/);
  });
});
