import { describe, expect, it, vi } from 'vitest';
import * as fflate from 'fflate';
import { readVolume, readVolumeAsync } from './index';
import { encode, niftiBytes, ramp } from './fixtures';

// The real fflate, with its worker-backed streaming gunzip counted.
const worker = vi.hoisted(() => ({ started: 0 }));
vi.mock('fflate', async (importOriginal) => {
  const real = await importOriginal<typeof import('fflate')>();
  class AsyncGunzip extends real.AsyncGunzip {
    constructor(...args: ConstructorParameters<typeof real.AsyncGunzip>) {
      super(...args);
      worker.started++;
    }
  }
  return { ...real, AsyncGunzip };
});

const nifti = () => niftiBytes({ dim: [3, 2, 2], datatype: 4, bitpix: 16, data: encode(ramp(12), 'int16') });

describe('readVolumeAsync with gzip files', () => {
  it('unpacks a whole-file .nii.gz off the main thread, with the same result as readVolume', async () => {
    worker.started = 0;
    const files = [{ name: 'ct.nii.gz', bytes: fflate.gzipSync(nifti()) }];
    expect(await readVolumeAsync(files)).toEqual(readVolume(files));
    expect(worker.started).toBe(1);
  });

  it('unpacks a gzipped .img of a .hdr pair off the main thread', async () => {
    worker.started = 0;
    const pair = niftiBytes({ dim: [3, 2, 2], datatype: 4, bitpix: 16, data: encode(ramp(12), 'int16'), magic: 'ni1' });
    const files = [
      { name: 'p.hdr', bytes: pair.subarray(0, 348) },
      { name: 'p.img.gz', bytes: fflate.gzipSync(encode(ramp(12), 'int16')) },
    ];
    expect(Array.from((await readVolumeAsync(files)).data)).toEqual(ramp(12));
    expect(worker.started).toBe(1);
  });

  it('leaves the files it was given as they were', async () => {
    const gz = fflate.gzipSync(nifti());
    const files = [{ name: 'ct.nii.gz', bytes: gz }];
    await readVolumeAsync(files);
    expect(files[0].bytes).toBe(gz);
    expect(fflate.gunzipSync(files[0].bytes)).toEqual(nifti());
  });

  it('reports a damaged .nii.gz as readVolume does', async () => {
    const gz = fflate.gzipSync(nifti());
    const files = [{ name: 'a.nii.gz', bytes: gz.subarray(0, gz.length - 12) }];
    expect(() => readVolume(files)).toThrow(/could not be unpacked/);
    await expect(readVolumeAsync(files)).rejects.toThrow(/could not be unpacked/);
  });
});

describe('readVolumeAsync with a .nii.gz written as several gzip members', () => {
  it('reads every member, with the same result as readVolume', async () => {
    const bytes = nifti();
    const cut = 200;
    const gz = new Uint8Array([...fflate.gzipSync(bytes.subarray(0, cut)), ...fflate.gzipSync(bytes.subarray(cut))]);
    const files = [{ name: 'ct.nii.gz', bytes: gz }];
    const sync = readVolume(files);
    expect(Array.from(sync.data)).toEqual(ramp(12));
    expect(await readVolumeAsync(files)).toEqual(sync);
  });
});
